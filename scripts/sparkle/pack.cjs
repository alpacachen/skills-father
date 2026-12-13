const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { build } = require('../../package.json');

function bundleId(work) {
  return 'app.skillsfather.sparkletrial.' + path.basename(work).replace(/[^a-z0-9]/gi, '');
}

function pack(work, version) {
  const destination = path.join(work, version);
  const config = {
    ...build,
    appId: bundleId(work),
    productName: 'Skills Father Trial',
    extraMetadata: { version },
    electronDist: process.env.ELECTRON_DIST,
    directories: { output: destination },
    files: [{ from: path.join(work, 'out'), to: 'out' }, ...build.files.slice(1)],
  };
  const filename = path.join(work, 'builder.json');
  fs.writeFileSync(filename, JSON.stringify(config));
  execFileSync('node_modules/.bin/electron-builder', ['--mac', '--dir', '--universal', '--publish', 'never', '--config', filename], {
    stdio: 'inherit', env: { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
      SPARKLE_SDK_ARCHIVE: path.join(work, 'sparkle.tar.xz'), CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  });
  const app = path.join(destination, 'mac-universal', config.productName + '.app');
  return app;
}

module.exports = { pack, bundleId };
