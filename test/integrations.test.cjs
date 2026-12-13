const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { createGitHubBackup } = require('../src/main/services/github-backup.cjs');
const { latestRelease } = require('../src/main/services/integrations.cjs');
const { createLibrary } = require('../src/main/services/library.cjs');
const { gitServer } = require('./helpers/git.cjs');
const { issueCredentials } = require('../src/main/services/github-credentials.cjs');

test('author images use only the avatar CDN and never require the GitHub REST API', async () => {
  const { githubAvatarUrl } = await import('../src/renderer/marketIdentity.mts');
  assert.equal(githubAvatarUrl('Example-Owner'), 'https://avatars.githubusercontent.com/example-owner?s=64');
  for (const value of [undefined, '', 'a'.repeat(40), 'owner/..', 'a?b', 'example.org', 'a@b']) {
    assert.equal(githubAvatarUrl(value), undefined);
  }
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

test('sync refreshes an expired token and refuses to write to public or replaced repositories', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-refresh-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const clientId = 'TestClient12345';
  const file = path.join(dir, 'github-backup.json');
  const server = await gitServer(dir);
  await server.seed({ 'README.md': 'Sample' });
  await fs.writeFile(file, JSON.stringify({
    login: 'sample', repositoryId: 42,
    ...issueCredentials(clientId, { access_token: 'old', refresh_token: 'refresh', expires_in: 0 }),
  }));
  let lastRequest;
  let refreshed = 0;
  let pushes = 0;
  let repo = { id: 42, private: true, default_branch: 'main' };
  const request = async (url, options) => {
    if (url === 'https://github.com/login/oauth/access_token') {
      assert.equal(options.body.get('client_id'), clientId);
      assert.equal(options.body.get('grant_type'), 'refresh_token');
      assert.equal(options.body.get('refresh_token'), 'refresh');
      refreshed++;
      return Response.json({ access_token: 'new', refresh_token: 'new-refresh', expires_in: 3600 });
    }
    if (url.includes('.git/')) {
      assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from('x-access-token:new').toString('base64'));
      if (url.endsWith('/git-receive-pack')) pushes++;
      return server.request(url, options);
    }
    assert.equal(options.headers.Authorization, 'Bearer new');
    lastRequest = url;
    if (url.endsWith('/skills-father-backup')) return Response.json(repo);
    assert.fail('Unexpected GitHub URL');
  };
  const service = createGitHubBackup({ directory: dir, clientId, request, installedAgents: async () => [],
    library: createLibrary(path.join(dir, 'library')),
  });
  const initial = await service.sync();
  assert.equal(initial.review.first, true);
  assert.equal(pushes, 0);
  assert.equal((await service.approve(initial.review.token, [])).notice.kind, 'success');
  assert.equal(refreshed, 1);
  assert.equal(pushes, 1);
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(saved.accessToken, 'new');
  assert.equal(saved.refreshToken, 'new-refresh');
  assert(!JSON.stringify(await service.status()).includes('new-refresh'));
  for (repo of [{ id: 42, private: false }, { id: 43, private: true }]) {
    assert.equal((await service.sync()).notice.kind, 'error');
    assert(lastRequest.endsWith('/skills-father-backup'));
    assert.equal(pushes, 1);
  }
});

test('device authorization creates a private repository, syncs files to a second profile', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-sync-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const oauthClient = 'TestClient12345';
  const oauthToken = 'test-token-0123456789';
  const profileOne = path.join(dir, 'one');
  const profileTwo = path.join(dir, 'two');
  let exists = false;
  const server = await gitServer(dir);
  await server.seed({ 'README.md': 'Private library' });
  let pushes = 0;
  let restored = 0;
  async function request(url, options) {
    const { pathname, hostname } = new URL(url);
    if (pathname.includes('.git/')) {
      if (url.endsWith('/git-receive-pack')) pushes++;
      return server.request(url, options);
    }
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
      return Response.json({ private: true, id: 12345, default_branch: 'main' });
    }
    const repo = '/repos/sample/skills-father-backup';
    if (pathname === repo) return exists ? Response.json({ private: true, id: 12345, default_branch: 'main' }) : new Response(null, { status: 404 });
    assert.fail('Unexpected GitHub URL');
  }

  const installedAgents = async () => [];
  const library = createLibrary(path.join(profileOne, 'library'));
  await fs.mkdir(library.directory, { recursive: true });
  await fs.writeFile(path.join(library.directory, 'notes'), 'First');
  const options = { directory: profileOne, clientId: oauthClient, request, installedAgents, library };
  const first = createGitHubBackup(options);
  const device = await first.begin();
  assert.equal(device.device.code, 'ABCD-1234');
  assert(!JSON.stringify(device).includes('secret-device-code'));

  async function completed(backup) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = await backup.status();
      if ((state.notice || state.review) && !state.working && !state.device) return state;
      await delay(50);
    }
    assert.fail('GitHub login did not complete');
  }

  const review = await completed(first);
  assert.equal(review.review.first, true);
  assert.equal(review.lastSync, null);
  assert.equal(pushes, 0);
  assert(first.review(review.review.token).files.some((file) => file.path === 'notes'));
  const connection = await first.approve(review.review.token, []);
  assert.equal(connection.login, 'sample');
  assert.equal(connection.notice.kind, 'success');
  assert(connection.lastSync);
  assert.equal(pushes, 1);
  const file = path.join(profileOne, 'github-backup.json');
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(saved.accessToken, oauthToken);
  assert.equal(saved.refreshToken, null);
  assert(!Object.hasOwn(saved, 'encrypted'));
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert(!JSON.stringify(connection).includes(oauthToken));
  assert(!(await fs.readFile(path.join(profileOne, 'github-sync-history.json'), 'utf8')).includes(oauthToken));
  const restarted = createGitHubBackup(options);
  await fs.writeFile(path.join(library.directory, 'notes'), 'Second');
  await restarted.tick();
  assert.equal(pushes, 1);
  assert.equal((await restarted.sync()).notice.kind, 'success');
  assert.equal(pushes, 2);
  assert(!server.git('ls-tree', '-r', '--name-only', 'HEAD').toString().includes('github-backup.json'));
  assert(!server.git('show', 'HEAD:.skills-father.yml').toString().includes(oauthToken));

  const other = createLibrary(path.join(profileTwo, 'library'));
  const second = createGitHubBackup({ directory: profileTwo, clientId: oauthClient, request, installedAgents,
    onRestore: () => { restored++; }, library: other });
  await second.begin();
  const recovered = await completed(second);
  assert.equal(recovered.notice.kind, 'success');
  assert.equal(await fs.readFile(path.join(other.directory, 'notes'), 'utf8'), 'Second');
  assert.equal(restored, 1);
  assert.equal(pushes, 2);
  assert.equal((await restarted.disconnect()).login, null);
  await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(library.directory, 'notes'), 'utf8'), 'Second');
});
