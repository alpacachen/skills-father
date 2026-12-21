const fs = require('node:fs/promises');
const path = require('node:path');
const { createVersions } = require('./versions.cjs');
const { createTransfers } = require('./transfers.cjs');
const { createLibrarySubscriptions } = require('./library-subscriptions.cjs');
const { requireIndependent, subscriptionGroups } = require('./shared-presets.cjs');
const { randomUUID } = require('node:crypto');
const { copyLocalSkill, downloadSkill, localSkillLocation, normalizeSkillHubIcon, normalizeUpstreamUrl, readLocalSkill, skillPresentation, sourceKey } = require('./skill-package.cjs');
const { localSkillRoot, localSkillTrashTarget, machineContext, scanSkills } = require('./inventory.cjs');
const { createDeployments, verifyUsage, updateMembers, setPreset, getStat, physicalRoot, includesPath, fingerprint } = require('./deployment.cjs');
const { allowsFlatSkills, configuredAgents, deploymentRoot, diskRoots, sharedSkillRoots } = require('./agents.cjs');
const { namedPath, legacyPath, migrateLayout } = require('./library-layout.cjs');
const { readJson, writeJson } = require('./json-store.cjs');
const { createUpstreamLookup, readSkillFiles, skillsShListing, updateSource } = require('./skill-updates.cjs');
const { reviewedRepository } = require('./site-listing.cjs');

const presetTags = [
  ['development', 'Development'], ['review', 'Code review'], ['design', 'Design'],
  ['writing', 'Writing'], ['research', 'Research and data'], ['automation', 'Automation'],
];

function sameName(a, b) {
  return a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase();
}

function keepPrimaryLabels(state) {
  // Older libraries stored several labels. Their saved preset assignments remain independent.
  for (const skill of state.skills) {
    if (skill.tags.length > 1) skill.tags = skill.tags.slice(0, 1);
  }
  return state;
}

/**
 * @param {string} root
 * @param {{
 *   context?: ReturnType<typeof machineContext>,
 *   detectedAgents?: () => string[],
 *   request?: typeof fetch,
 *   fetchSkill?: typeof downloadSkill,
 *   makeLookup?: typeof createUpstreamLookup,
 *   trashItem?: (file: string) => Promise<void>
 * }} [options]
 */
