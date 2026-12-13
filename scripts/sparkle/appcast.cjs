const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, generateKeyPairSync, verify } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { build, repository: gitUrl, version } = require('../../package.json');

const repository = gitUrl.replace(/\.git$/, '');

function testKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const base64 = (value) => Buffer.from(value, 'base64url').toString('base64');
  return { seed: base64(privateKey.export({ format: 'jwk' }).d), publicKey: base64(publicKey.export({ format: 'jwk' }).x) };
}

function appcast({ release, url, length, signature }) {
  assert.match(release, /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/);
  assert.match(url, /^(?:https:\/\/github\.com|http:\/\/127\.0\.0\.1:\d+)\/[a-zA-Z0-9._\/-]+\.dmg$/);
  assert(Number.isSafeInteger(length) && length > 0);
  assert.match(signature, /^[\w+/]{86}==$/);
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Skills Father</title>
    <item>
      <title>Skills Father ${release}</title>
      <sparkle:version>${release}</sparkle:version>
      <sparkle:shortVersionString>${release}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>13.0.0</sparkle:minimumSystemVersion>
      <enclosure url="${url}" length="${length}" type="application/octet-stream" sparkle:edSignature="${signature}" />
    </item>
  </channel>
</rss>
`;
}

function signFeed({ sdk, image, feed, url, release, seed, publicKey }) {
  if (!/^[a-zA-Z0-9+/]{43}=$/.test(seed || '')) throw new Error('Missing or malformed Sparkle signing key.');
  const sign = (...args) => execFileSync(path.join(sdk, 'bin/sign_update'), ['--ed-key-file', '-', ...args], {
    input: seed + '\n', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
  const signature = sign('-p', image);
  // Catch a mismatched CI secret before publishing an unusable release.
  const key = { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKey, 'base64').toString('base64url') };
  assert(verify(null, fs.readFileSync(image), { key, format: 'jwk' }, Buffer.from(signature, 'base64')),
    'This update does not match the public key embedded in the app.');
  const xml = appcast({ release, url, length: fs.statSync(image).size, signature });
  fs.writeFileSync(feed, xml);
  sign('-p', feed);
  sign('--verify', feed);
}

function releaseFeed(directory, sdk, rehearsal) {
  const seed = process.env.SPARKLE_PRIVATE_KEY;
  delete process.env.SPARKLE_PRIVATE_KEY;
  const info = build.mac.extendInfo;
  assert.equal(info.SUFeedURL, repository + '/releases/latest/download/appcast.xml');
  assert.equal(repository, 'https://github.com/' + process.env.GITHUB_REPOSITORY);
  if (!rehearsal) {
    assert.equal(process.env.GITHUB_EVENT_NAME, 'push');
    assert.equal(process.env.GITHUB_REF, 'refs/tags/v' + version);
  }
  const name = 'Skills-Father-' + version + '-mac-universal.dmg';
  const image = path.join(directory, name);
  const feed = path.join(directory, 'appcast.xml');
  const digest = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  assert(fs.lstatSync(image).isFile());
  assert.equal(fs.readFileSync(path.join(directory, 'SHA256SUMS.mac'), 'utf8'), digest(image) + '  ' + name + '\n');
  signFeed({ sdk, image, feed, release: version, url: repository + '/releases/download/v' + version + '/' + name,
    ...(rehearsal ? testKeyPair() : { seed, publicKey: info.SUPublicEDKey }) });
  fs.writeFileSync(path.join(directory, 'SHA256SUMS.sparkle'), digest(feed) + '  appcast.xml\n');
  console.log('Verified the signed Sparkle feed and disk image for v' + version);
}

if (require.main === module) {
  releaseFeed(process.argv[2], process.argv[3], process.argv[4] === '--rehearse');
}

module.exports = { appcast, signFeed, testKeyPair };
