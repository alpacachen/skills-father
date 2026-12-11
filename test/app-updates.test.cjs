const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createAppUpdates, publishedRepository } = require('../src/main/services/app-updates.cjs');
const { createIntegrations } = require('../src/main/services/integrations.cjs');

test('official updates use the packaged GitHub repository regardless of user settings', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-feed-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const feed = path.join(dir, 'app-update.yml');
  assert.equal(publishedRepository(true, 'win32', dir), '');
  await fs.writeFile(feed, 'provider: github\nowner: project-owner\nrepo: desktop\n');
  assert.equal(publishedRepository(true, 'win32', dir), 'project-owner/desktop');
  assert.equal(publishedRepository(true, 'darwin', dir), 'project-owner/desktop');
  assert.equal(publishedRepository(false, 'darwin', dir), '');
  const integrations = createIntegrations(dir, 'project-owner/desktop');
  await fs.writeFile(path.join(dir, 'integrations.json'), JSON.stringify({ releaseRepository: 'other/project' }));
  assert.equal((await integrations.read()).releaseRepository, 'project-owner/desktop');
  assert.equal((await integrations.save({ releaseRepository: 'other/project' })).releaseRepository, 'project-owner/desktop');
  await fs.appendFile(feed, 'host: example.test\n');
  assert.equal(publishedRepository(true, 'darwin', dir), '');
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
  const service = createAppUpdates({ current: '0.1.1', officialRepository: 'owner/project', updater,
    onChange: (status) => changes.push(status.status), openExternal: async () => assert.fail('unexpected browser') });
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowDowngrade, false);
  await Promise.all([service.check('untrusted/project'), service.check('owner/project')]);
  assert.equal(checks, 1);
  assert.equal(service.status().action, 'download');
  service.install();
  assert.equal(installs, 0);
  const download = service.download();
  updater.emit('download-progress', { percent: 63.456 });
  assert.equal(service.status().percent, 63);
  await service.check('owner/project');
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
  const service = createAppUpdates({ current: '0.1.1', officialRepository: 'owner/project', updater,
    onChange: () => {}, openExternal: async (url) => urls.push(url) });
  await service.check('untrusted/project');
  await service.download();
  assert.equal(service.status().issue, 'download');
  await service.download();
  service.install();
  assert.equal(service.status().issue, 'install');
  await service.openRelease('untrusted/project');
  assert.deepEqual(urls, ['https://github.com/owner/project/releases/tag/v0.2.0']);
});

test('a missing native manifest uses the manual release page', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const updater = new EventEmitter();
  updater.checkForUpdates = async () => { throw new Error('missing manifest'); };
  updater.downloadUpdate = async () => assert.fail('manual release must not download through the updater');
  const service = createAppUpdates({ current: '0.1.1', officialRepository: 'owner/project', updater,
    onChange: () => {}, openExternal: async () => {},
    findRelease: async () => ({ current: '0.1.1', status: 'available', version: '0.2.0', url: 'https://github.com/owner/project/releases/tag/v0.2.0' }) });
  await service.check('owner/project');
  await service.download();
  assert.equal(service.status().action, 'release');
});

test('an older manual repository lookup cannot overwrite the current setting', async () => {
  const urls = [];
  let finishOld;
  const response = (repository) => ({ current: '0.1.1', status: 'available', version: '0.2.0',
    url: `https://github.com/${repository}/releases/tag/v0.2.0` });
  const service = createAppUpdates({ current: '0.1.1', officialRepository: '', onChange: () => {},
    openExternal: async (url) => urls.push(url),
    findRelease: (repository) => repository === 'old/project'
      ? new Promise((resolve) => { finishOld = () => resolve(response(repository)); })
      : Promise.resolve(response(repository)) });
  const old = service.check('old/project');
  await service.check('new/project');
  finishOld();
  await old;
  await service.openRelease('old/project');
  await service.openRelease('new/project');
  assert.deepEqual(urls, ['https://github.com/new/project/releases/tag/v0.2.0']);
});
