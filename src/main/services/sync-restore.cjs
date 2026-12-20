const fs = require('node:fs/promises');
const path = require('node:path');
const git = require('isomorphic-git');
const { commitFiles, contents, localBytes, worktree } = require('./git-files.cjs');
const { folderReceipt, desktopMetadata } = require('./sync-projection.cjs');
const { decodeSnapshot, legacy } = require('./snapshot.cjs');
const { pinnedSource } = require('./private-catalog.cjs');
const { parseManifest, headerWindow } = require('./skill-manifest.cjs');

function restoredFiles(files, filtered) {
  return filtered ? new Map([...files].filter(([file]) => !desktopMetadata.test(file))) : files;
}

function verifiedFolder(view, skill) {
  const { name, origin } = skill;
  const files = view.folders.get(name);
  if (!files || !view.references.has(name)) return;
  if (view.state.skills.some((item) => item.name === name && item.origin?.digest === origin.digest)) {
    return restoredFiles(files, view.filtered.has(name));
  }
}

// A migration leaves the original files in history. Only search local Git
// objects after a failed download, and never accept a different version.
function historyReader({ repo, remote }) {
  let commits;
  let snapshot;
  const roots = new Map();
  return async (skill) => {
    if (!remote) return null;
    commits ??= git.log({ ...repo, ref: remote });
    const seen = new Set();
    for (const { commit } of await commits) {
      const oid = commit.tree;
      if (!roots.has(oid)) roots.set(oid, git.readTree({ ...repo, oid }));
      const { tree } = await roots.get(oid);
      const entry = tree.find((row) => row.type === 'tree' && row.path === skill.name)
        ?? tree.find((row) => row.type === 'blob' && row.mode === '100644' && row.path === legacy);
      if (!entry || seen.has(entry.oid)) continue;
      seen.add(entry.oid);
      let files;
      if (entry.type === 'tree') files = await commitFiles(repo, entry.oid);
      else {
        // Multiple missing skills can share a single old compressed archive.
        if (snapshot?.oid !== entry.oid) {
          snapshot = { oid: entry.oid, data: contents(repo, entry).then(decodeSnapshot).catch(() => null) };
        }
        files = (await snapshot.data)?.folders.get(skill.name);
      }
      const receipt = await folderReceipt(repo, files, skill.origin.digest);
      if (receipt?.digest === skill.origin.digest) return restoredFiles(files, receipt.filtered);
    }
    return null;
  };
}

async function fetchFolder(skill, executables, dir, fetchSkill) {
  await fs.mkdir(dir);
  const result = await fetchSkill(pinnedSource(skill), dir);
  if (result.name !== skill.name) throw new Error('The downloaded skill has a different name.');
  const tracked = new Map(executables.map((file) => [file, { mode: '100755' }]));
  const files = await worktree(dir, tracked, null, { hashSkills: true, packageRoot: true });
  const expected = new Set(executables);
  for (const [name, entry] of files) {
    if (entry.mode === '120000') throw new Error('The downloaded skill contains a link.');
    const original = { ...entry };
    entry.read = () => localBytes(dir, name, original);
    // A Windows lock may have no executable files even if a ZIP on macOS
    // carries executable bits. Reproduce the reviewed modes on both systems.
    const mode = expected.has(name) ? '100755' : '100644';
    if (entry.mode !== mode) {
      entry.mode = mode;
      delete entry.hash;
    }
  }
  const receipt = await folderReceipt(null, files);
  if (receipt?.digest !== skill.origin.digest) throw new Error('The downloaded skill changed.');
  return files;
}

function description(bytes, skill) {
  const parsed = parseManifest(bytes.subarray(0, headerWindow).toString('utf8'));
  if (parsed?.metadata.name !== skill.name) throw new Error('The downloaded skill has a different name.');
  return parsed.metadata.description;
}

// Only the expanded map is applied on disk. Staged bytes are never added to
// the Git index, and no link or library path changes until every pin resolves.
async function withRestoredFiles(session, plan, state, fetchSkill, apply) {
  const { repo } = session;
  const expanded = new Map(plan.files);
  const pending = [];
  for (const skill of plan.next.skills) {
    if (!plan.references.has(skill.name)) continue;
    const current = verifiedFolder(plan.local, skill);
    if (current) {
      const installed = state.skills.find((item) => item.name === skill.name && item.origin?.digest === skill.origin.digest);
      skill.description = installed?.description
        ?? description(await localBytes(repo.dir, skill.name + '/SKILL.md', current.get('SKILL.md')), skill);
      for (const [file, entry] of current) expanded.set(skill.name + '/' + file, entry);
    } else pending.push(skill);
  }
  if (!pending.length) return apply(expanded);

  const stage = await fs.mkdtemp(path.join(path.dirname(repo.dir), '.restore-'));
  const fromHistory = historyReader(session);
  async function restore(skill) {
    const { name } = skill;
    try {
      let folder = verifiedFolder(plan.upstream, skill) || verifiedFolder(plan.base, skill);
      if (!folder) {
        folder = await fetchFolder(skill, plan.references.get(name), path.join(stage, name), fetchSkill)
          .catch(() => fromHistory(skill));
      }
      if (!folder) throw new Error('Missing source');
      skill.description = description(await contents(repo, folder.get('SKILL.md')), skill);
      for (const [file, entry] of folder) expanded.set(name + '/' + file, entry);
    } catch {
      // Provider errors and untrusted archive details must stay out of sync history.
      throw new Error('Couldn’t restore the synced version of ' + name + '. Check its source and try again.');
    }
  }

  try {
    for (let i = 0; i < pending.length; i += 3) {
      const results = await Promise.allSettled(pending.slice(i, i + 3).map(restore));
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
    return await apply(expanded);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

module.exports = { withRestoredFiles };
