const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { zipFiles } = require('./helpers/zip.cjs');
const { device, hub, github, provider, body, pin, catalogName } = require('./helpers/hybrid.cjs');
const { downloadSkill } = require('../src/main/services/skill-package.cjs');

const text = (file) => fs.readFile(file, 'utf8');

test('Given macOS and Windows folder metadata When the actual skill matches Then keep incidental files local without uploading its package', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.sync();
  const tip = a.tip();
  for (const file of ['one/.DS_Store', 'one/assets/Thumbs.db', 'one/assets/desktop.ini']) {
    await fs.writeFile(a.local(file), 'Local OS metadata');
  }
  await a.sync();
  assert.equal(a.tip(), tip);
  assert.deepEqual(a.files(), [catalogName]);
  assert.equal(await text(a.local('one/.DS_Store')), 'Local OS metadata');
  const b = await device(t, a);
  await b.sync();
  await assert.rejects(fs.stat(b.local('one/.DS_Store')), { code: 'ENOENT' });
  await fs.writeFile(a.local('one/.custom'), 'Ordinary hidden file');
  await a.sync();
  assert.equal(a.git('show', 'HEAD:one/.custom'), 'Ordinary hidden file');
  assert(a.files().includes('one/SKILL.md'));
});

test('Given an existing reference When adding a custom file Then retain the original skill description on both machines', async (t) => {
  const a = await device(t);
  const installed = await a.install(hub('one'));
  await a.sync();
  await fs.writeFile(a.local('one/notes.txt'), 'Project specifics');
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  for (const client of [a, b]) {
    assert.equal((await client.library.list()).skills[0].description, installed.description);
  }
});

test('Given a checkout with no machine index When opening it on a new profile Then hydrate missing locks without propagating a deletion', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.library.applyPreset('codex', 'design', true);
  await a.sync();
  const commit = a.tip();
  const b = await device(t, a);
  await fs.mkdir(b.local(), { recursive: true });
  await fs.cp(a.local('.git'), b.local('.git'), { recursive: true });
  await fs.copyFile(a.local(catalogName), b.local(catalogName));
  await b.sync();
  assert.equal(a.tip(), commit);
  assert.deepEqual(b.calls, [hub('one')]);
  assert.equal(await text(b.place('codex', 'one', 'SKILL.md')), body('one', '1'));
});

test('Given a GitHub tree or repository lock When downloading real ZIP bytes Then request only immutable revisions and never send a GitHub account token', async (t) => {
  const a = await device(t);
  await a.install(github('tree-only'));
  await a.install({ ...github('folder'), repo: 'vendor/folders' });
  await a.sync();
  const calls = [];
  let credentials = false;
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const target = new URL(url);
    if (new Headers(init.headers).has('authorization')) credentials = true;
    calls.push(target.href);
    if (target.hostname === 'api.github.com') return new Response(null, { status: 404 });
    if (target.hostname !== 'codeload.github.com' || !target.pathname.endsWith('/zip/' + pin('1'))) return new Response(null, { status: 404 });
    if (target.pathname.includes('/folders/')) return new Response(zipFiles({
      'pkg/folder/SKILL.md': body('folder', '1'),
      'pkg/folder/assets/example.bin': Buffer.from([0, 255, 1]),
      'other/SKILL.md': body('other', '1'),
    }));
    return new Response(zipFiles({
      'SKILL.md': body('tree-only', '1'),
      'assets/example.bin': Buffer.from([0, 255, 1]),
    }));
  });
  const b = await device(t, a, downloadSkill);
  await b.sync();
  assert.equal(credentials, false);
  assert.deepEqual(calls.filter((url) => url.startsWith('https://codeload.github.com/')).sort(), [
    'https://codeload.github.com/vendor/folders/zip/' + pin('1'),
    'https://codeload.github.com/vendor/tools/zip/' + pin('1'),
  ]);
  assert(calls.every((url) => url.includes(pin('1'))));
  for (const name of ['tree-only', 'folder']) assert.equal(await text(b.local(name, 'SKILL.md')), body(name, '1'));
});

test('Given multiple restored skills When the provider blocks Then a simultaneous library edit can finish and invalidates the whole restore', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.sync();
  const b = await device(t, a, async (source, dir) => {
    await b.library.editTag('design', 'Local edits');
    return provider(source, dir);
  });
  const result = await b.backup.sync();
  assert.equal(result.notice.kind, 'error');
  assert.match(result.notice.text, /library changed/i);
  const state = await b.library.list();
  assert.equal(state.tags.find(({ id }) => id === 'design').name, 'Local edits');
  assert.deepEqual(state.skills, []);
  await assert.rejects(fs.stat(b.local('one')), { code: 'ENOENT' });
});

test('Given a Git exclude path redirected outside the library When syncing Then reject the path without modifying the external file or Git index', async (t) => {
  if (process.platform === 'win32') return t.skip('The fixture needs a file symlink');
  const a = await device(t);
  await a.install(hub('one'));
  await a.sync();
  const before = a.tip();
  const target = path.join(a.tmp, 'external');
  await fs.writeFile(target, 'user rules');
  await fs.unlink(a.local('.git/info/exclude'));
  await fs.symlink(target, a.local('.git/info/exclude'));
  await a.install(hub('two'));
  const status = await a.backup.sync();
  assert.equal(status.notice.kind, 'error');
  assert.equal(a.tip(), before);
  assert.equal(await text(target), 'user rules');
  assert.equal(a.command('diff', '--cached', '--name-only'), '');
});