function createLibrary(root, { context = machineContext(), detectedAgents, request, fetchSkill = downloadSkill, makeLookup = createUpstreamLookup, trashItem } = {}) {
  const index = path.join(root, 'library.json');
  const canonicalRoot = path.join(root, 'skills');
  const removalJournal = path.join(root, '.pending-skill-removal.json');
  const adoptionJournal = path.join(root, '.pending-skill-adoption.json');
  const linkType = context.platform === 'win32' ? 'junction' : 'dir';
  let queue = Promise.resolve();
  let layoutReady = false;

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
    await versions.recover(state);
    await recoverRemoval(state);
    await recoverAdoption(state);
    await transfers.recover(state);
    if (!layoutReady) {
      await migrateLayout({ root, directory: canonicalRoot, state, getStat, ownsLink, changeLink });
      layoutReady = true;
    }
    return state;
  }

  const skillPath = (skill) => namedPath(canonicalRoot, skill);
  const pendingPath = (entry, skill) => entry.named ? skillPath(skill) : legacyPath(canonicalRoot, skill);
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
      ...skill, ...skillPresentation(skill.key, skill.upstreamUrl, iconUrl), updateSource: updateSource(skill),
    }));
    const deployed = Object.fromEntries(Object.entries(state.links).map(([agent, entries]) => {
      const destination = deploymentRoot(agent, context);
      return [agent, Object.keys(entries).filter((id) => destination && !path.relative(destination, path.dirname(entries[id])))];
    }));
    return { tags: state.tags, skills, presets: state.presets, configuredAgents: configuredAgents(state.presets), deployed,
      ...(state.subscriptions && { subscriptions: state.subscriptions }), ...(state.sharing && { sharing: state.sharing }) };
  }

  function requireTag(state, id) {
    if (!state.tags.some((tag) => tag.id === id)) {
      throw new Error('Choose one valid preset.');
    }
  }

  function requireSkill(state, id) {
    const skill = state.skills.find((entry) => entry.id === id);
    if (!skill) throw new Error('This skill could not be found.');
    return skill;
  }

  function validateTagName(state, value, omit) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name || name.length > 32) throw new Error('Enter a preset name between 1 and 32 characters.');
    if (state.tags.some((tag) => tag.id !== omit && sameName(tag.name, name))) throw new Error('A preset with this name already exists.');
    return name;
  }

  async function ownsLink(file, target, stat, { directOnly = false } = {}) {
    if (!stat?.isSymbolicLink()) return false;
    const raw = await fs.readlink(file);
    const comparePath = context.platform === 'win32'
      ? (value) => path.toNamespacedPath(value).toLowerCase()
      : (value) => value;
    if (directOnly) return path.isAbsolute(raw) && comparePath(raw) === comparePath(target);
    const destination = path.resolve(path.dirname(file), raw);
    if (comparePath(destination) === comparePath(target)) return true;
    const [resolved, expected] = await Promise.all([fs.realpath(destination), fs.realpath(target)]).catch(() => []);
    return !!resolved && comparePath(resolved) === comparePath(expected);
  }

  async function trashRemovedSkill(skill, target = skillPath(skill)) {
    if (await getStat(target)) {
      try {
        await trashItem(target);
      } catch { /* Check the path in case the system moved the file before reporting an error. */ }
      if (await getStat(target)) throw new Error('Couldn’t move this skill to the system trash.');
    }
  }

  async function recoverRemoval(state) {
    const pending = await readJson(removalJournal);
    if (!pending) return;
    if (!/^[a-f\d-]{36}$/i.test(pending.id) || !/^[a-z\d]+(?:-[a-z\d]+)*$/.test(pending.name)
      || !Array.isArray(pending.agents)) throw new Error('Couldn’t recover the interrupted skill removal.');
    const skill = state.skills.find(({ id }) => id === pending.id);
    if (skill) {
      for (const agent of pending.agents) {
        const file = state.links[agent]?.[skill.id];
        if (file && !(await getStat(file))) {
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.symlink(pendingPath(pending, skill), file, linkType).catch((error) => {
            if (error.code !== 'EEXIST') throw error;
          });
        }
      }
    } else {
      await trashRemovedSkill(pending, pendingPath(pending, pending));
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
      if (!(await ownsLink(file, target, stat))) throw new Error(`The link at ${file} has been replaced.`);
      await fs.unlink(file);
    }
    return true;
  }

  async function recoverAdoption(state) {
    const pending = await readJson(adoptionJournal);
    if (!pending) return;
    const { id, name, token, original, operations, isLink, isNew } = pending;
    if (!/^[a-f\d-]{36}$/i.test(id) || !/^[a-f\d-]{36}$/i.test(token) || !/^[a-z\d]+(?:-[a-z\d]+)*$/.test(name)
        || !path.isAbsolute(original) || !Array.isArray(operations)) throw new Error('Couldn’t recover an interrupted skill transfer.');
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
            console.warn('Could not clean up the original skill after adoption', error);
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
        if (await getStat(original)) throw new Error('Couldn’t recover an interrupted skill transfer.');
        await fs.rename(displaced, original);
      }
      if (isNew) await fs.rm(pendingPath(pending, { id, name }), { recursive: true, force: true });
    }
    await fs.rmdir(path.dirname(displaced)).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await fs.rm(adoptionJournal, { force: true });
  }

  function adoptionBackup(original, token) {
    return path.join(path.dirname(original), `.skills-father-${token}`, path.basename(original));
  }

  async function hasManifest(target) {
    return (await getStat(target))?.isDirectory() && (await getStat(path.join(target, 'SKILL.md')))?.isFile();
  }

  async function appliedSkills(agentId) {
    const state = await read();
    const links = state.links[agentId] || {};
    const presets = state.presets[agentId] || {};
    const destination = deploymentRoot(agentId, context);
    const allTags = [...state.tags, ...subscriptionGroups(state).map(({ id, name }) => ({ id, name }))];
    const verified = await Promise.all(state.skills.map(async (skill) => {
      const tags = allTags.filter(({ id }) => presets[id]?.includes(skill.id));
      if (!tags.length) return null;
      const link = links[skill.id];
      const target = skillPath(skill);
      let file;
      let original;
      if (link && destination && !path.relative(destination, path.dirname(link))
          && await ownsLink(link, target, await getStat(link)).catch(() => false)) {
        const deployed = path.join(link, 'SKILL.md');
        if (await hasManifest(target)) file = deployed;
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

  const deployments = createDeployments({ context, canonicalRoot, skillPath, ownsLink, hasManifest, originalPlacement });

  async function sync(before, next, agents, { adoption, detected = detectedAgents?.() } = {}) {
    const replacing = new Set(adoption ? [adoption.original] : []);
    const plan = await deployments.plan(before, next, agents, { replacing, detected });
    return commitLinks(before, next, plan, adoption);
  }

  async function commitLinks(before, next, { operations, conflict }, adoption) {
    if (conflict) throw new Error(conflict);
    const displaced = adoption && adoptionBackup(adoption.original, adoption.token);
    if (adoption) {
      if (await getStat(adoptionJournal)) throw new Error('The previous transfer still has original files waiting to be moved to the trash.');
      await writeJson(adoptionJournal, { ...adoption, named: true, operations });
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
          await changeLink({ ...operation, create: !operation.create }).catch((rollback) => console.error('Could not roll back preset links', rollback));
        }
      }
      throw error;
    }
    if (adoption) await recoverAdoption(next).catch((error) => console.warn('Could not clear the adoption journal', error));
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
    if (!original) throw new Error('Couldn’t find the original skill files.');
    if (includesPath(await physicalRoot(root), original.root)) throw new Error('The original path now points to the library copy.');
    return copyLocalSkill(source.file, source.allowFlat, directory);
  }

  async function verifyOriginal(expected, file) {
    const stat = await getStat(file);
    if (!stat || stat.dev !== expected.dev || stat.ino !== expected.ino || stat.isSymbolicLink() !== expected.isLink) {
      throw new Error('The skill files changed. Reopen the details and try again.');
    }
  }

  async function adoptionSource(agent, file, selected, installedAgents) {
    const destination = deploymentRoot(agent, context);
    if (!destination) throw new Error('This agent doesn’t support presets yet.');
    const current = await localSkillTrashTarget(agent, file, root, context).catch(() => null);
    if (!current || !selected || current.target !== selected.target) throw new Error('The skill files changed. Reopen the details and try again.');
    const parent = await physicalRoot(path.dirname(current.target));
    const original = path.join(parent, path.basename(current.target));
    await verifyOriginal(selected, original);
    const shared = await Promise.all([...new Set([
      ...sharedSkillRoots(context), ...installedAgents.filter((id) => id !== agent).flatMap((id) => diskRoots(id, context)),
    ])].map((dir) => physicalRoot(path.resolve(dir))));
    const targetRoot = await physicalRoot(path.resolve(destination));
    if (shared.some((dir) => includesPath(dir, original) || includesPath(original, dir)
        || includesPath(dir, targetRoot) || includesPath(targetRoot, dir))) {
      throw new Error('This skill is in a folder shared by multiple agents and can’t be managed for one agent.');
    }
    if (!current.isLink && !trashItem) throw new Error('Couldn’t move this skill to the system trash.');
    const source = await localSkillLocation(file, allowsFlatSkills(agent));
    const manifest = path.join(source.root, source.entry);
    if (source.bundle && !path.relative(original, manifest)) {
      throw new Error('This skill needs its own folder before it can be managed.');
    }
    const { skills } = await scanSkills(agent, context);
    const otherInstallations = await Promise.all(skills.map(async (skill) => {
      const resolved = await fs.realpath(skill.path).catch(() => null);
      if (!resolved || path.relative(manifest, resolved)) return false;
      const folder = source.bundle ? path.dirname(skill.path) : skill.path;
      const parent = await physicalRoot(path.dirname(folder));
      return !!path.relative(original, path.join(parent, path.basename(folder)));
    }));
    if (otherInstallations.some(Boolean)) throw new Error('This agent loads the same skill from multiple paths and can’t manage just one.');
    return { agent, original, dev: current.dev, ino: current.ino, isLink: current.isLink, token: randomUUID() };
  }

  async function storeSkill(source, tag, load, adoption) {
    const before = await read();
    requireTag(before, tag);
    if (before.skills.some((skill) => skill.key === source.key)) return publicState(before);
    await fs.mkdir(canonicalRoot, { recursive: true });
    const stage = await fs.mkdtemp(path.join(root, '.install-'));
    const id = randomUUID();
    let destination;
    let moved = false;
    try {
      const unpacked = path.join(stage, '_package');
      await fs.mkdir(unpacked);
      const metadata = await load(unpacked);
      if (before.skills.some((skill) => sameName(skill.name, metadata.name))) throw new Error('A skill with this name is already in the library. Choose another source.');
      if (metadata.origin) metadata.origin.digest = (await readSkillFiles(unpacked)).digest;
      destination = skillPath(metadata);
      if (await getStat(destination)) throw new Error('A file already exists at the skill destination.');
      await fs.rename(unpacked, destination);
      moved = true;
      const next = structuredClone(before);
      const skill = { id, ...source, ...metadata, tags: [tag] };
      next.skills.push(skill);
      await syncMembership(before, next, skill, adoption && { ...adoption, id, name: skill.name, isNew: true });
      versions.rememberDownload(skill);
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
    const affected = updateMembers(before, next, [skill], new Set(adoption ? [adoption.agent] : []));
    await sync(before, next, affected, { adoption });
  }

  async function changePlan(change, detected) {
    const before = await read();
    const next = structuredClone(before);
    const affected = new Set();
    const focus = new Set();
    if (change?.kind === 'move' && Array.isArray(change.ids) && change.ids.length) {
      requireTag(before, change.tag);
      const changed = [];
      for (const id of new Set(change.ids)) {
        const skill = requireSkill(next, id);
        focus.add(id);
        if (skill.tags[0] === change.tag) continue;
        skill.tags = [change.tag];
        changed.push(skill);
      }
      updateMembers(before, next, changed, affected);
    } else if (change?.kind === 'preset') {
      const { agent, tag, enabled } = change;
      if (!deploymentRoot(agent, context) || typeof enabled !== 'boolean') throw new Error('This agent doesn’t support presets yet.');
      if (!detected.includes(agent) && !Object.keys(before.presets[agent] || {}).length) {
        throw new Error('Scan for local agents first.');
      }
      if (![...before.tags, ...subscriptionGroups(before)].some((entry) => entry.id === tag)) throw new Error('This preset could not be found.');
      setPreset(next, agent, tag, enabled);
      affected.add(agent);
      for (const id of (next.presets[agent]?.[tag] || before.presets[agent]?.[tag] || [])) focus.add(id);
    } else throw new Error('Select at least one skill.');
    const disabling = change.kind === 'preset' && !change.enabled;
    const plan = await deployments.plan(before, next, affected, { focus, detected, disabling });
    return { before, next, plan };
  }

  async function commitChange(change, detected, stamp) {
    const { before, next, plan } = await changePlan(change, detected);
    if (stamp !== undefined && stamp !== plan.impact.stamp) throw new Error('The deployment changed. Review the impact again.');
    await commitLinks(before, next, plan);
    return publicState(next);
  }

  async function applySyncedState(before, portable, syncedCatalog, installedAgents) {
    const next = keepPrimaryLabels({ ...portable, syncedCatalog, links: {} });
    for (const skill of next.skills) {
      const local = before.skills.find(({ id }) => id === skill.id);
      if (local?.localSource) skill.localSource = local.localSource;
      if (local?.sourceHint && skill.key === local.key) skill.sourceHint = local.sourceHint;
    }
    // Existing deployments are one transaction, including remote removals.
    // Preserve ownership across an uninstall, even when the Git tree stays the same.
    const previous = Object.keys(before.links);
    const suspended = new Set(before.suspended);
    const availabilityChanged = previous.filter((id) => {
      const wasInstalled = !suspended.has(id);
      return wasInstalled !== installedAgents.includes(id);
    });
    const catalogChanged = before.syncedCatalog !== syncedCatalog;
    if (catalogChanged || availabilityChanged.length) {
      const affected = catalogChanged ? previous : availabilityChanged;
      await sync(before, next, new Set(affected), { detected: installedAgents });
    } else {
      next.links = before.links;
      next.suspended = before.suspended;
    }
    const skipped = [];
    let current = next;
    let deploymentChanged = !!availabilityChanged.length;
    for (const [agent, groups] of Object.entries(next.presets)) {
      // An enabled preset with zero members still needs a local deployment
      // record so that the very next install joins the agent immediately.
      if (!installedAgents.includes(agent) || Object.hasOwn(before.links, agent) || !Object.keys(groups).length) continue;
      const deployed = structuredClone(current);
      try {
        await sync(current, deployed, new Set([agent]), { detected: installedAgents });
        current = deployed;
        deploymentChanged = true;
      } catch {
        // Retry a local collision on the next sync without claiming the user's files.
        if (Object.values(groups).some((members) => members.length)) skipped.push(agent);
      }
    }
    return { count: next.skills.length, skipped, deploymentChanged };
  }

  // Native confirmation does not hold the mutation queue. Recheck the
  // selected skill, its files and its readers immediately before removal.
  async function removalImpact(state, id, detected) {
    requireIndependent(state, id);
    const skill = requireSkill(state, id);
    const rows = await deployments.usage(state, detected, id);
    const affected = new Set([...skill.tags, ...rows.flatMap((row) => row.presets)]);
    const tags = state.tags.filter((tag) => affected.has(tag.id));
    const target = skillPath(skill);
    const stat = await getStat(target);
    const digest = stat?.isDirectory() ? await readSkillFiles(target).then(({ digest }) => digest).catch((error) => {
      if (error.code !== 'UNSUPPORTED_SKILL_CONTENT') throw error;
      return null;
    }) : null;
    const stamp = fingerprint([skill, tags, rows, stat?.dev, stat?.ino, stat?.mtimeMs, digest]);
    return { skill, rows, tags, stamp };
  }

  const transfers = createTransfers({ root, context, request, trashItem, skillPath, read, save, publicState,
    serialize, deployments, changeLink, ownsLink, requireTag, requireSkill });
  const versions = createVersions({ root, context, read, save, serialize, publicState, skillPath, pendingPath, requireSkill,
    makeLookup, fetchSkill, loadLocal, sessions: transfers.sessions });

  return {
    ...transfers.api,
    ...versions.api,
    ...createLibrarySubscriptions({ read, serialize, deployments, transfers, versions, skillPath, fetchSkill, makeLookup, publicState }),
    configureSharing: (sharing, stamp) => serialize(async () => {
      const state = await read();
      if (fingerprint(state) !== stamp) throw new Error('The publication changed. Review it again.');
      state.sharing = sharing;
      await save(state);
    }),
    directory: canonicalRoot,
    syncDirectory: (run) => serialize(async () => {
      const state = await read();
      return run(state, !!(await getStat(index)), (next, oid, agents) => applySyncedState(state, next, oid, agents),
        versions.withSyncHistory, fetchSkill);
    }),
    list: () => serialize(async () => publicState(await read())),
    appliedSkills: (agentId) => serialize(() => appliedSkills(agentId)),
    skillLocation: (id) => serialize(async () => skillPath(requireSkill(await read(), id))),
    readSkill: (id) => serialize(async () => readLocalSkill(skillPath(requireSkill(await read(), id)))),
    previewRemoval: (id, detected) => serialize(async () => removalImpact(await read(), id, detected)),
    removeSkill: (id, detected = [], stamp) => serialize(async () => {
      const before = await read();
      requireIndependent(before, id);
      if (stamp !== undefined && stamp !== (await removalImpact(before, id, detected)).stamp) {
        throw new Error('The deployment changed. Review the impact again.');
      }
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
      await writeJson(removalJournal, { id, named: true, name: skill.name, agents });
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
      await fs.rm(removalJournal, { force: true }).catch((error) => console.warn('Could not clear the removal journal', error));
      await versions.forget(id);
      return publicState(next);
    }),
    supportsAgent: (id) => Boolean(deploymentRoot(id, context)),
    install: (source, tag) => serialize(async () => {
      const upstream = reviewedRepository(source);
      if (upstream) {
        // Future updates and restores use the exact GitHub directory independently of the retired site.
        return storeSkill({ key: sourceKey(upstream.target) }, tag, async (directory) => {
          await upstream.verify();
          const metadata = await fetchSkill(upstream.target, directory);
          if (metadata.name !== source.skill) throw new Error('The website returned a different skill. Check the source and try again.');
          return { ...metadata, origin: { ...metadata.origin, explicit: true } };
        });
      }
      const key = sourceKey(source);
      // Direct repository imports, subscriptions and source links use separate paths.
      const upstreamUrl = source.provider === 'skillhub' ? normalizeUpstreamUrl(source.upstreamUrl) : skillsShListing(key)?.url;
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
          throw new Error('The original installation and the library copy differ. Keep the version you want to manage before trying again.');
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
        if (!tag) throw new Error('This preset could not be found.');
        tag.name = name;
      }
      await save(state);
      return publicState(state);
    }),
    removeTag: (id) => serialize(async () => {
      const before = await read();
      if (!before.tags.some((tag) => tag.id === id)) throw new Error('This preset could not be found.');
      if (before.skills.some((skill) => skill.tags[0] === id)) {
        throw new Error('Some skills still use this preset. Move them to another preset first.');
      }
      const next = structuredClone(before);
      next.tags = next.tags.filter((tag) => tag.id !== id);
      if (next.sharing) next.sharing.tags = next.sharing.tags.filter((tag) => tag !== id);
      for (const preset of Object.values(next.presets)) delete preset[id];
      await sync(before, next, new Set(Object.keys(before.links)));
      return publicState(next);
    }),
    editSkillTag: (id, tag) => serialize(() => commitChange({ kind: 'move', ids: [id], tag }, detectedAgents?.())),
    applyPreset: (agent, tag, enabled) => serialize(() => commitChange({ kind: 'preset', agent, tag, enabled }, detectedAgents?.() ?? [agent])),
    previewChange: (change, detected = []) => serialize(async () => (await changePlan(change, detected)).plan.impact),
    commitChange: (change, detected, stamp) => serialize(() => commitChange(change, detected, stamp)),
    usage: async (detected, id) => {
      const rows = await serialize(async () => deployments.usage(await read(), detected.map((agent) => agent.id), id));
      return id ? verifyUsage(rows, detected, context) : rows;
    },
  };
}

module.exports = { createLibrary };
