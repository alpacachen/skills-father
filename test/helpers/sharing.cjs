const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const yaml = require('yaml');
const { workspace, writeSkill } = require('./workspace.cjs');
const { gitServer } = require('./git.cjs');
const { createGitHubBackup } = require('../../src/main/services/github-backup.cjs');
const { blob } = require('../../src/main/services/git-files.cjs');

const account = { login: 'sample', repositoryId: 42, accessToken: 'test-private-token', credentialVersion: 2 };
const repoName = 'skills-father-public';
const repoUrl = 'https://github.com/sample/' + repoName;
const ref = (name, repo = 'owner/example') => ({ name, source: 'github:' + repo + '/' + name });
function catalog(owner, skills = [ref('one')], name = 'Curated') {
  return { version: 1, owner, presets: [{ id: 'design', name, skills }] };
}

// Exercise GitHub's tree, parent and non-force ref semantics, without a live account.
function gitHub() {
  let sequence = 100;
  const oid = () => (++sequence).toString(16).padStart(40, 'a');
  const repos = new Map();
  const requests = [];
  const writes = [];
  const provider = {
    repos, requests, writes, unavailable: new Set(), fail: null,
    set(owner, data = catalog(owner)) {
      let repo = repos.get(owner);
      if (!repo) {
        repo = {
          info: { id: ++sequence, name: repoName, owner: { login: owner, id: ++sequence }, private: false,
            default_branch: 'main', full_name: owner + '/' + repoName },
          files: new Map(), blobs: new Map(), trees: new Map(), commits: new Map(),
        };
        repos.set(owner, repo);
      }
      repo.head = oid();
      if (data) {
        const bytes = Buffer.from(typeof data === 'string' ? data : yaml.stringify(data));
        repo.files.set('skills-father.yml', blob(bytes));
      }
      return repo;
    },
    async request(url, options) {
      const { origin, pathname, searchParams } = new URL(url);
      assert.equal(origin, 'https://api.github.com');
      assert.equal(options.redirect, 'error');
      const method = options.method || 'GET';
      const body = options.body && JSON.parse(options.body);
      requests.push({ method, pathname });
      if (method !== 'GET') writes.push({ method, pathname, body });
      if (provider.fail?.(pathname, method)) return new Response(null, { status: 503 });
      if (pathname === '/repos/sample/skills-father-backup') {
        return Response.json({ id: 42, private: true, default_branch: 'main' });
      }
      if (pathname === '/user/repos') {
        assert.equal(method, 'POST');
        assert.equal(body.name, repoName);
        assert.equal(body.private, false);
        assert.equal(body.auto_init, true);
        assert(!repos.has('sample'));
        const created = provider.set('sample', null);
        created.initial = created.head;
        created.files.set('README.md', blob(Buffer.from('Initial repository')));
        created.trees.set(created.initial, created.files);
        return Response.json(created.info, { status: 201 });
      }
      const match = /^\/repos\/([^/]+)\/([^/]+)(.*)$/.exec(pathname);
      assert(match, pathname);
      const [, owner, name, suffix] = match;
      const missing = () => new Response(null, { status: 404 });
      if (name !== repoName) {
        assert.equal(method, 'GET');
        assert.equal(suffix, '');
        return Response.json({ id: 99, private: provider.unavailable.has(name), full_name: owner + '/' + name });
      }
      const repo = repos.get(owner);
      if (!repo) return missing();
      if (!suffix) return Response.json(repo.info);
      if (suffix === '/git/ref/heads/main' || suffix === '/git/refs/heads/main' && method === 'GET') {
        return Response.json({ object: { type: 'commit', sha: repo.head } });
      }
      if (suffix === '/contents/skills-father.yml') {
        if (searchParams.get('ref') !== repo.head) return missing();
        const value = repo.files.get('skills-father.yml');
        if (!value) return missing();
        return Response.json({ type: 'file', size: value.bytes.length, encoding: 'base64', content: value.bytes.toString('base64') });
      }
      if (suffix === '/git/blobs') {
        assert.equal(body.encoding, 'base64');
        const entry = blob(Buffer.from(body.content, 'base64'));
        repo.blobs.set(entry.oid, entry);
        return Response.json({ sha: entry.oid });
      }
      if (suffix === '/git/commits/' + repo.head && method === 'GET') {
        if (repo.initial === repo.head) return Response.json({ sha: repo.head, parents: [], tree: { sha: repo.initial } });
        const current = repo.commits.get(repo.head);
        if (!current) return missing();
        return Response.json({ sha: repo.head, tree: { sha: current.tree } });
      }
      if (suffix.startsWith('/git/trees/') && method === 'GET') {
        const sha = suffix.split('/').pop();
        const files = repo.trees.get(sha);
        assert.equal(searchParams.get('recursive'), '1');
        if (!files) return missing();
        const tree = [...files].map(([path, entry]) => ({ type: 'blob', path, sha: entry.oid, mode: entry.mode }));
        return Response.json({ sha, tree, truncated: false });
      }
      if (suffix === '/git/trees') {
        assert.equal(body.base_tree, undefined);
        const tree = new Map();
        for (const item of body.tree) {
          const source = repo.blobs.get(item.sha) || [...repo.files.values()].find((file) => file.oid === item.sha);
          assert.equal(item.type, 'blob');
          assert(source);
          tree.set(item.path, { ...source, mode: item.mode });
        }
        const sha = oid();
        repo.trees.set(sha, tree);
        return Response.json({ sha });
      }
      if (suffix === '/git/commits') {
        assert.deepEqual(body.parents, [repo.head]);
        assert(repo.trees.has(body.tree));
        const sha = oid();
        repo.commits.set(sha, body);
        return Response.json({ sha });
      }
      if (suffix === '/git/refs/heads/main') {
        assert.equal(method, 'PATCH');
        assert.equal(body.force, false);
        const commit = repo.commits.get(body.sha);
        if (provider.race || commit.parents[0] !== repo.head) return new Response(null, { status: 422 });
        repo.files = repo.trees.get(commit.tree);
        repo.head = body.sha;
        return Response.json({ object: { sha: repo.head } });
      }
      assert.fail(method + ' ' + pathname);
    },
  };
  return provider;
}

