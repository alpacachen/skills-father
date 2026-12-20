const { randomUUID } = require('node:crypto');
const { ownerFromInput } = require('./public-catalog.cjs');
const { publicRepository } = require('./public-repository.cjs');

const stale = 'The subscription changed. Review it again.';

function createGitHubSubscriptions({ api, library, installedAgents, withAccount, readAccount, onRestore }) {
  let pending;

  async function read(connection, token, owner, remove) {
    const existing = (await library.list()).subscriptions?.find((sub) => sub.owner === owner);
    if (remove) {
      if (!existing) throw new Error('Subscription not found.');
      return { ...existing, remove: true, presets: [] };
    }
    if (connection.login.toLowerCase() === owner) throw new Error('You can’t subscribe to your own repository.');
    return publicRepository(api, token, owner).read(existing);
  }

  return {
    previewSubscription: (input, remove = false) => readAccount(async (connection, token) => {
      if (typeof remove !== 'boolean') throw new Error(stale);
      const owner = ownerFromInput(input);
      const snapshot = await read(connection, token, owner, remove);
      const review = await library.reviewSubscription(snapshot, await installedAgents());
      pending = { login: connection.login, repositoryId: connection.repositoryId, owner, remove,
        token: randomUUID(), expires: Date.now() + 15 * 60_000, review };
      return { ...review.summary, token: pending.token };
    }),
    confirmSubscription: (id) => withAccount(async (connection, token) => {
      const draft = pending;
      pending = null;
      if (!draft || draft.token !== id || draft.expires < Date.now() || connection.login !== draft.login
        || connection.repositoryId !== draft.repositoryId) throw new Error(stale);
      const snapshot = await read(connection, token, draft.owner, draft.remove);
      const result = await library.acceptSubscription(snapshot, await installedAgents(), draft.review);
      onRestore();
      return result;
    }),
    checkSubscriptions: () => readAccount(async (_connection, token) => {
      const checks = [];
      for (const sub of (await library.list()).subscriptions || []) {
        try {
          const latest = await publicRepository(api, token, sub.owner).read(sub);
          checks.push({ owner: sub.owner, status: latest.digest === sub.digest ? 'current' : 'changed' });
        } catch {
          // A deleted or temporarily inaccessible catalog never means removal.
          checks.push({ owner: sub.owner, status: 'unavailable' });
        }
      }
      return checks;
    }),
  };
}

module.exports = { createGitHubSubscriptions };
