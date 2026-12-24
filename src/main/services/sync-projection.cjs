const { contents, localBytes, matches, same } = require('./git-files.cjs');
const { skillDigest, skillFileHash } = require('./skill-updates.cjs');
const { parseManifest, headerWindow } = require('./skill-manifest.cjs');
const { encodeCatalog, readCatalog, metadata, pinnedSource } = require('./private-catalog.cjs');

const invalid = 'Invalid Skills Father library metadata.';
const collision = (name) => new Error('A local folder conflicts with the synced skill ' + name + '. Move it aside and retry.');
const desktopMetadata = /(^|\/)(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
const pythonBytecode = /(^|\/)__pycache__\/[^/]+\.pyc$/;

// Match the depth-first order of readSkillFiles, including sibling filenames
// that start with the same characters as a directory name.
function comparePaths(left, right) {
  const a = left.split('/');
  const b = right.split('/');
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}

function groupFiles(files) {
  const folders = new Map();
  for (const [name, file] of files) {
    const slash = name.indexOf('/');
    if (slash === -1) continue;
    const root = name.slice(0, slash);
    if (!folders.has(root)) folders.set(root, new Map());
    folders.get(root).set(name.slice(slash + 1), file);
  }
  return folders;
}

function rootNames(files) {
  return new Set([...files.keys()].map((file) => file.split('/', 1)[0].normalize('NFC').toLowerCase()));
}

// Only omit incidental files if doing so reproduces the installation exactly.
// A package can ship one kind of file while the machine generates the other.
function matchReceipt(hashes, expected, digest = skillDigest(hashes)) {
  if (!expected || digest === expected) return { digest };
  const desktop = new Set();
  const bytecode = new Set();
  for (const name of hashes.keys()) {
    if (desktopMetadata.test(name)) desktop.add(name);
    if (pythonBytecode.test(name)) bytecode.add(name);
  }
  const candidates = [desktop, bytecode];
  if (desktop.size && bytecode.size) candidates.push(new Set([...desktop, ...bytecode]));
  for (const filtered of candidates) {
    if (filtered.size && skillDigest([...hashes].filter(([name]) => !filtered.has(name))) === expected) {
      return { digest: expected, filtered };
    }
  }
  return { digest };
}

async function folderReceipt(repo, folder, expected) {
  if (!folder?.has('SKILL.md')) return null;
  const executables = [];
  const hashes = new Map();
  for (const name of [...folder.keys()].sort(comparePaths)) {
    const file = folder.get(name);
    if (file.mode !== '100755' && file.mode !== '100644') return null;
    const executable = file.mode === '100755';
    if (executable) executables.push(name);
    hashes.set(name, file.hash || await skillFileHash([await contents(repo, file)], executable ? 0o755 : 0o644));
  }
  const { digest, filtered } = matchReceipt(hashes, expected);
  return { digest, filtered, executables: executables.filter((name) => !filtered?.has(name)) };
}

// The Git index omits reference folders. Carry their executable bits on
// Windows just as the index does for regular files.
function trackedModes(files, baseline, state, platform = process.platform) {
  if (platform !== 'win32') return files;
  const modes = new Map(files);
  for (const [name, paths] of baseline.references) {
    for (const file of paths) modes.set(name + '/' + file, { mode: '100755' });
  }
  // A locally installed replacement has its own receipt. Its Windows
  // files cannot inherit executable bits from the previous release.
  const installed = new Map(state.skills.map((skill) => [skill.name, skill]));
  const replaced = new Set();
  for (const old of baseline.state?.skills || []) {
    const next = installed.get(old.name);
    if (next && (old.id !== next.id || old.origin?.digest !== next.origin?.digest)) replaced.add(old.name);
  }
  if (replaced.size) {
    for (const file of modes.keys()) if (replaced.has(file.split('/')[0])) modes.delete(file);
  }
  return modes;
}

function retireMissing(state, removed) {
  state.skills = state.skills.filter(({ id }) => !removed.has(id));
  for (const groups of Object.values(state.presets)) {
    for (const [tag, ids] of Object.entries(groups)) groups[tag] = ids.filter((id) => !removed.has(id));
  }
  for (const subscription of state.subscriptions || []) {
    for (const group of subscription.groups) {
      if (!group.members.some((id) => removed.has(id))) continue;
      group.members = group.members.filter((id) => !removed.has(id));
      // A later subscription check offers a fresh review, never a silent install.
      subscription.digest = null;
    }
  }
}

function project(view, hybrid) {
  const files = new Map(view.raw);
  if (view.state) {
    files.set(metadata, encodeCatalog(view.state, view.references, hybrid));
    for (const name of view.references.keys()) {
      for (const file of view.folders.get(name)?.keys() || []) files.delete(name + '/' + file);
    }
  }
  return files;
}

// Compare all three sides in the same representation. Old commits with full
// folders and a matching receipt are equivalent to the new source lock.
async function snapshot(repo, raw, { disk = false, baseline, hasIndex = true } = {}) {
  const parsed = await readCatalog(repo, raw);
  const state = parsed?.state;
  const references = disk ? new Map() : parsed?.references || new Map();
  const folders = groupFiles(raw);
  const filtered = new Map();
  const roots = rootNames(raw);
  if (disk && baseline?.references.size) {
    const registered = new Set(state?.skills.map(({ name }) => name));
    for (const name of baseline.references.keys()) {
      // Removing a lock in a text editor must never turn its ignored
      // installation into a directory of unrelated files eligible for upload.
      if (roots.has(name) && !registered.has(name)) throw new Error(invalid);
    }
  }
  const removed = new Set();
  for (const skill of state?.skills || []) {
    const { id, name } = skill;
    const manifest = name + '/SKILL.md';
    const folder = folders.get(name);
    if (raw.has(name) || raw.get(manifest)?.mode === '120000') throw new Error(invalid);
    if (references.has(name)) {
      if (roots.has(name)) throw new Error(invalid);
      continue;
    }
    if (!hasIndex && !folder && parsed.references.has(name)) {
      // A fresh checkout contains only the tracked catalog. Missing local
      // materializations there are downloads, never a request to uninstall.
      references.set(name, parsed.references.get(name));
      continue;
    }
    if (!folder?.has('SKILL.md')) {
      const original = baseline?.state?.skills.find((item) => item.id === id && item.name === name);
      // A deletion requires a real predecessor. A remote reference never
      // had a tracked manifest that could have been removed by a Git client.
      const existed = baseline?.raw.has(manifest) || disk && baseline?.references.has(name);
      if (!original || !existed) {
        throw new Error('The library is missing files for ' + name + '.');
      }
      if (baseline.references.has(name) && folder?.size) throw collision(name);
      removed.add(id);
      continue;
    }
    if (!pinnedSource(skill) || !disk && parsed.hybrid) continue;
    const receipt = await folderReceipt(repo, folder, skill.origin.digest);
    if (receipt?.digest === skill.origin.digest) references.set(name, receipt.executables);
    else if (disk && parsed.references.has(name)) {
      // A checkout can outlive the machine index. Recover the description
      // before persisting a customized reference as a complete folder.
      const bytes = await localBytes(repo.dir, manifest, folder.get('SKILL.md'));
      skill.description = parseManifest(bytes.subarray(0, headerWindow).toString('utf8'))?.metadata.description || '';
    }
    if (!disk && receipt?.filtered) filtered.set(name, receipt.filtered);
  }
  if (removed.size) retireMissing(state, removed);
  return { state, references, hybrid: !!parsed?.hybrid, raw, folders, filtered };
}

function localCatalog(state, hasIndex, disk, current, incoming) {
  const files = new Map(disk);
  const existing = disk.get(metadata);
  if (!hasIndex && (incoming.has(metadata) || existing)) return files;
  const generated = encodeCatalog(state);
  if (!existing || same(existing, current.get(metadata)) || generated.oid !== state.syncedCatalog) {
    if (existing && !same(existing, generated) && !same(existing, current.get(metadata))) {
      throw new Error('Both devices changed this file: ' + metadata);
    }
    files.set(metadata, generated);
  }
  return files;
}

// A full folder can change without changing its catalog entry. When a
// concurrent change switches storage or deletes that skill, choose one
// complete installation instead of attaching stale files to a different pin.
function storageConflicts(base, local, upstream, original, left, right) {
  const catalogConflict = !same(left.get(metadata), right.get(metadata))
    && !same(original.get(metadata), left.get(metadata)) && !same(original.get(metadata), right.get(metadata));
  const entries = (view) => new Map((view.state?.skills || []).map((skill) => [skill.name, skill]));
  const [before, ours, theirs] = [base, local, upstream].map(entries);
  const candidates = new Set();
  const referenceBases = new Set();
  let conflict = catalogConflict;
  for (const name of new Set([...ours.keys(), ...theirs.keys()])) {
    const hasFiles = (view, entry) => !!entry && !view.references.has(name);
    const changed = (view, entry) => {
      const old = before.get(name);
      if (entry?.id !== old?.id || entry?.origin?.digest !== old?.origin?.digest) return true;
      if (view.references.has(name) !== base.references.has(name)) return true;
      return hasFiles(view, entry) && !matches(view.folders.get(name), base.folders.get(name));
    };
    const a = ours.get(name);
    const b = theirs.get(name);
    if (hasFiles(local, a) && hasFiles(upstream, b)) {
      if (a.id === b.id && a.key === b.key && a.origin?.digest === b.origin?.digest) {
        if (base.references.has(name)) referenceBases.add(name);
        continue;
      }
      // Full customizations made against different installations must
      // follow their own version metadata and never mix attachments.
    } else if (!hasFiles(local, a) && !hasFiles(upstream, b)) continue;
    candidates.add(name);
    if (changed(local, a) && changed(upstream, b)) conflict = true;
  }
  return { grouped: conflict ? candidates : new Set(), referenceBases };
}

function reconcileStorage(left, right, grouped, choices) {
  if (!grouped.size) return;
  if (!choices?.has(metadata)) throw new Error('Both devices changed this file: ' + metadata);
  const [selected, other] = choices.get(metadata) === 'local' ? [left, right] : [right, left];
  // An attachment-only edit can leave one catalog byte-identical to base.
  // Its explicit selection must still win over the automatic three-way rule.
  other.set(metadata, selected.get(metadata));
  for (const file of new Set([...selected.keys(), ...other.keys()])) {
    if (!grouped.has(file.split('/')[0])) continue;
    if (selected.has(file)) other.set(file, selected.get(file));
    else other.delete(file);
  }
}

module.exports = { snapshot, project, localCatalog, storageConflicts, reconcileStorage, rootNames, folderReceipt, trackedModes,
  comparePaths, collision, desktopMetadata, matchReceipt };
