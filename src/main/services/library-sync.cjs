const fs = require('node:fs/promises');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const git = require('isomorphic-git');
const yaml = require('yaml');
const { reviewMerge } = require('./sync-review.cjs');
const { portableState } = require('./library-metadata.cjs');
const { decodeSnapshot } = require('./snapshot.cjs');
const { fetchLibrary, localHead } = require('./git-remote.cjs');
const { blob, same, worktree, commitFiles, stagedFiles, matches, reconcile, contents, applyFiles } = require('./git-files.cjs');

const metadata = '.skills-father.yml';
const legacy = 'skills-father.snapshot.json.gz';
const author = { name: 'Skills Father', email: 'skills-father@users.noreply.github.com' };

function catalog(state) {
  return blob(Buffer.from(yaml.stringify(portableState(state), { lineWidth: 0 })));
}

async function expandLegacy(repo, remote, pinned, hasLibrary) {
  const archive = remote.get(legacy);
  if (!archive || remote.has(metadata)) return false;
  if (pinned && archive.oid !== pinned) throw new Error('The old GitHub snapshot changed. Both copies were kept.');
  const { state, files } = await decodeSnapshot(await contents(repo, archive));
  remote.delete(legacy);
  // Only a device that last wrote this exact snapshot can have newer local edits.
  if (pinned && hasLibrary) return true;
  const names = new Map(state.skills.map(({ id, name }) => [id, name]));
  for (const file of files) {
    const name = names.get(file.skill) + '/' + file.path;
    const entry = blob(file.content, file.executable ? '100755' : '100644');
    if (remote.has(name) && !same(remote.get(name), entry)) throw new Error(`Conflicting library paths: ${name}`);
    remote.set(name, entry);
  }
  remote.set(metadata, catalog(state));
  return true;
}

// The local database holds machine-specific paths. Only portable metadata
// enters the worktree. Ordinary files are independent of the skill catalog.
async function planMerge(session, state, hasIndex, pinned, review) {
  const { repo, head, base, remote } = session;
  const current = await commitFiles(repo, head);
  const incoming = head === remote ? current : await commitFiles(repo, remote);
  const ancestor = base === head ? current : await commitFiles(repo, base);
  const staged = await stagedFiles(repo);
  if (!matches(staged, current)) throw new Error('Commit or unstage your Git changes before syncing.');
  const disk = await worktree(repo.dir, current, metadata);
  const local = new Map(disk);
  const upstream = new Map(incoming);
  const migrating = !base && await expandLegacy(repo, upstream, pinned, hasIndex);
  const generated = catalog(state);
  const existing = disk.get(metadata);
  if (hasIndex || (!upstream.has(metadata) && !existing)) {
    if (generated.oid !== state.syncedCatalog || !existing) {
      if (existing && !same(existing, generated) && !same(existing, current.get(metadata))) {
        throw new Error(`Both devices changed this file: ${metadata}`);
      }
      local.set(metadata, generated);
    }
  }
  const decision = review ? await reviewMerge(session, ancestor, disk, local, upstream, review) : {};
  if (decision.review) return { review: decision.review };
  const files = reconcile(ancestor, local, upstream, decision.choices);
  const entry = files.get(metadata);
  if (!entry || entry.mode === '120000') throw new Error('Invalid Skills Father library metadata.');
  const next = portableState(yaml.parse((await contents(repo, entry)).toString(), { maxAliasCount: 0 }));
  const removed = new Set();
  for (const skill of next.skills) {
    const old = state.skills.find(({ id }) => id === skill.id);
    if (old && old.name !== skill.name) throw new Error('A managed skill changed its folder name.');
    const manifest = skill.name + '/SKILL.md';
    if (files.has(skill.name) || files.get(manifest)?.mode === '120000') throw new Error('A skill manifest cannot be a link.');
    // A Git client can delete a managed folder without editing the catalog.
    // Only retire previously tracked skills. Leave all unrelated files alone.
    if (!files.has(manifest)) {
      if (!ancestor.has(manifest) && !incoming.has(manifest)) throw new Error(`The library is missing files for ${skill.name}.`);
      removed.add(skill.id);
    }
  }
  if (removed.size) {
    next.skills = next.skills.filter(({ id }) => !removed.has(id));
    for (const groups of Object.values(next.presets)) {
      for (const [tag, ids] of Object.entries(groups)) groups[tag] = ids.filter((id) => !removed.has(id));
    }
    files.set(metadata, catalog(next));
  }
  return { current, incoming, disk, files, next, migrating, copies: decision.copies, changed: !isDeepStrictEqual(portableState(state), next) };
}

