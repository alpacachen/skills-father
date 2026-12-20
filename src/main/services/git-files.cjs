const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const git = require('isomorphic-git');
const { safePath } = require('./skill-package.cjs');
const { skillFileHash } = require('./skill-updates.cjs');

function blob(bytes, mode = '100644') {
  const oid = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  return { oid, mode, bytes };
}

function same(a, b) {
  return a?.oid === b?.oid && a?.mode === b?.mode;
}

function validGitPath(name) {
  return typeof name === 'string' && safePath(name) && !name.split('/').some((part) => /^(?:\.git|git~1)$/i.test(part));
}

function checkPath(name) {
  if (!validGitPath(name)) throw new Error('The library contains an unsafe or incompatible Git path.');
}

function checkLink(file, bytes) {
  const target = bytes.toString();
  const resolved = path.posix.join(path.posix.dirname(file), target);
  if (!target || path.win32.isAbsolute(target) || target.includes('\\') || resolved === '..' || resolved.startsWith('../')) {
    throw new Error('The library contains a link outside the skills folder.');
  }
  checkPath(resolved);
}

async function readFile(file, name, stat, tracked) {
  const link = stat.isSymbolicLink();
  if (!link && !stat.isFile()) throw new Error('The library contains an unsupported filesystem entry.');
  const bytes = link ? await fs.readlink(file, 'buffer') : await fs.readFile(file);
  if (link) checkLink(name, bytes);
  // Windows has no executable bit. Carry the tracked mode across content edits.
  const executable = process.platform === 'win32' ? tracked?.mode === '100755' : stat.mode & 0o100;
  return blob(bytes, link ? '120000' : executable ? '100755' : '100644');
}

async function worktree(dir, tracked, keepContentsFor, { hashSkills = false, packageRoot = false } = {}) {
  const files = new Map();
  async function visit(folder, prefix) {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      if (!packageRoot && !prefix && entry.name === '.git') continue;
      const name = prefix + entry.name;
      checkPath(name);
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await visit(file, name + '/');
      else {
        const entry = await readFile(file, name, await fs.lstat(file), tracked.get(name));
        const { oid, mode } = entry;
        // Compare the exact bytes from this scan with the installation receipt.
        // A second walk could classify an edit differently from the Git diff.
        const hash = hashSkills && (prefix || packageRoot)
          ? await skillFileHash([entry.bytes], mode === '100755' ? 0o755 : 0o644) : undefined;
        // A user-edited catalog may not exist in Git's object store yet.
        files.set(name, name === keepContentsFor ? entry : { oid, mode, hash });
      }
    }
  }
  await visit(dir, '');
  return files;
}

async function commitFiles(repo, head) {
  const files = new Map();
  async function visit(oid, prefix) {
    const { tree } = await git.readTree({ ...repo, oid });
    for (const entry of tree) {
      const name = prefix + entry.path;
      checkPath(name);
      if (entry.type === 'tree') await visit(entry.oid, name + '/');
      else if (entry.type === 'blob') files.set(name, { oid: entry.oid, mode: entry.mode });
      else throw new Error('Git submodules cannot be synced as regular files.');
    }
  }
  if (head) await visit(head, '');
  return files;
}

async function stagedFiles(repo) {
  const files = new Map();
  await git.walk({ ...repo, trees: [git.STAGE()], map: async (name, [entry]) => {
    if (await entry.type() === 'blob') files.set(name, { oid: await entry.oid(), mode: (await entry.mode()).toString(8) });
  } });
  return files;
}

function matches(a, b) {
  return a.size === b.size && [...a].every(([key, entry]) => same(entry, b.get(key)));
}

function mergeSide(name, old, local, remote, referenceBases) {
  if (same(local, remote)) return 'same';
  // When both devices customized a reference, the common Git commit has
  // no payload. An absent path can be a deliberate deletion on either side.
  if (referenceBases?.has(name.split('/')[0])) return 'conflict';
  if (same(old, local)) return 'remote';
  if (same(old, remote)) return 'local';
  return 'conflict';
}

