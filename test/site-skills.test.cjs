const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const { Header } = require('tar');
const test = require('node:test');
const { zipFiles } = require('./helpers/zip.cjs');
const { gitServer } = require('./helpers/git.cjs');
const { syncLibrary } = require('../src/main/services/library-sync.cjs');
const site = require('../src/main/services/site-network.cjs');
const { createLibrary } = require('../src/main/services/library.cjs');
const { readMarketSkill, installSource, sourceKey } = require('../src/main/services/skill-package.cjs');
const { searchMarket } = require('../src/main/services/market.cjs');

const source = { provider: 'well-known', host: 'tools.example.org', skill: 'notes' };
const document = Buffer.from('---\nname: notes\ndescription: A test document.\n---\n# Notes\n\n[More](guides/notes.md)');
const sha = (data) => 'sha256:' + createHash('sha256').update(data).digest('hex');
const index = (entry) => Buffer.from(JSON.stringify({ skills: [{ name: 'notes', ...entry }] }));
const fallback = (status) => Object.assign(new Error('File unavailable'), { status });

function serve(t, respond, finalIndex) {
  t.mock.method(site, 'read', async (origin, pathname, receive) => {
    const data = await respond(origin, pathname);
    const target = finalIndex && pathname.endsWith('/index.json') ? new URL(finalIndex) : new URL(pathname, origin);
    return typeof receive === 'function' ? receive([data], target) : data;
  });
  t.mock.method(site, 'readListing', async (host, name) => respond('https://www.skills.sh', `/site/${host}/${name}`));
}

async function fixture(t) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-website-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'library');
  const home = path.join(tmp, 'home');
  const library = createLibrary(root, { context: { home, env: {}, platform: process.platform } });
  return { library, root, directory: path.join(root, 'skills', 'notes'), link: path.join(home, '.codex', 'skills', 'notes') };
}

function filesFixture(t) {
  const files = new Map([['SKILL.md', document], ['guides/notes.md', Buffer.from('A reference')]]);
  const requests = [];
  serve(t, async (origin, pathname) => {
    assert.equal(origin, 'https://tools.example.org');
    requests.push(pathname);
    if (pathname === '/.well-known/agent-skills/index.json') return Buffer.from('<html>Not here</html>');
    if (pathname === '/.well-known/skills/index.json') return index({ files: [...files.keys()] });
    const name = pathname.replace('/.well-known/skills/notes/', '');
    if (!files.get(name)) throw fallback(404);
    return files.get(name);
  });
  return { files, requests };
}

test('website market cards, category links and old bookmarks refer to one source', async (t) => {
  const { marketKey, restoreSavedSkill, marketLookup } = await import('../src/renderer/marketIdentity.mts');
  t.mock.method(globalThis, 'fetch', async (url) => url.pathname.includes('topic')
    ? new Response('<script type="application/ld+json">' + JSON.stringify({
      '@type': 'CollectionPage', hasPart: [{ '@type': 'SoftwareApplication', name: 'notes',
        url: 'https://www.skills.sh/site/tools.example.org/notes' }],
    }) + '</script>')
    : Response.json({ skills: [{ name: 'notes', source: source.host, skillId: 'notes', installs: 10 }] }));
  const [card] = await searchMarket('skills-sh', 'notes');
  const [topic] = await searchMarket('skills-sh', '', { category: 'design' });
  assert.deepEqual(card.install, source);
  assert.deepEqual(topic.install, source);
  assert.equal(card.publisher, source.host);
  assert.equal(card.sourceUrl, 'https://tools.example.org');
  assert.equal(card.githubAuthor, undefined);
  const old = restoreSavedSkill({ name: 'notes', publisher: source.host, install: null });
  assert.equal(marketKey(old), sourceKey(source));
  assert.deepEqual(marketLookup([old])(topic), old);
  assert.deepEqual(restoreSavedSkill({ ...card, install: { provider: 'skills-sh', repo: 'site/' + source.host, skill: 'notes' } }).install, source);
  const unrelated = { ...card, install: { ...source, host: 'other.example.org' } };
  assert.equal(marketLookup([old])(unrelated), undefined);
});

