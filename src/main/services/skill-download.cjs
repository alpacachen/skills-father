const path = require('node:path');
const { publicGitHub, GitHubRateLimitError } = require('./github-public.cjs');
const publicGit = require('./github-directory.cjs');
const { temporaryFile } = require('./temporary-files.cjs');

const part = '[A-Za-z0-9][A-Za-z0-9._-]{0,127}';
const repository = new RegExp(`^${part}/${part}$`);
const canonical = new RegExp(`^@${part}/${part}$`);
const slug = new RegExp(`^${part}$`);
const gitSha = /^[a-f0-9]{40}$/i;
const maxTreeBytes = 8 * 1024 * 1024;
const idleTimeout = 40_000;
const ignored = new Set(['.git', 'node_modules', '__MACOSX']);

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function siteHost(value) {
  if (typeof value !== 'string' || value.length > 253) return false;
  const parts = value.toLowerCase().split('.');
  const tld = parts.at(-1);
  return parts.length > 1 && parts.every((part) => label.test(part)) && /^[a-z]{2,63}$/.test(tld)
    && !['localhost', 'internal', 'local', 'home', 'arpa', 'lan', 'onion', 'invalid'].includes(tld);
}

function websiteSource(host, skill) {
  if (!siteHost(host) || typeof skill !== 'string' || !slug.test(skill) || !safePath(skill)) return null;
  return { provider: 'well-known', host: host.toLowerCase(), skill };
}

function websiteFromKey(key) {
  const match = /^well-known:([^/]+)\/([^/]+)$/.exec(key);
  return match && websiteSource(match[1], match[2]);
}

function sourceKey(source) {
  if (source?.provider === 'well-known' && websiteSource(source.host, source.skill)) {
    return `well-known:${source.host.toLowerCase()}/${source.skill}`;
  }
  if (source?.provider === 'skillhub' && typeof source.name === 'string' && canonical.test(source.name)
      && typeof source.version === 'string' && slug.test(source.version)) return `skillhub:${source.name.toLowerCase()}`;
  if (source?.provider === 'skills-sh' && typeof source.repo === 'string' && repository.test(source.repo)
      && typeof source.skill === 'string' && slug.test(source.skill)) return `github:${source.repo.toLowerCase()}/${source.skill.toLowerCase()}`;
  throw new Error('This skill has no usable installation source.');
}

function safePath(relative) {
  const parts = relative.split('/');
  return parts.every((name) => name && name !== '.' && name !== '..' && !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(name)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name));
}

function preferredGitHubSkillFolder(folders, name) {
  return [`skills/${name}`, `.agents/skills/${name}`].find((folder) => folders.includes(folder));
}

function validRef(ref) {
  return typeof ref === 'string' && ref.length <= 200 && ref.length > 0
    && ref.split('/').every((part) => slug.test(part) && !part.includes('..') && !part.endsWith('.lock'));
}

// Only discovery metadata and displayable content are buffered in memory.
// Package downloads always use a file stream.
async function readBytes(stream, limit, { preview = false } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) {
      if (preview) return null;
      throw new Error('The source metadata exceeds the size limit.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function githubTree(repo, ref, signal, recursive = false, request = fetch) {
  const endpoint = `repos/${repo}/git/trees/${encodeURIComponent(ref)}`;
  const response = await publicGitHub(endpoint + (recursive ? '?recursive=1' : ''), signal, request);
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new Error('Couldn’t read the complete GitHub skill directory.');
  }
  const data = JSON.parse((await readBytes(response.body, maxTreeBytes)).toString('utf8'));
  if (data.truncated || !Array.isArray(data.tree) || typeof data.sha !== 'string' || !gitSha.test(data.sha)) {
    throw new Error('Couldn’t read the complete GitHub skill directory.');
  }
  return data;
}

// Subscription, update and installation paths must agree on what counts as a complete tree.
async function repositoryTree(repo, ref = 'HEAD', { request = fetch, signal = AbortSignal.timeout(15_000), background = false } = {}) {
  if (!repository.test(repo) || !validRef(ref)) throw new Error('The upstream skill revision is invalid.');
  try {
    const root = await githubTree(repo, ref, signal, true, request);
    if (!root) throw new Error('Couldn’t read the complete GitHub skill directory.');
    return root;
  } catch (error) {
    if (background || !(error instanceof GitHubRateLimitError)) throw error;
    // Git is optional. Preserve the actionable API error when the public Git transport is unavailable.
    try { return await publicGit.gitDirectory(repo, ref); } catch { throw error; }
  }
}

function regularFile(entry) {
  return entry.type === 'blob' && /^100(644|755)$/.test(entry.mode);
}

