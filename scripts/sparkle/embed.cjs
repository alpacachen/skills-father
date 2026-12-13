const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepareSdk } = require('./sdk.cjs');

function buildBridge(sdk, addon) {
  const includes = [
    path.resolve(path.dirname(process.execPath), '../include/node'),
    '/opt/homebrew/include/node', '/usr/local/include/node',
  ].find((dir) => fs.existsSync(path.join(dir, 'node_api.h')));
  assert(includes, 'Install Node.js with Node-API headers to build the macOS updater.');
  execFileSync('xcrun', ['clang', '-arch', 'arm64', '-arch', 'x86_64', '-fobjc-arc', '-fblocks',
    '-mmacosx-version-min=13.0', '-I' + includes, '-F' + sdk, '-framework', 'Cocoa', '-framework', 'Sparkle',
    '-Wl,-rpath,@executable_path/../Frameworks', '-bundle', '-undefined', 'dynamic_lookup',
    path.join(__dirname, 'Bridge.m'), '-o', addon], { stdio: 'inherit' });
  execFileSync('codesign', ['--force', '--sign', '-', addon]);
}

// Run after electron-builder signs Electron so its recursive signer never
// replaces Sparkle's own nested signatures. Reseal the outer bundle last.
module.exports = async function embed({ electronPlatformName, appOutDir, packager }) {
  if (electronPlatformName !== 'darwin') return;
  const app = path.join(appOutDir, packager.appInfo.productFilename + '.app');
  const contents = path.join(app, 'Contents');
  const resources = path.join(contents, 'Resources');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-father-sdk-'));
  try {
    const sdk = prepareSdk(work);
    buildBridge(sdk, path.join(resources, 'sparkle.node'));
    execFileSync('ditto', [path.join(sdk, 'Sparkle.framework'), path.join(contents, 'Frameworks/Sparkle.framework')]);
    fs.copyFileSync(path.join(sdk, 'LICENSE'), path.join(resources, 'Sparkle-LICENSE'));
    // Sparkle compares CFBundleVersion. CI run numbers must not affect ordering.
    execFileSync('plutil', ['-replace', 'CFBundleVersion', '-string', packager.appInfo.version, path.join(contents, 'Info.plist')]);
    execFileSync('codesign', ['--force', '--sign', '-', '--preserve-metadata=entitlements,flags', '--timestamp=none', app]);
    execFileSync('codesign', ['--verify', '--deep', '--strict', '--all-architectures', app]);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
};
