const fs = require('node:fs/promises');
const path = require('node:path');
const { readJson, writeJson } = require('./json-store.cjs');
const { clientPattern } = require('./app-config.cjs');
const { createGitHubClient, GitHubAuthorizationError, GitHubNetworkError, withNetworkErrors } = require('./github-client.cjs');
const { issueCredentials, hasCredentials, readConnection } = require('./github-credentials.cjs');
const { includesPath } = require('./deployment.cjs');
const { syncLibrary } = require('./library-sync.cjs');
const { safeSyncMessage } = require('./sensitive.cjs');
const { createGitHubSubscriptions } = require('./github-subscriptions.cjs');
const { createGitHubPublication } = require('./github-publication.cjs');

const repository = 'skills-father-backup';
const syncInterval = 5 * 60 * 60 * 1000;
const retryDelays = [1, 5, 15].map((minutes) => minutes * 60_000);

function createGitHubBackup({
  directory, library, clientId, installedAgents, request = fetch,
  onRestore = () => {}, onStatusChanged = () => {}, onRetry = (_delay) => {},
}) {
  const stateFile = path.join(directory, 'github-backup.json');
  const { api, oauth } = createGitHubClient(request);
  const configured = typeof clientId === 'string' && clientPattern.test(clientId);
  let flow = null;
  let work = null;
  let notice = null;
  let reauthorizationRequired = false;
  let review = null;
  let retry = null;
  let statusRevision = 0;
  const historyFile = path.join(directory, 'github-sync-history.json');
  const publication = createGitHubPublication({ directory, api, library, withAccount, onRestore,
    syncPrivate: (connection, token, preflight) => sync(connection, token, undefined, preflight) });

  function publishStatus() {
    statusRevision++;
    onStatusChanged();
  }

  async function history(connection) {
    if (!connection?.repositoryId) return [];
    const log = await readJson(historyFile).catch(() => null);
    return log?.repositoryId === connection.repositoryId && Array.isArray(log.entries) ? log.entries : [];
  }

  async function record(connection, entry) {
    if (!connection?.repositoryId) return;
    const previous = await history(connection);
    const last = previous[0];
    // Idle sync ticks should not evict the latest useful commit or its recovery copies.
    if (entry.kind === 'success' && last?.kind === 'success' && last.commit === entry.commit && !entry.copies) return;
    if (entry.kind === 'error' && last?.kind === 'error' && last.error === entry.error) return;
    const entries = [{ time: new Date().toISOString(), ...entry }, ...previous].slice(0, 30);
    await writeJson(historyFile, { repositoryId: connection.repositoryId, entries }).catch(() => {});
  }

  function requireReview(token) {
    if (!review || review.summary.token !== token || work || flow) throw new Error('The sync review changed. Check the latest files.');
    return review;
  }

  function endpoint(login, suffix = '') {
    return `/repos/${encodeURIComponent(login)}/${repository}${suffix}`;
  }

  function requirePrivateRepository(repo, expectedId) {
    if (repo.private !== true) throw new Error(`The GitHub repository ${repository} must be private.`);
    if (!Number.isSafeInteger(repo.id) || repo.id <= 0 || (expectedId && expectedId !== repo.id)) {
      throw new Error('The sync repository identity changed. Check the repository before reconnecting.');
    }
  }

  async function sync(connection, token, approval, preflight = false) {
    async function verifiedRepository() {
      const info = await (await api(endpoint(connection.login), token)).json();
      requirePrivateRepository(info, connection.repositoryId);
      return info;
    }

    const info = await verifiedRepository();
    if (!connection.repositoryId) {
      connection.repositoryId = info.id;
      await writeJson(stateFile, connection);
    }
    const result = await syncLibrary({
      library, installedAgents, login: connection.login, repository, branch: info.default_branch,
      review: { first: !connection.gitHead, identity: info.id, approval },
      token, request, pinned: connection.remoteSha, beforePush: verifiedRepository, onRestore,
    });
    review = result.review || null;
    retry = null;
    if (review) {
      await record(connection, { kind: 'review', conflicts: review.summary.conflicts, flagged: review.summary.flagged });
      publishStatus();
      return false;
    }
    const { remoteSha, hash, lastBackup, ...credentials } = connection;
    await writeJson(stateFile, { ...credentials, gitHead: result.commit,
      lastSync: new Date().toISOString(), pendingAgents: result.skipped });
    notice = { kind: 'success', text: 'Library synced.' };
    await record(connection, { kind: 'success', commit: result.commit, count: result.count,
      references: result.references, copies: result.copies });
    if (!preflight) await publication.afterSync(connection, token, result.commit);
    publishStatus();
    return true;
  }

  async function connect(result) {
    const credentials = issueCredentials(clientId, result);
    const token = credentials.accessToken;
    const user = await (await api('/user', token)).json();
    const login = user?.login;
    if (typeof login !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(login)) throw new Error('Couldn’t identify your GitHub account.');
    const saved = await readConnection(stateFile);
    const previous = typeof saved?.login === 'string' && saved.login.toLowerCase() === login.toLowerCase() ? saved : null;
    let repo = await api(endpoint(login), token, { nullable: true });
    if (!repo) {
      if (previous?.repositoryId) throw new Error('The sync repository is missing. Check the repository before reconnecting.');
      repo = await api('/user/repos', token, {
        method: 'POST', body: { name: repository, private: true, auto_init: true, description: 'Private Skills Father library' },
      });
    }
    const info = await repo.json();
    requirePrivateRepository(info, previous?.repositoryId);
    const connection = {
      ...credentials, login, repositoryId: info.id,
      gitHead: previous?.gitHead, remoteSha: previous?.remoteSha,
      lastSync: previous?.lastSync ?? null, pendingAgents: previous?.pendingAgents ?? [],
    };
    await writeJson(stateFile, connection);
    reauthorizationRequired = false;
    review = null;
    retry = null;
    await sync(connection, token);
  }

  function stopLogin() {
    if (!flow) return;
    const session = flow;
    flow = null;
    clearTimeout(session.timer);
    session.controller.abort();
    notice = null;
  }

  function schedulePoll(session) {
    const wait = Math.min(session.interval, session.expires - Date.now());
    session.timer = setTimeout(() => poll(session), Math.max(0, wait));
    session.timer.unref();
  }

  async function poll(session) {
    if (flow !== session) return;
    const expired = 'The device code has expired. Reconnect to get a new code.';
    let result;
    try {
      if (session.expires <= Date.now()) throw new Error(expired);
      result = await oauth('oauth/access_token', {
        client_id: clientId, device_code: session.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }, session.controller.signal);
      if (flow !== session) return;
      notice = null;
      if (result.error === 'slow_down') session.interval += 5000;
      if (result.error === 'authorization_pending' || result.error === 'slow_down') return schedulePoll(session);
      if (result.error === 'expired_token') throw new Error(expired);
      if (result.error === 'access_denied') throw new Error('GitHub authorization was denied. Reconnect to try again.');
      if (typeof result.access_token !== 'string' || !result.access_token) throw new Error('GitHub authorization wasn’t completed. Try reconnecting.');
    } catch (error) {
      if (flow !== session) return;
      if (error instanceof GitHubNetworkError && Date.now() < session.expires) {
        notice = { kind: 'error', text: 'GitHub connection interrupted. Retrying with the current code…' };
        return schedulePoll(session);
      }
      flow = null;
      notice = { kind: 'error', text: safeSyncMessage(error) };
      return;
    }

    // Only the token poll is retryable. Connecting can create a repository or sync the library.
    flow = null;
    work = 'connecting';
    try { await connect(result); }
    catch (error) {
      notice = { kind: 'error', text: safeSyncMessage(error) };
      await record(await readConnection(stateFile).catch(() => null), { kind: 'error', error: notice.text });
      publishStatus();
    }
    finally { work = null; }
  }

  async function synchronize(auto = false, approval) {
    if (work || flow || (auto && review)) return;
    let connection;
    work = 'syncing';
    try {
      connection = await readConnection(stateFile);
      if (!hasCredentials(connection)) return;
      if (auto) {
        if (!connection.gitHead || reauthorizationRequired) return;
        // Restarting close to the deadline must not postpone the check by a full interval.
        const remaining = (retry?.at ?? Date.parse(connection.lastSync) + syncInterval) - Date.now();
        if (remaining > 0) return Math.min(remaining, syncInterval);
      }
      notice = null;
      const token = await accessToken(connection);
      await withNetworkErrors(() => sync(connection, token, approval));
    } catch (error) {
      if (error instanceof GitHubAuthorizationError) reauthorizationRequired = true;
      // Retry a fresh transaction. Never replay an approval, login or first upload.
      const attempt = auto ? retry?.attempt ?? 0 : 0;
      retry = null;
      if (error instanceof GitHubNetworkError && connection?.gitHead && !review && !approval && !reauthorizationRequired) {
        const delay = retryDelays[attempt] ?? syncInterval;
        retry = { at: Date.now() + delay, attempt: attempt < retryDelays.length ? attempt + 1 : 0 };
        if (!auto) onRetry(delay);
      }
      notice = { kind: 'error', text: safeSyncMessage(error) };
      await record(connection, { kind: 'error', error: notice.text });
      publishStatus();
      if (retry) return Math.max(1, retry.at - Date.now());
    } finally {
      work = null;
    }
  }

  async function accessToken(connection) {
    if (!connection.expiresAt || connection.expiresAt > Date.now() + 60_000) return connection.accessToken;
    if (!connection.refreshToken || !clientPattern.test(connection.clientId || '')) throw new GitHubAuthorizationError();
    const result = await oauth('oauth/access_token', {
      client_id: connection.clientId, grant_type: 'refresh_token', refresh_token: connection.refreshToken,
    });
    Object.assign(connection, issueCredentials(connection.clientId, result));
    await writeJson(stateFile, connection);
    return connection.accessToken;
  }

  async function withAccount(run, readOnly = false) {
    const revision = statusRevision;
    const connection = await readConnection(stateFile);
    if (!hasCredentials(connection) || reauthorizationRequired || !connection.login) {
      throw new Error('Connect GitHub to share or subscribe.');
    }
    if (work || flow || revision !== statusRevision) throw new Error('Wait for GitHub sync to finish.');
    work = 'syncing';
    let released = false;
    try {
      const token = await accessToken(connection);
      // Token rotation writes the connection. Once that is done a read-only
      // catalog request must not consume a scheduled or manual private sync.
      if (readOnly) { work = null; released = true; }
      return await run(connection, token);
    } catch (error) {
      if (error instanceof GitHubAuthorizationError && revision === statusRevision) {
        reauthorizationRequired = true;
        publishStatus();
      }
      throw error;
    } finally {
      if (!released) work = null;
    }
  }
  const readAccount = (run) => withAccount(run, true);

  async function status() {
    const revision = statusRevision;
    const connection = await readConnection(stateFile);
    const entries = await history(connection);
    const sharing = await publication.status(connection);
    // A reconnect can finish during either read. Never pair old credentials with the new idle state.
    if (revision !== statusRevision) return status();
    return {
      review: review?.summary || null, history: entries, publication: sharing,
      configured, reauthorizationRequired: reauthorizationRequired || (!!connection && !hasCredentials(connection)),
      needsFirstSync: !!connection && !connection.gitHead,
      login: connection?.login || null, repository,
      lastSync: connection?.lastSync || null, retryAt: retry?.at ?? null, pendingAgents: connection?.pendingAgents || [],
      device: flow?.deviceCode ? { code: flow.userCode, expires: flow.expires } : null,
      working: flow && !flow.deviceCode ? 'authorizing' : work,
      notice,
    };
  }

  return {
    status,
    ...createGitHubSubscriptions({ api, library, installedAgents, withAccount, readAccount, onRestore }),
    previewPublication: publication.previewPublication,
    async publish(token) { await publication.publish(token); return status(); },
    async begin() {
      if (!configured) throw new Error('GitHub sync is unavailable in this build.');
      if (work || flow) return status();
      const session = { controller: new AbortController() };
      flow = session;
      notice = null;
      try {
        const device = await oauth('device/code', { client_id: clientId, scope: 'repo' }, session.controller.signal);
        if (flow !== session) return status();
        if (!device.device_code || !device.user_code || !Number.isFinite(device.expires_in) || device.expires_in <= 0) {
          throw new Error('Couldn’t get a GitHub device code.');
        }
        Object.assign(session, {
          deviceCode: device.device_code, userCode: device.user_code,
          expires: Date.now() + device.expires_in * 1000, interval: Math.max(1, Number(device.interval) || 5) * 1000,
        });
        schedulePoll(session);
      } catch (error) {
        if (flow === session) {
          flow = null;
          notice = { kind: 'error', text: safeSyncMessage(error) };
        }
      }
      return status();
    },
    cancel() { stopLogin(); return status(); },
    async disconnect() {
      if (work) throw new Error('Wait for sync to finish before disconnecting.');
      work = 'disconnecting';
      stopLogin();
      try {
        await fs.rm(stateFile, { force: true });
        await publication.disconnect();
        notice = null;
        review = null;
        retry = null;
        reauthorizationRequired = false;
        publishStatus();
      }
      finally { work = null; }
      return status();
    },
    async sync() { await synchronize(); return status(); },
    review: (token) => requireReview(token).detail,
    compare: (token, file) => requireReview(token).compare(file),
    async exportCopy(token, file, side, dir) {
      const target = await fs.realpath(dir);
      if (includesPath(await fs.realpath(library.directory), target)) throw new Error('Choose a folder outside the synced library.');
      return requireReview(token).exportCopy(file, side, target);
    },
    async copies(id) {
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)
          || !(await history(await readConnection(stateFile))).some((entry) => entry.copies === id)) throw new Error('This version could not be found.');
      return path.join(path.dirname(library.directory), 'conflict-copies', id);
    },
    async approve(token, choices, includeSensitive = false) {
      const pending = requireReview(token);
      if (!Array.isArray(choices) || choices.length !== pending.summary.conflicts) throw new Error('Choose a version for every conflict.');
      await synchronize(false, { proof: pending.proof, choices, includeSensitive });
      return status();
    },
    async tick() { return (await synchronize(true)) ?? syncInterval; },
  };
}

module.exports = { createGitHubBackup };
