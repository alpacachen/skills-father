const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createGitHubBackup } = require('../src/main/services/github-backup.cjs');

async function login(t, request) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-login-'));
  const backup = createGitHubBackup({ directory, request, clientId: 'TestClient12345' });
  t.after(async () => {
    await backup.cancel();
    await fs.rm(directory, { recursive: true, force: true });
  });
  return backup;
}

function device(code = 'NEXT-CODE') {
  return Response.json({ user_code: code, device_code: 'private-code', expires_in: 600, interval: 5 });
}

test('older sign-ins pause without reading the keychain and keep the sync baseline until a verified reconnect', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-reconnect-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'github-backup.json');
  const saved = { login: 'sample', repositoryId: 42, gitHead: 'a'.repeat(40), lastSync: new Date(0).toISOString(),
    pendingAgents: ['codex'], encrypted: 'old-ciphertext', credentialVersion: 1 };
  await fs.writeFile(file, JSON.stringify(saved));
  let calls = 0;
  let id = 43;
  let verified = 0;
  let changed = Promise.withResolvers();
  const backup = createGitHubBackup({
    directory, clientId: 'TestClient12345',
    onStatusChanged: () => changed.resolve(),
    async request(url) {
      calls++;
      if (url.endsWith('/device/code')) return device();
      if (url.endsWith('/oauth/access_token')) return Response.json({ access_token: 'replacement-token' });
      if (url.endsWith('/user')) return Response.json({ login: 'sample' });
      if (url.endsWith('/skills-father-backup')) {
        // Stop the subsequent sync so the preserved baseline can be checked.
        if (id === 42 && ++verified > 1) return new Response(null, { status: 503 });
        return Response.json({ id, private: true, default_branch: 'main' });
      }
      assert.fail('Unexpected request');
    },
  });
  const status = await backup.status();
  assert.equal(status.reauthorizationRequired, true);
  assert.equal(status.login, saved.login);
  assert(!JSON.stringify(status).includes(saved.encrypted));
  await backup.tick();
  assert.equal((await backup.sync()).notice, null);
  assert.equal(calls, 0);
  await backup.begin();
  await backup.cancel();
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), saved);

  await backup.begin();
  t.mock.timers.tick(5000);
  await changed.promise;
  assert.equal((await backup.status()).reauthorizationRequired, true);
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), saved);

  id = 42;
  changed = Promise.withResolvers();
  await backup.begin();
  // Hold one status read across the verified reconnect, as can happen on a slow filesystem.
  const started = Promise.withResolvers();
  const readFile = fs.readFile;
  t.mock.method(fs, 'readFile', async (...args) => {
    const bytes = await readFile(...args);
    started.resolve();
    await changed.promise;
    return bytes;
  }, { times: 1 });
  const pending = backup.status();
  await started.promise;
  t.mock.timers.tick(5000);
  const result = await pending;
  assert.equal(result.working, null);
  assert.equal(result.reauthorizationRequired, false);
  assert.equal(result.lastSync, saved.lastSync);
  assert.deepEqual(result.pendingAgents, saved.pendingAgents);
  const updated = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(updated.gitHead, saved.gitHead);
  assert.equal(updated.accessToken, 'replacement-token');
  assert(!Object.hasOwn(updated, 'encrypted'));
  assert(!JSON.stringify(result).includes(updated.accessToken));
});

test('a device request timeout leaves a useful notice and allows immediate retry', async (t) => {
  let calls = 0;
  const backup = await login(t, async () => {
    if (++calls === 1) throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
    return device();
  });
  const failure = await backup.begin();
  assert.equal(failure.working, null);
  assert.equal(failure.device, null);
  assert.match(failure.notice.text, /timed out/);
  const next = await backup.begin();
  assert.equal(next.notice, null);
  assert.equal(next.device.code, 'NEXT-CODE');
});

test('missing or unreadable sign-in data never sends a token or a parser excerpt to the renderer', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-credentials-'));
  t.after(() => fs.rm(directory, { force: true, recursive: true }));
  const file = path.join(directory, 'github-backup.json');
  let requests = 0;
  const backup = createGitHubBackup({ directory, clientId: 'TestClient12345', request: () => { requests++; } });
  assert.equal((await backup.status()).reauthorizationRequired, false);
  for (const data of [
    JSON.stringify({ login: 'sample', encrypted: 'fixture-secret' }),
    JSON.stringify({ login: 'sample', credentialVersion: 2, accessToken: '', refreshToken: 'fixture-secret' }),
    '{"accessToken":fixture-secret}',
  ]) {
    await fs.writeFile(file, data);
    const status = await backup.sync();
    assert.equal(status.reauthorizationRequired, true);
    assert(!JSON.stringify(status).includes('fixture-secret'));
    assert.equal(await fs.readFile(file, 'utf8'), data);
  }
  assert.equal(requests, 0);
});

test('cancel aborts the initial request and a late response cannot replace a newer code', async (t) => {
  const pending = Promise.withResolvers();
  let firstSignal;
  const backup = await login(t, async (_, { signal }) => {
    if (firstSignal) return device();
    firstSignal = signal;
    return pending.promise;
  });
  const first = backup.begin();
  assert.equal((await backup.status()).working, 'authorizing');
  assert.equal((await backup.cancel()).working, null);
  assert.equal(firstSignal.aborted, true);
  assert.equal((await backup.begin()).device.code, 'NEXT-CODE');
  pending.resolve(device('LATE-CODE'));
  await first;
  assert.equal((await backup.status()).device.code, 'NEXT-CODE');
});

test('polling keeps the device code after a network interruption and stops on denial', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let polls = 0;
  const backup = await login(t, async (url) => {
    if (url.endsWith('/device/code')) return device();
    if (++polls === 1) throw new Error('net::ERR_CONNECTION_RESET');
    if (polls === 2) return Response.json({ error: 'authorization_pending' });
    return Response.json({ error: 'access_denied' });
  });
  await backup.begin();
  async function nextPoll() {
    t.mock.timers.tick(5000);
    return backup.status();
  }
  const interrupted = await nextPoll();
  assert.equal(interrupted.device.code, 'NEXT-CODE');
  assert.match(interrupted.notice.text, /retry/i);
  assert.equal((await nextPoll()).notice, null);
  const denied = await nextPoll();
  assert.equal(denied.device, null);
  assert.match(denied.notice.text, /denied/);
  await nextPoll();
  assert.equal(polls, 3);
});

test('a slow-down response delays polling and network errors cannot extend the code lifetime', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let polls = 0;
  const backup = await login(t, async (url) => {
    if (url.endsWith('/device/code')) {
      return Response.json({ user_code: 'TEST-CODE', device_code: 'private-code', expires_in: 17, interval: 5 });
    }
    if (++polls === 1) return Response.json({ error: 'slow_down' });
    return new Response(null, { status: 503 });
  });
  await backup.begin();
  t.mock.timers.tick(5000);
  await backup.status();
  t.mock.timers.tick(9999);
  assert.equal(polls, 1);
  t.mock.timers.tick(1);
  assert.equal((await backup.status()).device.code, 'TEST-CODE');
  t.mock.timers.tick(2000);
  const expired = await backup.status();
  assert.equal(expired.device, null);
  assert.match(expired.notice.text, /expired/);
  assert.equal(polls, 2);
});
