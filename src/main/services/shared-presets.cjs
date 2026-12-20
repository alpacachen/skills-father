const { gitSha } = require('./skill-download.cjs');
const { presetId, validOwner } = require('./public-catalog.cjs');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const positive = (value) => Number.isSafeInteger(value) && value > 0;

function subscriptionGroups(state) {
  return (state.subscriptions || []).flatMap(({ owner, groups }) =>
    groups.map((group) => ({ ...group, name: '@' + owner + ' / ' + group.name })));
}

function requireIndependent(state, id) {
  if (subscriptionGroups(state).some(({ members }) => members.includes(id))) {
    throw new Error('This skill belongs to a subscription. Unsubscribe before deleting it or changing its source.');
  }
}

// Public groups have local, collision-free IDs. Only a confirmed subscription
// transaction may change their membership, including after a private restore.
function sharedMetadata(state, personalIds, fail) {
  const { sharing, subscriptions } = state;
  const fields = {};
  const groups = new Map();
  if (sharing !== undefined) {
    if (!validOwner(sharing?.owner) || !positive(sharing.privateId) || !positive(sharing.publicId)
      || !Array.isArray(sharing.tags) || new Set(sharing.tags).size !== sharing.tags.length
      || sharing.tags.some((id) => !personalIds.has(id))) fail();
    fields.sharing = { owner: sharing.owner, privateId: sharing.privateId, publicId: sharing.publicId, tags: sharing.tags };
  }
  if (subscriptions !== undefined) {
    if (!Array.isArray(subscriptions)) fail();
    const owners = new Set();
    const repositories = new Set();
    fields.subscriptions = subscriptions.map((item) => {
      if (!validOwner(item?.owner) || item.owner !== item.owner.toLowerCase() || owners.has(item.owner)
        || !positive(item.ownerId) || !positive(item.repoId) || repositories.has(item.repoId)
        || !gitSha.test(item.revision) || (item.digest !== null && !/^[a-f0-9]{64}$/.test(item.digest))
        || !Array.isArray(item.groups)) fail();
      owners.add(item.owner);
      repositories.add(item.repoId);
      const remoteIds = new Set();
      const subscription = { owner: item.owner, ownerId: item.ownerId, repoId: item.repoId,
        revision: item.revision, digest: item.digest };
      return { ...subscription, groups: item.groups.map((group) => {
        if (!uuid.test(group?.id) || personalIds.has(group.id) || groups.has(group.id)
          || typeof group.remoteId !== 'string' || !presetId.test(group.remoteId) || remoteIds.has(group.remoteId)
          || typeof group.name !== 'string' || !group.name.trim() || group.name.length > 32
          || !Array.isArray(group.members) || new Set(group.members).size !== group.members.length) fail();
        groups.set(group.id, group.members);
        remoteIds.add(group.remoteId);
        return { id: group.id, remoteId: group.remoteId, name: group.name, members: group.members };
      }) };
    });
  }
  return { fields, groups };
}

module.exports = { requireIndependent, sharedMetadata, subscriptionGroups };
