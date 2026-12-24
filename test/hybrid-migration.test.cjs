const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const yaml = require('yaml');
const { device, seedLegacy, hub, body, provider, catalogName } = require('./helpers/hybrid.cjs');
const { legacyArchive } = require('./helpers/legacy.cjs');

const read = (file) => fs.readFile(file, 'utf8');
const missing = (file) => assert.rejects(fs.lstat(file), { code: 'ENOENT' });
const offline = async () => { throw new Error('Unavailable'); };

async function legacy(t) {
  const a = await device(t);
  const original = await a.install(hub('clean'));
  await a.install(hub('edited'));
  await a.library.applyPreset('codex', 'design', true);
  await fs.appendFile(a.local('edited/SKILL.md'), 'Personal edit');
  await fs.writeFile(a.local('notes.txt'), 'Keep');
  await seedLegacy(a);
  return { ...a, original };
}

test('Given a directory-based private repository When upgrading after review Then keep history, local folders, agent links, custom content and Git settings', async (t) => {
  const a = await legacy(t);
  const before = a.tip();
  const link = a.place('codex', 'clean');
  const inode = (await fs.lstat(link)).ino;
  const file = a.local('clean', 'SKILL.md');
  const original = (await fs.stat(file)).ino;
  const excludes = a.local('.git/info/exclude');
  await fs.mkdir(path.dirname(excludes), { recursive: true });
  await fs.writeFile(excludes, '# Existing rules\n/scratch/\n');
  await a.backup.tick();
  const { review } = await a.backup.status();
  assert.equal(review?.migration, true);
  assert.equal(review.first, false);
  const details = await a.backup.review(review.token);
  assert.deepEqual(details.references, ['clean']);
  assert.deepEqual(details.fullSkills, ['edited']);
  assert.equal(a.tip(), before);
  assert(a.files().includes('clean/SKILL.md'));
  assert.equal((await a.backup.approve(review.token, [])).notice.kind, 'success');
  assert.equal(a.git('rev-parse', 'HEAD^'), before);
  assert.equal(a.git('show', 'HEAD^:clean/SKILL.md'), body('clean', '1').trim());
  assert.deepEqual(a.files(), [catalogName, 'edited/SKILL.md', 'edited/assets/example.bin', 'notes.txt']);
  assert.match(a.git('show', 'HEAD:edited/SKILL.md'), /Personal edit/);
  assert.equal((await fs.stat(file)).ino, original);
  assert.equal((await fs.lstat(link)).ino, inode);
  assert.equal(await read(path.join(link, 'SKILL.md')), body('clean', '1'));
  assert.equal((await a.library.list()).skills[0].id, a.original.id);
  assert.equal(a.calls.length, 2);
  assert.equal((await a.library.versions(a.original.id)).length, 0);
  assert.match(await read(excludes), /\/scratch\//);
  assert.equal(a.command('status', '--porcelain'), '');
  const commit = a.tip();
  await a.sync();
  assert.equal(a.tip(), commit);
  assert.equal((await a.backup.status()).review, null);
});

test('Given an older second checkout When the first device migrates Then the second keeps offline copies and local edits without reverting the upgrade', async (t) => {
  const a = await legacy(t);
  const b = await device(t, a, offline);
  await fs.cp(a.root, b.root, { recursive: true });
  const file = path.join(b.root, 'library.json');
  const state = JSON.parse(await read(file));
  state.links = {};
  await fs.writeFile(file, JSON.stringify(state));
  await fs.copyFile(a.connection, b.connection);
  await fs.writeFile(b.local('edited/local.txt'), 'Late note');
  await a.sync();
  assert.equal(a.catalog().format, 2);
  const done = await b.backup.sync();
  assert.equal(done.notice?.kind, 'success', JSON.stringify(done.notice));
  assert.equal(b.calls.length, 0);
  assert.equal(await read(b.place('codex', 'clean', 'SKILL.md')), body('clean', '1'));
  assert(!b.files().includes('clean/SKILL.md'));
  assert.equal(a.git('show', 'HEAD:edited/local.txt'), 'Late note');
  await a.sync();
  assert.equal(await read(a.local('edited/local.txt')), 'Late note');
});

test('Given files edited during upgrade review When confirming the old preview Then refresh before writing and preserve both edits', async (t) => {
  const a = await legacy(t);
  const original = a.tip();
  const { review } = await a.backup.sync();
  assert.equal(review?.migration, true);
  await fs.appendFile(a.local('clean/SKILL.md'), 'During review');
  const result = await a.backup.approve(review.token, []);
  assert.equal(result.review?.stale, true);
  assert.equal(a.tip(), original);
  const revised = await a.backup.review(result.review.token);
  assert.deepEqual(revised.references, []);
  assert.deepEqual(revised.fullSkills, ['clean', 'edited']);
  assert.equal((await a.backup.approve(result.review.token, [])).notice.kind, 'success');
  assert.match(a.git('show', 'HEAD:clean/SKILL.md'), /During review/);
  assert.match(a.git('show', 'HEAD:edited/SKILL.md'), /Personal edit/);
});

test('Given a new profile and a legacy remote When the provider is offline Then migrate from the verified tracked files and allow later recovery from history', async (t) => {
  const a = await legacy(t);
  const b = await device(t, a, offline);
  await b.sync();
  assert.equal(b.calls.length, 0);
  assert.equal(b.catalog().format, 2);
  assert(!b.files().includes('clean/SKILL.md'));
  assert.equal(await read(b.place('codex', 'clean', 'SKILL.md')), body('clean', '1'));
  const c = await device(t, b, offline);
  const commit = b.tip();
  await c.sync();
  assert.equal(c.tip(), commit);
  assert.deepEqual(await fs.readFile(c.local('clean/assets/example.bin')), Buffer.from([0, 255, 1]));
  assert.match(await read(c.local('edited/SKILL.md')), /Personal edit/);
});

test('Given a legacy compressed snapshot When restoring Then migrate directly to verified references without a second full upload', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.remote.seed({ 'skills-father.snapshot.json.gz': await legacyArchive(a.library) });
  const b = await device(t, a, offline);
  await b.sync();
  assert.deepEqual(b.files(), [catalogName]);
  assert.equal(b.catalog().format, 2);
  assert.equal(await read(b.local('one/SKILL.md')), body('one', '1'));
  assert.equal(b.calls.length, 0);
  const c = await device(t, b, offline);
  await c.sync();
  assert.equal(await read(c.local('one/SKILL.md')), body('one', '1'));
});

