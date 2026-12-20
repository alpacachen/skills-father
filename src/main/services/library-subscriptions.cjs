const { randomUUID } = require('node:crypto');
const { fingerprint, getStat } = require('./deployment.cjs');
const { normalizeSkillHubIcon, normalizeUpstreamUrl, sourceKey } = require('./skill-package.cjs');
const { sourceFor } = require('./public-catalog.cjs');
const { subscriptionGroups } = require('./shared-presets.cjs');

const stale = 'The subscription changed. Review it again.';

function freshId(ids, key) {
  if (!ids.has(key)) ids.set(key, randomUUID());
  return ids.get(key);
}

function reconcileMembership(before, next, previous, groups) {
  const old = previous?.groups || [];
  const was = new Set(old.flatMap((group) => group.members));
  const now = new Set(groups.flatMap((group) => group.members));
  const remaining = new Map();
  for (const group of subscriptionGroups(next)) {
    for (const member of group.members) {
      if (!remaining.has(member)) remaining.set(member, new Set());
      remaining.get(member).add(group.id);
    }
  }
  const personal = new Set(next.tags.map(({ id }) => id));
  const affected = new Set();
  const retire = new Set();
  // Only the publisher's former members are candidates. An inactive personal
  // preset or another subscription still owns the same canonical installation.
  for (const skill of next.skills) {
    if (!was.has(skill.id) || personal.has(skill.tags[0])) continue;
    const memberships = remaining.get(skill.id);
    if (!memberships) retire.add(skill.id);
    else if (!memberships.has(skill.tags[0])) skill.tags = [memberships.values().next().value];
  }
  for (const [agent, presets] of Object.entries(next.presets)) {
    for (const { id } of old) {
      if (!Object.hasOwn(presets, id)) continue;
      const current = groups.find((group) => group.id === id);
      if (current) presets[id] = current.members.slice();
      else delete presets[id];
      if (Object.hasOwn(before.links, agent)) affected.add(agent);
    }
  }
  const diff = (a, b) => next.skills.filter(({ id }) => a.has(id) && !b.has(id)).map(({ name }) => name);
  const groupChanges = [];
  const prior = new Map(old.map((group) => [group.id, group]));
  const current = new Map(groups.map((group) => [group.id, group]));
  for (const id of new Set([...prior.keys(), ...current.keys()])) {
    const from = prior.get(id);
    const to = current.get(id);
    const fromIds = new Set(from?.members);
    const toIds = new Set(to?.members);
    const added = diff(toIds, fromIds);
    const removed = diff(fromIds, toIds);
    if (from?.name === to?.name && !added.length && !removed.length) continue;
    groupChanges.push({ ...(from && { previous: from.name }), ...(to && { current: to.name }), added, removed });
  }
  // Compute the preview while all the old names are still available.
  const changes = { groupChanges, added: diff(now, was), removed: diff(was, now) };
  const retiring = next.skills.filter((skill) => retire.has(skill.id));
  if (retiring.length) {
    next.skills = next.skills.filter((skill) => !retire.has(skill.id));
    for (const [agent, links] of Object.entries(before.links)) {
      if (Object.keys(links).some((id) => retire.has(id))) affected.add(agent);
    }
  }
  return { affected, retiring, changes, focus: new Set([...was, ...now]) };
}

