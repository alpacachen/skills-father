const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { prepareSdk } = require('./sdk.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { exercise } = require('./exercise.cjs');
const { pack, bundleId } = require('./pack.cjs');

async function trial() {
  assert.equal(process.platform, 'darwin', 'A macOS desktop is required.');
  process.chdir(path.resolve(__dirname, '../..'));
  // electron-builder requires build inputs under the workspace.
  fs.mkdirSync('output', { recursive: true });
  const work = fs.mkdtempSync(path.resolve('output/sparkle-'));
  try {
    prepareSdk(work);
    execFileSync('node_modules/.bin/electron-vite', ['build', '--config', 'scripts/sparkle/trial.config.mts',
      '--outDir', path.join(work, 'out')], { stdio: 'inherit' });
    const oldApp = pack(work, '0.1.2');
    const newApp = pack(work, '0.1.3');
    await exercise(work, oldApp, newApp);
    if (process.arch === 'arm64' && process.argv.includes('--rosetta')) await exercise(work, oldApp, newApp, 'x64');
  } finally {
    // Sparkle and URLSession use the trial bundle ID outside Electron's profile.
    const id = bundleId(work);
    spawnSync('/usr/bin/defaults', ['delete', id], { stdio: 'ignore' });
    for (const dir of ['Caches', 'HTTPStorages']) {
      fs.rmSync(path.join(os.homedir(), 'Library', dir, id), { recursive: true, force: true });
    }
    fs.rmSync(work, { recursive: true, force: true });
  }
}

trial().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
