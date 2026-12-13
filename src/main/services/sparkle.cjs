const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

// Match the small part of electron-updater used by the desktop update service.
// Sparkle owns the URL, trust checks, staging, installation and relaunch.
class SparkleUpdater extends EventEmitter {
  constructor(run = loadBridge()) {
    super();
    this.run = run;
    this.offered = '';
  }

  async wait(command, terminal, timeout) {
    const deadline = Date.now() + timeout;
    let state = this.run(command);
    while (!terminal.includes(state.phase)) {
      if (state.phase === 'error') throw new Error(state.issue || 'Sparkle update failed');
      if (Date.now() >= deadline) {
        if (command !== 'install') this.run('cancel');
        throw new Error('Sparkle timed out during ' + command);
      }
      if (state.phase === 'downloading' || state.phase === 'extracting') {
        this.emit('download-progress', { percent: Math.min(state.percent, 99) });
      }
      await delay(150);
      state = this.run('status');
    }
    return state;
  }

  async checkForUpdates() {
    const result = await this.wait('check', ['available', 'ready', 'current'], 60000);
    this.offered = result.version;
    return {
      isUpdateAvailable: result.phase !== 'current',
      updateInfo: { version: result.version },
      ready: result.phase === 'ready',
    };
  }

  async downloadUpdate() {
    // A failed download ends the native session. Never let a retry silently
    // install a newer offer than the one the user actually selected.
    if (this.run('status').phase === 'error') {
      const expected = this.offered;
      const next = await this.checkForUpdates();
      if (!next.isUpdateAvailable || this.offered !== expected) throw new Error('The available version changed');
      if (next.ready) return;
    }
    await this.wait('download', ['ready'], 30 * 60 * 1000);
  }

  quitAndInstall() {
    // Success terminates this process. Report failures while it is still alive.
    void this.wait('install', [], 60000).catch((error) => this.emit('error', error));
  }
}

function loadBridge() {
  let run;
  return (command) => {
    // A missing or incompatible module must leave the manual release path usable.
    run ??= createRequire(__filename)(path.join(process.resourcesPath, 'sparkle.node'));
    return run(command);
  };
}

module.exports = { SparkleUpdater };
