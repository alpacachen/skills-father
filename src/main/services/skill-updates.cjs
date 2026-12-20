const fs = require('node:fs/promises');
const { constants, createReadStream } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');
const semver = require('semver');
const { GitHubRateLimitError } = require('./github-public.cjs');
const { canonical, repository, repositoryTree, slug, websiteFromKey } = require('./skill-download.cjs');
const { ownerKey, resolveHubRow } = require('./skillhub.cjs');
const { websitePackage } = require('./site-skills.cjs');
const { gitSha, ignored, validRef, installSource, preferredGitHubSkillFolder, safePath, sourceKey } = require('./skill-package.cjs');

// Store the actual listing URL in the field that v0.2.0 preserves when syncing
// references. The installed provider key still determines how to fetch updates.
function skillsShListing(key) {
  const site = websiteFromKey(key);
  if (site) return { url: `https://www.skills.sh/site/${site.host}/${site.skill}`, provider: site.host };
  const github = /^github:([^/]+\/[^/]+)\/([^/]+)$/.exec(key);
  if (!github || !repository.test(github[1]) || !slug.test(github[2])) return null;
  return { url: `https://www.skills.sh/${github[1]}/${github[2]}`, provider: 'GitHub' };
}

function updateSource({ key, upstreamUrl, localSource }) {
  if (localSource || typeof key !== 'string') return null;
  if (key.startsWith('skillhub:')) return canonical.test(key.slice(9)) ? 'SkillHub' : null;
  const listing = skillsShListing(key);
  if (!listing) return null;
  return upstreamUrl === listing.url ? 'skills.sh' : listing.provider;
}

function createUpstreamLookup(request = fetch, { background = false } = {}) {
  const requests = new Map();
  function json(url) {
    if (!requests.has(url)) {
      requests.set(url, (async () => {
        const response = await request(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'Skills-Father' },
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error(`Upstream lookup failed (HTTP ${response.status}).`);
        return response.json();
      })());
    }
    return requests.get(url);
  }

  function tree(repo, revision) {
    const key = `github:${repo}:${revision}`;
    if (!requests.has(key)) requests.set(key, repositoryTree(repo, revision, { request, background }));
    return requests.get(key);
  }

  function skillFolder(data, skill, source) {
    const manifests = data.tree.filter((entry) => entry.type === 'blob' && /^100(644|755)$/.test(entry.mode)
      && typeof entry.path === 'string' && safePath(entry.path) && path.posix.basename(entry.path) === 'SKILL.md');
    const folders = manifests.map(({ path: file }) => path.posix.dirname(file)).map((dir) => dir === '.' ? '' : dir);
    if (folders.includes(skill.origin?.folder)) return skill.origin.folder;
    if (skill.origin?.explicit) throw new Error('The selected upstream folder is no longer available.');
    const matching = folders.filter((dir) => [source, skill.name].includes(path.posix.basename(dir).toLowerCase()));
    if (matching.length === 1) return matching[0];
    const preferred = preferredGitHubSkillFolder(matching, source);
    if (preferred) return preferred;
    if (!matching.length && folders.length === 1) return folders[0];
    throw new Error('Couldn’t identify a single upstream skill directory.');
  }

  function treeHash(data, folder) {
    const hash = folder ? data.tree.find((entry) => entry.type === 'tree' && entry.path === folder)?.sha : data.sha;
    if (!gitSha.test(hash || '')) throw new Error('Couldn’t read the complete GitHub skill directory.');
    return hash;
  }

  return async function lookup(skill) {
    const site = websiteFromKey(skill.key);
    if (site) {
      const { version } = await websitePackage(site, 'check');
      const current = skill.origin?.version;
      return {
        status: current === version ? 'current' : current ? 'available' : 'compare',
        current: current?.slice(0, 7), latest: version.slice(0, 7),
        source: { ...site, version }, origin: { version },
      };
    }
    if (skill.key.startsWith('skillhub:')) {
      const name = skill.key.slice('skillhub:'.length);
      const search = new URLSearchParams({ slug: name.split('/')[1] || '', pageSize: '100' });
      const { data } = await json(`https://api.skillhub.cn/api/skills?${search}`);
      const rows = Array.isArray(data?.skills) ? data.skills : [];
      const row = rows.find((item) => typeof item?.namespace?.canonicalName === 'string' && item.namespace.canonicalName.toLowerCase() === name)
        ?? rows.find((item) => ownerKey(item)?.toLowerCase() === name);
      const source = row && installSource('skillhub', await resolveHubRow(row, request));
      if (!source) throw new Error('Couldn’t find a SkillHub version from the same publisher.');
      const current = skill.origin?.version;
      const latest = source.version;
      const status = current === latest || (semver.valid(current) && semver.valid(latest) && semver.lte(latest, current))
        ? 'current' : current && semver.valid(current) && semver.valid(latest) ? 'available' : 'compare';
      return { status, current, latest, source, origin: { version: latest } };
    }

    const parsed = /^github:([^/]+\/[^/]+)\/([^/]+)$/.exec(skill.key);
    if (!parsed) throw new Error('This skill has no usable installation source.');
    const [, repo, name] = parsed;
    sourceKey({ provider: 'skills-sh', repo, skill: name });
    const ref = skill.origin?.ref;
    if (ref !== undefined && !validRef(ref)) throw new Error('The upstream skill revision is invalid.');
    const data = await tree(repo, ref || 'HEAD');
    const folder = skillFolder(data, skill, name);
    const latestTree = treeHash(data, folder);
    const currentRevision = gitSha.test(skill.origin?.revision || '') ? skill.origin.revision : '';
    let oldTree = gitSha.test(skill.origin?.tree || '') ? skill.origin.tree : '';
    if (!oldTree && currentRevision) {
      if (currentRevision === data.sha) oldTree = latestTree;
      else {
        try {
          const previous = await tree(repo, currentRevision);
          oldTree = treeHash(previous, skillFolder(previous, skill, name));
        } catch (error) {
          if (background && error instanceof GitHubRateLimitError) throw error;
          // A rewritten or truncated repository needs a file comparison instead.
        }
      }
    }
    return {
      status: oldTree === latestTree ? 'current' : oldTree ? 'available' : 'compare',
      current: (oldTree || currentRevision).slice(0, 7) || undefined,
      latest: latestTree.slice(0, 7),
      source: { provider: 'skills-sh', repo, skill: name, revision: data.sha, folder, ...(ref && { ref }) },
      origin: { revision: data.sha, folder, tree: latestTree, ...(ref && { ref }), ...(skill.origin?.explicit && { explicit: true }) },
    };
  };
}

