const fs = require('node:fs/promises');
const { requireIndependent } = require('./shared-presets.cjs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readJson, writeJson } = require('./json-store.cjs');
const { getStat } = require('./deployment.cjs');
const { readSkillFiles } = require('./skill-updates.cjs');
const { compareDirectories, compareFile } = require('./file-diff.cjs');
const { sourceRecords } = require('./source-records.cjs');
const { createUpdateCatalog, originKey, releaseKey, version } = require('./update-catalog.cjs');

const expired = 'Open the update preview again.';
const uuid = /^[a-f0-9-]{36}$/;
const recoveryIssue = 'Couldn’t recover an interrupted skill update.';

function createVersions(options) {
  const { root, context, read, save, serialize, publicState, skillPath, pendingPath, requireSkill, sessions } = options;
  const journal = path.join(root, '.pending-skill-update.json');
  const previews = new Map();
  const previewRoot = path.join(root, '.skill-update-preview');
  const updates = createUpdateCatalog(options);
  let initialized = false;

  function historyPath(skill, token) {
    if (!uuid.test(skill.id) || !uuid.test(token)) throw new Error('This version could not be found.');
    return path.join(root, 'previous', skill.id, token);
  }

  async function recover(state) {
    const record = await readJson(journal);
    if (record) {
      // Older releases only ever prepared one update, keyed by origin.
      const entries = record.entries || [record];
      for (const pending of [...entries].reverse()) {
        const skill = state.skills.find(({ id }) => id === pending.id);
        if (!skill || !uuid.test(pending.token)) throw new Error(recoveryIssue);
        const history = historyPath(skill, pending.token);
        const previous = path.join(history, skill.name);
        const saved = record.entries ? state.lastUpdate === record.token : JSON.stringify(skill.origin || null) === pending.origin;
        if (!saved && await getStat(previous)) {
          const target = pendingPath(pending, skill);
          if (await getStat(target)) await fs.rename(target, path.join(history, '.interrupted'));
          await fs.rename(previous, target);
        }
      }
      await fs.rm(journal, { force: true });
    }
    if (!initialized) {
      await fs.rm(previewRoot, { recursive: true, force: true });
      initialized = true;
    }
  }

  async function discard(token) {
    if (!previews.has(token)) return;
    previews.delete(token);
    await fs.rm(path.join(previewRoot, token), { recursive: true, force: true });
  }

  async function forget(id) {
    updates.drop(id);
    for (const [token, entry] of previews) {
      if (entry.id !== id) continue;
      // The library change already committed. Discard invalidates the token
      // before removing its files. Startup clears any busy cache directories.
      await discard(token).catch(() => {});
    }
  }

  async function stage(skill, kind, load) {
    const token = randomUUID();
    const dir = path.join(previewRoot, token);
    await fs.mkdir(dir, { recursive: true });
    try {
      const candidate = await load(dir);
      const current = await readSkillFiles(skillPath(skill));
      const diff = await compareDirectories(skillPath(skill), dir, current, candidate.contents);
      const plan = { ...candidate, id: skill.id, kind, token, dir, base: originKey(skill), current,
        previewTooLarge: diff.previewTooLarge };
      previews.set(token, plan);
      return { ...diff, token, current: version(skill.origin), latest: version(plan.origin),
        localChanges: !!skill.origin?.digest && skill.origin.digest !== current.digest };
    } catch (error) {
      await fs.rm(dir, { recursive: true, force: true });
      throw error;
    }
  }

  async function previewUpdate(id) {
    const state = await read();
    const skill = requireSkill(state, id);
    const offer = skill.localSource
      ? { localSource: skill.localSource, name: skill.name, base: originKey(skill), status: 'available' }
      : updates.offer(id);
    if (skill.locked || offer?.status !== 'available' || offer.base !== originKey(skill)
      || (skill.ignored && skill.ignored === releaseKey(offer))) throw new Error('Check for skill updates again.');
    const result = await stage(skill, 'update', (dir) => updates.loadCandidate(offer, dir));
    // A skipped comparison also has an empty file list. Only hashes establish equality.
    const plan = previews.get(result.token);
    if (plan.current.digest === plan.contents.digest) {
      skill.origin = plan.origin;
      delete skill.ignored;
      await save(state);
      await forget(id);
      return { status: 'current', latest: offer.latest };
    }
    return { ...result, status: 'available', current: offer.current, latest: offer.latest };
  }

  async function readUpdateDiff(token, file) {
    const plan = previews.get(token);
    if (!plan || plan.previewTooLarge) throw new Error(expired);
    const skill = requireSkill(await read(), plan.id);
    if (plan.base !== originKey(skill)) throw new Error(expired);
    const { diff } = await compareFile(skillPath(skill), plan.dir, plan.current, plan.contents, file);
    return diff;
  }

  async function verify(state, id, token, kind) {
    const skill = requireSkill(state, id);
    const plan = previews.get(token);
    if (!plan || plan.id !== id || plan.base !== originKey(skill) || !kind.includes(plan.kind)) throw new Error(expired);
    if (skill.locked && plan.kind === 'update') throw new Error('Unlock this skill before updating.');
    if ((await readSkillFiles(skillPath(skill))).digest !== plan.current.digest) throw new Error('The local skill changed. Open the update preview again.');
    if ((await readSkillFiles(plan.dir)).digest !== plan.contents.digest) throw new Error('The downloaded update changed. Open the preview again.');
    return { skill, plan };
  }

  // All selected downloads and all local digests are validated before the
  // first rename. A single index commit makes the whole set recoverable.
  async function apply(items) {
    if (!Array.isArray(items) || !items.length || new Set(items.map(({ id }) => id)).size !== items.length) throw new Error(expired);
    const state = await read();
    const swaps = [];
    for (const { id, token } of items) {
      const { skill, plan } = await verify(state, id, token, ['update', 'restore']);
      const history = historyPath(skill, token);
      await fs.mkdir(history, { recursive: true });
      await writeJson(path.join(history, 'version.json'), {
        savedAt: new Date().toISOString(), reason: plan.kind, origin: skill.origin, key: skill.key,
        description: skill.description, digest: plan.current.digest, next: plan.contents.digest,
      });
      swaps.push({ skill, plan, history });
    }
    const batch = randomUUID();
    const entries = items.map(({ id, token }) => ({ id, token, named: true }));
    await writeJson(journal, { token: batch, entries });
    try {
      for (const { skill, plan, history } of swaps) {
        const target = skillPath(skill);
        const previous = path.join(history, skill.name);
        await fs.rename(target, previous);
        if ((await readSkillFiles(previous)).digest !== plan.current.digest) throw new Error('The local skill changed. Open the update preview again.');
        await fs.rename(plan.dir, target);
        if ((await readSkillFiles(target)).digest !== plan.contents.digest) throw new Error('The downloaded update changed. Open the preview again.');
        Object.assign(skill, { origin: plan.origin, description: plan.metadata.description });
        delete skill.ignored;
      }
      state.lastUpdate = batch;
      await save(state);
    } catch (error) {
      await read();
      throw error;
    } finally {
      for (const { token } of items) await discard(token);
    }
    await fs.rm(journal, { force: true });
    for (const { id } of items) await forget(id);
    return publicState(state);
  }

  // Unlike an update, a Git pull modifies individual files in place. Save
  // complete skill folders outside the worktree before replacing any bytes.
  // The general-purpose sync folder may contain objects unsupported by the
  // skill reader. Those keep their Git history but have no in-app restore.
  async function withSyncHistory(skills, run) {
    const copies = [];
    try {
      for (const skill of skills) {
        const current = await readSkillFiles(skillPath(skill)).catch((error) => {
          if (error.code === 'UNSUPPORTED_SKILL_CONTENT') return null;
          throw error;
        });
        if (!current?.files.has('SKILL.md')) continue;
        const folder = historyPath(skill, randomUUID());
        const copy = path.join(folder, skill.name);
        await fs.mkdir(path.dirname(folder), { recursive: true });
        await fs.mkdir(folder, { mode: 0o700 });
        copies.push(folder);
        await fs.cp(skillPath(skill), copy, { recursive: true, force: false, errorOnExist: true });
        if ((await readSkillFiles(copy)).digest !== current.digest) throw new Error('The library changed during sync. Try again.');
        await writeJson(path.join(folder, 'version.json'), {
          savedAt: new Date().toISOString(), reason: 'sync', key: skill.key,
          origin: skill.origin, description: skill.description, digest: current.digest,
        });
      }
      return await run();
    } catch (error) {
      for (const dir of copies) await fs.rm(dir, { force: true, recursive: true }).catch(() => {});
      throw error;
    }
  }

  async function history(id) {
    const skill = requireSkill(await read(), id);
    const directory = path.join(root, 'previous', id);
    if (!(await getStat(directory))?.isDirectory()) return [];
    const entries = [];
    for (const item of await fs.readdir(directory, { withFileTypes: true })) {
      if (!item.isDirectory() || !uuid.test(item.name)) continue;
      const folder = historyPath(skill, item.name);
      const saved = await getStat(path.join(folder, skill.name));
      if (!saved?.isDirectory()) continue;
      const record = await readJson(path.join(folder, 'version.json'));
      entries.push({
        token: item.name, savedAt: record?.savedAt || saved.ctime.toISOString(), version: version(record?.origin),
        reason: record?.reason || 'update',
      });
    }
    return entries.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  }

  async function savedVersion(id, token) {
    const skill = requireSkill(await read(), id);
    const folder = historyPath(skill, token);
    const dir = path.join(folder, skill.name);
    for (const part of [path.dirname(folder), folder, dir]) {
      if (!(await getStat(part))?.isDirectory()) throw new Error('This version could not be found.');
    }
    const record = await readJson(path.join(folder, 'version.json'));
    const contents = await readSkillFiles(dir);
    if (!contents.files.has('SKILL.md') || (record?.digest && record.digest !== contents.digest)) throw new Error('The saved version has changed.');
    return { skill, dir, record, contents };
  }

  async function previewRestore(id, token) {
    const saved = await savedVersion(id, token);
    const { skill, dir, contents, record } = saved;
    const origin = record?.key === skill.key && record.origin
      ? record.origin : { folder: skill.origin?.folder, ref: skill.origin?.ref, explicit: skill.origin?.explicit };
    return stage(skill, 'restore', async (dest) => {
      await fs.rmdir(dest);
      await fs.cp(dir, dest, { recursive: true, force: false, errorOnExist: true });
      const copy = await readSkillFiles(dest);
      if (contents.digest !== copy.digest) throw new Error('The saved version has changed.');
      return { contents, origin: { ...origin, digest: origin.digest || contents.digest }, metadata: { description: record?.description ?? skill.description } };
    });
  }

  async function previewSource(id, token, entryId) {
    const state = await read();
    requireIndependent(state, id);
    const skill = requireSkill(state, id);
    const entry = sessions.select(token, entryId);
    if (!entry.source || entry.name !== skill.name) throw new Error('Select the upstream folder with the same skill name.');
    if (skill.localSource) throw new Error('Finish adopting this skill before linking a source.');
    return stage(skill, 'source', async (dir) => {
      const metadata = await entry.load(dir);
      const contents = await readSkillFiles(dir);
      return { contents, metadata, origin: metadata.origin, key: entry.key };
    });
  }

  async function attachSource(id, token) {
    const state = await read();
    requireIndependent(state, id);
    const { skill, plan } = await verify(state, id, token, ['source']);
    if (state.skills.some((entry) => entry.id !== id && entry.key === plan.key)) throw new Error('This source is already installed.');
    // A different upstream is a pending update, not the installed revision.
    // Do not claim its revision or overwrite the user's content on attachment.
    const origin = { ...plan.origin, digest: plan.contents.digest };
    if (plan.current.digest !== plan.contents.digest) {
      delete origin.revision;
      delete origin.tree;
    }
    Object.assign(skill, { key: plan.key, origin });
    delete skill.marketplace;
    delete skill.sourceHint;
    delete skill.ignored;
    delete skill.iconUrl;
    delete skill.upstreamUrl;
    await save(state);
    await forget(id);
    return publicState(state);
  }

  async function policy(id, action) {
    const state = await read();
    const skill = requireSkill(state, id);
    const offer = updates.offer(id);
    if (action === 'lock') skill.locked = true;
    else if (action === 'unlock') delete skill.locked;
    else if (action === 'ignore') {
      if (offer?.status !== 'available' || offer.base !== originKey(skill) || !releaseKey(offer)) throw new Error('Check for skill updates again.');
      skill.ignored = releaseKey(offer);
    } else if (action === 'unignore') delete skill.ignored;
    else throw new Error('Invalid update preference.');
    await save(state);
    await forget(id);
    return publicState(state);
  }

  return {
    recover, forget, withSyncHistory, rememberDownload: updates.rememberDownload,
    api: {
      checkUpdates: updates.check,
      previewUpdate: (id) => serialize(() => previewUpdate(id)),
      readUpdateDiff: (token, file) => serialize(() => readUpdateDiff(token, file)),
      applyUpdate: (id, token) => serialize(() => apply([{ id, token }])),
      applyUpdates: (items) => serialize(() => apply(items)),
      discardUpdate: (token) => serialize(() => discard(token)),
      setUpdatePolicy: (id, action) => serialize(() => policy(id, action)),
      versions: (id) => serialize(() => history(id)),
      previewRestore: (id, token) => serialize(() => previewRestore(id, token)),
      versionChanges: (id, token) => serialize(async () => {
        const { dir, skill, contents, record } = await savedVersion(id, token);
        const all = await history(id);
        const newer = all[all.findIndex((entry) => entry.token === token) - 1];
        const after = newer ? path.join(historyPath(skill, newer.token), skill.name) : skillPath(skill);
        const current = await readSkillFiles(after);
        return { ...await compareDirectories(dir, after, contents, current), modified: !!record?.next && current.digest !== record.next };
      }),
      sourceHints: (id) => serialize(async () => {
        const skill = requireSkill(await read(), id);
        const records = await sourceRecords(context);
        return skill.sourceHint ? [skill.sourceHint] : records.hints(skill.name);
      }),
      previewSource: (id, token, entryId) => serialize(() => previewSource(id, token, entryId)),
      attachSource: (id, token) => serialize(() => attachSource(id, token)),
    },
  };
}

module.exports = { createVersions };
