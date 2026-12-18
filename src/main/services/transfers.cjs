const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readJson, writeJson } = require('./json-store.cjs');
const { scanLocal, verifyOriginal, verifyBroken } = require('./organizer.cjs');
const { createImportSessions } = require('./import-sessions.cjs');
const { fingerprint, getStat, updateMembers, setPreset, resolveRoots, sharesRoot, physicalRoot } = require('./deployment.cjs');
const { readSkillFiles } = require('./skill-updates.cjs');
const { deploymentRoot } = require('./agents.cjs');

const stale = 'The skill files changed. Scan again before importing.';
const recoveryError = 'Couldn’t recover an interrupted skill transfer.';

function createTransfers({ root, context, request, trashItem, skillPath, read, save, publicState,
  serialize, deployments, changeLink, ownsLink, requireTag, requireSkill }) {
  const sessions = createImportSessions({ root, context, request });
  const journal = path.join(root, '.pending-transfer.json');
  const displaced = (file, token) => path.join(path.dirname(file), '.skills-father-' + token, path.basename(file));
  const stagePath = (token) => path.join(root, '.transfer-' + token);

  // A newly installed directory is removed during rollback only if its inode
  // still belongs to this batch. Never delete a path supplied by the renderer.
  async function recover(state) {
    const record = await readJson(journal);
    if (!record) return;
    const { token, originals, added, operations } = record;
    if (!/^[a-f\d-]{36}$/.test(token) || ![originals, added, operations].every(Array.isArray)) throw new Error(recoveryError);
    const committed = state.lastTransfer === token || record.committed;
    if (committed) {
      if (!record.committed) await writeJson(journal, { ...record, committed: true });
    } else {
      for (const operation of [...operations].reverse()) {
        const stat = await getStat(operation.file);
        if (operation.create && await ownsLink(operation.file, operation.target, stat)) {
          await changeLink({ ...operation, create: false });
        } else if (!operation.create && !stat) {
          await changeLink({ ...operation, create: true });
        }
      }
    }
    const parents = new Set();
    for (const { original, dev, ino, isLink } of originals) {
      const backup = displaced(original, token);
      const stat = await getStat(backup);
      parents.add(path.dirname(backup));
      if (!stat) continue;
      if (stat.dev !== dev || stat.ino !== ino || stat.isSymbolicLink() !== isLink) throw new Error(recoveryError);
      if (committed) {
        try {
          if (isLink) await fs.unlink(backup);
          else await trashItem(backup);
        } catch {
          if (await getStat(backup)) return;
        }
      } else {
        if (await getStat(original)) throw new Error(recoveryError);
        await fs.rename(backup, original);
      }
    }
    for (const parent of parents) await fs.rmdir(parent).catch((e) => { if (e.code !== 'ENOENT') throw e; });
    if (!committed) {
      for (const { name, dev, ino } of added) {
        const dest = skillPath({ name });
        const current = await getStat(dest);
        if (!current) continue;
        if (dev !== current.dev || ino !== current.ino) throw new Error(recoveryError);
        await fs.rename(dest, path.join(stagePath(token), name));
      }
    }
    await fs.rm(stagePath(token), { recursive: true, force: true });
    await fs.rm(journal, { force: true });
  }

  async function prepare(input, detected) {
    const { token, ids, tag, enable = false } = input || {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 250 || typeof enable !== 'boolean') throw new Error('Select between 1 and 250 skills.');
    const entries = ids.map((id) => sessions.select(token, id));
    if (new Set(entries.map(({ name }) => name)).size !== entries.length) throw new Error('Choose only one version of each skill.');
    const before = await read();
    requireTag(before, tag);
    const next = structuredClone(before);
    const originals = entries.flatMap((entry) => entry.originals || []);
    const owners = new Set(originals.map(({ agent }) => agent));
    const affected = new Set(owners);
    const additions = [];
    const selected = [];
    const staged = new Set();
    const replacing = new Set();
    const roots = owners.size && await resolveRoots(context, path.join(root, 'skills'));
    for (const agent of owners) {
      if (!detected.includes(agent) || sharesRoot(roots, agent, await physicalRoot(deploymentRoot(agent, context)))) throw new Error(stale);
    }
    for (const original of originals) {
      if (!trashItem && !original.isLink) throw new Error('Couldn’t move this skill to the system trash.');
      await verifyOriginal(original, context, root);
      replacing.add(original.original);
    }
    for (const item of entries) {
      const { name, description, hint, key, id } = item;
      let skill = next.skills.find((s) => s.name === name);
      if (skill) {
        if (!item.originals?.length || item.inLibrary !== 'same' || item.libraryId !== skill.id ||
          (await readSkillFiles(skillPath(skill))).digest !== item.digest) {
          throw new Error('A skill with this name is already in the library. Choose another source.');
        }
        delete skill.localSource;
        skill.tags = [tag];
      } else {
        if (key && next.skills.some((s) => s.key === key)) throw new Error('This source is already installed.');
        if (await getStat(skillPath(item))) throw new Error('A file already exists at the skill destination.');
        skill = { name, description, id, key: key || 'local:' + id, tags: [tag], ...(hint && { sourceHint: hint }) };
        next.skills.push(skill);
        additions.push({ item, skill });
        staged.add(id);
      }
      selected.push(skill);
    }
    updateMembers(before, next, selected, affected);
    if (enable) for (const agent of owners) setPreset(next, agent, tag, true);
    const plan = await deployments.plan(before, next, affected, {
      staged, replacing, detected, focus: new Set(selected.map(({ id }) => id)),
    });
    const sources = entries.flatMap((item) => (item.placements || []).map(({ owner, readers, file, link, replace }) => ({
      skill: item.name, agent: owner, readers, path: file, link, replace, active: !!(replace && next.presets[owner]?.[tag]),
    })));
    const stamp = fingerprint([token, ids, tag, enable, plan.impact.stamp, sources, originals]);
    return { before, next, plan, additions, originals, impact: { ...plan.impact, sources, stamp } };
  }

  async function apply(input, detected, stamp) {
    const { before, next, plan, additions, originals, impact } = await prepare(input, detected);
    if (impact.stamp !== stamp) throw new Error('The deployment changed. Review the impact again.');
    if (plan.conflict) throw new Error(plan.conflict);
    if (await getStat(journal)) throw new Error('The previous transfer still has original files waiting to be moved to the trash.');
    const token = randomUUID();
    const stage = stagePath(token);
    await fs.mkdir(stage, { recursive: true });
    let journaled = false;
    try {
      const added = [];
      for (const { item, skill } of additions) {
        const dir = path.join(stage, skill.name);
        await fs.mkdir(dir);
        const metadata = await item.load(dir);
        const { digest } = await readSkillFiles(dir);
        if (metadata.name !== skill.name || (item.digest && digest !== item.digest)) throw new Error(stale);
        skill.origin = { ...metadata.origin, digest };
        const { dev, ino } = await fs.lstat(dir);
        added.push({ name: skill.name, dev, ino });
      }
      for (const original of originals) await verifyOriginal(original, context, root);
      await fs.mkdir(path.join(root, 'skills'), { recursive: true });
      const parents = new Set(originals.map(({ original }) => path.dirname(displaced(original, token))));
      await writeJson(journal, { token, added, originals, operations: plan.operations });
      journaled = true;
      for (const dir of parents) await fs.mkdir(dir);
      for (const { original, dev, ino } of originals) {
        const stat = await getStat(original);
        if (stat?.dev !== dev || stat.ino !== ino) throw new Error(stale);
        await fs.rename(original, displaced(original, token));
      }
      for (const { name } of added) {
        const destination = skillPath({ name });
        if (await getStat(destination)) throw new Error('A file already exists at the skill destination.');
        await fs.rename(path.join(stage, name), destination);
      }
      for (const operation of plan.operations) await changeLink(operation);
      next.lastTransfer = token;
      await save(next);
    } catch (error) {
      if (journaled) await recover(before);
      else await fs.rm(stage, { recursive: true, force: true });
      throw error;
    }
    await sessions.close(input.token);
    await recover(next).catch(() => {});
    return publicState(next);
  }

  return {
    recover, sessions,
    api: {
      scanLocal: async (detected) => {
        const managed = await serialize(read);
        const { entries, issues } = await scanLocal({ detected, context, libraryRoot: root, managed });
        return sessions.open('organize', entries, { detected, issues });
      },
      inspectRepository: sessions.github,
      inspectLocal: sessions.local,
      previewImport: (input, detected) => serialize(async () => (await prepare(input, detected)).impact),
      applyImport: (input, detected, stamp) => serialize(() => apply(input, detected, stamp)),
      closeImport: sessions.close,
      closeImports: sessions.clear,
      readImport: (token, id) => sessions.select(token, id).read(),
      compareImports: (token, first, other) => serialize(async () => {
        const existing = !other && requireSkill(await read(), sessions.select(token, first).libraryId);
        return sessions.compare(token, first, other, existing && skillPath(existing));
      }),
      cleanBroken: (token, id, confirm) => serialize(async () => {
        const issue = sessions.session(token).issues.find((item) => item.id === id);
        if (!issue || !trashItem) throw new Error(stale);
        const state = await read();
        await verifyBroken(issue, context, state);
        if (!await confirm(issue.file)) return false;
        await verifyBroken(issue, context, state);
        await trashItem(issue.file);
        return true;
      }),
    },
  };
}

module.exports = { createTransfers };
