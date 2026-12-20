const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { readJson, writeJson } = require('./json-store.cjs');
const { fingerprint } = require('./deployment.cjs');
const { validOwner } = require('./public-catalog.cjs');
const { publicRepository } = require('./public-repository.cjs');
const { reviewProjection, committedProjection } = require('./public-projection.cjs');
const { safeSyncMessage } = require('./sensitive.cjs');

const stale = 'The publication changed. Review it again.';
const collision = 'The public repository already exists and does not belong to this library.';
const baseline = 'Sync your private library with GitHub before sharing.';

function sameAccount(item, connection) {
  return !!item && !!connection?.login && item.owner === connection.login.toLowerCase() && item.privateId === connection.repositoryId;
}

function createGitHubPublication({ directory, api, library, withAccount, syncPrivate, onRestore }) {
  // A private restore carries the selection, never the authority to publish.
  const receiptFile = path.join(directory, 'github-publication.json');
  const statusFile = path.join(directory, 'github-publication-status.json');
  let pending;
  let notice;

  async function status(connection) {
    if (connection?.repositoryId) {
      const message = notice || await readJson(statusFile).catch(() => null);
      if (sameAccount(message, connection) && ['review', 'published', 'error'].includes(message.state)) {
        const url = publicRepository(api, '', message.owner).url;
        return { state: message.state, url, ...(message.error && { error: safeSyncMessage(new Error(message.error)) }) };
      }
      const receipt = await readJson(receiptFile).catch(() => null);
      if (sameAccount(receipt, connection)) {
        return { state: receipt.digest ? 'published' : 'review', url: publicRepository(api, '', receipt.owner).url };
      }
    }
    return { state: 'idle' };
  }

  async function report(connection, state, error) {
    const owner = connection.login.toLowerCase();
    notice = { owner, privateId: connection.repositoryId, state, ...(error && { error }) };
    await writeJson(statusFile, notice).catch(() => {});
  }

  async function disconnect() {
    pending = null;
    notice = null;
    const receipt = await readJson(receiptFile).catch(() => null);
    // An initialization record has a repository ID but no publication authority.
    if (!receipt?.creating) await fs.rm(receiptFile, { force: true });
    await fs.rm(statusFile, { force: true });
  }

  async function verifyReferences(token, presets) {
    const repos = new Set();
    for (const skill of presets.flatMap((preset) => preset.skills)) {
      if (skill.source.startsWith('github:')) repos.add(skill.source.slice(7).split('/').slice(0, 2).join('/'));
    }
    for (const repo of repos) {
      const response = await api('/repos/' + repo, token, { nullable: true });
      const info = response && await response.json();
      if (!info || info.private !== false || info.visibility && info.visibility !== 'public' || info.full_name?.toLowerCase() !== repo) {
        throw new Error('Only public GitHub sources can be shared.');
      }
    }
  }

  async function plan(connection, token, tags) {
    if (!connection.gitHead || !connection.repositoryId || !validOwner(connection.login)) throw new Error(baseline);
    const owner = connection.login.toLowerCase();
    const repo = publicRepository(api, token, owner);
    const projection = await reviewProjection(library, owner, tags);
    const { sharing, bundles, digest, presets, paths } = projection;
    if (sharing && !sameAccount(sharing, connection)) throw new Error('This selection belongs to another GitHub account.');
    await verifyReferences(token, presets);
    const receipt = await readJson(receiptFile);
    const initializing = sameAccount(receipt, connection) && receipt.creating;
    const remote = await repo.inspect(initializing ? receipt.head : sharing && { repoId: sharing.publicId }, true);
    if (remote) {
      if (initializing) await repo.verifyLayout(remote, true);
      else if (!sharing) throw new Error(collision);
      else if (sameAccount(receipt, connection) && receipt.head.repoId === remote.repoId) {
        if (receipt.head.revision !== remote.revision || receipt.head.branch !== remote.branch) {
          await repo.reconcile(receipt.head, projection.files);
        }
      } else {
        // A second device can take over an existing generated repository
        // only after reading its catalog and getting explicit local approval.
        await repo.verifyLayout(remote, false);
      }
    }
    const proof = fingerprint([owner, connection.repositoryId, remote, projection.tags, bundles, digest]);
    return { proof, repo, owner, remote, receipt, projection, summary: { url: repo.url, presets, files: paths,
      creating: !remote, tags: projection.tags } };
  }

  async function previewPublication(tags) {
    return withAccount(async (connection, token) => {
      const { proof, summary } = await plan(connection, token, tags);
      pending = { token: randomUUID(), login: connection.login, proof, tags: summary.tags, expires: Date.now() + 15 * 60_000 };
      return { ...summary, token: pending.token };
    }, true);
  }

  async function publish(id) {
    return withAccount(async (connection, token) => {
      const draft = pending;
      pending = null;
      if (!draft || draft.token !== id || draft.expires < Date.now() || draft.login !== connection.login) throw new Error(stale);
      let current = await plan(connection, token, draft.tags);
      if (current.proof !== draft.proof) throw new Error(stale);
      if (!current.remote) {
        // Resolve any private merge or sensitive-file review before creating
        // even an empty public repository.
        if (!await syncPrivate(connection, token, true)) return;
        current = await plan(connection, token, draft.tags);
        if (current.proof !== draft.proof) throw new Error(stale);
      }
      const { repo, owner, projection, receipt } = current;
      const head = current.remote || await repo.create((identity) => writeJson(receiptFile, {
        owner, privateId: connection.repositoryId, head: identity, creating: true,
      }));
      const sharing = { owner, privateId: connection.repositoryId, publicId: head.repoId, tags: projection.tags };
      await library.configureSharing(sharing, projection.stamp);
      const previous = sameAccount(receipt, connection) && receipt.head.repoId === head.repoId && receipt.head.revision === head.revision
        ? { digest: receipt.digest, files: receipt.files } : {};
      const consent = { owner, privateId: connection.repositoryId, head, tags: sharing.tags, bundles: projection.bundles, ...previous };
      await writeJson(receiptFile, consent);
      await report(connection, 'review');
      onRestore();
      await syncPrivate(connection, token, false);
    });
  }

  async function afterSync(connection, token, commit) {
    const owner = connection.login.toLowerCase();
    const repo = publicRepository(api, token, owner);
    try {
      if (!(await library.list()).sharing) {
        notice = null;
        return;
      }
      const projection = await committedProjection(library, commit);
      if (!projection) return;
      const { sharing, files, digest, bundles, presets } = projection;
      const receipt = await readJson(receiptFile);
      if (!sharing.tags.length && (!sameAccount(receipt, connection) || receipt.digest === digest)) {
        return report(connection, 'idle');
      }
      if (!sameAccount(sharing, connection) || !sameAccount(receipt, connection) || receipt.creating || receipt.head.repoId !== sharing.publicId
        || sharing.tags.some((id) => !receipt.tags.includes(id))
        || Object.entries(bundles).some(([id, value]) => receipt.bundles[id] !== value)) {
        return report(connection, 'review');
      }
      let head = await repo.reconcile(receipt.head, files);
      if (!head) {
        if (digest === receipt.digest) return report(connection, 'published');
        await verifyReferences(token, presets);
        head = await repo.push(receipt.head, files, receipt.files);
      }
      const uploaded = Object.fromEntries([...files].map(([name, file]) => [name, file.oid]));
      await writeJson(receiptFile, { ...receipt, head, tags: sharing.tags, bundles, digest, files: uploaded });
      await report(connection, 'published');
    } catch (error) {
      // Never turn a successful private sync into a failed one.
      await report(connection, 'error', safeSyncMessage(error));
    }
  }

  return { status, previewPublication, publish, afterSync, disconnect };
}

module.exports = { createGitHubPublication };