function unsupported(message) {
  return Object.assign(new Error(message), { code: 'UNSUPPORTED_SKILL_CONTENT' });
}

async function skillFileHash(chunks, mode) {
  const hash = createHash('sha256');
  for await (const chunk of chunks) hash.update(chunk);
  return hash.update(mode & 0o100 ? 'x' : '-').digest('hex');
}

function skillDigest(files) {
  return createHash('sha256').update(JSON.stringify([...files])).digest('hex');
}

async function readSkillFiles(root, { local = false, flat } = {}) {
  const files = new Map();
  let size = 0;
  let largestFile = 0;
  async function walk(dir, prefix = '') {
    for (const name of flat ? [flat] : (await fs.readdir(dir)).sort()) {
      if (local && ignored.has(name)) continue;
      const relative = flat ? 'SKILL.md' : prefix + name;
      const file = path.join(dir, name);
      const stat = await fs.lstat(file);
      if (!safePath(relative)) throw unsupported('The skill package contains an unsupported file path or link.');
      if (!flat && stat.isDirectory()) await walk(file, relative + '/');
      else {
        if (!stat.isFile()) throw unsupported('The skill package contains an unsupported file path or link.');
        size += stat.size;
        largestFile = Math.max(largestFile, stat.size);
        const stream = createReadStream(file, { flags: constants.O_RDONLY | (constants.O_NOFOLLOW || 0) });
        files.set(relative, await skillFileHash(stream, stat.mode));
      }
    }
  }
  if (!(await fs.lstat(root)).isDirectory()) throw unsupported('The skill package contains an unsupported file path or link.');
  await walk(root);
  return { files, digest: skillDigest(files), size, largestFile };
}

/** @returns {{ path: string, status: 'added' | 'changed' | 'removed' }[]} */
function compareSkillFiles(before, after) {
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort();
  return paths.filter((file) => before.get(file) !== after.get(file)).map((file) => ({
    path: file,
    status: before.has(file) ? after.has(file) ? 'changed' : 'removed' : 'added',
  }));
}

module.exports = { createUpstreamLookup, skillsShListing, updateSource, readSkillFiles, compareSkillFiles, skillFileHash, skillDigest };
