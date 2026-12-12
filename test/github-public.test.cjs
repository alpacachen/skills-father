const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const test = require('node:test');
const { githubProxy, GitHubRateLimitError, publicGitHub } = require('../src/main/services/github-public.cjs');
const git = require('../src/main/services/github-directory.cjs');
const { latestRelease } = require('../src/main/services/integrations.cjs');
const { repositoryFolders } = require('../src/main/services/market.cjs');
const { createUpstreamLookup } = require('../src/main/services/skill-updates.cjs');
const { readMarketSkill } = require('../src/main/services/skill-package.cjs');
const { zipFiles } = require('./helpers/zip.cjs');

const repo = 'example/collection';
const source = { provider: 'skills-sh', repo, skill: 'guide' };
const root = '1'.repeat(40);
const commit = '2'.repeat(40);
const folder = '3'.repeat(40);
const doc = '---\nname: guide\ndescription: A guide.\n---\n# Guide';
const limited = () => new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } });

test('public requests honor the last successful response, Retry-After and reset times', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  let sent = 0;
  const request = async () => {
    sent++;
    if (sent === 1) return Response.json({}, { headers: {
      'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String((Date.now() + 120_000) / 1000),
    } });
    if (sent === 2) return new Response(null, { status: 429, headers: { 'Retry-After': '90' } });
    return new Response(null, { status: 403 });
  };
  const read = () => publicGitHub('repos/example/collection', undefined, request);
  assert.equal((await read()).ok, true);
  t.mock.timers.tick(119_000);
  await assert.rejects(read(), GitHubRateLimitError);
  assert.equal(sent, 1);
  t.mock.timers.tick(1000);
  await assert.rejects(read(), GitHubRateLimitError);
  t.mock.timers.tick(89_000);
  await assert.rejects(read(), GitHubRateLimitError);
  assert.equal(sent, 2);
  t.mock.timers.tick(1000);
  assert.equal((await read()).status, 403);
  assert.equal((await read()).status, 403);
});

test('release fallback accepts only a stable tag on the configured project', async () => {
  const base = `https://github.com/${repo}/releases`;
  const check = (location) => latestRelease(repo, '1.0.0', limited, async (url) => {
    assert.equal(url, base + '/latest');
    return location;
  });
  assert.equal((await check(base + '/tag/v2.0.0')).version, '2.0.0');
  assert.equal((await check(base + '/tag/v2.0.0-beta.1')).status, 'no-release');
  assert.equal((await check(base + '/tag/v0.5.0')).status, 'current');
  assert.equal((await check(base)).status, 'no-release');
  await assert.rejects(check('https://github.com/other/repo/releases/tag/v3.0.0'), GitHubRateLimitError);
  await assert.rejects(check('https://example.com/releases/tag/v3.0.0'), GitHubRateLimitError);
});

test('the directory fallback isolates Git and accepts only the pinned revision', async () => {
  const calls = [];
  let directory;
  const execute = async (program, args, options) => {
    assert.equal(program, 'git-for-test');
    assert.equal(options.env.HOME, options.cwd);
    assert.equal(options.env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(options.env.GIT_CONFIG_NOSYSTEM, '1');
    assert.equal(options.env.GIT_ALLOW_PROTOCOL, 'https');
    assert.equal(options.env.GIT_ASKPASS, undefined);
    assert.equal(options.env.GITHUB_TOKEN, undefined);
    assert.equal(options.shell, undefined);
    directory = options.cwd;
    calls.push(args);
    if (args.includes('rev-parse')) return { stdout: `${commit}\n${root}\n` };
    if (args.includes('ls-tree')) return { stdout: [
      `040000 tree ${folder}\tskills/guide`,
      `100644 blob ${commit}\tskills/guide/SKILL.md`,
      `100644 blob ${commit}\tskills/guide/ignored.md`,
    ].join('\0') + '\0' };
    return { stdout: '' };
  };
  const data = await git.readDirectory(repo, root, 'git-for-test', execute);
  assert.equal(data.sha, root);
  assert.equal(data.tree.length, 2);
  assert.equal(data.tree[0].sha, folder);
  for (const flag of ['--bare', '--filter=blob:none', '--depth=1', 'credential.helper=', 'http.followRedirects=false']) {
    assert(calls[0].includes(flag));
  }
  assert(calls[0].includes(`https://github.com/${repo}.git`));
  await assert.rejects(fs.access(directory), { code: 'ENOENT' });
  await assert.rejects(git.readDirectory(repo, folder, 'git-for-test', execute), /revision is invalid/);
  await assert.rejects(fs.access(directory), { code: 'ENOENT' });
  await git.readDirectory(repo, 'release/one', 'git-for-test', execute);
  assert(calls.at(-3).includes('--branch=release/one'));
  const count = calls.length;
  await assert.rejects(git.readDirectory(repo, '--upload-pack', 'git-for-test', execute), /revision is invalid/);
  await assert.rejects(git.readDirectory('x/../other', 'HEAD', 'git-for-test', execute), /revision is invalid/);
  assert.equal(calls.length, count);
});

test('proxy configuration is optional and never embeds credentials', () => {
  assert.equal(githubProxy(), '');
  assert.equal(githubProxy(' https://proxy.example.test:8080/ '), 'https://proxy.example.test:8080');
  for (const value of ['file:///tmp/a', 'http://user:password@host', 'https://host/path', 'https://host?token=1']) {
    assert.throws(() => githubProxy(value), /Invalid GitHub proxy/);
  }
});

test('limited previews, subscription and update checks share the same folder identity', async (t) => {
  let apiCalls = 0;
  let gitCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.startsWith('https://api.github.com/')) {
      apiCalls++;
      return limited();
    }
    assert.equal(url, `https://codeload.github.com/${repo}/zip/${folder}`);
    return new Response(zipFiles({ 'SKILL.md': doc }));
  });
  t.mock.method(git, 'gitDirectory', async (name, ref) => {
    gitCalls++;
    assert.equal(name, repo);
    assert.equal(ref, 'HEAD');
    return { sha: root, tree: [
      { type: 'tree', path: 'skills/guide', sha: folder },
      { type: 'blob', mode: '100644', path: 'skills/guide/SKILL.md' },
      { type: 'blob', mode: '120000', path: 'unsafe/SKILL.md' },
    ] };
  });
  const preview = await readMarketSkill({ ...source, folder: 'skills/guide' });
  await preview.close();
  assert.deepEqual((await repositoryFolders(repo)).folders, ['skills/guide']);
  const item = { key: `github:${repo}/guide`, name: 'guide', origin: { tree: folder } };
  await assert.rejects(createUpstreamLookup(fetch, { background: true })(item), GitHubRateLimitError);
  assert.equal(gitCalls, 2);
  const result = await createUpstreamLookup()(item);
  assert.equal(result.status, 'current');
  assert.equal(gitCalls, 3);
  assert.equal(apiCalls, 1);
});

test('a machine without Git can still open the repository archive during a limit', async (t) => {
  t.mock.method(git, 'gitDirectory', async () => { throw new Error('Git unavailable'); });
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.startsWith('https://api.github.com/')) return limited();
    assert.equal(url, `https://codeload.github.com/${repo}/zip/HEAD`);
    return new Response(zipFiles({ 'skills/guide/SKILL.md': doc }));
  });
  const preview = await readMarketSkill(source);
  await preview.close();
  await assert.rejects(repositoryFolders(repo), GitHubRateLimitError);
});