test('the main document loads before attachments and a failed attachment can be retried', async (t) => {
  const { files, requests } = filesFixture(t);
  const viewer = await readMarketSkill(source);
  t.after(() => viewer.close());
  assert.deepEqual(viewer.files, ['SKILL.md', 'guides/notes.md']);
  assert.equal((await viewer.read('SKILL.md')).text, document.toString());
  assert.equal(requests.length, 3);
  await assert.rejects(viewer.read('../outside'), /find this skill file/);
  assert.equal(requests.length, 3);
  files.set('guides/notes.md', null);
  await assert.rejects(viewer.read('guides/notes.md'), /unavailable/);
  files.set('guides/notes.md', Buffer.from('Available again'));
  assert.equal((await viewer.read('guides/notes.md')).text, 'Available again');
  assert.equal(requests.length, 5);
});

test('website installs need a preset and attachment-only updates retain a working agent link', async (t) => {
  const { files, requests } = filesFixture(t);
  const { library, directory, link } = await fixture(t);
  await assert.rejects(library.install(source, ''), /valid preset/);
  assert.equal(requests.length, 0);
  const { skills: [record] } = await library.install(source, 'development');
  assert.equal(record.key, 'well-known:tools.example.org/notes');
  assert.equal(record.publisher, source.host);
  await library.applyPreset('codex', 'development', true);
  assert.equal(await fs.realpath(link), await fs.realpath(directory));
  assert.equal((await library.appliedSkills('codex'))[0].sourceUrl, 'https://tools.example.org');
  assert.equal((await library.checkUpdates())[0].status, 'current');
  files.set('guides/notes.md', Buffer.from('New'));
  const [offer] = await library.checkUpdates();
  assert.equal(offer.status, 'available');
  assert.notEqual(offer.latest, offer.current);
  files.set('guides/notes.md', Buffer.from('Newer'));
  await assert.rejects(library.previewUpdate(record.id), /upstream files changed/);
  await library.checkUpdates();
  const preview = await library.previewUpdate(record.id);
  assert.deepEqual(preview.changes, [{ path: 'guides/notes.md', status: 'changed' }]);
  assert.equal(await fs.readFile(path.join(link, 'guides/notes.md'), 'utf8'), 'A reference');
  await library.applyUpdate(record.id, preview.token);
  assert.equal(await fs.readFile(path.join(link, 'guides/notes.md'), 'utf8'), 'Newer');
  assert.equal((await library.checkUpdates())[0].status, 'current');
  await library.applyPreset('codex', 'development', false);
  await assert.rejects(fs.lstat(link), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(path.join(directory, 'SKILL.md')), document);
});

test('an interrupted installation leaves neither a record nor a partial folder', async (t) => {
  const { files } = filesFixture(t);
  files.set('guides/notes.md', null);
  const { library, root, directory } = await fixture(t);
  await assert.rejects(library.install(source, 'development'), /unavailable/);
  assert.deepEqual((await library.list()).skills, []);
  await assert.rejects(fs.lstat(directory), { code: 'ENOENT' });
  assert.equal((await fs.readdir(root)).some((item) => item.startsWith('.install-')), false);
});

test('nested website sources come only from the matching marketplace install URL', async (t) => {
  const calls = [];
  serve(t, async (origin, pathname) => {
    calls.push([origin, pathname]);
    if (origin === 'https://www.skills.sh') {
      assert.equal(pathname, '/site/tools.example.org/notes');
      return Buffer.from('<code>npx skills add https://tools.example.org/catalog/team</code>');
    }
    if (pathname === '/catalog/team/.well-known/skills/index.json') return index({ files: ['SKILL.md'] });
    if (pathname === '/catalog/team/.well-known/skills/notes/SKILL.md') return document;
    throw fallback(404);
  });
  const viewer = await readMarketSkill(source);
  assert.equal((await viewer.read(viewer.entry)).text, document.toString());
  assert.equal(calls.length, 6);
  await viewer.close();
});

function tarball(type = 'File') {
  const block = Buffer.alloc(512);
  const header = new Header({ type, path: 'notes/SKILL.md', size: type === 'File' ? document.length : 0,
    mode: 0o644, ...(type === 'SymbolicLink' && { linkpath: '../other' }) });
  header.encode(block);
  const data = Buffer.alloc(1536);
  if (type === 'File') document.copy(data);
  return gzipSync(Buffer.concat([block, data]));
}

