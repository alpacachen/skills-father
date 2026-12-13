const { jsonHeaders } = require('./integrations.cjs');

class GitHubAuthorizationError extends Error {
  constructor(message = 'GitHub sign-in has expired. Reconnect your account.') {
    super(message);
  }
}

class GitHubNetworkError extends Error {}

function checkResponse(response) {
  if (response.ok) return;
  if (response.status === 401) throw new GitHubAuthorizationError();
  const message = `GitHub request failed (HTTP ${response.status}).`;
  if (response.status === 408 || response.status >= 500) throw new GitHubNetworkError(message);
  throw new Error(message);
}

async function withNetworkErrors(operation) {
  try {
    return await operation();
  } catch (error) {
    if (!(error instanceof Error) || error.name === 'AbortError') throw error;
    if (error.name === 'TimeoutError' || error.cause?.code === 'UND_ERR_CONNECT_TIMEOUT' || /ERR_\w*TIMED_OUT/.test(error.message)) {
      throw new GitHubNetworkError('GitHub timed out. Check your network or proxy and try again.');
    }
    if (/^net::ERR_|^fetch failed/.test(error.message)) {
      throw new GitHubNetworkError('Couldn’t reach GitHub. Check your network or proxy and try again.');
    }
    throw error;
  }
}

function createGitHubClient(request = fetch) {
  return {
    async api(endpoint, token, options = {}) {
      const { method = 'GET', body, accept = jsonHeaders.Accept, nullable = false } = options;
      const metadata = method === 'GET' && !endpoint.includes('/git/blobs/');
      const response = await withNetworkErrors(() => request(`https://api.github.com${endpoint}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(metadata ? 20000 : 90000),
        headers: { ...jsonHeaders, Accept: accept, Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
      }));
      if (nullable && response.status === 404) return null;
      checkResponse(response);
      return response;
    },
    async oauth(endpoint, fields, signal) {
      const timeout = AbortSignal.timeout(endpoint === 'device/code' ? 8000 : 15000);
      const response = await withNetworkErrors(() => request(`https://github.com/login/${endpoint}`, {
        method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields),
      }));
      if (response.status >= 500) throw new GitHubNetworkError('GitHub is temporarily unavailable. Try again later.');
      if (!response.ok) throw new Error(`GitHub authorization failed (HTTP ${response.status}).`);
      return withNetworkErrors(() => response.json());
    },
  };
}

module.exports = { createGitHubClient, GitHubAuthorizationError, GitHubNetworkError, checkResponse, withNetworkErrors };
