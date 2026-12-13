const assert = require('node:assert/strict');
const test = require('node:test');
const { build } = require('../package.json');
const { releaseRepository } = require('../src/main/services/app-config.cjs');
const { SparkleUpdater } = require('../src/main/services/sparkle.cjs');
const { createAppUpdates } = require('../src/main/services/app-updates.cjs');
const { appcast } = require('../scripts/sparkle/appcast.cjs');

test('Sparkle trusts the stable GitHub feed and verifies both signatures before extraction', () => {
  const info = build.mac.extendInfo;
  assert.equal(info.SUFeedURL, 'https://github.com/' + releaseRepository + '/releases/latest/download/appcast.xml');
  assert.equal(Buffer.from(info.SUPublicEDKey, 'base64').length, 32);
  assert.equal(info.SURequireSignedFeed, true);
  assert.equal(info.SUSignedFeedFailureExpirationInterval, 0);
  assert.equal(info.SUVerifyUpdateBeforeExtraction, true);
  assert.equal(info.SUEnableAutomaticChecks, false);
  assert.equal(info.SUAutomaticallyUpdate, false);
  assert.equal(build.afterSign, 'scripts/sparkle/embed.cjs');
});

test('the signed appcast uses a stable version and a versioned DMG', () => {
  const url = 'https://github.com/owner/repository/releases/download/v1.2.3/Skills-Father-1.2.3-mac-universal.dmg';
  const input = { url, release: '1.2.3', length: 2048, signature: Buffer.alloc(64).toString('base64') };
  const feed = appcast(input);
  assert.ok(feed.includes('url="' + url + '" length="2048"'));
  assert.ok(feed.includes('<sparkle:version>1.2.3</sparkle:version>'));
  assert.ok(feed.includes('sparkle:edSignature="' + input.signature + '"'));
  for (const override of [{ release: '1.2.4-rc' }, { url: 'http://example.org/package.dmg' },
    { length: -1 }, { url: url + '" bad="test' }, { signature: '' }]) {
    assert.throws(() => appcast({ ...input, ...override }));
  }
});

function setup(t, run) {
  t.mock.method(console, 'warn', () => {});
  const opened = [];
  const current = '1.0.0';
  const url = 'https://github.com/owner/app/releases/tag/v1.0.1';
  const service = createAppUpdates({ current, repository: 'owner/app', updater: new SparkleUpdater(run),
    onChange() {}, openExternal: async (page) => opened.push(page),
    findRelease: async () => ({ status: 'available', current, version: '1.0.1', url }) });
  return { service, opened, url };
}

test('a missing addon, unavailable feed or failed signature check never starts a native download', async (t) => {
  for (const failure of [() => { throw new Error('module unavailable'); }, () => ({ phase: 'error' })]) {
    const { service, opened, url } = setup(t, failure);
    await service.check();
    assert.equal(service.status().action, 'release');
    await service.download();
    service.install();
    await service.openRelease();
    assert.deepEqual(opened, [url]);
  }
});

test('retry starts a fresh check and cannot silently switch the selected version', async (t) => {
  let downloads = 0;
  let checks = 0;
  const { service, opened, url } = setup(t, (action) => {
    if (action === 'check') return { phase: 'available', version: '1.0.' + ++checks };
    if (action === 'status' && !downloads) return { phase: 'available' };
    if (action === 'download') downloads++;
    return { phase: 'error', issue: 'rejected signature' };
  });
  await service.check();
  await service.download();
  assert.equal(service.status().issue, 'download');
  await service.download();
  assert.equal(checks, 2);
  assert.equal(downloads, 1);
  assert.equal(service.status().issue, 'manual');
  await service.openRelease();
  assert.deepEqual(opened, [url]);
});

test('Sparkle reuses a staged update and handles asynchronous restart errors', async (t) => {
  const { service } = setup(t, (action) => action === 'check'
    ? { phase: 'ready', version: '1.0.1' } : { phase: 'error', issue: 'cannot restart' });
  await service.check();
  assert.equal(service.status().status, 'ready');
  service.install();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.status().issue, 'install');
  assert.equal(service.status().action, 'release');
});

test('Sparkle cancels a stalled check and rejects prereleases and downgrades', async (t) => {
  const commands = [];
  const updater = new SparkleUpdater(action => { commands.push(action); return { phase: 'checking' }; });
  await assert.rejects(updater.wait('check', ['current'], 0), /timed out/);
  assert.deepEqual(commands, ['check', 'cancel']);
  for (const version of ['0.9.0', '1.1.0-beta', '1.0.0', 'invalid']) {
    const { service } = setup(t, () => ({ phase: 'available', version }));
    await service.check();
    assert.equal(service.status().status, 'current');
  }
});
