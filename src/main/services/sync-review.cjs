const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const git = require('isomorphic-git');
const { commitFiles, contents, localBytes, same } = require('./git-files.cjs');
const { fingerprint } = require('./deployment.cjs');
const { lineDiff } = require('./file-diff.cjs');

const stale = 'The sync review changed. Check the latest files.';
const { suspect } = require('./sensitive.cjs');

function manifest(map) {
  return [...map].map(([name, { oid, mode }]) => [name, oid, mode]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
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
async function reviewMerge(session, base, disk, local, upstream, { first, identity, approval }) {
  const { repo, head, remote } = session;
  const files = [];
  const conflicts = [];
  for (const name of [...new Set([...local.keys(), ...upstream.keys()])].sort()) {
    const left = local.get(name);
    const right = upstream.get(name);
    const was = base.get(name);
    if (same(left, right) || same(was, left)) continue;
    const conflict = !same(was, right);
    const sensitive = !!left && suspect(name, await localBytes(repo.dir, name, left));
    const item = { path: name, action: !left ? 'remove' : right ? 'change' : 'add', sensitive };
    files.push(item);
    if (conflict) conflicts.push({ ...item, local: !!left, remote: !!right });
  }
  files.push(...await pendingHistory(session, base, local, upstream, conflicts, first));
  const flagged = files.filter((item) => item.sensitive).length;
  if (!approval && !conflicts.length && !flagged && !(first && files.length)) return {};
  const proof = fingerprint([identity, head, remote, manifest(local), manifest(disk), manifest(upstream)]);
  const token = randomUUID();
  const summary = { token, first, flagged, total: files.length, conflicts: conflicts.length, stale: !!approval && approval.proof !== proof };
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
    if (approval.includeSensitive !== true && files.some((item) => item.sensitive && (item.action === 'history' || choices.get(item.path) !== 'remote'))) {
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
      for (const conflict of conflicts) {
        for (const side of ['local', 'remote']) {
          if (!conflict[side]) continue;
          const dest = path.join(folder, side, ...conflict.path.split('/'));
          await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
          await fs.writeFile(dest, await bytes(conflict.path, side), { flag: 'wx', mode: 0o600 });
        }
      }
      return { choices, copies: token };
    }
    return { choices };
  }
  return {
    review: {
      proof, summary, detail: { files, conflicts },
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
