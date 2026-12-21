const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { agents, deploymentRoot, diskRoots, sharedSkillRoots } = require('./agents.cjs');
const { readCatalog } = require('./catalog.cjs');
const { subscriptionGroups } = require('./shared-presets.cjs');

const names = new Map(agents.map(({ id, name }) => [id, name]));

function includesPath(root, file) {
  const relative = path.relative(root, file);
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..';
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

function fingerprint(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function updateMembers(before, next, skills, affected = new Set()) {
  const external = new Set(subscriptionGroups(next).map(({ id }) => id));
  for (const [agent, groups] of Object.entries(next.presets)) {
    for (const [tag, members] of Object.entries(groups)) {
      if (external.has(tag)) continue;
      const ids = new Set(members);
      for (const skill of skills) {
        const wanted = tag === skill.tags[0];
        if (ids.has(skill.id) === wanted) continue;
        if (wanted) ids.add(skill.id);
        else ids.delete(skill.id);
        // A synced selection alone does not authorize a local deployment.
        if (Object.hasOwn(before.links, agent)) affected.add(agent);
      }
      groups[tag] = [...ids];
    }
  }
  return affected;
}

function setPreset(next, agent, tag, enabled) {
  const groups = next.presets[agent] ||= {};
  if (enabled) {
    const members = subscriptionGroups(next).find(({ id }) => id === tag)?.members.slice()
      ?? next.skills.filter((skill) => skill.tags[0] === tag).map((skill) => skill.id);
    if (!members.length) throw new Error('This preset has no skills yet.');
    groups[tag] = members;
  } else delete groups[tag];
}

async function resolveRoots(context, canonicalRoot) {
  const shared = [...sharedSkillRoots(context), canonicalRoot].map((dir) => ({ dir }));
  const privateRoots = agents.map(({ id }) => ({ id, dir: deploymentRoot(id, context) })).filter(({ dir }) => dir);
  return Promise.all([...shared, ...privateRoots].map(async ({ id, dir }) => {
    const absolute = path.resolve(dir);
    const resolved = id ? await physicalRoot(absolute).catch(() => absolute) : await physicalRoot(absolute);
    return { id, resolved };
  }));
}

function sharesRoot(roots, agent, dir) {
  return roots.some(({ id, resolved }) => id !== agent && (includesPath(resolved, dir) || includesPath(dir, resolved)));
}

// A second agent may read an installation without owning it. Keep that evidence
// separate from native catalog results, even if both paths resolve to one file.
async function observers(rows, detected, context) {
  if (!rows.length || !detected.length) return rows;
  const roots = new Map();
  const resolved = (dir) => {
    if (!roots.has(dir)) roots.set(dir, physicalRoot(path.resolve(dir)).catch(() => path.resolve(dir)));
    return roots.get(dir);
  };
  const readers = await Promise.all(detected.map(async (id) => ({
    id, folders: await Promise.all(diskRoots(id, context).map(resolved)),
  })));
  const result = [];
  for (const row of rows) {
    result.push(row);
    if (!['add', 'remove', 'keep', 'linked', 'original'].includes(row.action)) continue;
    const location = await resolved(path.dirname(row.path));
    for (const { id, folders } of readers) {
      if (id === row.agent || !folders.some((dir) => includesPath(dir, location))) continue;
      result.push({ ...row, agent: id, agentName: names.get(id), via: row.agent, ownerName: row.agentName });
    }
  }
  return result;
}

function describe(agent, skill, action, file, detail) {
  return { agent, agentName: names.get(agent) || agent, skill: skill.name, id: skill.id, action, path: file, ...detail };
}

function createDeployments({ context, canonicalRoot, skillPath, ownsLink, hasManifest, originalPlacement }) {
  // This is the single planner used by both preview and commit. A preview can
  // collect several conflicts, but a plan with any conflict is never executable.
  async function plan(before, next, affected, options = {}) {
    const { replacing = new Set(), staged = new Set(), focus = new Set(), detected = [] } = options;
    const operations = [];
    const rows = [];
    let roots;
    next.links = { ...before.links };
    const suspended = new Set(before.suspended);
    const registered = new Set(next.skills.map(({ id }) => id));
    for (const agent of affected) {
      const destination = deploymentRoot(agent, context);
      if (!destination) throw new Error('This agent doesn’t support presets yet.');
      const previous = before.links[agent] || {};
      const available = options.detected ? detected.includes(agent) : !suspended.has(agent);
      if (!available) {
        // Keep previously owned links until the agent returns. Only retire
        // links to skills being deleted from the library itself.
        if (Object.hasOwn(before.links, agent)) {
          suspended.add(agent);
          const retained = { ...previous };
          for (const skill of before.skills) {
            const file = previous[skill.id];
            if (!file || registered.has(skill.id)) continue;
            const target = skillPath(skill);
            if (await ownsLink(file, target, await getStat(file))) {
              operations.push({ file, target, create: false });
              rows.push(describe(agent, skill, 'remove', file));
            }
            delete retained[skill.id];
          }
          next.links[agent] = retained;
        }
        continue;
      }
      suspended.delete(agent);
      const desired = new Set(Object.values(next.presets[agent] || {}).flat());
      // The portable preset can survive a lost machine index. Never infer
      // ownership from a first-time selection or a staged installation.
      const unrecorded = new Set(Object.values(before.presets[agent] || {}).flat()
        .filter((id) => !previous[id] && !staged.has(id)));
      let blocked = false;
      if (desired.size || unrecorded.size) {
        roots ??= await resolveRoots(context, canonicalRoot);
        blocked = sharesRoot(roots, agent, await physicalRoot(path.resolve(destination)));
      }
      const updated = {};
      // Reuse a previous placement only for the same folder. This also handles
      // delete + reinstall across two devices when the new skill has a new ID.
      const placements = new Map();
      for (const skill of before.skills) {
        if (previous[skill.id]) placements.set(skill.name, { skill, prior: previous[skill.id] });
      }
      for (const skill of next.skills) {
        const recover = !blocked && unrecorded.has(skill.id);
        if (desired.has(skill.id) || (recover && options.disabling && focus.has(skill.id))) {
          placements.set(skill.name, { skill, prior: placements.get(skill.name)?.prior, recover });
        }
      }
      for (const { skill, prior: previousPath, recover } of placements.values()) {
        const target = skillPath(skill);
        let prior = previousPath;
        const wanted = desired.has(skill.id);
        const file = wanted || !prior ? path.join(destination, skill.name) : prior;
        const report = (action, location = file, reason) => rows.push(describe(agent, skill, action, location, reason ? { reason } : {}));
        if (blocked && wanted) {
          report('blocked', file, 'This agent’s skill folder points to a shared directory. Presets cannot be applied independently.');
          continue;
        }
        if (prior && path.relative(prior, file)) {
          if (await ownsLink(prior, target, await getStat(prior))) {
            operations.push({ file: prior, target, create: false });
            report('remove', prior);
          }
          prior = null;
        }
        let stat = await getStat(file);
        if (replacing.size && stat) {
          const physical = path.join(await physicalRoot(path.dirname(file)), path.basename(file));
          if (replacing.has(physical)) stat = null;
        }
        if (!prior && skill.localSource && await originalPlacement(agent, file, stat, skill.localSource)) {
          if (focus.has(skill.id)) report('original');
          continue;
        }
        if (stat) {
          // Recovery requires the exact absolute link the app would create.
          const owned = prior ? await ownsLink(file, target, stat)
            : recover && await ownsLink(file, target, stat, { directOnly: true }) && (wanted || await hasManifest(target));
          if (!owned) {
            if (wanted) report('blocked', file, `A file already exists at ${file}. Move it before applying this preset.`);
            else report('unmanaged');
            continue;
          }
        }
        if (wanted) {
          if (!staged.has(skill.id) && !(await hasManifest(target))) {
            report('blocked', file, `The library is missing files for ${skill.name}.`);
            continue;
          }
          if (!stat) {
            operations.push({ file, target, create: true });
            report('add');
          } else if (recover || focus.has(skill.id)) report('keep');
          updated[skill.id] = file;
        } else if (stat) {
          operations.push({ file, target, create: false });
          report('remove');
        }
      }
      next.links[agent] = updated;
    }
    if (suspended.size) next.suspended = [...suspended];
    else delete next.suspended;
    for (const [agent, groups] of Object.entries(next.presets)) {
      if (Object.hasOwn(next.links, agent)) continue;
      const waiting = new Set(Object.values(groups).flat());
      for (const skill of next.skills) {
        if (focus.has(skill.id) && waiting.has(skill.id)) {
          rows.push(describe(agent, skill, detected.includes(agent) ? 'pending' : 'unavailable', ''));
        }
      }
    }
    const changes = await observers(rows, detected, context);
    const conflict = changes.find(({ action }) => action === 'blocked')?.reason;
    const stamp = fingerprint([before.tags, before.presets, before.links, next.presets, [...affected].filter((id) => detected.includes(id)),
      next.skills.map(({ id, tags, name }) => [id, tags, name]), changes]);
    return { operations, conflict, impact: { changes, blocked: !!conflict, stamp } };
  }

  async function usage(state, detected, only) {
    const rows = [];
    for (const skill of state.skills) {
      if (only && skill.id !== only) continue;
      const target = skillPath(skill);
      const valid = await hasManifest(target).catch(() => false);
      for (const agent of new Set([...Object.keys(state.presets), ...Object.keys(state.links)])) {
        const presets = Object.keys(state.presets[agent] || {}).filter((tag) => state.presets[agent][tag].includes(skill.id));
        const file = state.links[agent]?.[skill.id];
        if (!presets.length && !file) continue;
        if (!file && !detected.includes(agent)) {
          rows.push(describe(agent, skill, 'unavailable', '', { presets }));
          continue;
        }
        const dir = deploymentRoot(agent, context);
        const current = dir && path.join(dir, skill.name);
        let action = 'pending';
        if (file) {
          const linked = valid && await ownsLink(file, target, await getStat(file).catch(() => null)).catch(() => false);
          action = !linked ? (detected.includes(agent) ? 'missing' : 'unavailable')
            : !current || path.relative(current, file) ? 'previous' : 'linked';
        } else if (skill.localSource && current &&
            await originalPlacement(agent, current, await getStat(current), skill.localSource)) {
          action = 'original';
        }
        rows.push(describe(agent, skill, action, action === 'unavailable' ? '' : file || current || '', { presets }));
      }
    }
    return observers(rows, detected, context);
  }

  return { plan, usage };
}

// Only an explicit positive match from an agent's native query counts as
// discovery. Disk scans can establish link ownership but never invocation.
async function verifyUsage(rows, detected, context, reader = readCatalog) {
  const queries = new Map();
  await Promise.all(rows.map(async (row) => {
    if (!['linked', 'original'].includes(row.action)) return;
    row.discovery = 'unknown';
    const client = detected.find(({ id }) => id === row.agent);
    if (!client?.executable || !['codex', 'opencode', 'copilot'].includes(client.id)) return;
    if (!queries.has(row.agent)) queries.set(row.agent, reader(client, context).catch(() => null));
    const catalog = await queries.get(row.agent);
    if (catalog?.source !== 'agent') return;
    const resolve = async (file) => {
      if (!file || !path.isAbsolute(file)) return null;
      const manifest = /\.md$/i.test(file) ? file : path.join(file, 'SKILL.md');
      return fs.realpath(manifest).catch(() => null);
    };
    const actual = await resolve(row.path);
    if (!actual) return;
    const matches = await Promise.all(catalog.skills.filter((s) => s.name === row.skill).map(async (s) =>
      await resolve(s.path) === actual ? s : null));
    const match = matches.find(Boolean);
    if (match) row.discovery = match.enabled === false ? 'disabled' : 'found';
  }));
  return rows;
}

module.exports = { createDeployments, verifyUsage, updateMembers, setPreset, getStat, physicalRoot, includesPath, resolveRoots, sharesRoot, fingerprint };
