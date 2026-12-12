const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { zipFiles } = require('./helpers/zip.cjs');
const { searchMarket } = require('../src/main/services/market.cjs');
const { readMarketSkill, downloadSkill, sourceKey, localManifest } = require('../src/main/services/skill-package.cjs');
const { createUpstreamLookup } = require('../src/main/services/skill-updates.cjs');

const row = { name: 'Notebook', source: 'community', slug: 'notes', namespace: null, ownerName: 'studio', version: '1.0.0' };
const page = 'https://skillhub.cn/skills/@studio/notes';
const html = (owner) => '<script>window.__SSG_DATA__ = ' + JSON.stringify({ skillDetail: {
  namespace: { canonicalName: '@' + owner + '/notes' }, latestVersion: { version: '1.1.0' }, skill: { slug: 'notes' },
} }) + ';</script>';

test('an unscoped community listing needs a verified publisher page for preview, install and updates', async (t) => {
  const content = '\uFEFF---\r\nslug: notes\r\ndescription: Keep my formatting.\r\n---\r\n# Body\r\n';
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(String(url));
    if (String(url) === page) return new Response(html('studio'));
    if (String(url).startsWith('https://api.skillhub.cn/api/skills?')) return Response.json({ data: { skills: [
      row, { ...row, namespace: { canonicalName: '@unrelated/notes' } },
    ] } });
    return new Response(zipFiles({ 'SKILL.md': content, 'guide.md': 'Reference' }));
  });
  const [card] = await searchMarket('skillhub', 'notes');
  assert.deepEqual(card.install, { provider: 'skillhub', name: '@studio/notes', version: '1.1.0' });
  assert.equal(card.sourceUrl, page);
  const viewer = await readMarketSkill(card.install);
  t.after(() => viewer.close());
  assert.equal((await viewer.read(viewer.entry)).text, content.slice(1));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-hub-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const installed = await downloadSkill(card.install, dir);
  const target = path.join(dir, 'SKILL.md');
  assert.equal((await localManifest(target)).name, 'notes');
  assert.equal(await fs.readFile(target, 'utf8'), content.replace('slug:', 'name: "notes"\r\nslug:'));
  assert.equal(installed.origin.version, '1.1.0');
  const offer = await createUpstreamLookup()({ ...installed, key: sourceKey(card.install) });
  assert.equal(offer.status, 'current');
  assert.deepEqual(urls.filter((url) => url.includes('/download?')),
    Array(2).fill('https://api.skillhub.cn/api/v1/download?slug=%40studio%2Fnotes&version=1.1.0'));
});

test('an unverified publisher cannot fall back to a different owner or break valid search results', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => String(url) === page ? new Response(html('other'))
    : Response.json({ data: { skills: [row, { ...row, namespace: { canonicalName: '@other/notes' } }] } }));
  const [unresolved, valid] = await searchMarket('skillhub', 'notes');
  assert.equal(unresolved.install, null);
  assert.equal(unresolved.unavailable, 'publisher');
  assert.equal(unresolved.sourceUrl, page);
  assert.equal(valid.install.name, '@other/notes');
  await assert.rejects(createUpstreamLookup()({ key: 'skillhub:@studio/notes' }), /same publisher/);
});

test('the slug fallback never rewrites a mismatched or explicitly invalid manifest name', async (t) => {
  let header;
  t.mock.method(globalThis, 'fetch', async () => new Response(zipFiles({ 'SKILL.md': '---\n' + header + '\n---\n# Body' })));
  for (header of ['slug: other', 'name: invalid_name\nslug: notes', 'slug: notes\nname: null']) {
    await assert.rejects(readMarketSkill({ provider: 'skillhub', name: '@studio/notes', version: '1' }), /Markdown header/);
  }
});

test('exact market identities take precedence over aliases belonging to different publishers', async () => {
  const { marketLookup } = await import('../src/renderer/marketIdentity.mts');
  const a = { key: 'skillhub:@studio/notes', name: 'notes', sourceUrl: 'https://github.com/example/notes' };
  const b = { ...a, key: 'skillhub:@another/notes' };
  const github = { install: { provider: 'skills-sh', repo: 'example/notes', skill: 'notes' } };
  const card = { install: { provider: 'skillhub', name: '@another/notes', version: '1' }, sourceUrl: a.sourceUrl };
  assert.equal(marketLookup([a])(card), undefined);
  assert.equal(marketLookup([a])(github), a);
  assert.equal(marketLookup([a, b])(github), undefined);
  assert.equal(marketLookup([b, a])(card), b);
});