function createLibrarySubscriptions({ read, serialize, deployments, transfers, versions, skillPath, fetchSkill, makeLookup, publicState }) {
  async function prepare(snapshot, detected, ids) {
    const { owner, ownerId, repoId, revision, presets, remove, digest } = snapshot;
    const before = await read();
    const next = structuredClone(before);
    const previous = (next.subscriptions || []).find((sub) => sub.owner === owner);
    if (!previous && remove) throw new Error('Subscription not found.');
    if (previous && (previous.repoId !== repoId || previous.ownerId !== ownerId)) {
      throw new Error('The subscription repository identity changed.');
    }

    const additions = [];
    const groups = [];
    let lookup;
    for (const preset of presets) {
      const id = previous?.groups.find((group) => group.remoteId === preset.id)?.id || freshId(ids, 'group:' + preset.id);
      const members = [];
      for (const entry of preset.skills) {
        const { name } = entry;
        const source = sourceFor(entry, owner, revision);
        const key = source.provider === 'skillhub' ? entry.source : sourceKey(source);
        let skill = next.skills.find((row) => row.name === name || row.key === key);
        if (skill) {
          if (skill.name !== name || skill.key !== key
            || source.folder !== undefined && source.folder !== skill.origin?.folder
            || (source.ref || '') !== (skill.origin?.ref || '')) {
            throw new Error('A skill with this name or source already exists with different settings.');
          }
        } else {
          if (await getStat(skillPath({ name }))) throw new Error('A file already exists at the skill destination.');
          skill = { id: freshId(ids, 'skill:' + key), key, name, description: '', tags: [id] };
          next.skills.push(skill);
          const load = async (dir) => {
            let download = source;
            if (source.provider === 'skillhub') {
              lookup ??= makeLookup();
              download = (await lookup(skill)).source;
              if (sourceKey(download) !== key) throw new Error('The subscribed skill source changed.');
              const icon = normalizeSkillHubIcon(download.iconUrl);
              const url = normalizeUpstreamUrl(download.upstreamUrl);
              if (icon) skill.iconUrl = icon;
              if (url) skill.upstreamUrl = url;
            }
            const result = await fetchSkill(download, dir);
            skill.description = result.description || '';
            const origin = { ...result.origin };
            if (download.version) origin.version = download.version;
            if (source.ref) origin.ref = source.ref;
            if (source.revision) origin.revision = source.revision;
            if (source.folder !== undefined) Object.assign(origin, { folder: source.folder, explicit: true });
            return { ...result, origin };
          };
          additions.push({ skill, item: { load } });
        }
        members.push(skill.id);
      }
      groups.push({ id, remoteId: preset.id, name: preset.name, members });
    }

    const subscription = { owner, ownerId, repoId, revision, digest, groups };
    next.subscriptions = (next.subscriptions || []).filter((sub) => sub.owner !== owner);
    if (!remove) next.subscriptions.push(subscription);
    next.subscriptions.sort((a, b) => a.owner.localeCompare(b.owner));
    const { affected, focus, changes, retiring } = reconcileMembership(before, next, previous, groups);
    const retirements = [];
    const modified = [];
    for (const skill of retiring) {
      const record = await transfers.inspectRetirement(skill);
      retirements.push(record);
      if (record.digest && record.digest !== skill.origin?.digest) modified.push(skill.name);
    }
    const staged = new Set(additions.map(({ skill }) => skill.id));
    const plan = await deployments.plan(before, next, affected, { detected, staged, focus });
    const proof = fingerprint([before, subscription, remove, plan.impact.stamp, retirements]);
    const current = !remove && digest === previous?.digest && !changes.groupChanges.length;
    const summary = { owner, presets, remove, current, ...changes, uninstall: retiring.map((skill) => skill.name),
      modified, impact: plan.impact, existing: !!previous };
    return { before, next, additions, retirements, plan, summary, proof };
  }

  return {
    reviewSubscription: (snapshot, detected) => serialize(async () => {
      const ids = new Map();
      const { proof, summary } = await prepare(snapshot, detected, ids);
      return { proof, summary, ids };
    }),
    acceptSubscription: (snapshot, detected, review) => serialize(async () => {
      const result = await prepare(snapshot, detected, review.ids);
      if (result.proof !== review.proof) throw new Error(stale);
      if (result.summary.current) return publicState(result.before);
      const state = await transfers.commit(result);
      for (const { id } of result.retirements) await versions.forget(id);
      return state;
    }),
  };
}

module.exports = { createLibrarySubscriptions };
