const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { build, version } = require('../../package.json');

const contents = path.join(process.argv[2], 'Contents');
const plist = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', path.join(contents, 'Info.plist')]));
assert.equal(plist.CFBundleIdentifier, build.appId);
assert.equal(plist.CFBundleVersion, version);
assert.equal(plist.CFBundleShortVersionString, version);
assert.equal(plist.LSMinimumSystemVersion, '13.0');
for (const [key, value] of Object.entries(build.mac.extendInfo)) assert.equal(plist[key], value, key);
for (const file of ['Resources/sparkle.node', 'Frameworks/Sparkle.framework/Sparkle']) {
  for (const arch of ['arm64', 'x86_64']) execFileSync('lipo', [path.join(contents, file), '-verify_arch', arch]);
}
console.log('Verified Sparkle architectures, update policy and release version.');
