// Keep the anonymous GitHub budget separate from authenticated library sync.
const deadlines = new WeakMap();
const jsonHeaders = { Accept: 'application/vnd.github+json', 'User-Agent': 'Skills-Father' };

class GitHubRateLimitError extends Error {
  constructor() {
    super('GitHub’s public request limit has been reached. Try again later.');
  }
}

async function publicGitHub(path, signal, request = fetch) {
  if (deadlines.get(request) > Date.now()) throw new GitHubRateLimitError();
  const response = await request(`https://api.github.com/${path}`, {
    headers: jsonHeaders,
    redirect: 'error', signal,
  });
  const remaining = response.headers.get('x-ratelimit-remaining');
  const retry = response.headers.get('retry-after');
  const limited = response.status === 429 || (response.status === 403 && (remaining === '0' || retry));
  if (limited || remaining === '0') {
    const now = Date.now();
    const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
    const after = retry && /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry || '');
    const waitUntil = Math.max(remaining === '0' ? reset || 0 : 0, after || 0);
    deadlines.set(request, Math.max(deadlines.get(request) || 0, waitUntil > now ? waitUntil : now + 60_000));
  }
  if (limited) {
    await response.body?.cancel();
    throw new GitHubRateLimitError();
  }
  return response;
}

function githubProxy(address) {
  if (!address?.trim()) return '';
  const url = URL.parse(address.trim());
  if (!url?.hostname || !['http:', 'https:', 'socks5:'].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== '/')) {
    throw new Error('Invalid GitHub proxy address. Check the app’s network configuration.');
  }
  return `${url.protocol}//${url.host}`;
}

module.exports = { githubProxy, GitHubRateLimitError, jsonHeaders, publicGitHub };