for (const [kind, getBlob] of [
  ['skill-md', () => document],
  ['zip', () => zipFiles({ 'notes/SKILL.md': document })],
  ['tar.gz', () => tarball()],
]) {
  test(`a checksummed ${kind} package previews, installs and checks its version without downloading again`, async (t) => {
    const blob = getBlob();
    let reads = 0;
    serve(t, async (origin, path) => {
      if (path.endsWith('index.json')) return index({ type: kind === 'skill-md' ? kind : 'archive',
        url: './releases/notes', digest: sha(blob) });
      assert.equal(path, origin + '/.well-known/agent-skills/releases/notes');
      reads++;
      return blob;
    });
    const viewer = await readMarketSkill(source);
    assert.equal((await viewer.read(viewer.entry)).text, document.toString());
    await viewer.close?.();
    const { library, directory } = await fixture(t);
    await library.install(source, 'review');
    assert.deepEqual(await fs.readFile(path.join(directory, 'SKILL.md')), document);
    assert.equal((await library.checkUpdates())[0].status, 'current');
    assert.equal(reads, 2);
  });
}

test('unsafe file lists, changing identities and mismatched downloads cannot enter the library', async (t) => {
  const { library } = await fixture(t);
  let entry;
  let payload;
  serve(t, async (_origin, path) => path.endsWith('index.json') ? index(entry) : payload);
  for (const file of ['../outside', 'NUL', 'C:/file', 'folder\\file', 'skill.md', '.git/config', 'guide//file']) {
    entry = { files: ['SKILL.md', file] };
    await assert.rejects(library.install(source, 'review'), /path|duplicate/);
  }
  payload = Buffer.from('---\nname: other\n---\nWrong skill');
  entry = { files: ['SKILL.md'] };
  await assert.rejects(library.install(source, 'review'), /different skill/);
  entry = { type: 'skill-md', url: '/file', digest: sha(document) };
  await assert.rejects(library.install(source, 'review'), /checksum/);
  entry = { type: 'archive', url: 'https://127.0.0.1/file', digest: sha(payload) };
  await assert.rejects(library.install(source, 'review'), /unsafe address/);
  payload = tarball('SymbolicLink');
  entry = { type: 'archive', url: '/file', digest: sha(payload) };
  await assert.rejects(library.install(source, 'review'), /path or link/);
  assert.deepEqual((await library.list()).skills, []);
});

test('website install sources reject addresses, credentials, paths and non-string identifiers', () => {
  for (const value of ['localhost', '127.0.0.1', 'host.local', 'host:443', 'https://tools.example.org', 'user@host.net', 'a..net', ['owner/repo']]) {
    assert.equal(installSource('skills-sh', { name: 'notes', source: value, skillId: 'notes' }), null);
    assert.throws(() => sourceKey({ ...source, host: value }), /usable installation/);
  }
  assert.equal(installSource('skills-sh', { source: source.host, skillId: '../notes' }), null);
});

test('a retired skill does not silently install another item from that website', async (t) => {
  serve(t, async (origin) => {
    if (origin === 'https://www.skills.sh') return Buffer.from('<code>npx skills add https://tools.example.org/</code>');
    return index({ name: 'replacement', files: ['SKILL.md'] });
  });
  const { library } = await fixture(t);
  await assert.rejects(readMarketSkill(source), /no longer lists/);
  await assert.rejects(library.install(source, 'review'), /no longer lists/);
  assert.deepEqual((await library.list()).skills, []);
});

test('malformed archive and index data produce a clear error and cannot change the source', async (t) => {
  const payload = Buffer.from('A landing page');
  let entry = { type: 'archive', url: '/file', digest: sha(payload) };
  serve(t, async (_origin, path) => path.endsWith('index.json') ? index(entry) : payload);
  await assert.rejects(readMarketSkill(source), /invalid skill archive/);
  entry = { files: ['SKILL.md'], digest: null };
  await assert.rejects(readMarketSkill(source), /valid skill index/);
});

test('automatic checks reuse a verified download and manual checks always fetch current files', async (t) => {
  const { library } = await fixture(t);
  const { files, requests } = filesFixture(t);
  const { skills: [skill] } = await library.install(source, 'development');
  const installed = requests.length;
  assert.equal((await library.checkUpdates('background'))[0].status, 'current');
  assert.equal(requests.length, installed);
  files.set('guides/notes.md', Buffer.from('Updated'));
  assert.equal((await library.checkUpdates())[0].status, 'available');
  assert.equal(requests.length, 2 * installed);
  assert.equal((await library.checkUpdates('background'))[0].status, 'available');
  assert.equal(requests.length, 2 * installed);
  const preview = await library.previewUpdate(skill.id);
  assert.equal(preview.changes[0].path, 'guides/notes.md');
  await library.discardUpdate(preview.token);
});

