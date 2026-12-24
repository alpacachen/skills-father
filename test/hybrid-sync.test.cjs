const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const yaml = require('yaml');
const { device, provider, hub, github, web, pin, body, catalogName } = require('./helpers/hybrid.cjs');
const { writeSkill } = require('./helpers/workspace.cjs');
const { portableState } = require('../src/main/services/library-metadata.cjs');

const missing = (file) => assert.rejects(fs.lstat(file), { code: 'ENOENT' });
const read = (file) => fs.readFile(file, 'utf8');

test('Given clean GitHub, SkillHub and website skills When syncing Then send references and restore the pinned files once with working links', async (t) => {
  const a = await device(t);
  for (const source of [github('folder'), github('tree-only'), hub('hub'), web('site'), github('executable')]) await a.install(source);
  await a.library.applyPreset('codex', 'design', true);
  const first = await a.backup.sync();
  const details = await a.backup.review(first.review.token);
  assert.deepEqual(details.files.map((item) => item.path), [catalogName]);
  assert.deepEqual(details.references.sort(), ['executable', 'folder', 'hub', 'site', 'tree-only']);
  assert.equal((await a.backup.approve(first.review.token, [])).notice.kind, 'success');
  assert.deepEqual(a.files(), [catalogName]);
  const catalog = a.catalog();
  assert.equal(catalog.format, 2);
  assert.throws(() => portableState(catalog), /invalid/i);
  assert(catalog.installations.every((item) => item.storage === 'reference' && item.origin.digest.length === 64));
  assert.doesNotMatch(JSON.stringify(catalog), /Original content|description|SKILL.md|accessToken|test-private-token/);
  const commit = a.tip();
  const b = await device(t, a);
  await b.sync();
  const restored = await b.library.list();
  assert.deepEqual(restored.skills, (await a.library.list()).skills);
  assert.equal(b.calls.length, 5);
  const source = (name) => b.calls.find((item) => item.skill === name);
  assert.equal(source('folder').revision, pin('1'));
  assert.equal(source('folder').folder, 'pkg/folder');
  assert.equal(source('tree-only').revision, pin('1'));
  assert.equal(source('tree-only').folder, '');
  assert.equal(source('site').version, '1'.repeat(64));
  assert.deepEqual(b.calls.find((item) => item.provider === 'skillhub'), hub('hub'));
  for (const skill of restored.skills) {
    const link = b.place('codex', skill.name);
    assert.equal(await fs.realpath(link), await fs.realpath(b.local(skill.name)));
    assert.equal(await read(path.join(link, 'SKILL.md')), body(skill.name, '1'));
    assert.deepEqual(await fs.readFile(path.join(link, 'assets', 'example.bin')), Buffer.from([0, 255, 1]));
  }
  if (process.platform !== 'win32') assert((await fs.stat(b.local('executable/run.sh'))).mode & 0o100);
  await b.sync();
  await a.sync();
  assert.equal(b.calls.length, 5);
  assert.equal(a.calls.length, 5);
  assert.equal(a.tip(), commit);
  for (const d of [a, b]) assert.equal(d.command('status', '--porcelain'), '');
});

test('Given a lost local index When restoring a synced preset Then recover its existing links in place', async (t) => {
  const a = await device(t);
  const { id } = await a.install(github('formatter'));
  await a.library.applyPreset('codex', 'design', true);
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  const link = b.place('codex', 'formatter');
  const original = await fs.lstat(link);
  const commit = a.tip();
  await fs.rm(b.root, { recursive: true });

  const restored = await b.sync();
  assert.deepEqual(restored.pendingAgents, []);
  assert.deepEqual((await b.library.list()).deployed, { codex: [id] });
  assert.equal((await fs.lstat(link)).ino, original.ino);
  assert.equal(await read(path.join(link, 'SKILL.md')), body('formatter', '1'));
  assert.deepEqual((await b.sync()).pendingAgents, []);
  assert.equal(a.tip(), commit);
});

test('Given two linked installations When one applies a provider update Then only metadata changes in Git and the other restores that release and retains local history', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.library.applyPreset('codex', 'design', true);
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  const first = a.tip();
  const link = b.place('codex', 'one');
  const inode = (await fs.lstat(link)).ino;
  await a.update(id);
  await a.sync();
  assert.equal(a.git('diff', '--name-only', first, 'HEAD'), catalogName);
  assert.equal(a.catalog().installations[0].origin.version, '2');
  assert.deepEqual(a.files(), [catalogName]);
  await b.sync();
  assert.deepEqual(b.calls, [hub('one'), hub('one', '2')]);
  assert.equal(await read(path.join(link, 'SKILL.md')), body('one', '2'));
  assert.equal((await fs.lstat(link)).ino, inode);
  assert.equal((await b.library.versions(id))[0].version, '1');
  const restore = await b.library.previewRestore(id, (await b.library.versions(id))[0].token);
  await b.library.applyUpdate(id, restore.token);
  await b.sync();
  assert.equal(b.catalog().installations[0].origin.version, '1');
  assert.deepEqual(b.files(), [catalogName]);
  await a.sync();
  assert.equal(await read(a.local('one/SKILL.md')), body('one', '1'));
});

