const semver = require('semver');
const { GitHubRateLimitError, jsonHeaders, publicGitHub } = require('./github-public.cjs');

const repoPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

async function releaseInfo(repository, request, firstRedirect) {
  try {
    const response = await publicGitHub(`repos/${repository}/releases/latest`, AbortSignal.timeout(10_000), request);
    if (response.ok) return await response.json();
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new Error(`GitHub update check failed (HTTP ${response.status}).`);
  } catch (error) {
    if (!(error instanceof GitHubRateLimitError) || !firstRedirect) throw error;
    const releases = `https://github.com/${repository}/releases`;
    const target = await firstRedirect(`${releases}/latest`);
    if (target === releases) return null;
    const prefix = `${releases}/tag/`;
    if (!target.startsWith(prefix)) throw error;
    return { tag_name: decodeURIComponent(target.slice(prefix.length)) };
  }
}

/**
 * @param {((url: string) => Promise<string>) | undefined} [firstRedirect]
 * @returns {Promise<import('../../shared/types').ReleaseStatus>}
 */
async function latestRelease(repository, currentVersion, request = fetch, firstRedirect) {
  const current = currentVersion;
  if (!repoPattern.test(repository)) return { status: 'unconfigured', current };
  const release = await releaseInfo(repository, request, firstRedirect);
  if (!release) return { status: 'no-release', current };
  const version = typeof release.tag_name === 'string' && semver.valid(release.tag_name);
  if (!version || !semver.valid(current) || release.draft || release.prerelease || semver.prerelease(version)) {
    return { status: 'no-release', current };
  }
  if (!semver.gt(version, current)) return { status: 'current', current };
  return { status: 'available', current, version, url: `https://github.com/${repository}/releases/tag/${encodeURIComponent(release.tag_name)}` };
}

module.exports = { latestRelease, jsonHeaders, repoPattern };