async function stageFiles(repo, current, files) {
  const removed = [...current.keys()].filter((name) => !files.has(name));
  if (removed.length) await git.remove({ ...repo, filepath: removed });
  const changed = [...files.keys()].filter((name) => !same(files.get(name), current.get(name)));
  // Pass explicit paths, including dotfiles, without walking .git or applying a format filter.
  for (let i = 0; i < changed.length; i += 128) {
    await git.add({ ...repo, filepath: changed.slice(i, i + 128), force: true });
  }
  if (process.platform === 'win32') {
    for (const filepath of changed) {
      const entry = files.get(filepath);
      if (entry.mode === '100755') await git.updateIndex({ ...repo, filepath, oid: entry.oid, mode: 0o100755 });
    }
  }
  if (!matches(await stagedFiles(repo), files)) throw new Error('The library changed during sync. Try again.');
}

async function recordMerge(session, plan, apply, keepPrevious) {
  const { repo, head, base, remote } = session;
  const { current, incoming, disk, files, next, migrating } = plan;
  const index = path.join(repo.dir, '.git', 'index');
  const saved = await fs.readFile(index).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  let result;
  let commit = remote;
  try {
    await keepPrevious(() => applyFiles(repo, disk, files, async () => {
      await stageFiles(repo, current, files);
      if (await localHead(repo) !== head) throw new Error('The Git branch changed during sync. Try again.');
      if (head && base === remote && matches(current, files)) commit = head;
      else if (!matches(incoming, files) || base !== head) {
        const parent = (base === head ? [remote] : base === remote ? [head] : [head, remote]).filter(Boolean);
        commit = await git.commit({
          ...repo, parent, author, noUpdateBranch: true,
          message: migrating ? 'Migrate the library snapshot to skill folders' : 'Sync skill library',
        });
      }
      result = await apply(next, catalog(next).oid);
    }));
  } catch (error) {
    if (saved) await fs.writeFile(index, saved);
    else await fs.rm(index, { force: true });
    throw error;
  }
  if (commit !== head) {
    const ref = await git.currentBranch({ ...repo, fullname: true });
    await git.writeRef({ ...repo, ref, value: commit, force: true });
  }
  return { ...result, commit, copies: plan.copies, changed: result.deploymentChanged || plan.changed || !matches(disk, files) };
}

async function syncLibrary({ library, installedAgents, pinned, beforePush, onRestore, review, ...options }) {
  await library.list();
  const session = await fetchLibrary({ ...options, dir: library.directory });
  const agents = await installedAgents();
  const result = await library.syncDirectory(async (state, hasIndex, apply, withHistory) => {
    const plan = await planMerge(session, state, hasIndex, pinned, review);
    if (plan.review) return plan;
    const changedFolders = new Set();
    for (const file of new Set([...plan.disk.keys(), ...plan.files.keys()])) {
      if (!same(plan.disk.get(file), plan.files.get(file))) changedFolders.add(file.split('/')[0]);
    }
    const retained = new Set(plan.next.skills.map(({ id }) => id));
    const replaced = state.skills.filter((skill) => retained.has(skill.id)
      && changedFolders.has(skill.name) && plan.disk.has(skill.name + '/SKILL.md'));
    return recordMerge(session, plan, (next, oid) => apply(next, oid, agents), (run) => withHistory(replaced, run));
  });
  if (result.review) return result;
  // Local files and links are already committed, even if the upload fails.
  if (result.changed) onRestore?.();
  if (result.commit !== session.remote) {
    await beforePush();
    if (await localHead(session.repo) !== result.commit) throw new Error('The Git branch changed during sync. Try again.');
    await session.push();
  }
  return result;
}

module.exports = { syncLibrary };
