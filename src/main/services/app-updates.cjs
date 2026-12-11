const { readFileSync } = require('node:fs');
const path = require('node:path');
const semver = require('semver');
const { parse } = require('yaml');
const { latestRelease, repoPattern } = require('./integrations.cjs');

function publishedRepository(packaged, platform, resourcesPath) {
  if (!packaged || !['darwin', 'win32'].includes(platform)) return '';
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
 *  current: string, officialRepository: string, updater?: import('electron-updater').AppUpdater,
 *  onChange: (status: import('../../shared/types').UpdateStatus) => void,
 *  openExternal: (url: string) => Promise<void>, findRelease?: typeof latestRelease
 * }} options
 */
function createAppUpdates({ current, officialRepository, updater, onChange, openExternal, findRelease = latestRelease }) {
  const native = officialRepository ? updater : undefined;
  const base = { current, officialRepository };
  /** @type {import('../../shared/types').UpdateStatus} */
  let state = { ...base, status: officialRepository ? 'checking' : 'unconfigured' };
  /** @type {{ repository: string, promise: Promise<void> } | null} */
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
  async function find(repository) {
    if (native) {
      try {
        const result = await native.checkForUpdates();
        if (!result) return { ...base, status: 'no-release' };
        const version = semver.valid(result.updateInfo.version);
        if (!result.isUpdateAvailable || !version || semver.prerelease(version) || !semver.gt(version, current)) {
          return { ...base, status: 'current' };
        }
        return { ...base, status: 'available', version, action: 'download',
          url: `https://github.com/${repository}/releases/tag/v${encodeURIComponent(version)}` };
      } catch (error) {
        // Older releases may have installers without the updater's metadata.
        console.warn('App update feed check failed', error);
      }
    }
    const result = await findRelease(repository, current);
    if (result.status === 'available') return { ...base, ...result, action: 'release' };
    return { ...base, ...result };
  }

  return {
    status: () => state,
    check(repository) {
      repository = officialRepository || repository;
      if (['downloading', 'ready', 'installing'].includes(state.status)) return Promise.resolve();
      if (inFlight?.repository === repository) return inFlight.promise;
      page = null;
      if (!repository) {
        inFlight = null;
        set({ ...base, status: 'unconfigured' });
        return Promise.resolve();
      }
      set({ ...base, status: 'checking' });
      const promise = find(repository).then((result) => {
        if (inFlight?.promise !== promise) return;
        const { url, ...next } = result;
        page = url ? { repository, url } : null;
        set(next);
      }).catch((error) => {
        if (inFlight?.promise !== promise) return;
        console.warn('App update check failed', error);
        set({ ...base, status: 'failed' });
      }).finally(() => {
        if (inFlight?.promise === promise) inFlight = null;
      });
      inFlight = { repository, promise };
      return promise;
    },
    async download() {
      if (!native || state.status !== 'available' || state.action !== 'download') return;
      const { version } = state;
      set({ ...base, status: 'downloading', version, percent: 0 });
      try {
        await native.downloadUpdate();
        set({ ...base, status: 'ready', version });
      } catch (error) {
        console.warn('App update download failed', error);
        set({ ...base, status: 'available', version, action: 'download', issue: 'download' });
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
    async openRelease(repository) {
      if (page?.repository === (officialRepository || repository)) await openExternal(page.url);
    },
  };
}

module.exports = { publishedRepository, createAppUpdates };
