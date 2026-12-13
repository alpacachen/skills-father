const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const version = '2.10.1';
const sha256 = '1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27';

// Only extract the pinned upstream distribution. The release signing job
// runs this before it receives any credentials and installs no npm packages.
function prepareSdk(work) {
  const sdk = path.join(work, 'sparkle');
  const archive = path.join(work, 'sparkle.tar.xz');
  fs.mkdirSync(sdk);
  if (process.env.SPARKLE_SDK_ARCHIVE) {
    fs.copyFileSync(process.env.SPARKLE_SDK_ARCHIVE, archive);
  } else {
    execFileSync('curl', ['-fsSL', '--proto', '=https', '--proto-redir', '=https', '--retry', '3', '--max-time', '180',
      '-o', archive, 'https://github.com/sparkle-project/Sparkle/releases/download/' + version + '/Sparkle-' + version + '.tar.xz']);
  }
  assert.equal(createHash('sha256').update(fs.readFileSync(archive)).digest('hex'), sha256, 'Unexpected Sparkle SDK digest');
  execFileSync('tar', ['-xf', archive, '-C', sdk]);
  execFileSync('codesign', ['--verify', '--strict', '--deep', '--all-architectures', path.join(sdk, 'Sparkle.framework')]);
  return sdk;
}

if (require.main === module) prepareSdk(process.argv[2]);
module.exports = { prepareSdk };