test('Given a differently cased folder beside a lock When restoring Then reject the collision before trusting files on macOS or Windows', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.sync();
  const b = await device(t);
  await b.remote.seed({ [catalogName]: a.git('show', 'HEAD:' + catalogName), 'One/extra.txt': 'Unreviewed attachment' });
  const result = await b.backup.sync();
  assert.equal(result.notice?.kind, 'error');
  assert.equal(b.calls.length, 0);
  assert.deepEqual((await b.library.list()).skills, []);
});

test('Given a hybrid library When an external edit drops the lock but leaves the local package Then do not accidentally upload its contents as loose files', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.sync();
  const commit = a.tip();
  const data = a.catalog();
  data.installations = [];
  await fs.writeFile(a.local(catalogName), require('yaml').stringify(data));
  const result = await a.backup.sync();
  assert.equal(result.notice?.kind, 'error');
  assert.equal(a.tip(), commit);
  assert.deepEqual(a.files(), [catalogName]);
  assert.equal(await text(a.local('one/SKILL.md')), body('one', '1'));
});

test('Given a source lock with executable scripts When restoring an archive without Unix file modes Then reproduce the exact reviewed executable flags', async (t) => {
  if (process.platform === 'win32') return t.skip('The fixture needs Unix file modes');
  const a = await device(t);
  await a.install(github('executable'));
  await a.sync();
  const b = await device(t, a, async (...args) => {
    const result = await provider(...args);
    await fs.chmod(path.join(args[1], 'run.sh'), 0o644);
    return result;
  });
  await b.sync();
  assert.equal((await fs.stat(b.local('executable/run.sh'))).mode & 0o100, 0o100);
  const commit = a.tip();
  await b.sync();
  assert.equal(a.tip(), commit);
  await fs.chmod(b.local('executable/run.sh'), 0o644);
  await b.sync();
  assert.equal(a.catalog().installations[0].storage, 'files');
  assert.match(b.git('ls-tree', 'HEAD', 'executable/run.sh'), /^100644/);
});

test('Given a hydrated installation When the local index write fails Then roll back the Git index and temporary downloads', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.library.applyPreset('codex', 'design', true);
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  const commit = b.tip();
  await a.update(id);
  await a.sync();
  const rename = fs.rename;
  const mock = t.mock.method(fs, 'rename', async (from, to) => {
    if (to === path.join(b.root, 'library.json')) throw new Error('Test index failure');
    return rename(from, to);
  });
  const result = await b.backup.sync();
  assert.equal(result.notice.kind, 'error');
  assert.match(result.notice.text, /Test index failure/);
  mock.mock.restore();
  assert.equal(b.command('rev-parse', 'HEAD'), commit);
  assert.equal(b.command('status', '--porcelain'), '');
  assert.equal(await text(b.place('codex', 'one', 'SKILL.md')), body('one', '1'));
  assert.deepEqual(await b.library.versions(id), []);
  await b.sync();
  assert.equal(await text(b.place('codex', 'one', 'SKILL.md')), body('one', '2'));
});

test('Given a GitHub lock edited to a moving branch When restoring Then reject the lock before any request', async (t) => {
  const a = await device(t);
  await a.install(github('folder'));
  await a.sync();
  const data = a.catalog();
  const { origin } = data.installations[0];
  delete origin.revision;
  origin.ref = 'main';
  const b = await device(t);
  await b.remote.seed({ [catalogName]: JSON.stringify(data) });
  const status = await b.backup.sync();
  assert.equal(status.notice?.kind, 'error');
  assert.match(status.notice.text, /metadata/i);
  assert.deepEqual(b.calls, []);
  assert.deepEqual((await b.library.list()).skills, []);
});

test('Given an existing checkout with a lost machine index When syncing Then reuse registered files and keep local edits', async (t) => {
  const a = await device(t);
  await a.install(hub('clean'));
  await a.install(hub('edited'));
  await a.library.applyPreset('codex', 'design', true);
  await a.sync();
  const b = await device(t, a);
  await fs.cp(a.local(), b.local(), { recursive: true });
  await fs.appendFile(b.local('edited/SKILL.md'), 'Remember local edit');
  await b.sync();
  assert.deepEqual(b.calls, []);
  assert.deepEqual((await b.library.list()).skills.map(({ name, description }) => [name, description]),
    [['clean', 'Example'], ['edited', 'Example']]);
  assert.equal(await text(b.place('codex', 'clean', 'SKILL.md')), body('clean', '1'));
  assert.match(b.git('show', 'HEAD:edited/SKILL.md'), /Remember local edit/);
  assert(!b.files().includes('clean/SKILL.md'));
  const before = b.tip();
  await b.sync();
  assert.equal(b.tip(), before);
});
