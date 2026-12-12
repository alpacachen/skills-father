const fs = require('node:fs');
const path = require('node:path');
const git = require('isomorphic-git');
const { GitHubAuthorizationError } = require('./github-client.cjs');

function gitHttp(base, token, request) {
  const endpoints = new Set(['upload', 'receive'].flatMap((service) => [
    `${base}/info/refs?service=git-${service}-pack`, `${base}/git-${service}-pack`,
  ]));
  return {
    async request({ url, method, headers, body }) {
      if (!endpoints.has(url)) throw new Error('Unexpected GitHub Git endpoint.');
      const auth = Buffer.from(`x-access-token:${token}`).toString('base64');
      const response = await request(url, {
        method, headers: { ...headers, Authorization: `Basic ${auth}` },
        redirect: 'error', signal: AbortSignal.timeout(180_000),
        ...(body && { body: Buffer.concat(await Array.fromAsync(body)) }),
      });
      if (response.status === 401) throw new GitHubAuthorizationError();
      if (!response.ok) throw new Error(`GitHub request failed (HTTP ${response.status}).`);
      return {
        url, method, headers: Object.fromEntries(response.headers),
        statusCode: response.status, statusMessage: response.statusText,
        body: response.body[Symbol.asyncIterator](),
      };
    },
  };
}

async function localHead(repo) {
  try { return await git.resolveRef({ ...repo, ref: 'HEAD' }); }
  catch (error) {
    if (error.code === 'NotFoundError') return null;
    throw error;
  }
}

async function fetchLibrary({ dir, login, repository, branch, token, request }) {
  if (!/^[a-z0-9][a-z0-9-]{0,38}$/i.test(login) || !/^[a-z0-9._-]+$/i.test(repository)
      || typeof branch !== 'string' || !branch.split('/').every((part) => /^[a-z0-9_-][a-z0-9._-]*$/i.test(part) && !part.includes('..'))) throw new Error('Invalid GitHub repository or branch.');
  const repo = { fs, dir, cache: {} };
  const url = `https://github.com/${login}/${repository}.git`;
  const gitdir = path.join(dir, '.git');
  await fs.promises.mkdir(dir, { recursive: true });
  if (!(await fs.promises.lstat(dir)).isDirectory()) throw new Error('The library must be a regular directory.');
  const existing = await fs.promises.lstat(gitdir).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!existing) {
    await git.init({ ...repo, defaultBranch: branch });
    await git.addRemote({ ...repo, remote: 'origin', url });
    if (process.platform === 'win32') await git.setConfig({ ...repo, path: 'core.filemode', value: 'false' });
    await git.setConfig({ ...repo, path: `branch.${branch}.remote`, value: 'origin' });
    await git.setConfig({ ...repo, path: `branch.${branch}.merge`, value: `refs/heads/${branch}` });
  } else if (!existing.isDirectory() ||
      (await git.getConfig({ ...repo, path: 'remote.origin.url' }))?.toLowerCase() !== url.toLowerCase()
      || await git.currentBranch(repo) !== branch) {
    throw new Error('The library is already using a different repository or branch.');
  }

  // Only the HTTP adapter has credentials. Never put them in config, refs or URLs.
  const transport = { ...repo, url, remote: 'origin', ref: branch, http: gitHttp(url, token, request) };
  const { fetchHead: remote } = await git.fetch({ ...transport, singleBranch: true, tags: false });
  const head = await localHead(repo);
  let base = head;
  if (head && remote && head !== remote) {
    [base] = await git.findMergeBase({ ...repo, oids: [head, remote] });
    if (!base) throw new Error('The local library and GitHub do not share a commit history.');
  }
  if (head && !remote) throw new Error('The GitHub library branch is missing.');
  return {
    repo, head, remote, base,
    async push() {
      const result = await git.push({
        ...transport, remoteRef: `refs/heads/${branch}`, force: false,
        onPrePush: ({ remoteRef }) => remoteRef.oid === (remote || '0'.repeat(40)),
      });
      if (!result.ok) throw new Error('GitHub did not accept the library commit. Sync again.');
    },
  };
}

module.exports = { fetchLibrary, localHead };