test('a website skill keeps its source, attachments and update identity across devices', async (t) => {
  const first = await fixture(t);
  const second = await fixture(t);
  const { files } = filesFixture(t);
  const server = await gitServer(path.dirname(first.root));
  const sync = (library) => syncLibrary({
    library, installedAgents: async () => ['codex'], login: 'sample',
    repository: 'skills-father-backup', branch: 'main', token: 'fixture',
    request: server.request, beforePush: async () => {},
  });
  const { skills: [installed] } = await first.library.install(source, 'development');
  await first.library.applyPreset('codex', 'development', true);
  await sync(first.library);
  await sync(second.library);
  const { skills: [restored] } = await second.library.list();
  assert.equal(restored.key, installed.key);
  assert.deepEqual(restored.tags, ['development']);
  assert.equal(restored.sourceUrl, 'https://tools.example.org');
  assert.equal(await fs.realpath(second.link), await fs.realpath(second.directory));
  assert.equal(await fs.readFile(path.join(second.link, 'guides/notes.md'), 'utf8'), 'A reference');
  assert.equal((await second.library.checkUpdates())[0].status, 'current');
  files.set('guides/notes.md', Buffer.from('Another version'));
  assert.equal((await second.library.checkUpdates())[0].status, 'available');
});

test('Given an index redirect When loading a legacy skill Then resolve every file at the final folder and retain the publisher', async (t) => {
  const { library, directory } = await fixture(t);
  serve(t, (origin, path) => {
    if (path.endsWith('index.json')) return index({ files: ['SKILL.md', 'guides/notes.md'] });
    assert.equal(origin, 'https://cdn.example.org');
    assert.match(path, /^\/releases\/v2\/notes\//);
    return path.endsWith('SKILL.md') ? document : Buffer.from('Attachment');
  }, 'https://cdn.example.org/releases/v2/index.json?release=1');
  const viewer = await readMarketSkill(source);
  t.after(() => viewer.close());
  assert.equal((await viewer.read('guides/notes.md')).text, 'Attachment');
  const { skills: [skill] } = await library.install(source, 'design');
  assert.equal(skill.key, 'well-known:tools.example.org/notes');
  assert.equal(skill.sourceUrl, 'https://tools.example.org');
  assert.equal(await fs.readFile(path.join(directory, 'guides/notes.md'), 'utf8'), 'Attachment');
  assert.equal((await library.checkUpdates())[0].status, 'current');
});

test('Given an absolute CDN URL or a relative URL in a redirected index When installing Then verify the original digest', async (t) => {
  const { library } = await fixture(t);
  let url = 'https://storage.example.org/download/notes.md?release=1';
  let data = document;
  serve(t, (origin, path) => {
    if (path.endsWith('index.json')) return index({ type: 'skill-md', url, digest: sha(document) });
    const address = new URL(url, 'https://www.tools.example.org/published/index.json');
    assert.equal(origin, address.origin);
    assert.equal(path, address.href);
    return data;
  }, 'https://www.tools.example.org/published/index.json');
  const viewer = await readMarketSkill(source);
  assert.equal((await viewer.read('SKILL.md')).text, document.toString());
  await viewer.close();
  data = Buffer.from('different');
  await assert.rejects(library.install(source, 'review'), /checksum/);
  url = './notes.md';
  data = document;
  await library.install(source, 'review');
  assert.equal((await library.checkUpdates())[0].status, 'current');
});

test('Given a scoped publisher path When the root lacks an index Then follow the exact market install path', async (t) => {
  const { library } = await fixture(t);
  serve(t, (origin, path) => {
    if (origin === 'https://www.skills.sh') return Buffer.from('<code>npx skills add https://tools.example.org/skills/@vendor/notes</code>');
    if (path === '/skills/@vendor/notes/.well-known/skills/index.json') return index({ files: ['SKILL.md'] });
    if (path === '/skills/@vendor/notes/.well-known/skills/notes/SKILL.md') return document;
    throw fallback(404);
  });
  const viewer = await readMarketSkill(source);
  assert.equal((await viewer.read(viewer.entry)).text, document.toString());
  await viewer.close();
  assert.equal((await library.install(source, 'review')).skills.length, 1);
});

test('Given a missing publisher When skills.sh has a matching preview Then display only its inert content and never install that preview', async (t) => {
  const { library } = await fixture(t);
  let slug = 'notes';
  let calls = 0;
  serve(t, (origin) => {
    if (origin !== 'https://www.skills.sh') throw fallback(404);
    calls++;
    return Buffer.from('<link rel="canonical" href="https://www.skills.sh/site/tools.example.org/' + slug + '">' +
      '<code>npx skills add https://tools.example.org/</code><div><span>SKILL.md</span></div>' +
      '<div><div class="prose prose-invert"><h2>Guide &amp; examples</h2><p>Preview only</p>' +
      '<script>unexpected()</script><img src="https://tracker.example.org/beacon"><a href="javascript:danger()">Example</a></div></div>');
  });
  const viewer = await readMarketSkill(source);
  const preview = await viewer.read(viewer.entry);
  assert.equal(calls, 1);
  assert.equal(preview.kind, 'market-preview');
  assert.match(preview.text, /## Guide & examples/);
  assert.doesNotMatch(preview.text, /unexpected|tracker|javascript|danger/);
  await assert.rejects(viewer.read('other.md'), /find this skill file/);
  await assert.rejects(library.install(source, 'review'), /valid skill index/);
  assert.equal((await library.list()).skills.length, 0);
  slug = 'unrelated';
  await assert.rejects(readMarketSkill(source), /valid skill index/);
});

test('Given a blocked file address When opening details Then read only the matching market excerpt and keep installation blocked', async (t) => {
  const { library } = await fixture(t);
  const requests = [];
  serve(t, (origin, path) => {
    requests.push(new URL(path, origin).hostname);
    if (origin === 'https://www.skills.sh') return Buffer.from(
      '<link rel="canonical" href="https://www.skills.sh/site/tools.example.org/notes">' +
      '<h2>SKILL.md</h2><section><div class="prose">Read only</div></section>');
    return index({ type: 'skill-md', url: 'https://127.0.0.1/private', digest: sha(document) });
  });
  const viewer = await readMarketSkill(source);
  assert.deepEqual(await viewer.read(viewer.entry), { kind: 'market-preview', text: 'Read only' });
  await assert.rejects(library.install(source, 'review'), /unsafe address/);
  assert.deepEqual(requests, [source.host, 'www.skills.sh', source.host]);
  assert.deepEqual((await library.list()).skills, []);
});

test('Given a checksum or identity mismatch When previewing Then surface the error without requesting an excerpt', async (t) => {
  let marketRequests = 0;
  const other = Buffer.from('---\nname: other\n---\nWrong skill');
  let digest = sha(document);
  serve(t, (origin, path) => {
    if (origin === 'https://www.skills.sh') marketRequests++;
    if (path.endsWith('index.json')) return index({ type: 'skill-md', url: 'https://cdn.example.org/notes', digest });
    return other;
  });
  await assert.rejects(readMarketSkill(source), /checksum/);
  digest = sha(other);
  await assert.rejects(readMarketSkill(source), /different skill/);
  assert.equal(marketRequests, 0);
});

// Public listing identifiers only. All data, archives, and network replies are fixtures.
function retiredListing(t) {
  const website = { provider: 'well-known', host: 'smithery.ai', skill: 'frontend-design' };
  const repo = 'DennisLiuCk/claude-plugin-marketplace';
  const folder = 'plugins/frontend-design/skills/frontend-design';
  const fixture = {
    website, repo, folder, canonical: 'https://www.skills.sh/site/smithery.ai/frontend-design',
    install: 'https://smithery.ai/skills/DennisLiuCk/frontend-design', name: website.skill,
    tree: 'a'.repeat(40), available: true, calls: [], listings: 0,
  };
  t.mock.method(site, 'read', async () => { throw fallback(404); });
  t.mock.method(site, 'readListing', async (host, name) => {
    assert.equal(host, website.host);
    assert.equal(name, website.skill);
    fixture.listings++;
    const command = `<button><code><span>$</span> npx skills add ${fixture.install}</code></button>`;
    return Buffer.from(`<link rel="canonical" href="${fixture.canonical}">${fixture.example ? '' : command}
      <h2>SKILL.md</h2><section><div class="prose">${fixture.example ? command : 'Listing only'}</div></section>`);
  });
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    fixture.calls.push(url.href);
    if (url.hostname === 'api.github.com') {
      const route = decodeURIComponent(url.pathname).toLowerCase();
      const base = '/repos/' + repo.toLowerCase() + '/git/trees/HEAD';
      const file = { path: 'SKILL.md', type: 'blob', mode: '100644' };
      if (route === (base + ':' + folder).toLowerCase()) return Response.json({ tree: [file], sha: fixture.tree });
      if (route === base.toLowerCase()) return Response.json({ sha: 'b'.repeat(40), tree: [
        { type: 'tree', path: folder, sha: fixture.tree }, { ...file, path: folder + '/SKILL.md' },
      ] });
    }
    if (url.hostname === 'codeload.github.com' && url.pathname.toLowerCase() === '/' + repo.toLowerCase() + '/zip/' + fixture.tree && fixture.available) {
      return new Response(zipFiles({
        'SKILL.md': `---\nname: ${fixture.name}\ndescription: Original\n---\n# Full instructions`,
        'examples/guide.md': 'Attachment',
      }));
    }
    return new Response(null, { status: 404 });
  });
  return fixture;
}

