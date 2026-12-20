const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const git = require('isomorphic-git');
const { commitFiles, contents, localBytes, mergeSide, same } = require('./git-files.cjs');
const { metadata, readCatalog } = require('./private-catalog.cjs');
const { fingerprint } = require('./deployment.cjs');
const { lineDiff } = require('./file-diff.cjs');

const stale = 'The sync review changed. Check the latest files.';
const { suspect } = require('./sensitive.cjs');

function manifest(map) {
  return [...map].map(([name, { oid, mode }]) => [name, oid, mode]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

async function inventory(repo, files) {
  const catalog = await readCatalog(repo, files);
  const references = [...(catalog?.references.keys() || [])].sort();
  const fullSkills = (catalog?.state.skills || []).map(({ name }) => name).filter((name) => !catalog.references.has(name)).sort();
  return { references, fullSkills };
}

// Git pushes every unpublished commit, including files no longer on disk.
// Only scan history when the local branch is ahead or has diverged. Files
// already reviewed as worktree changes need no second row unless a conflict
// could hide the local revision by selecting the remote side.
async function pendingHistory({ repo, base, head, remote }, ancestor, local, upstream, conflicts, first) {
  if (!head || head === base) return [];
  const published = new Set((await git.log({ ...repo, ref: remote })).map(({ oid }) => oid));
  const queue = [head];
  const visited = new Set();
  const changes = [];
  const unresolved = new Set(conflicts.map((item) => item.path));
  while (queue.length) {
    const oid = queue.pop();
    if (published.has(oid)) continue;
    published.add(oid);
    const { commit } = await git.readCommit({ ...repo, oid });
    queue.push(...commit.parent);
    for (const [name, file] of await commitFiles(repo, oid)) {
      if (same(file, ancestor.get(name)) || same(file, upstream.get(name))) continue;
      if (same(file, local.get(name)) && !unresolved.has(name)) continue;
      const key = file.oid + ':' + name;
      if (visited.has(key)) continue;
      visited.add(key);
      const sensitive = suspect(name, await contents(repo, file));
      if (first || sensitive) changes.push({ path: name, action: 'history', commit: oid, sensitive });
    }
  }
  return changes;
}

// No secret values or file bytes go into status, history, logs or proof IDs.
// The proof covers the generated catalog, disk content and both Git tips.
async function reviewMerge(session, base, disk, local, upstream, {
  first, identity, approval, migration = false, grouped = new Set(), referenceBases,
}) {
  const { repo, head, remote } = session;
  const files = [];
  const conflicts = [];
  const inGroup = (name) => grouped.has(name.split('/')[0]);
  for (const name of [...new Set([...local.keys(), ...upstream.keys()])].sort()) {
    const left = local.get(name);
    const right = upstream.get(name);
    const side = mergeSide(name, base.get(name), left, right, referenceBases);
    const chooseFolder = name === metadata && grouped.size > 0;
    if (!chooseFolder && (side === 'same' || side === 'remote')) continue;
    const conflict = chooseFolder || !inGroup(name) && side === 'conflict';
    const sensitive = !!left && suspect(name, await localBytes(repo.dir, name, left));
    const item = { path: name, action: !left ? 'remove' : right ? 'change' : 'add', sensitive,
      ...(inGroup(name) && { choice: metadata }) };
    files.push(item);
    if (conflict) conflicts.push({ ...item, local: !!left, remote: !!right });
  }
  if (migration && !files.some((entry) => entry.path === metadata)) {
    files.unshift({ path: metadata, action: 'change', sensitive: false });
  }
  files.push(...await pendingHistory(session, base, local, upstream, conflicts, first));
  const flagged = files.filter((item) => item.sensitive).length;
  if (!approval && !migration && !conflicts.length && !flagged && !(first && files.length)) return {};
  const proof = fingerprint([identity, head, remote, migration, [...grouped].sort(), manifest(local), manifest(disk), manifest(upstream)]);
  const token = randomUUID();
  const summary = { token, first, migration, flagged, total: files.length, conflicts: conflicts.length, stale: !!approval && approval.proof !== proof };
  const reviewed = (file) => {
    if (!conflicts.some((entry) => entry.path === file)) throw new Error(stale);
  };
  const bytes = async (name, side) => {
    reviewed(name);
    if (side === 'local' && local.has(name)) return localBytes(repo.dir, name, local.get(name));
    if (side === 'remote' && upstream.has(name)) return contents(repo, upstream.get(name));
    throw new Error('This version of the file was deleted.');
  };
  if (approval?.proof === proof) {
    const choices = new Map();
    for (const { path: name } of conflicts) {
      const side = approval.choices?.find((item) => item.path === name)?.side;
      if (side !== 'local' && side !== 'remote') throw new Error('Choose a version for every conflict.');
      choices.set(name, side);
    }
    if (approval.includeSensitive !== true && files.some((item) => item.sensitive && (item.action === 'history' || choices.get(item.choice ?? item.path) !== 'remote'))) {
      throw new Error('Review the flagged files before including them in sync.');
    }
    if (conflicts.length) {
      // Keep both bytes outside the synchronized folder even if the user
      // chooses the remote side and the local edit had never been committed.
      const parent = path.join(path.dirname(repo.dir), 'conflict-copies');
      await fs.mkdir(parent, { recursive: true, mode: 0o700 });
      if (!(await fs.lstat(parent)).isDirectory()) throw new Error('A library path is blocked by a file or link.');
      const folder = path.join(parent, token);
      await fs.mkdir(folder, { mode: 0o700 });
      for (const [side, entries] of [['local', local], ['remote', upstream]]) {
        for (const [file, entry] of entries) {
          if (!choices.has(file) && !inGroup(file)) continue;
          const dest = path.join(folder, side, ...file.split('/'));
          await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
          const data = side === 'local' ? await localBytes(repo.dir, file, entry) : await contents(repo, entry);
          await fs.writeFile(dest, data, { flag: 'wx', mode: 0o600 });
        }
      }
      return { choices, copies: token };
    }
    return { choices };
  }
  const chooseCatalog = conflicts.some((file) => file.path === metadata);
  const usesRemote = !chooseCatalog && same(base.get(metadata), local.get(metadata));
  const preview = await inventory(repo, usesRemote ? upstream : local);
  const remoteInventory = chooseCatalog ? await inventory(repo, upstream) : undefined;
  return {
    review: {
      proof, summary, detail: { files, conflicts, ...preview, remoteInventory, grouped: [...grouped].sort() },
      async compare(name) {
        reviewed(name);
        const left = local.has(name) ? await bytes(name, 'local') : Buffer.alloc(0);
        const right = upstream.has(name) ? await bytes(name, 'remote') : Buffer.alloc(0);
        if (suspect(name, left) || suspect(name, right)) return { kind: 'sensitive' };
        return lineDiff(left, right);
      },
      async exportCopy(name, side, dir) {
        const data = await bytes(name, side);
        const folder = await fs.mkdtemp(path.join(dir, 'skills-father-' + side + '-'));
        const file = path.join(folder, path.basename(name));
        await fs.writeFile(file, data, { flag: 'wx', mode: 0o600 });
        return file;
      },
    },
  };
}

module.exports = { reviewMerge };