test('Given local writing, unknown origins, loose files and an edited dependency When syncing Then keep their actual bytes and omit only proven references', async (t) => {
  const a = await device(t, null, async (source, dest) => {
    const result = await provider(source, dest);
    if (result.name === 'unknown') delete result.origin;
    return result;
  });
  await a.install(hub('clean'));
  await a.install(hub('edited'));
  await a.install(github('unknown'));
  const folder = path.join(a.tmp, 'manual');
  await writeSkill(folder, 'manual', 'My own work');
  const preview = await a.library.inspectLocal(folder);
  const input = { token: preview.token, ids: [preview.entries[0].id], tag: 'design' };
  const plan = await a.library.previewImport(input, []);
  await a.library.applyImport(input, [], plan.stamp);
  await fs.writeFile(a.local('edited/assets/example.bin'), Buffer.from([8, 9]));
  await fs.writeFile(a.local('notes.md'), 'Loose file');
  await a.sync();
  assert.deepEqual(a.files(), [catalogName, 'edited/SKILL.md', 'edited/assets/example.bin', 'manual/SKILL.md', 'notes.md',
    'unknown/SKILL.md', 'unknown/assets/example.bin']);
  const b = await device(t, a);
  await b.sync();
  assert.deepEqual(b.calls, [hub('clean')]);
  assert.match(await read(b.local('manual/SKILL.md')), /My own work/);
  assert.deepEqual(await fs.readFile(b.local('edited/assets/example.bin')), Buffer.from([8, 9]));
  assert.equal(await read(b.local('notes.md')), 'Loose file');
});

test('Given a referenced folder When a file is added, removed or restored Then switch to files and back without changing ownership', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  await fs.unlink(a.local('one/assets/example.bin'));
  await fs.writeFile(a.local('one/my-file.md'), 'User note');
  await a.sync();
  assert.deepEqual(a.files(), [catalogName, 'one/SKILL.md', 'one/my-file.md']);
  assert.equal(a.catalog().installations[0].storage, 'files');
  await b.sync();
  await missing(b.local('one/assets/example.bin'));
  assert.equal(await read(b.local('one/my-file.md')), 'User note');
  assert.equal(b.calls.length, 1);
  await fs.rm(a.local('one/my-file.md'));
  await fs.writeFile(a.local('one/assets/example.bin'), Buffer.from([0, 255, 1]));
  await a.sync();
  assert.deepEqual(a.files(), [catalogName]);
  await b.sync();
  assert.deepEqual(await fs.readFile(b.local('one/assets/example.bin')), Buffer.from([0, 255, 1]));
  await missing(b.local('one/my-file.md'));
  assert.equal((await b.library.list()).skills[0].id, id);
  assert.equal(a.command('status', '--porcelain'), '');
  await a.library.removeSkill(id);
  await a.sync();
  await b.sync();
  await missing(b.local('one'));
  assert.deepEqual((await b.library.list()).skills, []);
});

test('Given a reference When the user adds a sensitive local file Then require review before uploading the full edited folder', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.sync();
  const commit = a.tip();
  await fs.writeFile(a.local('one/.env'), 'PRIVATE');
  const { review } = await a.backup.sync();
  assert.equal(review.flagged, 1);
  const details = await a.backup.review(review.token);
  assert(details.files.some((row) => row.path === 'one/.env' && row.sensitive));
  assert(!JSON.stringify(details).includes('PRIVATE'));
  assert.equal(a.tip(), commit);
  await fs.unlink(a.local('one/.env'));
  await a.sync();
  assert.equal(a.tip(), commit);
});

test('Given a privately referenced preset When publishing and updating Then public subscribers still follow the provider and custom content still needs approval', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.sync();
  await fs.mkdir(a.local('one/__pycache__'));
  await fs.writeFile(a.local('one/__pycache__/main.cpython-313.pyc'), 'Generated bytecode');
  assert.deepEqual((await a.backup.previewPublication(['design'])).files, []);
  const repo = await a.publish(['design']);
  const manifest = () => yaml.parse(repo.files.get('skills-father.yml').bytes.toString());
  assert.deepEqual(manifest().presets[0].skills, [{ name: 'one', source: 'skillhub:@vendor/one' }]);
  assert.equal(a.files().length, 1);
  await a.update(id);
  assert.equal((await a.sync()).publication.state, 'published');
  assert.equal(repo.commits.size, 1);
  assert.equal(a.catalog().installations[0].origin.version, '2');
  await fs.appendFile(a.local('one/SKILL.md'), 'Private edit');
  assert.equal((await a.sync()).publication.state, 'review');
  assert.equal(repo.commits.size, 1);
  assert.match(a.git('show', 'HEAD:one/SKILL.md'), /Private edit/);
});

