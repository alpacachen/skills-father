const fs = require('node:fs/promises');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const git = require('isomorphic-git');
const { encodeCatalog: catalog, readCatalog, metadata } = require('./private-catalog.cjs');
const { snapshot, project, localCatalog, storageConflicts, reconcileStorage, rootNames, trackedModes, collision } = require('./sync-projection.cjs');
const { withRestoredFiles } = require('./sync-restore.cjs');
const { updateExcludes } = require('./sync-excludes.cjs');
const { reviewMerge } = require('./sync-review.cjs');
const { portableState } = require('./library-metadata.cjs');
const { decodeSnapshot, legacy } = require('./snapshot.cjs');
const { fetchLibrary, localHead } = require('./git-remote.cjs');
const { same, worktree, commitFiles, stagedFiles, matches, reconcile, contents, applyFiles } = require('./git-files.cjs');

const author = { name: 'Skills Father', email: 'skills-father@users.noreply.github.com' };

async function expandLegacy(repo, remote, pinned, hasLibrary) {
  const archive = remote.get(legacy);
  if (!archive || remote.has(metadata)) return false;
  if (pinned && archive.oid !== pinned) throw new Error('The old GitHub snapshot changed. Both copies were kept.');
  const { state, folders } = await decodeSnapshot(await contents(repo, archive));
  remote.delete(legacy);
  // Only a device that last wrote this exact snapshot can have newer local edits.
  if (pinned && hasLibrary) return true;
  for (const [folder, files] of folders) {
    for (const [file, entry] of files) {
      const name = folder + '/' + file;
      if (remote.has(name) && !same(remote.get(name), entry)) throw new Error(`Conflicting library paths: ${name}`);
      remote.set(name, entry);
    }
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
  const ancestor = base === head ? current : base === remote ? incoming : await commitFiles(repo, base);
  if (!matches(await stagedFiles(repo), current)) throw new Error('Commit or unstage your Git changes before syncing.');
  const raw = new Map(incoming);
  const migrating = !base && await expandLegacy(repo, raw, pinned, hasIndex);
  const common = await snapshot(repo, ancestor);
  const previous = head === base ? common : await snapshot(repo, current, { baseline: common });
  const upstream = remote === base && !migrating ? common : await snapshot(repo, raw, { baseline: common });
  const tracked = trackedModes(current, previous, state);
  const disk = await worktree(repo.dir, tracked, metadata, { hashSkills: true });
  const local = await snapshot(repo, localCatalog(state, hasIndex, disk, current, raw), { disk: true, baseline: previous, hasIndex });

  // Normalize old full folders before comparison. Git receives the compact
  // tree. The installed folders are added to a separate map only after review.
  const hybrid = (!previous.state && !upstream.state)
    || [previous, upstream, local].some((view) => view.hybrid || view.references.size);
  const original = project(common, hybrid);
  const left = project(local, hybrid);
  const right = project(upstream, hybrid);
  const migration = hybrid && !previous.hybrid && !upstream.hybrid && !!upstream.state;
  const installed = new Set(state.skills.map(({ name }) => name));
  if (!hasIndex && previous.state) {
    // A lost machine index does not turn a registered checkout into an
    // unrelated folder. Require the local catalog and Git baseline to agree.
    const known = new Map(previous.state.skills.map(({ name, id }) => [name, id]));
    for (const { name, id } of local.state?.skills || []) {
      if (known.get(name) === id) installed.add(name);
    }
  }
  const existing = rootNames(disk);
  for (const name of upstream.references.keys()) {
    if (existing.has(name) && !installed.has(name)) throw collision(name);
  }
  const { grouped, referenceBases } = storageConflicts(common, local, upstream, original, left, right);
  const decision = review ? await reviewMerge(session, original, disk, left, right,
    { ...review, migration, grouped, referenceBases }) : {};
  if (decision.review) return { review: decision.review };

  reconcileStorage(left, right, grouped, decision.choices);
  const files = reconcile(original, left, right, decision.choices, referenceBases);
  const selected = await readCatalog(repo, files);
  if (!selected) throw new Error('Invalid Skills Father library metadata.');
  const { state: next, references } = selected;
  const roots = rootNames(files);
  for (const skill of next.skills) {
    const old = state.skills.find(({ id }) => id === skill.id);
    if (old && old.name !== skill.name) throw new Error('A managed skill changed its folder name.');
    const name = skill.name;
    if (references.has(name)) {
      if (roots.has(name)) throw collision(name);
    } else if (!files.has(name + '/SKILL.md')) {
      throw new Error('The library is missing files for ' + name + '.');
    }
  }
  return { current, tracked, incoming, disk, files, next, migrating, copies: decision.copies,
    local, upstream, base: common, references, migration };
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

async function recordMerge(session, plan, expanded, apply, keepPrevious) {
  const { repo, head, base, remote } = session;
  const { current, incoming, disk, files, next, migrating } = plan;
  const index = path.join(repo.dir, '.git', 'index');
  const saved = await fs.readFile(index).catch((error) => { if (error.code !== 'ENOENT') throw error; });
  let result;
  let commit = remote;
  try {
    await keepPrevious(() => applyFiles(repo, disk, expanded, async () => {
      await stageFiles(repo, current, files);
      if (await localHead(repo) !== head) throw new Error('The Git branch changed during sync. Try again.');
      if (head && base === remote && matches(current, files)) commit = head;
      else if (!matches(incoming, files) || base !== head) {
        const parent = (base === head ? [remote] : base === remote ? [head] : [head, remote]).filter(Boolean);
        commit = await git.commit({
          ...repo, parent, author, noUpdateBranch: true,
          message: plan.migration ? 'Store verified skills as source references' :
            migrating ? 'Migrate the library snapshot to skill folders' : 'Sync skill library',
        });
      }
      await updateExcludes(repo.dir, plan.references);
      result = await apply(next, catalog(next).oid);
    }));
  } catch (error) {
    if (saved) await fs.writeFile(index, saved);
    else await fs.rm(index, { force: true });
    await updateExcludes(repo.dir, (await readCatalog(repo, current))?.references ?? new Map()).catch(() => {});
    throw error;
  }
  if (commit !== head) {
    const ref = await git.currentBranch({ ...repo, fullname: true });
    await git.writeRef({ ...repo, ref, value: commit, force: true });
  }
  return { ...result, commit, copies: plan.copies, references: plan.references.size,
    changed: result.deploymentChanged || plan.changed || !matches(disk, expanded) };
}

async function syncLibrary({ library, installedAgents, pinned, beforePush, onRestore, review, ...options }) {
  await library.list();
  const session = await fetchLibrary({ ...options, dir: library.directory });
  const agents = await installedAgents();
  const { state, plan, fetchSkill } = await library.syncDirectory(async (state, hasIndex, _apply, _history, fetchSkill) =>
    ({ state, plan: await planMerge(session, state, hasIndex, pinned, review), fetchSkill }));
  if (plan.review) return plan;
  // Downloads run outside the library queue. A local edit during a restore
  // invalidates the complete decision before any file or link is replaced.
  const result = await withRestoredFiles(session, plan, state, fetchSkill, (expanded) =>
    library.syncDirectory(async (current, _hasIndex, apply, withHistory) => {
      if (!isDeepStrictEqual(current, state) || !matches(await stagedFiles(session.repo), plan.current)
          || !matches(await worktree(session.repo.dir, plan.tracked, metadata), plan.disk)) {
        throw new Error('The library changed during sync. Try again.');
      }
      plan.changed = !isDeepStrictEqual(portableState(state), plan.next);
      const changedFolders = new Set();
      for (const file of new Set([...plan.disk.keys(), ...expanded.keys()])) {
        if (!same(plan.disk.get(file), expanded.get(file))) changedFolders.add(file.split('/')[0]);
      }
      const retained = new Set(plan.next.skills.map(({ id }) => id));
      const replaced = state.skills.filter((skill) => retained.has(skill.id)
        && changedFolders.has(skill.name) && plan.disk.has(skill.name + '/SKILL.md'));
      return recordMerge(session, plan, expanded, (next, oid) => apply(next, oid, agents), (run) => withHistory(replaced, run));
    }));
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