async function shared(t, options = {}) {
  const gh = options.gh || gitHub();
  const downloads = [];
  const config = await workspace(t, {
    fetchSkill: async (source, dir) => {
      downloads.push(source);
      const name = source.skill || source.name.split('/')[1];
      const version = source.version || '1';
      await writeSkill(dir, name, 'Release ' + version);
      const origin = { version };
      if (source.provider === 'skills-sh') origin.revision = '1'.repeat(40);
      for (const key of ['folder', 'revision', 'ref']) if (source[key] !== undefined) origin[key] = source[key];
      return { name, description: 'Example', origin };
    },
    makeLookup: () => async () => { throw new Error('Unexpected upstream lookup'); },
    ...options.library,
  });
  const { tmp, library } = config;
  const remote = options.remote || await gitServer(tmp);
  const connection = path.join(tmp, 'github-backup.json');
  const request = async (url, init) => new URL(url).hostname === 'github.com'
    ? remote.request(url, init) : gh.request(url, init);
  const restart = () => createGitHubBackup({ directory: tmp, library, installedAgents: options.installedAgents || (async () => ['codex']), request });
  const backup = restart();
  if (options.login !== false) await fs.writeFile(connection, JSON.stringify({ ...account, ...options.connection }));
  const sync = async () => {
    let status = await backup.sync();
    if (status.review && !status.review.conflicts && !status.review.flagged) status = await backup.approve(status.review.token, []);
    assert.equal(status.notice?.kind, 'success', JSON.stringify(status.notice));
    return status;
  };
  const publish = async (tags = ['design']) => {
    const plan = await backup.previewPublication(tags);
    const status = await backup.publish(plan.token);
    assert.equal(status.publication.state, 'published', JSON.stringify(status.publication));
    return gh.repos.get('sample');
  };
  const subscribe = async (owner = 'alice', remove = false) => {
    const plan = await backup.previewSubscription(owner, remove);
    return backup.confirmSubscription(plan.token);
  };
  return { ...config, gh, backup, sync, publish, remote, connection, subscribe, downloads, restart };
}

module.exports = { shared, gitHub, catalog, ref, repoUrl, account };
