const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { signFeed, testKeyPair } = require('./appcast.cjs');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

function configure(app, feed, publicKey) {
  const plist = path.join(app, 'Contents/Info.plist');
  // Only the origin and test public key may differ from the shipped configuration.
  const values = { SUFeedURL: feed, SUPublicEDKey: publicKey };
  for (const [key, value] of Object.entries(values)) {
    execFileSync('plutil', ['-replace', key, '-string', String(value), plist]);
  }
  execFileSync('codesign', ['--force', '--sign', '-', '--preserve-metadata=entitlements,flags', '--timestamp=none', app]);
  verify(app);
}

function verify(app) {
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--all-architectures', app]);
  for (const arch of ['arm64', 'x86_64']) {
    const { stderr } = spawnSync('codesign',
      ['--display', '--arch', arch, '--verbose=4', app], { encoding: 'utf8' });
    assert.match(stderr, /^Signature=adhoc$/m);
  }
}

function publish(work, root, origin, oldApp, newApp) {
  const keys = testKeyPair();
  for (const app of [oldApp, newApp]) configure(app, origin + '/appcast.xml', keys.publicKey);
  const image = path.join(root, 'update.dmg');
  execFileSync('hdiutil', ['create', '-quiet', '-format', 'UDZO', '-imagekey', 'zlib-level=1',
    '-volname', 'Skills Father Trial', '-srcfolder', path.dirname(newApp), image]);
  execFileSync('hdiutil', ['verify', '-quiet', image]);
  const feed = path.join(root, 'appcast.xml');
  signFeed({ ...keys, sdk: path.join(work, 'sparkle'), image, feed, url: origin + '/update.dmg', release: '0.1.3' });

}

function prepare(root, oldApp) {
  const app = path.join(root, path.basename(oldApp));
  execFileSync('ditto', [oldApp, app]);
  fs.writeFileSync(path.join(root, '.skills-father-trial'), '');
  fs.mkdirSync(path.join(root, 'home'));
  fs.mkdirSync(path.join(root, 'bin'));
  fs.writeFileSync(path.join(root, 'bin/codex'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const library = path.join(root, 'profile/library');
  const name = 'trial-skill';
  fs.mkdirSync(path.join(library, 'skills', name), { recursive: true });
  fs.writeFileSync(path.join(library, 'skills', name, 'SKILL.md'), '---\nname: trial-skill\ndescription: Trial\n---\n');
  fs.writeFileSync(path.join(library, 'library.json'), JSON.stringify({
    tags: [{ id: 'trial', name: 'Trial' }], presets: {}, links: {},
    skills: [{ name, id: randomUUID(), key: 'local:trial-skill', tags: ['trial'], description: 'Trial' }],
  }));
  return app;
}

async function exercise(work, oldApp, newApp, arch = process.arch) {
  const root = fs.mkdtempSync(path.join(work, 'run-'));
  console.log('Starting the ' + arch + ' update trial');
  let downloads = 0;
  const server = http.createServer((request, response) => {
    const url = request.url.split('?')[0];
    if (url !== '/appcast.xml' && url !== '/update.dmg') return response.writeHead(404).end();
    const file = path.join(root, url);
    const archive = url === '/update.dmg';
    response.writeHead(200, {
      'Content-Type': archive ? 'application/octet-stream' : 'application/rss+xml',
      'Content-Length': fs.statSync(file).size,
      'Cache-Control': 'no-store',
    });
    const stream = fs.createReadStream(file);
    if (archive && ++downloads === 1) {
      // Preserve the signed length and change one byte of the download.
      console.log('Sending a corrupted DMG. Expect a signature error before the automatic retry.');
      stream.once('data', (chunk) => { chunk[0] ^= 1; });
    }
    stream.pipe(response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let child;
  try {
    publish(work, root, 'http://127.0.0.1:' + server.address().port, oldApp, newApp);
    const app = prepare(root, oldApp);
    const log = path.join(root, 'events.log');
    fs.writeFileSync(log, '');
    const executable = path.join(app, 'Contents/MacOS/Skills Father Trial');
    child = spawn('/usr/bin/arch', [arch === 'x64' ? '-x86_64' : '-arm64', executable, '--user-data-dir=' + path.join(root, 'profile')], {
      cwd: root, stdio: 'inherit', env: { HOME: path.join(root, 'home'), PATH: '/usr/bin:/bin' },
    });
    child.on('error', (error) => console.error(error.message));
    const deadline = Date.now() + 180000;
    let events = '';
    while (Date.now() < deadline) {
      await delay(300);
      const text = fs.readFileSync(log, 'utf8');
      if (text !== events) process.stdout.write(text.slice(events.length));
      events = text;
      if (/^0\.1\.[23] (passed|failed)\b/m.test(events)) break;
      if ((child.exitCode !== null || child.signalCode) && !events.includes(' installing')) break;
    }
    assert.ok(events.includes('0.1.2 launched ' + arch), 'Unexpected initial architecture');
    assert.match(events, /0\.1\.2 error SUSparkleErrorDomain\/4005 .*SUSparkleErrorDomain\/3002/);
    assert.doesNotMatch(events.split('0.1.2 error')[0], / ready| installing/);
    assert.equal(downloads, 2);
    assert.match(events, /0\.1\.2 installing[\s\S]*0\.1\.3 passed/);
    assert.match(fs.readFileSync(path.join(root, 'profile/library/skills/trial-skill/SKILL.md'), 'utf8'), /name: trial-skill/);
    const plist = path.join(app, 'Contents/Info.plist');
    assert.equal(execFileSync('plutil', ['-extract', 'CFBundleVersion', 'raw', plist], { encoding: 'utf8' }).trim(), '0.1.3');
    verify(app);
    console.log('Verified rejection, retry, in-place update, relaunch and profile persistence.');
  } finally {
    if (child && child.exitCode === null) child.kill();
    server.close();
    server.closeAllConnections();
  }
}

module.exports = { exercise };
