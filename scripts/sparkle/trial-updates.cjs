const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const updates = require('../../src/main/services/app-updates.cjs');

// A Sparkle restart goes through Launch Services, which drops shell arguments
// and environment overrides. Re-establish the isolated profile on every launch.
const root = fs.realpathSync(path.resolve(process.resourcesPath, '../../..'));
const profile = path.join(root, 'profile');
if (!app.isPackaged || !fs.existsSync(path.join(root, '.skills-father-trial'))) {
  throw new Error('The Sparkle test app can run only in its isolated test directory.');
}
process.env.HOME = path.join(root, 'home');
app.setPath('home', process.env.HOME);
process.env.PATH = path.join(root, 'bin') + ':/usr/bin:/bin';
for (const key of ['CODEX_HOME', 'OPENCODE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'CLAUDE_CONFIG_DIR', 'NVM_DIR']) delete process.env[key];
app.setPath('userData', profile);
app.setPath('sessionData', profile);
// Sparkle uses native networking. Keep unrelated market requests offline.
globalThis.fetch = async () => new Response(null, { status: 503 });

function record(message) {
  fs.appendFileSync(path.join(root, 'events.log'), app.getVersion() + ' ' + message + '\n');
}

let installing = false;
// Exercise the shipped renderer buttons and IPC, including the retry after
// the server deliberately corrupts its first download.
app.once('browser-window-created', (_, window) => {
  record('launched ' + process.arch);
  window.webContents.once('did-finish-load', async () => {
    try {
      const evaluate = (script) => window.webContents.executeJavaScript(script);
      const skill = await evaluate('window.skillsFather.library().then(l => l.skills[0])');
      if (skill?.name !== 'trial-skill' || skill.tags[0] !== 'trial') throw new Error('Missing isolated skill');
      record('library loaded');
      const deadline = Date.now() + 150000;
      let last;
      let rechecked = false;
      while (Date.now() < deadline) {
        const update = await evaluate('window.skillsFather.updateStatus()');
        if (update.status === 'current' && update.current === '0.1.3') {
          if (await evaluate('localStorage.getItem("trial")') !== 'persisted') throw new Error('Lost preferences');
          app.once('quit', () => record('passed'));
          return app.quit();
        }
        if (update.status === 'failed' || update.action === 'release') throw new Error('Update failed');
        if (!rechecked && update.status === 'available') {
          rechecked = true;
          await evaluate('window.skillsFather.checkUpdates()');
          continue;
        }
        const step = update.issue === 'download' ? 'retry' : update.status;
        if (step !== last && (update.action === 'download' || update.status === 'ready')) {
          if (update.status === 'ready' && last !== 'retry') throw new Error('Corrupt archive accepted');
          const clicked = await evaluate(`(() => {
            const button = document.querySelector('.update-banner button');
            if (!button || button.disabled) return false;
            localStorage.setItem('trial', 'persisted');
            button.click();
            return true;
          })()`);
          if (clicked) {
            record('clicked ' + step);
            // The old renderer disappears as soon as Sparkle requests quit.
            // Only the outer runner can verify that the new process launches.
            if (step === 'ready') return;
            last = step;
          }
        }
        await delay(200);
      }
      throw new Error('UI timed out');
    } catch (error) {
      if (!installing && !window.isDestroyed()) {
        record('failed ' + error.message);
        app.quit();
      }
    }
  });
});

function createAppUpdates(options) {
  // Observe the production updater and drive it only through the real UI.
  const run = options.updater.run;
  let previous;
  options.updater.run = (command) => {
    const state = run(command);
    installing = state.phase === 'installing';
    if (previous !== state.phase) record(state.phase === 'error' ? 'error ' + state.issue : state.phase);
    previous = state.phase;
    return state;
  };
  return updates.createAppUpdates({
    ...options,
    findRelease: async () => ({ status: 'failed', current: options.current }),
  });
}

module.exports = { nativeUpdateRepository: updates.nativeUpdateRepository, createAppUpdates };