test('Given a concurrent local customization and a pinned update When choosing a side Then never mix the two installations or leak displaced files', async (t) => {
  for (const side of ['remote', 'local']) {
    const a = await device(t);
    const { id } = await a.install(hub('one'));
    await a.library.applyPreset('codex', 'design', true);
    await a.sync();
    const b = await device(t, a);
    await b.sync();
    await fs.appendFile(b.local('one/SKILL.md'), 'Late edit');
    await fs.writeFile(b.local('one/own.txt'), 'only on b');
    await a.update(id);
    await a.sync();
    const { review } = await b.backup.sync();
    assert(review?.conflicts);
    assert.match(await read(b.local('one/SKILL.md')), /Late edit/);
    const { conflicts } = await b.backup.review(review.token);
    const result = await b.backup.approve(review.token, conflicts.map(({ path }) => ({ path, side })));
    assert.equal(result.notice?.kind, 'success', JSON.stringify(result.notice));
    if (side === 'remote') {
      assert.deepEqual(a.files(), [catalogName]);
      assert.equal(await read(b.place('codex', 'one', 'SKILL.md')), body('one', '2'));
      await missing(b.local('one/own.txt'));
      const [saved] = await b.library.versions(id);
      const folder = path.join(b.root, 'previous', id, saved.token, 'one');
      assert.equal(await read(path.join(folder, 'own.txt')), 'only on b');
      assert.match(await read(path.join(folder, 'SKILL.md')), /Late edit/);
    } else {
      assert.match(a.git('show', 'HEAD:one/SKILL.md'), /Late edit/);
      assert.equal(a.git('show', 'HEAD:one/own.txt'), 'only on b');
      assert.equal(a.catalog().installations[0].origin.version, '1');
    }
    const commit = b.tip();
    await b.sync();
    assert.equal(b.tip(), commit);
  }
});

test('Given an unregistered folder with the same name When pulling a reference Then refuse to overwrite or publish those local files', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.sync();
  const b = await device(t, a);
  await writeSkill(b.local('one'), 'mine', 'My private files');
  const before = a.tip();
  const result = await b.backup.sync();
  assert.equal(result.notice?.kind, 'error');
  assert.match(await read(b.local('one/SKILL.md')), /My private files/);
  assert.equal(b.tip(), before);
  assert.equal(b.calls.length, 0);
});

test('Given an incoming reference When a local edit happens during a download Then preserve the edit and abort instead of replacing the folder', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.sync();
  const b = await device(t, a, async (source, dir) => {
    if (source.version === '2') await fs.writeFile(b.local('one/unexpected.txt'), 'New local work');
    return provider(source, dir);
  });
  await b.sync();
  await a.update(id);
  await a.sync();
  const { notice } = await b.backup.sync();
  assert.equal(notice.kind, 'error');
  assert.equal(await read(b.local('one/unexpected.txt')), 'New local work');
  assert.equal(await read(b.local('one/SKILL.md')), body('one', '1'));
  assert.deepEqual((await b.library.versions(id)), []);
});

test('Given an empty new library When the first provider skill is added after setup Then sync it without a redundant upgrade review', async (t) => {
  const a = await device(t);
  await a.sync();
  assert.equal(a.catalog().format, 2);
  await a.install(hub('one'));
  const result = await a.backup.sync();
  assert.equal(result.review, null);
  assert.equal(result.notice.kind, 'success');
  assert.deepEqual(a.files(), [catalogName]);
  assert.equal(a.catalog().installations[0].storage, 'reference');
});

test('Given a Windows checkout from a Mac When the installed version changes locally Then discard old executable flags only for the new installation', () => {
  const { trackedModes } = require('../src/main/services/sync-projection.cjs');
  const old = { id: 'a', name: 'first', origin: { digest: 'old' } };
  const second = { id: 'b', name: 'second', origin: { digest: 'untouched' } };
  const third = { id: 'c', name: 'third', origin: { digest: 'edited' } };
  const baseline = {
    state: { skills: [old, second, third] },
    references: new Map([['first', ['run.sh']], ['second', ['tool.sh']]]),
  };
  const files = new Map([['third/script.sh', { mode: '100755', oid: 'unchanged' }]]);
  const current = { skills: [{ ...old, origin: { digest: 'new' } }, second, { ...third, origin: { digest: 'replacement' } }] };
  const modes = trackedModes(files, baseline, current, 'win32');
  assert.equal(modes.get('second/tool.sh')?.mode, '100755');
  assert.equal(modes.has('first/run.sh'), false);
  assert.equal(modes.has('third/script.sh'), false);
  assert.equal(files.get('third/script.sh').mode, '100755');
  assert.equal(trackedModes(files, baseline, current, 'darwin'), files);
});