test('Given a retired listing When opening a saved card and installing Then use its verified GitHub folder, attachments and updates', async (t) => {
  const recovery = retiredListing(t);
  const { website, repo, folder } = recovery;
  const { library } = await fixture(t);
  const { restoreSavedSkill, marketLookup } = await import('../src/renderer/marketIdentity.mts');
  const bookmark = restoreSavedSkill({ publisher: website.host, name: website.skill, install: null });
  const viewer = await readMarketSkill(bookmark.install);
  t.after(() => viewer.close?.());
  assert.match((await viewer.read(viewer.entry)).text, /Full instructions/);
  assert.equal((await viewer.read('examples/guide.md')).text, 'Attachment');
  const { skills: [skill] } = await library.install(website, 'design');
  assert.equal(skill.key, 'github:' + repo.toLowerCase() + '/' + website.skill);
  assert.equal(skill.origin.folder, folder);
  assert.equal(skill.origin.explicit, true);
  assert.equal(skill.origin.tree, recovery.tree);
  assert.equal(skill.updateSource, 'GitHub');
  assert.deepEqual(skill.tags, ['design']);
  assert.equal(marketLookup([skill])(bookmark), skill);
  assert.equal(marketLookup([skill])({ ...bookmark, install: { ...website, host: 'unrelated.example.org' } }), undefined);
  assert.equal((await library.checkUpdates())[0].status, 'current');
  recovery.tree = 'c'.repeat(40);
  assert.equal((await library.checkUpdates())[0].status, 'available');
  assert.equal(recovery.listings, 2);
});

