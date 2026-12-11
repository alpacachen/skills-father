const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { copyLocalSkill, downloadSkill, localSkillLocation, normalizeSkillHubIcon, normalizeUpstreamUrl, readLocalSkill, skillPresentation, sourceKey } = require('./skill-package.cjs');
const { localSkillRoot, localSkillTrashTarget, machineContext, scanSkills } = require('./inventory.cjs');
const { allowsFlatSkills, deploymentRoot, diskRoots, sharedSkillRoots } = require('./agents.cjs');
const { encodeSnapshot, decodeSnapshot } = require('./snapshot.cjs');
const { readJson, writeJson } = require('./integrations.cjs');
const { createUpstreamLookup, readSkillFiles, compareSkillFiles } = require('./skill-updates.cjs');

const presetTags = [
  ['development', '开发'], ['review', '代码审查'], ['design', '设计'],
  ['writing', '文档写作'], ['research', '研究与数据'], ['automation', '自动化'],
];

function sameName(a, b) {
  return a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();
}

function includesPath(root, file) {
  const relative = path.relative(root, file);
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..';
}

function keepPrimaryLabels(state) {
  // Older libraries stored several labels. Their saved preset assignments remain independent.
  for (const skill of state.skills) {
    if (skill.tags.length > 1) skill.tags = skill.tags.slice(0, 1);
  }
  return state;
}

