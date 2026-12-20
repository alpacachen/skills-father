const { gitSha, readBytes, validRef } = require('./skill-download.cjs');
const { fingerprint } = require('./deployment.cjs');
const { maxCatalogBytes, parseCatalog, repository } = require('./public-catalog.cjs');

const changed = 'The public repository identity changed. Check the repository on GitHub.';
const moved = 'The public branch changed outside Skills Father. Review the repository before publishing.';
const validId = (id) => Number.isSafeInteger(id) && id > 0;
function oid(value) {
  if (typeof value !== 'string' || !gitSha.test(value)) throw new Error('GitHub returned an invalid Git revision.');
  return value;
}

// Keep the GitHub OAuth token on the fixed API host. Provider downloads run
// through the ordinary, unauthenticated market clients.
function publicRepository(api, token, owner) {
  const slug = owner + '/' + repository;
  const url = 'https://github.com/' + slug;
  const endpoint = '/repos/' + slug;
  const json = async (path, options) => (await api(endpoint + path, token, options)).json();
  const post = (path, body) => json(path, { method: 'POST', body });

  function identify(repo) {
    if (repo?.private !== false || repo.visibility && repo.visibility !== 'public') {
      throw new Error('The sharing repository must be public.');
    }
    if (!validId(repo.id) || !validId(repo.owner?.id) || repo.owner?.login?.toLowerCase() !== owner
      || repo.full_name?.toLowerCase() !== slug || !validRef(repo.default_branch)) throw new Error(changed);
    const branch = repo.default_branch.split('/').map(encodeURIComponent).join('/');
    return { repoId: repo.id, ownerId: repo.owner.id, branch };
  }

  async function head(identity) {
    const result = await json('/git/ref/heads/' + identity.branch);
    if (result.object?.type !== 'commit') throw new Error(changed);
    return { ...identity, revision: oid(result.object.sha) };
  }

  async function inspect(expected, optional = false) {
    const response = await api(endpoint, token, { nullable: optional });
    if (!response) return null;
    const identity = identify(await response.json());
    if (expected && (expected.repoId !== identity.repoId || expected.ownerId && expected.ownerId !== identity.ownerId)) {
      throw new Error(changed);
    }
    return head(identity);
  }

  async function create(remember) {
    const response = await api('/user/repos', token, {
      method: 'POST', body: { name: repository, private: false, auto_init: true, description: 'Public Skills Father presets' },
    });
    const identity = identify(await response.json());
    // A just-created repository can exist before its initial ref is readable.
    await remember(identity);
    const initial = await head(identity);
    await verifyLayout(initial, true);
    return initial;
  }

  async function read(expected) {
    const { ownerId, repoId, revision } = await inspect(expected);
    const response = await api(endpoint + '/contents/skills-father.yml?ref=' + revision, token);
    let bytes;
    try {
      const entry = JSON.parse((await readBytes(response.body, 2 * maxCatalogBytes)).toString('utf8'));
      if (entry.type !== 'file' || entry.encoding !== 'base64' || typeof entry.content !== 'string'
        || entry.size > maxCatalogBytes || !/^[a-zA-Z0-9+/=\r\n]+$/.test(entry.content)) throw new Error();
      bytes = Buffer.from(entry.content, 'base64');
      if (bytes.length !== entry.size) throw new Error();
    } catch {
      throw new Error('Invalid Skills Father public catalog.');
    }
    const { presets } = parseCatalog(bytes, owner);
    return { owner, ownerId, repoId, revision, presets, digest: fingerprint(presets), remove: false };
  }

  async function verify(expected) {
    const current = await inspect(expected);
    if (current.revision !== expected.revision || current.branch !== expected.branch) throw new Error(moved);
  }

  async function readTree(identity) {
    const commit = await json('/git/commits/' + oid(identity.revision));
    if (commit.sha !== identity.revision) throw new Error(moved);
    const id = oid(commit.tree?.sha);
    const result = await json('/git/trees/' + id + '?recursive=1');
    if (result.sha !== id || result.truncated !== false || !Array.isArray(result.tree)) throw new Error(moved);
    return { commit, entries: result.tree.filter((entry) => entry.type !== 'tree') };
  }

  async function verifyLayout(identity, initializing) {
    const { commit, entries } = await readTree(identity);
    if (initializing) {
      if (commit.parents?.length !== 0 || entries.length !== 1 || entries[0].path !== 'README.md'
        || entries[0].mode !== '100644') throw new Error(moved);
      return;
    }
    const catalog = await read(identity);
    if (catalog.revision !== identity.revision) throw new Error(moved);
    const bundles = catalog.presets.flatMap((preset) => preset.skills).filter((item) => item.source === 'bundled');
    const paths = new Set(entries.map((entry) => entry.path));
    if (!paths.has('README.md') || !paths.has('skills-father.yml')
      || bundles.some((item) => !paths.has('skills/' + item.name + '/SKILL.md'))) throw new Error(moved);
    for (const entry of entries) {
      if (entry.type !== 'blob' || !['100644', '100755'].includes(entry.mode)) throw new Error(moved);
      if (entry.path === 'README.md' || entry.path === 'skills-father.yml') continue;
      if (!bundles.some((item) => entry.path.startsWith('skills/' + item.name + '/'))) throw new Error(moved);
    }
  }

  // A ref update can succeed before the client loses the response. Compare
  // every path, mode and blob ID. A matching manifest alone is insufficient.
  async function matchesTree(identity, files) {
    const { entries } = await readTree(identity);
    const remaining = new Map(files);
    for (const entry of entries) {
      const expected = remaining.get(entry.path);
      if (!expected || entry.type !== 'blob' || entry.sha !== expected.oid || entry.mode !== expected.mode) return false;
      remaining.delete(entry.path);
    }
    return remaining.size === 0;
  }

  async function reconcile(expected, files) {
    const current = await inspect(expected);
    if (current.branch !== expected.branch) throw new Error(moved);
    if (current.revision === expected.revision) return null;
    if (!await matchesTree(current, files)) throw new Error(moved);
    return current;
  }

  async function push(expected, files, previous) {
    // This repository is generated in full. An omitted path is removed from
    // the new tree, and the sole parent is always the reviewed public head.
    await verify(expected);
    const tree = [];
    for (const [path, file] of files) {
      const sha = previous?.[path] === file.oid ? file.oid : oid((await post('/git/blobs', {
        content: file.bytes.toString('base64'), encoding: 'base64',
      })).sha);
      if (sha !== file.oid) throw new Error('GitHub returned different public file contents.');
      tree.push({ path, mode: file.mode, type: 'blob', sha });
    }
    const created = await post('/git/trees', { tree });
    const commit = await post('/git/commits', {
      message: 'Update shared presets', tree: oid(created.sha), parents: [expected.revision],
    });
    await verify(expected);
    const result = await json('/git/refs/heads/' + expected.branch, {
      method: 'PATCH', body: { sha: oid(commit.sha), force: false },
    });
    if (result.object?.sha !== commit.sha) throw new Error(moved);
    return { ...expected, revision: commit.sha };
  }

  return { url, inspect, read, create, push, reconcile, verifyLayout };
}

module.exports = { publicRepository };