// Merge whole files only. Never put textual conflict markers into live skills.
function reconcile(base, local, remote, resolutions, referenceBases) {
  const result = new Map();
  const names = new Map();
  for (const name of new Set([...base.keys(), ...local.keys(), ...remote.keys()])) {
    checkPath(name);
    const a = local.get(name);
    const b = remote.get(name);
    const side = mergeSide(name, base.get(name), a, b, referenceBases);
    if (side === 'conflict' && !resolutions?.has(name)) throw new Error(`Both devices changed this file: ${name}`);
    const remoteWins = (side === 'conflict' ? resolutions.get(name) : side) === 'remote';
    const file = remoteWins ? b : a;
    if (!file) continue;
    const parts = name.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const part = parts.slice(0, i).join('/') + (i === parts.length ? '' : '/');
      const key = part.replace(/\/$/, '').normalize('NFC').toLowerCase();
      if (names.has(key) && names.get(key) !== part) throw new Error(`Conflicting library paths: ${name}`);
      names.set(key, part);
    }
    result.set(name, file);
  }
  return result;
}

async function contents(repo, entry) {
  if (entry.read) return entry.read();
  return entry.bytes ?? Buffer.from((await git.readBlob({ ...repo, oid: entry.oid })).blob);
}

async function ensureParents(dir, name, undo) {
  let parent = dir;
  for (const part of name.split('/').slice(0, -1)) {
    parent = path.join(parent, part);
    const folder = parent;
    if (undo) {
      try {
        await fs.mkdir(folder);
        undo.push(() => fs.rmdir(folder).catch((error) => {
          // Do not let a concurrent addition prevent restoration of other files.
          if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
        }));
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    if (!(await fs.lstat(folder)).isDirectory()) throw new Error('A library path is blocked by a file or link.');
  }
}

async function localBytes(dir, name, entry) {
  checkPath(name);
  if (entry.bytes) return entry.bytes;
  await ensureParents(dir, name);
  const file = path.join(dir, name);
  const actual = await readFile(file, name, await fs.lstat(file), entry);
  if (!same(actual, entry)) throw new Error(`File changed during sync: ${name}`);
  return actual.bytes;
}

// Keep displaced files outside the Git worktree until the index and links commit.
async function applyFiles(repo, before, after, commit) {
  const { dir } = repo;
  const stage = await fs.mkdtemp(path.join(path.dirname(dir), '.sync-'));
  const undo = [];
  const prune = new Set();
  try {
    // Move old files first: an incoming path may change from a file to
    // a directory or vice versa, independent of the Git traversal order.
    for (const [name, old] of before) {
      if (same(old, after.get(name))) continue;
      const dest = path.join(dir, name);
      await ensureParents(dir, name);
      const saved = path.join(stage, String(undo.length));
      if (!same(old, await readFile(dest, name, await fs.lstat(dest), old))) throw new Error(`File changed during sync: ${name}`);
      await fs.rename(dest, saved);
      undo.push(() => fs.rename(saved, dest));
      for (let folder = path.dirname(dest); folder !== dir; folder = path.dirname(folder)) prune.add(folder);
    }
    // Remove only empty, previously tracked directories blocking incoming
    // files. A new local entry aborts the transaction instead of being deleted.
    for (const folder of [...prune].sort((a, b) => b.length - a.length)) {
      const parts = path.relative(dir, folder).split(path.sep);
      if (!parts.some((_, i) => after.has(parts.slice(0, i + 1).join('/')))) continue;
      const { mode } = await fs.lstat(folder);
      await fs.rmdir(folder);
      undo.push(() => fs.mkdir(folder, { mode }));
      prune.delete(folder);
    }
    for (const [name, next] of after) {
      if (same(next, before.get(name))) continue;
      const dest = path.join(dir, name);
      const bytes = await contents(repo, next);
      if (next.mode === '120000') checkLink(name, bytes);
      await ensureParents(dir, name, undo);
      if (next.mode === '120000') {
        await fs.symlink(bytes.toString(), dest);
        undo.push(() => fs.unlink(dest));
      } else {
        const handle = await fs.open(dest, 'wx', next.mode === '100755' ? 0o755 : 0o644);
        undo.push(() => fs.unlink(dest));
        try { await handle.writeFile(bytes); }
        finally { await handle.close(); }
      }
    }
    await commit();
  } catch (error) {
    for (const rollback of undo.reverse()) await rollback();
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
  for (const folder of [...prune].sort((a, b) => b.length - a.length)) await fs.rmdir(folder).catch(() => {});
  await fs.rm(stage, { recursive: true, force: true });
}

module.exports = { blob, same, validGitPath, worktree, commitFiles, stagedFiles, matches, mergeSide, reconcile, contents, localBytes, applyFiles };