async function getStat(file) {
  try { return await fs.lstat(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function physicalRoot(file) {
  try { return await fs.realpath(file); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(file);
    return parent === file ? file : path.join(await physicalRoot(parent), path.basename(file));
  }
}

/**
 * @param {string} root
 * @param {{
 *   context?: ReturnType<typeof machineContext>,
 *   fetchSkill?: typeof downloadSkill,
 *   makeLookup?: typeof createUpstreamLookup,
 *   trashItem?: (file: string) => Promise<void>
 * }} [options]
 */
function createLibrary(root, { context = machineContext(), fetchSkill = downloadSkill, makeLookup = createUpstreamLookup, trashItem } = {}) {
  const index = path.join(root, 'library.json');
  const canonicalRoot = path.join(root, 'skills');
  const journal = path.join(root, '.pending-skill-update.json');
  const removalJournal = path.join(root, '.pending-skill-removal.json');
  const adoptionJournal = path.join(root, '.pending-skill-adoption.json');
  const previewRoot = path.join(root, '.skill-update-preview');
  const linkType = context.platform === 'win32' ? 'junction' : 'dir';
  let queue = Promise.resolve();
  let checking;
  let offers = new Map();
  let preview = null;

  /**
   * @template T
   * @param {() => T | Promise<T>} task
   * @returns {Promise<T>}
   */
  const serialize = (task) => {
    const result = queue.then(task);
    queue = result.then(() => {}, () => {});
    return result;
  };

  async function read() {
    let state;
    try {
      state = keepPrimaryLabels(JSON.parse(await fs.readFile(index, 'utf8')));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      state = { tags: presetTags.map(([id, name]) => ({ id, name })), skills: [], presets: {}, links: {} };
    }
    await recoverUpdate(state);
    await recoverRemoval(state);
    await recoverAdoption(state);
    return state;
  }

  const skillPath = (skill) => path.join(canonicalRoot, skill.id, skill.name);
  const originKey = (skill) => JSON.stringify(skill.origin || null);

  function historyPath(skill, token) {
    return path.join(root, 'previous', skill.id, token);
  }

  async function recoverUpdate(state) {
    const pending = await readJson(journal);
    if (!pending) return;
    const skill = state.skills.find(({ id }) => id === pending.id);
    if (!skill || !/^[a-f0-9-]{36}$/.test(pending.token)) throw new Error('无法恢复中断的技能更新。');
    const history = historyPath(skill, pending.token);
    const previous = path.join(history, skill.name);
    if (originKey(skill) !== pending.origin && await getStat(previous)) {
      const target = skillPath(skill);
      if (await getStat(target)) await fs.rename(target, path.join(history, '.interrupted'));
      await fs.rename(previous, target);
    }
    await fs.rm(journal, { force: true });
  }

  async function save(state) {
    await fs.mkdir(root, { recursive: true });
    const temporary = path.join(root, `.library-${randomUUID()}.json`);
    try {
      await fs.writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx' });
      await fs.rename(temporary, index);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }

  /** @returns {import('../../shared/types').Library} */
  function publicState(state) {
    const skills = state.skills.map(({ iconUrl, ...skill }) => ({
      ...skill, ...skillPresentation(skill.key, skill.upstreamUrl, iconUrl),
    }));
    return { tags: state.tags, skills, presets: state.presets,
      deployed: Object.fromEntries(Object.entries(state.links).map(([id, entries]) => [id, Object.keys(entries)])) };
  }

  function requireTag(state, id) {
    if (!state.tags.some((tag) => tag.id === id)) {
      throw new Error('请选择一个有效标签。');
    }
  }

  function requireSkill(state, id) {
    const skill = state.skills.find((entry) => entry.id === id);
    if (!skill) throw new Error('找不到该 Skill。');
    return skill;
  }

  function validateTagName(state, value, omit) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > 32) throw new Error('请输入 1 到 32 个字符的标签名。');
    if (state.tags.some((tag) => tag.id !== omit && sameName(tag.name, name))) throw new Error('已有同名标签。');
    return name;
  }

  async function ownsLink(file, target, stat) {
    if (!stat?.isSymbolicLink()) return false;
    const destination = path.resolve(path.dirname(file), await fs.readlink(file));
    const comparePath = context.platform === 'win32'
      ? (value) => path.toNamespacedPath(value).toLowerCase()
      : (value) => value;
    if (comparePath(destination) === comparePath(target)) return true;
    const [resolved, expected] = await Promise.all([fs.realpath(destination), fs.realpath(target)]).catch(() => []);
    return !!resolved && comparePath(resolved) === comparePath(expected);
  }

  async function trashRemovedSkill(skill) {
    const target = skillPath(skill);
    if (await getStat(target)) {
      try {
        await trashItem(target);
      } catch { /* Check the path in case the system moved the file before reporting an error. */ }
      if (await getStat(target)) throw new Error('无法将该技能移到系统废纸篓。');
    }
    await fs.rmdir(path.dirname(target)).catch((error) => {
      if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) console.warn('清理空技能目录失败', error);
    });
  }

  async function recoverRemoval(state) {
    const pending = await readJson(removalJournal);
    if (!pending) return;
    if (!/^[a-f\d-]{36}$/i.test(pending.id) || !/^[a-z\d]+(?:-[a-z\d]+)*$/.test(pending.name)
      || !Array.isArray(pending.agents)) throw new Error('无法恢复中断的技能删除。');
    const skill = state.skills.find(({ id }) => id === pending.id);
    if (skill) {
      for (const agent of pending.agents) {
        const file = state.links[agent]?.[skill.id];
        if (file && !(await getStat(file))) {
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.symlink(skillPath(skill), file, linkType).catch((error) => {
            if (error.code !== 'EEXIST') throw error;
          });
        }
      }
    } else {
      await trashRemovedSkill(pending);
    }
    await fs.rm(removalJournal, { force: true });
  }

  async function changeLink({ file, target, create }) {
    if (create) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.symlink(target, file, linkType);
    } else {
      const stat = await getStat(file);
      if (!stat) return false;
      if (!(await ownsLink(file, target, stat))) throw new Error(`链接已被替换：${file}`);
      await fs.unlink(file);
    }
    return true;
  }

  async function recoverAdoption(state) {
    const pending = await readJson(adoptionJournal);
    if (!pending) return;
    const { id, name, token, original, operations, isLink, isNew } = pending;
    if (!/^[a-f\d-]{36}$/i.test(id) || !/^[a-f\d-]{36}$/i.test(token) || !/^[a-z\d]+(?:-[a-z\d]+)*$/.test(name)
        || !path.isAbsolute(original) || !Array.isArray(operations)) throw new Error('无法恢复中断的技能接管。');
    const displaced = adoptionBackup(original, token);
    const installed = state.skills.find((skill) => skill.id === id && !skill.localSource);
    if (installed || pending.committed) {
      if (!pending.committed) await writeJson(adoptionJournal, { ...pending, committed: true });
      if (await getStat(displaced)) {
        try {
          if (isLink) await fs.unlink(displaced);
          else await trashItem(displaced);
        } catch (error) {
          if (await getStat(displaced)) {
            console.warn('无法清理接管后保留的原文件', error);
            return;
          }
        }
      }
    } else {
      for (const operation of [...operations].reverse()) {
        const stat = await getStat(operation.file);
        if (operation.create && await ownsLink(operation.file, operation.target, stat)) {
          await changeLink({ ...operation, create: false });
        } else if (!operation.create && !stat) {
          await changeLink({ ...operation, create: true });
        }
      }
      if (await getStat(displaced)) {
        if (await getStat(original)) throw new Error('无法恢复中断的技能接管。');
        await fs.rename(displaced, original);
      }
      if (isNew) await fs.rm(path.dirname(skillPath({ id, name })), { recursive: true, force: true });
    }
    await fs.rmdir(path.dirname(displaced)).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await fs.rm(adoptionJournal, { force: true });
  }

  function adoptionBackup(original, token) {
    return path.join(path.dirname(original), `.skills-father-${token}`, path.basename(original));
  }

  async function appliedSkills(agentId) {
    const state = await read();
    const links = state.links[agentId] || {};
    const presets = state.presets[agentId] || {};
    const destination = deploymentRoot(agentId, context);
    const verified = await Promise.all(state.skills.map(async (skill) => {
      const tags = state.tags.filter(({ id }) => presets[id]?.includes(skill.id));
      if (!tags.length) return null;
      const link = links[skill.id];
      const target = skillPath(skill);
      let file;
      let original;
      if (link && await ownsLink(link, target, await getStat(link)).catch(() => false)) {
        const deployed = path.join(link, 'SKILL.md');
        if ((await fs.stat(deployed).catch(() => null))?.isFile()) file = deployed;
      }
      if (!file && skill.localSource && destination) {
        const candidate = path.join(destination, skill.name);
        original = await originalPlacement(agentId, candidate, await getStat(candidate), skill.localSource);
        file = original;
      }
      if (!file) return null;
      const { id, name, description } = skill;
      return {
        id, name, description, path: file, canonicalPath: original || path.join(target, 'SKILL.md'), presets: tags,
        ...(original && { original: true }),
        ...skillPresentation(skill.key, skill.upstreamUrl, skill.iconUrl),
      };
    }));
    return verified.filter(Boolean);
  }

  async function sync(before, next, agents = new Set(Object.keys({ ...before.links, ...next.presets })), adoption) {
    const operations = [];
    next.links = { ...before.links };
    for (const agent of agents) {
      const destination = deploymentRoot(agent, context);
      if (!destination) throw new Error('暂不支持向此 Agent 部署预设。');
      const previous = before.links[agent] || {};
      const desired = new Set(Object.values(next.presets[agent] || {}).flat());
      if (desired.size) {
        const [actual, ...shared] = await Promise.all([destination, ...sharedSkillRoots(context)].map((root) => physicalRoot(path.resolve(root))));
        if (shared.some((root) => {
          const relative = path.relative(root, actual);
          return !relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
        })) throw new Error('此 Agent 的技能目录指向共享目录，无法独立应用预设。');
      }
      const updated = {};
      for (const skill of next.skills) {
        const target = path.join(canonicalRoot, skill.id, skill.name);
        const prior = previous[skill.id];
        const file = prior || path.join(destination, skill.name);
        if (!prior && !desired.has(skill.id)) continue;
        let stat = await getStat(file);
        if (adoption && stat) {
          const physical = path.join(await physicalRoot(path.dirname(file)), path.basename(file));
          if (!path.relative(adoption.original, physical)) stat = null;
        }
        if (!prior && desired.has(skill.id) && skill.localSource && await originalPlacement(agent, file, stat, skill.localSource)) continue;
        if (stat && (!prior || !(await ownsLink(file, target, stat)))) {
          if (desired.has(skill.id)) throw new Error(`路径已有其他文件，无法应用预设：${file}`);
          continue;
        }
        if (desired.has(skill.id)) {
          if (!(await fs.stat(target).catch(() => null))?.isDirectory()) throw new Error(`技能库里缺少 ${skill.name} 的文件。`);
          if (!stat) operations.push({ file, target, create: true });
          updated[skill.id] = file;
        } else if (stat) {
          operations.push({ file, target, create: false });
        }
      }
      next.links[agent] = updated;
    }

    const displaced = adoption && adoptionBackup(adoption.original, adoption.token);
    if (adoption) {
      if (await getStat(adoptionJournal)) throw new Error('上一次技能接管的原文件尚未移到废纸篓。');
      await writeJson(adoptionJournal, { ...adoption, operations });
    }
    const applied = [];
    try {
      if (adoption) {
        await fs.mkdir(path.dirname(displaced));
        await verifyOriginal(adoption, adoption.original);
        await fs.rename(adoption.original, displaced);
      }
      for (const operation of operations) {
        if (await changeLink(operation)) applied.push(operation);
      }
      await save(next);
    } catch (error) {
      if (adoption) {
        await recoverAdoption(before);
      } else {
        for (const operation of applied.reverse()) {
          await changeLink({ ...operation, create: !operation.create }).catch((rollback) => console.error('回退预设链接失败', rollback));
        }
      }
      throw error;
    }
    if (adoption) await recoverAdoption(next).catch((error) => console.warn('清理接管记录失败', error));
  }

  async function originalPlacement(agent, destination, stat, source) {
    if (!stat && !(await localSkillRoot(agent, source.file, context))) return false;
    const original = await localSkillLocation(source.file, source.allowFlat).catch(() => null);
    if (!original) return false;
    if (stat) {
      const existing = await localSkillLocation(destination, source.allowFlat).catch(() => null);
      if (!existing || path.relative(original.root, existing.root) !== '' || original.entry !== existing.entry) return false;
    }
    return path.join(original.root, original.entry);
  }

  async function loadLocal(source, directory) {
    const original = await localSkillLocation(source.file, source.allowFlat).catch(() => null);
    if (!original) throw new Error('找不到本机技能的原始文件。');
    if (includesPath(await physicalRoot(root), original.root)) throw new Error('原始路径已指向技能库里的副本。');
    return copyLocalSkill(source.file, source.allowFlat, directory);
  }

  async function verifyOriginal(expected, file) {
    const stat = await getStat(file);
    if (!stat || stat.dev !== expected.dev || stat.ino !== expected.ino || stat.isSymbolicLink() !== expected.isLink) {
      throw new Error('技能文件已变化，请重新打开详情。');
    }
  }

  async function adoptionSource(agent, file, selected, installedAgents) {
    const destination = deploymentRoot(agent, context);
    if (!destination) throw new Error('暂不支持向此 Agent 部署预设。');
    const current = await localSkillTrashTarget(agent, file, root, context).catch(() => null);
    if (!current || !selected || current.target !== selected.target) throw new Error('技能文件已变化，请重新打开详情。');
    const parent = await physicalRoot(path.dirname(current.target));
    const original = path.join(parent, path.basename(current.target));
    await verifyOriginal(selected, original);
    const shared = await Promise.all([...new Set([
      ...sharedSkillRoots(context), ...installedAgents.filter((id) => id !== agent).flatMap((id) => diskRoots(id, context)),
    ])].map((dir) => physicalRoot(path.resolve(dir))));
    const targetRoot = await physicalRoot(path.resolve(destination));
    if (shared.some((dir) => includesPath(dir, original) || includesPath(original, dir)
        || includesPath(dir, targetRoot) || includesPath(targetRoot, dir))) {
      throw new Error('此 Skill 位于多个 Agent 共用的目录，无法单独接管。');
    }
    if (!current.isLink && !trashItem) throw new Error('无法将该技能移到系统废纸篓。');
    const source = await localSkillLocation(file, allowsFlatSkills(agent));
    const manifest = path.join(source.root, source.entry);
    if (source.bundle && !path.relative(original, manifest)) {
      throw new Error('此 Skill 没有独立的目录，无法接管。');
    }
    const { skills } = await scanSkills(agent, context);
    const otherInstallations = await Promise.all(skills.map(async (skill) => {
      const resolved = await fs.realpath(skill.path).catch(() => null);
      if (!resolved || path.relative(manifest, resolved)) return false;
      const folder = source.bundle ? path.dirname(skill.path) : skill.path;
      const parent = await physicalRoot(path.dirname(folder));
      return !!path.relative(original, path.join(parent, path.basename(folder)));
    }));
    if (otherInstallations.some(Boolean)) throw new Error('此 Agent 通过多个路径加载同一份 Skill，无法单独接管。');
    return { agent, original, dev: current.dev, ino: current.ino, isLink: current.isLink, token: randomUUID() };
  }

  async function storeSkill(source, tag, load, adoption) {
    const before = await read();
    requireTag(before, tag);
    if (before.skills.some((skill) => skill.key === source.key)) return publicState(before);
    await fs.mkdir(canonicalRoot, { recursive: true });
    const stage = await fs.mkdtemp(path.join(root, '.install-'));
    const id = randomUUID();
    const destination = path.join(canonicalRoot, id);
    let moved = false;
    try {
      const unpacked = path.join(stage, '_package');
      await fs.mkdir(unpacked);
      const metadata = await load(unpacked);
      if (before.skills.some((skill) => sameName(skill.name, metadata.name))) throw new Error('库里已有同名 Skill，请选择其他来源。');
      if (metadata.origin) metadata.origin.digest = (await readSkillFiles(unpacked)).digest;
      await fs.rename(unpacked, path.join(stage, metadata.name));
      await fs.rename(stage, destination);
      moved = true;
      const next = structuredClone(before);
      const skill = { id, ...source, ...metadata, tags: [tag] };
      next.skills.push(skill);
      await syncMembership(before, next, skill, adoption && { ...adoption, id, name: skill.name, isNew: true });
      return publicState(next);
    } catch (error) {
      const pending = adoption && await readJson(adoptionJournal);
      if (moved && pending?.id !== id) await fs.rm(destination, { recursive: true, force: true });
      throw error;
    } finally {
      await fs.rm(stage, { recursive: true, force: true });
    }
  }

  async function syncMembership(before, next, skill, adoption) {
    const agents = new Set();
    if (adoption) agents.add(adoption.agent);
    for (const [agent, groups] of Object.entries(next.presets)) {
      for (const [tag, members] of Object.entries(groups)) {
        const included = members.includes(skill.id);
        const wanted = tag === skill.tags[0];
        if (included === wanted) continue;
        groups[tag] = wanted ? [...members, skill.id] : members.filter((id) => id !== skill.id);
        // A preset restored on an unavailable agent remains pending.
        if (Object.hasOwn(before.links, agent)) agents.add(agent);
      }
    }
    await sync(before, next, agents, adoption);
  }

  async function loadCandidate(offer, directory) {
    const metadata = offer.localSource ? await loadLocal(offer.localSource, directory) : await fetchSkill(offer.source, directory);
    if (metadata.name !== offer.name) throw new Error(offer.localSource
      ? '原始技能名称已变化，无法同步现有技能。'
      : '上游技能名称已变化，无法更新现有安装。');
    const contents = await readSkillFiles(directory);
    return { metadata, contents, origin: { ...offer.origin, digest: contents.digest } };
  }

  async function checkUpdates() {
    const skills = (await serialize(read)).skills.filter(({ key }) => !key.startsWith('local:'));
    const lookup = makeLookup();
    const results = new Map();
    const baselines = [];
    const skillHubSources = new Map();
    for (let offset = 0; offset < skills.length; offset += 3) {
      await Promise.all(skills.slice(offset, offset + 3).map(async (skill) => {
        try {
          const offer = { ...await lookup(skill), id: skill.id, name: skill.name, base: originKey(skill) };
          if (offer.source?.provider === 'skillhub') skillHubSources.set(skill.id, offer.source);
          if (offer.status === 'compare') {
            // Only old installs without a verifiable revision need to download for a comparison.
            const previous = offers.get(skill.id);
            if (previous?.status === 'available' && previous.base === offer.base
              && JSON.stringify(previous.origin) === JSON.stringify(offer.origin)) {
              offer.status = 'available';
            } else {
              const temp = await fs.mkdtemp(path.join(root, '.compare-'));
              try {
                const candidate = await loadCandidate(offer, temp);
                const current = await readSkillFiles(skillPath(skill));
                if (candidate.contents.digest === current.digest) {
                  baselines.push({ ...offer, origin: candidate.origin });
                  offer.status = 'current';
                  offer.current = offer.latest;
                } else offer.status = 'available';
              } finally {
                await fs.rm(temp, { recursive: true, force: true });
              }
            }
          }
          results.set(skill.id, offer);
        } catch (error) {
          results.set(skill.id, { id: skill.id, status: 'unavailable', error: error.message });
        }
      }));
    }
    await serialize(async () => {
      const state = await read();
      let changed = false;
      for (const baseline of baselines) {
        const skill = state.skills.find(({ id }) => id === baseline.id);
        if (!skill || originKey(skill) !== baseline.base) continue;
        const current = await readSkillFiles(skillPath(skill)).catch(() => null);
        if (!current || current.digest !== baseline.origin.digest) {
          results.delete(skill.id);
          continue;
        }
        skill.origin = baseline.origin;
        changed = true;
      }
      const installedIds = new Set(state.skills.map(({ id }) => id));
      for (const id of results.keys()) if (!installedIds.has(id)) results.delete(id);
      for (const skill of state.skills) {
        const source = skillHubSources.get(skill.id);
        const iconUrl = normalizeSkillHubIcon(source?.iconUrl);
        const upstreamUrl = normalizeUpstreamUrl(source?.upstreamUrl);
        if (source && sourceKey(source) === skill.key && (
          (iconUrl && skill.iconUrl !== iconUrl) || (upstreamUrl && skill.upstreamUrl !== upstreamUrl)
        )) {
          if (iconUrl) skill.iconUrl = iconUrl;
          if (upstreamUrl) skill.upstreamUrl = upstreamUrl;
          changed = true;
        }
        const result = results.get(skill.id);
        if (result?.status === 'available' && result.base !== originKey(skill)) {
          results.delete(skill.id);
        } else if (result && source) {
          result.presentation = skillPresentation(skill.key, skill.upstreamUrl, skill.iconUrl);
        }
      }
      if (changed) await save(state);
      offers = results;
    });
    return skills.flatMap(({ id }) => {
      const result = results.get(id);
      if (!result) return [];
      const { status, current, latest, error, presentation } = result;
      return [{ id, status, current, latest, error, presentation }];
    });
  }

  async function discardPreview() {
    preview = null;
    await fs.rm(previewRoot, { recursive: true, force: true });
  }

  return {
    list: () => serialize(async () => publicState(await read())),
    appliedSkills: (agentId) => serialize(() => appliedSkills(agentId)),
    skillLocation: (id) => serialize(async () => skillPath(requireSkill(await read(), id))),
    readSkill: (id) => serialize(async () => readLocalSkill(skillPath(requireSkill(await read(), id)))),
    removeSkill: (id) => serialize(async () => {
      const before = await read();
      const skill = requireSkill(before, id);
      const target = skillPath(skill);
      const next = structuredClone(before);
      next.skills = next.skills.filter((entry) => entry.id !== id);
      for (const groups of Object.values(next.presets)) {
        for (const [tag, members] of Object.entries(groups)) groups[tag] = members.filter((entry) => entry !== id);
      }

      const agents = [];
      for (const [agent, entries] of Object.entries(next.links)) {
        const file = entries[id];
        if (!file) continue;
        if (await ownsLink(file, target, await getStat(file))) agents.push(agent);
        delete entries[id];
      }
      await writeJson(removalJournal, { id, name: skill.name, agents });
      let saved = false;
      try {
        for (const agent of agents) {
          const file = before.links[agent][id];
          if (await ownsLink(file, target, await getStat(file))) await fs.unlink(file);
        }
        await save(next);
        saved = true;
        await trashRemovedSkill(skill);
      } catch (error) {
        if (saved) await save(before);
        await recoverRemoval(before);
        throw error;
      }
      await fs.rm(removalJournal, { force: true }).catch((error) => console.warn('清理技能删除记录失败', error));
      offers.delete(id);
      if (preview?.id === id) await discardPreview().catch((error) => console.warn('清理技能更新预览失败', error));
      return publicState(next);
    }),
    checkUpdates: () => {
      if (!checking) checking = checkUpdates().finally(() => { checking = null; });
      return checking;
    },
    previewUpdate: (id) => serialize(async () => {
      const state = await read();
      const skill = state.skills.find((entry) => entry.id === id);
      const offer = skill?.localSource
        ? { localSource: skill.localSource, name: skill.name, base: originKey(skill), status: 'available' }
        : offers.get(id);
      if (!skill || offer?.status !== 'available' || offer.base !== originKey(skill)) {
        throw new Error('请重新检查技能更新。');
      }
      await discardPreview();
      await fs.mkdir(previewRoot);
      try {
        const candidate = await loadCandidate(offer, previewRoot);
        const current = await readSkillFiles(skillPath(skill));
        const changes = compareSkillFiles(current.files, candidate.contents.files);
        if (!changes.length) {
          skill.origin = candidate.origin;
          await save(state);
          offers.delete(id);
          await discardPreview();
          return { status: /** @type {const} */ ('current'), latest: offer.latest };
        }
        const token = randomUUID();
        preview = { id, token, base: offer.base, oldDigest: current.digest, origin: candidate.origin, description: candidate.metadata.description };
        return { status: /** @type {const} */ ('available'), token, current: offer.current, latest: offer.latest, changes,
          localChanges: !!skill.origin?.digest && skill.origin.digest !== current.digest };
      } catch (error) {
        await discardPreview();
        throw error;
      }
    }),
    discardUpdate: (token) => serialize(async () => {
      if (preview?.token === token) await discardPreview();
    }),
    applyUpdate: (id, token) => serialize(async () => {
      const state = await read();
      const skill = state.skills.find((entry) => entry.id === id);
      const plan = preview;
      if (!skill || !plan || plan.id !== id || plan.token !== token || plan.base !== originKey(skill)) {
        throw new Error('请重新查看技能更新。');
      }
      const target = skillPath(skill);
      if ((await readSkillFiles(target)).digest !== plan.oldDigest) throw new Error('本机技能已变化，请重新查看更新。');
      if ((await readSkillFiles(previewRoot)).digest !== plan.origin.digest) throw new Error('下载的更新已变化，请重新查看更新。');
      const history = historyPath(skill, token);
      await fs.mkdir(history, { recursive: true });
      const next = { ...skill, origin: plan.origin, description: plan.description };
      await writeJson(journal, { id, token, origin: originKey(next) });
      try {
        await fs.rename(target, path.join(history, skill.name));
        await fs.rename(previewRoot, target);
        Object.assign(skill, next);
        await save(state);
      } catch (error) {
        await read();
        throw error;
      } finally {
        await discardPreview();
      }
      await fs.rm(journal, { force: true });
      offers.delete(id);
      return publicState(state);
    }),
    snapshot: () => serialize(async () => {
      const { tags, skills, presets } = await read();
      return encodeSnapshot({ tags, skills, presets }, canonicalRoot);
    }),
    restore: (buffer, installedAgents) => serialize(async () => {
      const before = await read();
      if (before.skills.length) throw new Error('当前技能库已有 Skills，恢复会覆盖现有内容。请在空技能库恢复。');
      const { state, files } = await decodeSnapshot(buffer);
      const next = keepPrimaryLabels({ ...state, links: {} });
      const localTags = await getStat(index) ? before.tags : [];
      for (const tag of localTags) {
        if (!next.tags.some((entry) => sameName(entry.name, tag.name))) {
          next.tags.push({ ...tag, id: next.tags.some((entry) => entry.id === tag.id) ? randomUUID() : tag.id });
        }
      }
      await fs.mkdir(root, { recursive: true });
      const staging = await fs.mkdtemp(path.join(root, '.restore-'));
      let moved = false;
      try {
        const names = new Map(next.skills.map((skill) => [skill.id, skill.name]));
        for (const entry of files) {
          const file = path.join(staging, entry.skill, names.get(entry.skill), ...entry.path.split('/'));
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.writeFile(file, entry.content, { flag: 'wx', mode: entry.executable ? 0o755 : 0o644 });
        }
        const previous = await getStat(canonicalRoot);
        if (previous) {
          if (!previous.isDirectory() || (await fs.readdir(canonicalRoot)).length) throw new Error('技能库目录已有文件，无法安全恢复。');
          await fs.rmdir(canonicalRoot);
        }
        await fs.rename(staging, canonicalRoot);
        moved = true;
        await save(next);
        moved = false;
        const skipped = [];
        let current = next;
        for (const [agent, groups] of Object.entries(next.presets)) {
          if (!Object.values(groups).some((members) => members.length)) continue;
          if (!installedAgents.includes(agent)) {
            skipped.push(agent);
            continue;
          }
          const deployed = structuredClone(current);
          try {
            await sync(current, deployed, new Set([agent]));
            current = deployed;
          } catch (error) {
            console.warn(`恢复时未能部署 ${agent} 预设：${error.message}`);
            skipped.push(agent);
          }
        }
        return { count: next.skills.length, skipped };
      } catch (error) {
        if (moved) await fs.rm(canonicalRoot, { recursive: true, force: true });
        throw error;
      } finally {
        await fs.rm(staging, { recursive: true, force: true });
      }
    }),
    supportsAgent: (id) => Boolean(deploymentRoot(id, context)),
    install: (source, tag) => serialize(async () => {
      const key = sourceKey(source);
      const upstreamUrl = source.provider === 'skillhub' && normalizeUpstreamUrl(source.upstreamUrl);
      const iconUrl = source.provider === 'skillhub' && normalizeSkillHubIcon(source.iconUrl);
      return storeSkill({ key, ...(upstreamUrl && { upstreamUrl }), ...(iconUrl && { iconUrl }) }, tag,
        (directory) => fetchSkill(source, directory));
    }),
    importLocal: (agent, file, tag, selected, installedAgents = []) => serialize(async () => {
      const before = await read();
      requireTag(before, tag);
      const adoption = await adoptionSource(agent, file, selected, installedAgents);
      const localSource = { file, allowFlat: allowsFlatSkills(agent) };
      const actual = await fs.realpath(file);
      const existing = (await Promise.all(before.skills.filter((skill) => skill.localSource).map(async (skill) => {
        const original = await fs.realpath(skill.localSource.file).catch(() => null);
        return original && !path.relative(original, actual) ? skill : null;
      }))).find(Boolean);
      if (!existing) {
        return storeSkill({ key: `local:${randomUUID()}` }, tag,
          async (directory) => ({ ...await loadLocal(localSource, directory), origin: {} }), adoption);
      }

      // Earlier imports left two writable copies. Only merge them when they still match.
      const stage = await fs.mkdtemp(path.join(root, '.adopt-'));
      try {
        const metadata = await loadLocal(localSource, stage);
        const [original, stored] = await Promise.all([readSkillFiles(stage), readSkillFiles(skillPath(existing))]);
        if (metadata.name !== existing.name || original.digest !== stored.digest) {
          throw new Error('原安装和技能库里的内容不同，请先保留要接管的版本。');
        }
        const next = structuredClone(before);
        const skill = requireSkill(next, existing.id);
        delete skill.localSource;
        skill.tags = [tag];
        await syncMembership(before, next, skill, { ...adoption, id: skill.id, name: skill.name, isNew: false });
        return publicState(next);
      } finally {
        await fs.rm(stage, { recursive: true, force: true });
      }
    }),
    editTag: (id, value) => serialize(async () => {
      const state = await read();
      const name = validateTagName(state, value, id);
      if (id === null) state.tags.push({ id: randomUUID(), name });
      else {
        const tag = state.tags.find((entry) => entry.id === id);
        if (!tag) throw new Error('找不到该标签。');
        tag.name = name;
      }
      await save(state);
      return publicState(state);
    }),
    removeTag: (id) => serialize(async () => {
      const before = await read();
      if (!before.tags.some((tag) => tag.id === id)) throw new Error('找不到该标签。');
      if (before.skills.some((skill) => skill.tags[0] === id)) {
        throw new Error('仍有技能使用这个标签，请先为它们更换标签。');
      }
      const next = structuredClone(before);
      next.tags = next.tags.filter((tag) => tag.id !== id);
      for (const preset of Object.values(next.presets)) delete preset[id];
      await sync(before, next, new Set(Object.keys(before.links)));
      return publicState(next);
    }),
    editSkillTag: (id, tag) => serialize(async () => {
      const before = await read();
      const next = structuredClone(before);
      const skill = next.skills.find((entry) => entry.id === id);
      if (!skill) throw new Error('找不到该 Skill。');
      requireTag(next, tag);
      if (skill.tags[0] === tag) return publicState(before);
      skill.tags = [tag];
      await syncMembership(before, next, skill);
      return publicState(next);
    }),
    applyPreset: (agent, tag, enabled) => serialize(async () => {
      const before = await read();
      if (!deploymentRoot(agent, context) || typeof enabled !== 'boolean') throw new Error('暂不支持向此 Agent 部署预设。');
      if (!before.tags.some((entry) => entry.id === tag)) throw new Error('找不到该预设。');
      const next = structuredClone(before);
      const selected = next.presets[agent] ||= {};
      if (enabled) {
        const members = next.skills.filter((skill) => skill.tags[0] === tag).map((skill) => skill.id);
        if (!members.length) throw new Error('这个预设还没有 Skills。');
        selected[tag] = members;
      } else delete selected[tag];
      await sync(before, next, new Set([agent]));
      return publicState(next);
    }),
  };
}

module.exports = { createLibrary };