test('Given an unverified or changed publisher When installing directly Then never contact a candidate repository', async (t) => {
  const recovery = retiredListing(t);
  const { library } = await fixture(t);
  const { install } = recovery;
  recovery.install = 'https://smithery.ai/skills/unrelated/frontend-design';
  await assert.rejects(library.install(recovery.website, 'design'), /confirm the publisher/);
  recovery.install = install;
  recovery.example = true;
  await assert.rejects(readMarketSkill(recovery.website), /confirm the publisher/);
  recovery.example = false;
  recovery.canonical += '-unrelated';
  await assert.rejects(readMarketSkill(recovery.website), /confirm the publisher/);
  recovery.canonical = '';
  await assert.rejects(library.install(recovery.website, 'design'), /confirm the publisher/);
  assert.deepEqual(recovery.calls, []);
  assert.deepEqual((await library.list()).skills, []);
});

test('Given an unavailable replacement When opening its preview Then keep the listing readable and never install a partial copy', async (t) => {
  const recovery = retiredListing(t);
  const { library } = await fixture(t);
  recovery.available = false;
  const viewer = await readMarketSkill(recovery.website);
  assert.deepEqual(await viewer.read(viewer.entry), { kind: 'market-preview', text: 'Listing only' });
  await assert.rejects(library.install(recovery.website, 'design'), /download this skill/);
  recovery.available = true;
  recovery.name = 'different';
  await assert.rejects(readMarketSkill(recovery.website), /different skill/);
  await assert.rejects(library.install(recovery.website, 'design'), /different skill/);
  assert.deepEqual((await library.list()).skills, []);
});
