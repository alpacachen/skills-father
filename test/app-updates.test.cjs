const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createAppUpdates, nativeUpdateRepository } = require('../src/main/services/app-updates.cjs');

test('only packaged Windows builds use native updates from an HTTPS GitHub feed', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-feed-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const feed = path.join(dir, 'app-update.yml');
  assert.equal(nativeUpdateRepository(true, 'win32', dir), '');
  await fs.writeFile(feed, 'provider: github\nowner: project-owner\nrepo: desktop\n');
  assert.equal(nativeUpdateRepository(true, 'win32', dir), 'project-owner/desktop');
  assert.equal(nativeUpdateRepository(true, 'darwin', dir), '');
  assert.equal(nativeUpdateRepository(false, 'win32', dir), '');
  assert.equal(nativeUpdateRepository(false, 'darwin', dir), '');
  await fs.appendFile(feed, 'host: example.test\n');
  assert.equal(nativeUpdateRepository(true, 'win32', dir), '');
});

test('native update checks share one request, download with progress and install on demand', async () => {
  const updater = new EventEmitter();
  let checks = 0;
  let finishDownload;
  let installs = 0;
  updater.checkForUpdates = async () => {
    checks += 1;
    return { isUpdateAvailable: true, updateInfo: { version: '0.2.0' } };
  };
  updater.downloadUpdate = () => new Promise((resolve) => { finishDownload = resolve; });
  updater.quitAndInstall = () => { installs += 1; };
  const changes = [];
  const service = createAppUpdates({ current: '0.1.1', repository: 'owner/project', updater,
    onChange: (status) => changes.push(status.status), openExternal: async () => assert.fail('unexpected browser') });
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowDowngrade, false);
  await Promise.all([service.check(), service.check()]);
  assert.equal(checks, 1);
  assert.equal(service.status().action, 'download');
  service.install();
  assert.equal(installs, 0);
  const download = service.download();
  updater.emit('download-progress', { percent: 63.456 });
  assert.equal(service.status().percent, 63);
  await service.check();
  assert.equal(checks, 1);
  finishDownload([]);
  await download;
  assert.equal(service.status().status, 'ready');
  service.install();
  service.install();
  assert.equal(installs, 1);
  assert.deepEqual(changes, ['checking', 'available', 'downloading', 'downloading', 'ready', 'installing']);
});

test('native download failure can retry and an installer error leaves a manual release link', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { version: '0.2.0' } });
  let attempt = 0;
  updater.downloadUpdate = async () => { if (++attempt === 1) throw new Error('network'); };
  updater.quitAndInstall = () => { updater.emit('error', new Error('installer')); };
  const urls = [];
  const service = createAppUpdates({ current: '0.1.1', repository: 'owner/project', updater,
    onChange: () => {}, openExternal: async (url) => urls.push(url) });
  await service.check();
  await service.download();
  assert.equal(service.status().issue, 'download');
  await service.download();
  service.install();
  assert.equal(service.status().issue, 'install');
  await service.openRelease();
  assert.deepEqual(urls, ['https://github.com/owner/project/releases/tag/v0.2.0']);
});

test('a missing native manifest uses the manual release page', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => { throw new Error('missing manifest'); };
  updater.downloadUpdate = async () => assert.fail('manual release must not download through the updater');
  const service = createAppUpdates({ current: '0.1.1', repository: 'owner/project', updater,
    onChange: () => {}, openExternal: async () => {},
    findRelease: async () => ({ current: '0.1.1', status: 'available', version: '0.2.0', url: 'https://github.com/owner/project/releases/tag/v0.2.0' }) });
  await service.check();
  await service.download();
  assert.equal(service.status().action, 'release');
});

test('macOS and development builds offer the release page without a native download or install', async () => {
  const urls = [];
  const service = createAppUpdates({ current: '0.1.1', repository: 'owner/project', onChange: () => {},
    openExternal: async (url) => urls.push(url),
    findRelease: async (repository) => {
      assert.equal(repository, 'owner/project');
      return { current: '0.1.1', status: 'available', version: '0.2.0',
        url: 'https://github.com/owner/project/releases/tag/v0.2.0' };
    } });
  await service.check();
  assert.equal(service.status().action, 'release');
  await service.download();
  service.install();
  assert.equal(service.status().status, 'available');
  await service.openRelease();
  assert.deepEqual(urls, ['https://github.com/owner/project/releases/tag/v0.2.0']);
});