test('Given a failed restore or mismatched archive When a second profile syncs Then do not change the library, links, history or Git position', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.library.applyPreset('codex', 'design', true);
  await a.sync();
  let problem;
  const b = await device(t, a, async (source, dir) => {
    if (source.version === '2' && problem === 'network') throw new Error('Do not leak private diagnostics');
    const result = await provider(source, dir);
    if (source.version === '2' && problem === 'hash') await fs.appendFile(path.join(dir, 'assets', 'example.bin'), 'unexpected');
    if (source.version === '2' && problem === 'name') result.name = 'other';
    return result;
  });
  await b.sync();
  const before = await b.library.list();
  const commit = b.tip();
  await a.install(hub('another'));
  await a.update(id);
  await fs.writeFile(a.local('note.txt'), 'Remote');
  await a.sync();
  const target = a.tip();
  for (problem of ['network', 'hash', 'name']) {
    const status = await b.backup.sync();
    assert.equal(status.notice.kind, 'error');
    assert.match(status.notice.text, /one/);
    assert(!JSON.stringify(status).includes('private diagnostics'));
    assert.equal(b.command('rev-parse', 'HEAD'), commit);
    assert.equal(b.tip(), target);
    assert.deepEqual(await b.library.list(), before);
    assert.deepEqual(await b.library.versions(id), []);
    assert.equal(await read(b.place('codex', 'one', 'SKILL.md')), body('one', '1'));
    await missing(b.local('another'));
    await missing(b.local('note.txt'));
    assert(!(await fs.readdir(b.root)).some((file) => file.startsWith('.restore-')));
  }
  problem = null;
  await b.sync();
  assert.equal(await read(b.place('codex', 'one', 'SKILL.md')), body('one', '2'));
  assert.equal(await read(b.local('note.txt')), 'Remote');
});

test('Given an invalid manifest or a second folder beside a reference When restoring Then reject the remote before downloading or writing', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.sync();
  assert.equal(a.catalog().format, 2);
  for (const change of [
    (data) => { data.format = 999; },
    (data) => { data.installations[0].key = 'local:invalid'; },
    (data) => { data.installations[0].key = 'skillhub:../../outside'; },
    (data) => { delete data.installations[0].origin.digest; },
    (data) => { data.installations[0].origin.version = 'not/a/version'; },
    (data) => { data.installations[0].storage = 'server'; },
    (data) => { data.installations[0].executables = ['../bad']; },
    (_, files) => { files['one/other.txt'] = 'surprise'; },
  ]) {
    const b = await device(t);
    const data = a.catalog();
    const files = {};
    change(data, files);
    await b.remote.seed({ ...files, [catalogName]: yaml.stringify(data) });
    const result = await b.backup.sync();
    assert.equal(result.notice?.kind, 'error');
    assert.equal(b.calls.length, 0);
    await missing(b.local('one'));
    assert.deepEqual((await b.library.list()).skills, []);
  }
});

test('Given a migrated folder with Finder metadata and Python bytecode When restoring offline later Then reuse only exact verified historical files', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await fs.writeFile(a.local('one/.DS_Store'), 'Machine-specific');
  const cache = 'one/__pycache__/main.cpython-313.pyc';
  await fs.mkdir(path.dirname(a.local(cache)));
  await fs.writeFile(a.local(cache), 'Generated bytecode');
  await seedLegacy(a);
  const b = await device(t, a, offline);
  await b.sync();
  assert.deepEqual(a.files(), [catalogName]);
  await missing(b.local('one/.DS_Store'));
  await missing(b.local(cache));
  await a.sync();
  assert.equal(await read(a.local('one/.DS_Store')), 'Machine-specific');
  assert.equal(await read(a.local(cache)), 'Generated bytecode');
  const c = await device(t, b, offline);
  await c.sync();
  assert.equal(await read(c.local('one/SKILL.md')), body('one', '1'));
  await missing(c.local('one/.DS_Store'));
  await missing(c.local(cache));
});

