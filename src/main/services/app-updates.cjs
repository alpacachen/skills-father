const { readFileSync } = require('node:fs');
const path = require('node:path');
const semver = require('semver');
const { parse } = require('yaml');
const { latestRelease, repoPattern } = require('./integrations.cjs');

function nativeUpdateRepository(packaged, platform, resourcesPath) {
  // An ad-hoc Mac signature cannot authenticate a new version to Squirrel.Mac.
  if (!packaged || platform !== 'win32') return '';
  try {
    const feed = parse(readFileSync(path.join(resourcesPath, 'app-update.yml'), 'utf8'), { maxAliasCount: 0 });
    if (feed?.provider !== 'github' || feed.private || (feed.host && feed.host !== 'github.com')
        || (feed.protocol && feed.protocol !== 'https') || typeof feed.owner !== 'string' || typeof feed.repo !== 'string') return '';
    const repository = `${feed.owner}/${feed.repo}`;
    return repoPattern.test(repository) ? repository : '';
  } catch {
    return '';
  }
}

/**
 * @param {{
 *  current: string, repository: string, updater?: import('electron-updater').AppUpdater | import('./sparkle.cjs').SparkleUpdater,
 *  onChange: (status: import('../../shared/types').UpdateStatus) => void,
 *  openExternal: (url: string) => Promise<void>, findRelease?: typeof latestRelease
 * }} options
 */
function createAppUpdates({ current, repository, updater: native, onChange, openExternal, findRelease = latestRelease }) {
  const base = { current };
  /** @type {import('../../shared/types').UpdateStatus} */
  let state = { ...base, status: 'checking' };
  /** @type {Promise<void> | null} */
  let inFlight = null;
  let page = null;

  /** @param {import('../../shared/types').UpdateStatus} next */
  function set(next) {
    state = next;
    onChange(next);
  }

  if (native) {
    native.autoDownload = false;
    native.autoInstallOnAppQuit = false;
    native.allowPrerelease = false;
    native.allowDowngrade = false;
    native.on('download-progress', ({ percent }) => {
      if (state.status !== 'downloading' || !Number.isFinite(percent)) return;
      const rounded = Math.max(0, Math.min(100, Math.floor(percent)));
      if (state.percent !== rounded) set({ ...state, percent: rounded });
    });
    native.on('error', (error) => {
      if (state.status !== 'installing') return;
      console.warn('App update installation failed', error);
      set({ ...base, status: 'available', version: state.version, action: 'release', issue: 'install' });
    });
  }

  /** @returns {Promise<import('../../shared/types').UpdateStatus & { url?: string }>} */
  async function find() {
    if (native) {
      try {
        const result = await native.checkForUpdates();
        if (!result) return { ...base, status: 'no-release' };
        const version = semver.valid(result.updateInfo.version);
        if (!result.isUpdateAvailable || !version || semver.prerelease(version) || !semver.gt(version, current)) {
          return { ...base, status: 'current' };
        }
        const url = `https://github.com/${repository}/releases/tag/v${encodeURIComponent(version)}`;
        if (result.ready) return { ...base, status: 'ready', version, url };
        return { ...base, status: 'available', version, action: 'download', url };
      } catch (error) {
        // Older releases may have installers without the updater's metadata.
        console.warn('App update feed check failed', error);
      }
    }
    const result = await findRelease(repository, current);
    if (result.status === 'available') return { ...base, ...result, action: 'release' };
    if (result.status === 'unconfigured') return { ...base, status: 'failed' };
    return { ...base, ...result };
  }

  return {
    status: () => state,
    check() {
      if (['downloading', 'ready', 'installing'].includes(state.status)) return Promise.resolve();
      if (inFlight) return inFlight;
      page = null;
      set({ ...base, status: 'checking' });
      inFlight = find().then((result) => {
        const { url, ...next } = result;
        page = url || null;
        set(next);
      }).catch((error) => {
        console.warn('App update check failed', error);
        set({ ...base, status: 'failed' });
      }).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
    async download() {
      if (!native || state.status !== 'available' || state.action !== 'download') return;
      const { version, issue } = state;
      set({ ...base, status: 'downloading', version, percent: 0 });
      try {
        await native.downloadUpdate();
        set({ ...base, status: 'ready', version });
      } catch (error) {
        console.warn('App update download failed', error);
        // After one retry, offer a manual recovery path instead of a loop.
        const manual = issue === 'download';
        set({ ...base, status: 'available', version, action: manual ? 'release' : 'download',
          issue: manual ? 'manual' : 'download' });
      }
    },
    install() {
      if (!native || state.status !== 'ready') return;
      const { version } = state;
      set({ ...base, status: 'installing', version });
      try { native.quitAndInstall(); }
      catch (error) {
        console.warn('App update installation failed', error);
        set({ ...base, status: 'available', version, action: 'release', issue: 'install' });
      }
    },
    async openRelease() {
      if (page) await openExternal(page);
    },
  };
}

module.exports = { nativeUpdateRepository, createAppUpdates };
