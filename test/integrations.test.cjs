const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createGitHubBackup } = require('../src/main/services/github-backup.cjs');
const { createGitHubAvatarLookup, latestRelease } = require('../src/main/services/integrations.cjs');

test('GitHub avatar lookup shares requests for the same author and accepts only the avatar CDN', async () => {
  const requests = [];
  const lookup = createGitHubAvatarLookup(async (url) => {
    requests.push(url);
    return Response.json({ avatar_url: url.endsWith('/owner')
      ? 'https://avatars.githubusercontent.com/u/123?v=4' : 'https://other.example/123' });
  });
  const avatar = 'https://avatars.githubusercontent.com/u/123?v=4&s=64';
  assert.deepEqual(await Promise.all([lookup('Owner'), lookup('owner')]), [avatar, avatar]);
  assert.equal(await lookup('owner/..'), undefined);
  assert.equal(await lookup('other'), undefined);
  assert.deepEqual(requests, ['https://api.github.com/users/owner', 'https://api.github.com/users/other']);
});

test('release checks compare stable SemVer and use the configured public GitHub repository', async () => {
  const update = await latestRelease('owner/project', '1.9.0', async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/owner/project/releases/latest');
    assert.equal(options.redirect, 'error');
    return Response.json({ tag_name: 'v1.10.0', html_url: 'https://example.test/' });
  });
  assert.deepEqual(update, { status: 'available', current: '1.9.0', version: '1.10.0', url: 'https://github.com/owner/project/releases/tag/v1.10.0' });
  for (const tag_name of ['v1.10.0-beta.1', 'nightly', 'v1.11.0']) {
    const result = await latestRelease('owner/project', '1.10.0', async () => Response.json({ tag_name, prerelease: tag_name === 'v1.11.0' }));
    assert.equal(result.status, 'no-release');
  }
  assert.equal((await latestRelease('owner/project', '1.10.0', async () => Response.json({ tag_name: 'v1.9.0' }))).status, 'current');
  assert.equal((await latestRelease('owner/project', '1.10.0', async () => new Response(null, { status: 404 }))).status, 'no-release');
  assert.equal((await latestRelease('owner/..', '1.10.0', async () => assert.fail('invalid repo requested'))).status, 'unconfigured');
});

test('device authorization creates a private repository, backs up and recovers to a second profile', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-sync-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const oauthClient = 'TestClient12345';
  const oauthToken = 'test-token-0123456789';
  const profileOne = path.join(dir, 'one');
  const profileTwo = path.join(dir, 'two');
  let exists = false;
  let file;
  let rawDownload = false;
  let puts = 0;
  let restored = 0;
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value).reverse(),
    decryptString: (value) => Buffer.from(value).reverse().toString(),
  };
  async function request(url, options) {
    const { pathname, hostname } = new URL(url);
    if (hostname === 'github.com') {
      assert.equal(options.body.get('client_id'), oauthClient);
      if (pathname === '/login/device/code') {
        assert.equal(options.body.get('scope'), 'repo');
        return Response.json({ device_code: 'secret-device-code', user_code: 'ABCD-1234', expires_in: 600, interval: 1 });
      }
      assert.equal(pathname, '/login/oauth/access_token');
      assert.equal(options.body.get('device_code'), 'secret-device-code');
      return Response.json({ access_token: oauthToken });
    }
    assert.equal(hostname, 'api.github.com');
    assert.equal(options.headers.Authorization, `Bearer ${oauthToken}`);
    if (pathname === '/user') return Response.json({ login: 'sample' });
    if (pathname === '/user/repos') {
      assert.equal(options.method, 'POST');
      assert.equal(JSON.parse(options.body).private, true);
      exists = true;
      return Response.json({ private: true });
    }
    const repo = '/repos/sample/skills-father-backup';
    if (pathname === repo) return exists ? Response.json({ private: true }) : new Response(null, { status: 404 });
    if (pathname === `${repo}/git/blobs/${file?.sha}`) {
      assert.equal(options.headers.Accept, 'application/vnd.github.raw+json');
      return new Response(Buffer.from(file.content, 'base64'));
    }
    assert.equal(pathname, `${repo}/contents/skills-father.snapshot.json.gz`);
    if (options.method === 'PUT') {
      const body = JSON.parse(options.body);
      assert.equal(body.sha, file?.sha);
      const content = Buffer.from(body.content, 'base64');
      file = { type: 'file', encoding: 'base64', sha: String(++puts).repeat(40), size: content.length, content: body.content };
      return Response.json({ content: { sha: file.sha } });
    }
    if (!file) return new Response(null, { status: 404 });
    return Response.json(rawDownload ? { ...file, encoding: 'none', content: '' } : file);
  }

  const firstBytes = Buffer.from('snapshot 1');
  let bytes = firstBytes;
  const installedAgents = async () => ['codex'];
  const skill = { id: 'first-skill' };
  const first = createGitHubBackup({ directory: profileOne, request, safeStorage, installedAgents,
    library: { list: async () => ({ skills: [skill] }), snapshot: async () => bytes } });
  const device = await first.begin(oauthClient);
  assert.equal(device.device.code, 'ABCD-1234');
  assert(!JSON.stringify(device).includes('secret-device-code'));

  async function completed(backup) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = await backup.status();
      if (state.notice && !state.working && !state.device) return state;
      await delay(50);
    }
    assert.fail('GitHub login did not complete');
  }

  const connection = await completed(first);
  assert.equal(connection.login, 'sample');
  assert.equal(connection.notice.kind, 'success');
  assert(connection.lastBackup);
  assert.equal(puts, 1);
  const credential = JSON.parse(await fs.readFile(path.join(profileOne, 'github-backup.json'), 'utf8')).encrypted;
  assert.notEqual(Buffer.from(credential, 'base64').toString(), oauthToken);
  bytes = Buffer.from('snapshot 2');
  await first.tick();
  assert.equal(puts, 1);
  assert.equal((await first.backup()).notice.kind, 'success');
  assert.equal(puts, 2);

  rawDownload = true;
  let received;
  const second = createGitHubBackup({ directory: profileTwo, request, safeStorage, installedAgents,
    onRestore: () => { restored++; },
    library: {
      list: async () => ({ skills: received ? [skill] : [] }),
      snapshot: async () => received,
      restore: async (content, agents) => {
        assert.deepEqual(agents, ['codex']);
        received = content;
        return { count: 1, skipped: ['codex'] };
      },
    } });
  await second.begin(oauthClient);
  const recovered = await completed(second);
  assert.deepEqual(received, bytes);
  assert.equal(restored, 1);
  assert.deepEqual(recovered.pendingAgents, ['codex']);
  assert.equal(puts, 2);
  rawDownload = false;
  file.sha = 'f'.repeat(40);
  file.content = firstBytes.toString('base64');
  assert.equal((await first.backup()).notice.kind, 'error');
  assert.equal(puts, 2);
});
