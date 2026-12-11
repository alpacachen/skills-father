const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const semver = require('semver');
const metadata = require('../../../package.json');

const repoPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const clientPattern = /^[A-Za-z0-9_]{10,60}$/;
const jsonHeaders = { Accept: 'application/vnd.github+json', 'User-Agent': 'Skills-Father' };

async function readJson(file, fallback = null) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.${randomUUID()}`);
  try {
    await fs.writeFile(temp, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

function createIntegrations(dir, officialRepository = '') {
  const defaults = {
    releaseRepository: process.env.SKILLS_FATHER_RELEASE_REPOSITORY || metadata.skillsFather?.releaseRepository || '',
    githubClientId: process.env.SKILLS_FATHER_GITHUB_CLIENT_ID || metadata.skillsFather?.githubClientId || '',
  };
  const file = path.join(dir, 'integrations.json');
  const read = async () => {
    const saved = await readJson(file, {});
    return {
      releaseRepository: officialRepository || saved.releaseRepository || defaults.releaseRepository,
      githubClientId: saved.githubClientId || defaults.githubClientId,
    };
  };

  return {
    read,
    save: async (input) => {
      const releaseRepository = officialRepository || (typeof input?.releaseRepository === 'string' ? input.releaseRepository.trim() : '');
      const githubClientId = typeof input?.githubClientId === 'string' ? input.githubClientId.trim() : '';
      if (releaseRepository && !repoPattern.test(releaseRepository)) throw new Error('发行仓库请填写 owner/repo。');
      if (githubClientId && !clientPattern.test(githubClientId)) throw new Error('GitHub OAuth Client ID 格式不正确。');
      const config = { releaseRepository, githubClientId };
      await writeJson(file, config);
      return read();
    },
  };
}

/** @returns {Promise<import('../../shared/types').ReleaseStatus>} */
async function latestRelease(repository, currentVersion, request = fetch) {
  const current = currentVersion;
  if (!repoPattern.test(repository)) return { status: 'unconfigured', current };
  const response = await request(`https://api.github.com/repos/${repository}/releases/latest`, {
    headers: jsonHeaders, signal: AbortSignal.timeout(10000), redirect: 'error',
  });
  if (response.status === 404) return { status: 'no-release', current };
  if (!response.ok) throw new Error(`GitHub 更新检查失败（HTTP ${response.status}）。`);
  const release = await response.json();
  const version = typeof release.tag_name === 'string' && semver.valid(release.tag_name);
  if (!version || !semver.valid(current) || release.draft || release.prerelease || semver.prerelease(version)) {
    return { status: 'no-release', current };
  }
  if (!semver.gt(version, current)) return { status: 'current', current };
  return { status: 'available', current, version, url: `https://github.com/${repository}/releases/tag/${encodeURIComponent(release.tag_name)}` };
}

function createGitHubAvatarLookup(request = fetch) {
  const cache = new Map();
  return async (author) => {
    if (typeof author !== 'string' || !/^[a-z\d][a-z\d-]{0,38}$/i.test(author)) return undefined;
    const login = author.toLowerCase();
    const cached = cache.get(login);
    if (cached && cached.expires > Date.now()) return cached.result;
    const result = (async () => {
      const response = await request(`https://api.github.com/users/${login}`, {
        headers: jsonHeaders, signal: AbortSignal.timeout(6000), redirect: 'error',
      });
      if (!response.ok) return undefined;
      const data = await response.json();
      const url = typeof data.avatar_url === 'string' && URL.parse(data.avatar_url);
      if (url?.origin !== 'https://avatars.githubusercontent.com' || url.username || url.password) return undefined;
      url.searchParams.set('s', '64');
      return url.href;
    })().catch(() => undefined);
    if (cache.size >= 512) cache.delete(cache.keys().next().value);
    cache.set(login, { result, expires: Date.now() + 15 * 60 * 1000 });
    return result;
  };
}

module.exports = { createGitHubAvatarLookup, createIntegrations, latestRelease, jsonHeaders, readJson, writeJson, clientPattern, repoPattern };