async function resolveScope({ repo, skill, folder, revision, ref = 'HEAD' }) {
  if (folder === '') return null;
  const signal = AbortSignal.timeout(6000);
  const version = revision || ref;
  // Resolve the preferred folder directly, even when a recursive listing of the entire repo would be truncated.
  const target = folder ?? `skills/${skill}`;
  if (!safePath(target) || target.split('/').some((part) => ignored.has(part))) return null;
  let root;
  try {
    const direct = await githubTree(repo, `${version}:${target}`, signal);
    if (direct?.tree.some((entry) => entry.path === 'SKILL.md' && regularFile(entry))) {
      return { folder: target, tree: direct.sha };
    }
    if (folder !== undefined) return null;
  } catch (error) {
    if (!(error instanceof GitHubRateLimitError)) throw error;
    root = await repositoryTree(repo, version);
    if (root.tree.some((entry) => entry.path === `${target}/SKILL.md` && regularFile(entry))) {
      const tree = root.tree.find((entry) => entry.type === 'tree' && entry.path === target)?.sha;
      if (gitSha.test(tree)) return { folder: target, tree };
    }
    if (folder !== undefined) return null;
  }

  // Other layouts must agree with the archive reader. Let it resolve ambiguous names from the manifests.
  root ??= await repositoryTree(repo, version, { signal });
  const matches = root.tree.filter((entry) => regularFile(entry) && typeof entry.path === 'string'
    && entry.path.endsWith('/SKILL.md') && !entry.path.split('/').some((part) => ignored.has(part)))
    .map((entry) => path.posix.dirname(entry.path))
    .filter((dir) => path.posix.basename(dir) === skill);
  const match = matches.length === 1 ? matches[0] : preferredGitHubSkillFolder(matches, skill);
  if (!match || !safePath(match)) return null;
  const tree = root.tree.find((entry) => entry.type === 'tree' && entry.path === match)?.sha;
  return typeof tree === 'string' && gitSha.test(tree) ? { folder: match, tree } : null;
}

async function fetchArchive(source, request, signal, idle) {
  const options = { signal, redirect: 'manual' };
  let response;
  if (source.provider === 'skillhub') {
    const url = new URL('https://api.skillhub.cn/api/v1/download');
    url.searchParams.set('slug', source.name);
    url.searchParams.set('version', source.version);
    response = await request(url, options);
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const target = new URL(response.headers.get('location'), url);
      if (target.origin !== 'https://skillhub-1388575217.cos.accelerate.myqcloud.com') {
        throw new Error('SkillHub returned an unrecognized download address.');
      }
      response = await request(target, options);
    }
  } else {
    const ref = source.revision || source.ref || 'HEAD';
    if (!repository.test(source.repo) || !validRef(ref)) throw new Error('The upstream skill revision is invalid.');
    response = await request('https://codeload.github.com/' + source.repo + '/zip/' + ref.split('/').map(encodeURIComponent).join('/'), options);
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw Object.assign(new Error('Couldn’t download this skill.'), { status: response.status });
  }
  return temporaryFile(response.body, { signal, onChunk: () => idle.refresh() });
}

async function download(source, request = fetch) {
  const stalled = new AbortController();
  const { signal } = stalled;
  const idle = setTimeout(() => stalled.abort(), idleTimeout).unref();
  try {
    return await fetchArchive(source, request, signal, idle);
  } catch (error) {
    const host = source.provider === 'skillhub' ? 'SkillHub' : 'GitHub';
    if (signal.aborted || error.name === 'TimeoutError' || error.cause?.code === 'UND_ERR_CONNECT_TIMEOUT') {
      throw new Error(`${host} timed out. Check your network or proxy and try again.`);
    }
    if (error.message === 'fetch failed' || error.message === 'terminated') {
      throw new Error(`Couldn’t reach ${host}. Check your network or proxy and try again.`);
    }
    throw error;
  } finally {
    clearTimeout(idle);
  }
}

async function loadArchive(source) {
  if (source.provider === 'skills-sh') {
    // The public tree API can be unavailable or rate-limited while the original ZIP still works.
    const scope = await resolveScope(source).catch(() => null);
    if (scope) {
      try {
        const archive = await download({ ...source, revision: scope.tree });
        // GitHub archives a tree at the ZIP root. Keep the upstream folder for update checks.
        return { selection: { ...source, folder: '' }, archive, scope };
      } catch (error) {
        if (![404, 422].includes(error.status)) throw error;
      }
    }
  }
  return { selection: source, archive: await download(source) };
}

const pending = new Map();

async function skillArchive(source) {
  sourceKey(source);
  if (source.provider === 'well-known') throw new Error('This skill has no usable installation source.');
  if (source.provider === 'skills-sh' &&
      (source.revision !== undefined && (typeof source.revision !== 'string' || !gitSha.test(source.revision)) ||
        source.ref !== undefined && !validRef(source.ref) ||
        source.folder !== undefined && (typeof source.folder !== 'string' || source.folder && !safePath(source.folder)))) {
    throw new Error('The upstream skill revision is invalid.');
  }
  // Concurrent viewers get independent ZIP readers over the same bytes. Never retain failed requests or stale HEADs.
  const { provider, repo, skill, folder, ref, revision, name, version } = source;
  const selection = provider === 'skillhub' ? { provider, name, version } : { provider, repo, skill, folder, ref, revision };
  const key = JSON.stringify(selection);
  if (!pending.has(key)) {
    pending.set(key, { users: 0, result: loadArchive(selection).finally(() => pending.delete(key)) });
  }
  const transfer = pending.get(key);
  transfer.users++;
  const { archive, ...details } = await transfer.result;
  let released = false;
  return {
    ...details, file: archive.file,
    async close() {
      if (released) return;
      released = true;
      if (--transfer.users === 0) await archive.close();
    },
  };
}

module.exports = {
  canonical, download, gitSha, ignored, preferredGitHubSkillFolder, readBytes,
  repository, repositoryTree, safePath, siteHost, skillArchive, slug, sourceKey, validRef, websiteFromKey, websiteSource,
};
