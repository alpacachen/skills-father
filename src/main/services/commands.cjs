const { randomUUID } = require('node:crypto');
const { fingerprint } = require('./deployment.cjs');
const { subscriptionGroups } = require('./shared-presets.cjs');

const invalid = 'Invalid command. Run skills-father help.';
const changed = 'This command preview expired. Preview the change again.';

function resolveOne(entries, value) {
  const results = entries.filter((item) => item.id === value || item.name === value);
  if (results.length !== 1) throw new Error('Use an exact name or ID from the current list.');
  return results[0];
}

// The desktop process owns all writes. A plan can be applied once, expires
// quickly, and repeats the exact same filesystem checks as the graphical UI.
function createCommands({ library, listAgents, changed: notify, now = Date.now }) {
  const plans = new Map();

  function offer(impact, apply) {
    if (impact.blocked) return { impact };
    const plan = randomUUID();
    const expires = now() + 5 * 60_000;
    plans.set(plan, { expires, apply });
    while (plans.size > 32) plans.delete(plans.keys().next().value);
    return { plan, expires, impact };
  }

  async function run(args) {
    if (!Array.isArray(args) || args.length > 260 || args.some((arg) => typeof arg !== 'string' || arg.length > 1024)) throw new Error(invalid);
    const [command, first, ...rest] = args;
    const agentIds = async () => (await listAgents()).map(({ id }) => id);
    if (command === 'apply' && first && !rest.length) {
      const plan = plans.get(first);
      plans.delete(first);
      if (!plan || plan.expires <= now()) throw new Error(changed);
      const state = await plan.apply();
      notify();
      return { applied: true, count: state.skills.length, presets: state.presets };
    }
    if (command === 'agents' && !first) return (await listAgents()).map(({ id, name }) => ({ id, name, supportsPresets: library.supportsAgent(id) }));
    if (command === 'organize' && !first) return library.scanLocal(await agentIds());
    if (command === 'inspect' && first && !rest.length) return library.inspectRepository(first);
    if (command === 'compare' && first && rest.length === 2) return library.compareImports(first, rest[0], rest[1]);
    if (command === 'check' && !first) return library.checkUpdates();

    const state = await library.list();
    const deployable = [...state.tags, ...subscriptionGroups(state)];
    const preset = (key) => resolveOne(state.tags, key).id;
    const skillId = (key) => resolveOne(state.skills, key).id;
    const describe = (key) => deployable.find((entry) => entry.id === key)?.name;
    if (command === 'list' && !first) return state.skills.map(({ id, name, tags, key, description, locked }) =>
      ({ id, name, description, preset: describe(tags[0]), source: key, locked: !!locked }));
    if (command === 'presets' && !first) return deployable.map(({ id, name, members }) => ({
      id, name, skills: state.skills.filter((skill) => members ? members.includes(skill.id) : skill.tags[0] === id).map((skill) => skill.name),
      enabled: Object.keys(state.presets).filter((agent) => state.presets[agent][id]),
    }));
    if (command === 'usage' && first && !rest.length) return library.usage(await listAgents(), skillId(first));
    if (command === 'create' && first && !rest.length) {
      const stamp = fingerprint(state.tags);
      return offer({ create: first }, async () => {
        if (stamp !== fingerprint((await library.list()).tags)) throw new Error(changed);
        return library.editTag(null, first);
      });
    }
    if (command === 'import' && first && rest.length > 1) {
      const enable = rest.at(-1) === '--enable';
      const input = { token: first, tag: preset(rest[0]), ids: rest.slice(1, enable ? -1 : undefined), enable };
      const impact = await library.previewImport(input, await agentIds());
      return offer(impact, async () => library.applyImport(input, await agentIds(), impact.stamp));
    }

    const detected = await agentIds();
    let change;
    if (command === 'move' && first && rest.length) {
      change = { kind: 'move', tag: preset(first), ids: rest.map(skillId) };
    } else if (['enable', 'disable'].includes(command) && first && rest.length === 1) {
      if (!detected.includes(first)) throw new Error('Scan for local agents first.');
      change = { kind: 'preset', agent: first, tag: resolveOne(deployable, rest[0]).id, enabled: command === 'enable' };
    } else throw new Error(invalid);
    const impact = await library.previewChange(change, detected);
    return offer(impact, async () => {
      const current = await agentIds();
      if (change.agent && !current.includes(change.agent)) throw new Error(changed);
      return library.commitChange(change, current, impact.stamp);
    });
  }
  return run;
}

module.exports = { createCommands };
