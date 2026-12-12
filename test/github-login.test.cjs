const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createGitHubBackup } = require('../src/main/services/github-backup.cjs');

async function login(t, request) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-login-'));
  const backup = createGitHubBackup({
    directory, request, clientId: 'TestClient12345',
    safeStorage: { isEncryptionAvailable: () => true },
  });
  t.after(async () => {
    await backup.cancel();
    await fs.rm(directory, { recursive: true, force: true });
  });
  return backup;
}

function device(code = 'NEXT-CODE') {
  return Response.json({ user_code: code, device_code: 'private-code', expires_in: 600, interval: 5 });
}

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
