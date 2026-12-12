const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { zipFiles } = require('./helpers/zip.cjs');
const { downloadSkill, readMarketSkill, sourceKey } = require('../src/main/services/skill-package.cjs');
const { createUpstreamLookup } = require('../src/main/services/skill-updates.cjs');

const source = { provider: 'skills-sh', repo: 'example/collection', skill: 'guide' };
const document = '---\nname: guide\ndescription: A guide.\n---\n# Start here';
const tree = '1'.repeat(40);
const root = '2'.repeat(40);
const manifest = { type: 'blob', mode: '100644', path: 'SKILL.md' };
const api = 'https://api.github.com/repos/example/collection/git/trees/';
const archives = 'https://codeload.github.com/example/collection/zip/';
const subtree = () => Response.json({ sha: tree, tree: [manifest] });
const packageZip = () => new Response(zipFiles({ 'SKILL.md': document, 'docs/guide.md': 'Reference' }));
const repositoryZip = () => new Response(zipFiles({ 'skills/guide/SKILL.md': document }));

function requests(t, respond) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = String(input);
    calls.push(url);
    return respond(url, calls.length, options);
  });
  return calls;
}

async function destination(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-download-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('preview and installation share only the matching directory transfer and retain an update baseline', async (t) => {
  const directory = await destination(t);
  const calls = requests(t, (url) => url.startsWith(api) ? subtree() : packageZip());
  const [preview, metadata] = await Promise.all([readMarketSkill(source), downloadSkill(source, directory)]);
  t.after(() => preview.close());
  assert.deepEqual(calls, [api + 'HEAD%3Askills%2Fguide', archives + tree]);
  assert.deepEqual(preview.files, ['SKILL.md', 'docs/guide.md']);
  assert.equal((await preview.read('SKILL.md')).text, document);
  assert.equal((await preview.read('docs/guide.md')).text, 'Reference');
  await assert.rejects(preview.read('../another/SKILL.md'), /find this skill file/);
  assert.equal(await fs.readFile(path.join(directory, 'docs/guide.md'), 'utf8'), 'Reference');
  assert.deepEqual(metadata.origin, { folder: 'skills/guide', tree });

  const lookup = createUpstreamLookup(async () => Response.json({ sha: root, tree: [
    { type: 'tree', path: 'skills/guide', sha: tree }, { ...manifest, path: 'skills/guide/SKILL.md' },
  ] }));
  const result = await lookup({ ...metadata, key: sourceKey(source) });
  assert.equal(result.status, 'current');
  assert.equal(result.current, tree.slice(0, 7));
  assert.equal(result.latest, result.current);
});

test('alternate layouts prefer the shared skill over agent-specific versions', async (t) => {
  const directory = await destination(t);
  const calls = requests(t, (url) => {
    if (url === api + 'HEAD?recursive=1') return Response.json({
      sha: root,
      tree: ['.agent/skills/guide', '.agents/skills/guide'].flatMap((folder, i) => [
        { type: 'tree', path: folder, sha: i ? tree : root }, { ...manifest, path: folder + '/SKILL.md' },
      ]),
    });
    if (url === archives + tree) return packageZip();
    return new Response(null, { status: 404 });
  });
  const metadata = await downloadSkill(source, directory);
  assert.equal(calls.at(-1), archives + tree);
  assert.deepEqual(metadata.origin, { folder: '.agents/skills/guide', tree });
});

test('an explicit folder uses the pinned revision even if the branch moved', async (t) => {
  const calls = requests(t, (url) => url.startsWith(api) ? subtree() : packageZip());
  const pinned = { folder: 'custom/nested', ref: 'release/one', revision: root };
  const metadata = await downloadSkill({ ...source, ...pinned }, await destination(t));
  assert.deepEqual(calls, [api + encodeURIComponent(root + ':custom/nested'), archives + tree]);
  assert.deepEqual(metadata.origin, { ...pinned, tree });
});

test('invalid selectors never reach the network', async (t) => {
  const calls = requests(t, () => repositoryZip());
  for (const input of [{ repo: '../outside' }, { folder: '../other' }, { ref: 'bad:ref' }, { revision: 'main' }]) {
    await assert.rejects(readMarketSkill({ ...source, ...input }), /invalid|usable installation/);
  }
  assert.deepEqual(calls, []);
});

test('rate limits, truncated listings and unsupported tree ZIPs retain whole-archive compatibility', async (t) => {
  for (const [label, response] of [
    ['rate limit', () => new Response(null, { status: 403 })],
    ['truncated tree', () => Response.json({ sha: tree, tree: [manifest], truncated: true })],
    ['metadata timeout', () => { throw new DOMException('timeout', 'TimeoutError'); }],
    ['unsupported tree ZIP', subtree],
  ]) {
    await t.test(label, async (t) => {
      const calls = requests(t, (url) => {
        if (url.startsWith(api)) return response();
        if (url === archives + tree) return new Response(null, { status: 404 });
        return repositoryZip();
      });
      const preview = await readMarketSkill(source);
      t.after(() => preview.close());
      assert.equal((await preview.read(preview.entry)).text, document);
      assert.equal(calls.at(-1), archives + 'HEAD');
      assert.equal(calls.includes(archives + tree), label === 'unsupported tree ZIP');
    });
  }
});

test('a transfer timeout is readable and retry starts a fresh request', async (t) => {
  const calls = requests(t, (url, count) => {
    if (url.startsWith(api)) return subtree();
    if (count === 2) return new Response(new ReadableStream({
      start(controller) { controller.error(new DOMException('Transfer aborted', 'TimeoutError')); },
    }));
    return packageZip();
  });
  await assert.rejects(readMarketSkill(source), /GitHub timed out/);
  const preview = await readMarketSkill(source);
  t.after(() => preview.close());
  assert.equal((await preview.read('SKILL.md')).text, document);
  assert.equal(calls.filter((url) => url === archives + tree).length, 2);
  assert.ok(!calls.includes(archives + 'HEAD'));
});

test('SkillHub keeps the requested version and reports a timeout from its approved download host', async (t) => {
  const cdn = 'https://skillhub-1388575217.cos.accelerate.myqcloud.com/guide.zip';
  const calls = requests(t, (url) => {
    if (url === cdn) throw new DOMException('timeout', 'TimeoutError');
    return Response.redirect(cdn);
  });
  await assert.rejects(readMarketSkill({ provider: 'skillhub', name: '@sample/guide', version: '2.0' }), /SkillHub timed out/);
  assert.deepEqual(calls, ['https://api.skillhub.cn/api/v1/download?slug=%40sample%2Fguide&version=2.0', cdn]);
});