test('Given bytecode shipped by the provider When recovering from history Then preserve the shipped file and omit only local metadata', async (t) => {
  const file = '__pycache__/module.cpython-313.pyc';
  const a = await device(t, null, async (source, dir) => {
    const result = await provider(source, dir);
    await fs.mkdir(path.join(dir, '__pycache__'));
    await fs.writeFile(path.join(dir, file), 'Part of the package');
    return result;
  });
  await a.install(hub('one'));
  await fs.writeFile(a.local('one/Thumbs.db'), 'Machine-specific');
  await seedLegacy(a);
  await a.sync();
  assert.deepEqual(a.files(), [catalogName]);
  const b = await device(t, a, offline);
  await b.sync();
  assert.equal(await read(b.local('one', file)), 'Part of the package');
  await missing(b.local('one/Thumbs.db'));
  await fs.writeFile(b.local('one', file), 'Edited package file');
  await b.sync();
  assert.equal(b.git('show', 'HEAD:one/' + file), 'Edited package file');
});

test('Given an interrupted migration push When the user retries Then reuse the migration commit and retain all local installations', async (t) => {
  const a = await legacy(t);
  const before = a.tip();
  const request = a.remote.request;
  let fail = true;
  a.remote.request = async (url, options) => {
    if (fail && url.endsWith('git-receive-pack')) throw new Error('Interrupted push');
    return request(url, options);
  };
  const { review } = await a.backup.sync();
  const failure = await a.backup.approve(review.token, []);
  assert.equal(failure.notice.kind, 'error');
  const saved = a.command('rev-parse', 'HEAD');
  assert.notEqual(saved, before);
  assert.equal(a.tip(), before);
  assert.equal(await read(a.place('codex', 'clean', 'SKILL.md')), body('clean', '1'));
  fail = false;
  const retried = await a.backup.sync();
  assert.equal(retried.notice?.kind, 'success', JSON.stringify(retried.notice));
  assert.equal(retried.review, null);
  assert.equal(a.tip(), saved);
  assert.equal(a.git('rev-parse', 'HEAD^'), before);
  assert(!a.files().includes('clean/SKILL.md'));
});

test('Given a GitHub URL without a pinned revision When migrating Then keep full files until an exact installation can be verified', async (t) => {
  const a = await device(t, null, async (source, dir) => {
    const result = await provider(source, dir);
    if (result.name === 'unverified') result.origin = { folder: 'skills/unverified', ref: 'main' };
    return result;
  });
  await a.install(hub('clean'));
  await a.install({ provider: 'skills-sh', repo: 'vendor/tools', skill: 'unverified' });
  await seedLegacy(a);
  const { review } = await a.backup.sync();
  const details = await a.backup.review(review.token);
  assert.deepEqual(details.references, ['clean']);
  assert.deepEqual(details.fullSkills, ['unverified']);
  assert.equal((await a.backup.approve(review.token, [])).notice.kind, 'success');
  assert(a.files().includes('unverified/SKILL.md'));
  const b = await device(t, a, offline);
  await b.sync();
  assert.equal(await read(b.local('unverified/SKILL.md')), body('unverified', '1'));
  assert.deepEqual(b.calls, [hub('clean')]);
});

test('Given a migrated reference When a remote commit requests full storage without any payload Then keep the working installation and agent links', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.library.applyPreset('codex', 'design', true);
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  const before = b.tip();
  const data = a.catalog();
  Object.assign(data.installations[0], { storage: 'files', description: 'Example' });
  await fs.writeFile(a.local(catalogName), yaml.stringify(data));
  a.command('add', catalogName);
  a.command('-c', 'user.name=Example', '-c', 'user.email=test@example.org', 'commit', '-qm', 'Incomplete external change');
  a.command('push', '-q', a.git('rev-parse', '--absolute-git-dir'), 'main');
  const remote = a.tip();
  const result = await b.backup.sync();
  assert.equal(result.notice.kind, 'error');
  assert.match(result.notice.text, /missing files/);
  assert.equal(b.command('rev-parse', 'HEAD'), before);
  assert.equal(b.tip(), remote);
  assert.equal(await read(b.place('codex', 'one', 'SKILL.md')), body('one', '1'));
});

test('Given a legacy compressed snapshot with nested Git metadata When validating it Then reject it before projecting references', async (t) => {
  const { decodeSnapshot } = require('../src/main/services/snapshot.cjs');
  const { gunzipSync, gzipSync } = require('node:zlib');
  const a = await device(t);
  await a.install(hub('one'));
  const data = JSON.parse(gunzipSync(await legacyArchive(a.library)));
  data.files.push({ ...data.files[0], path: 'example/.git/config' });
  await assert.rejects(decodeSnapshot(gzipSync(JSON.stringify(data))), /corrupted|unsafe/);
});
