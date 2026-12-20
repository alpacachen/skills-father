const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { device, hub, body, catalogName } = require('./helpers/hybrid.cjs');

const read = (file) => fs.readFile(file, 'utf8');
const missing = (file) => assert.rejects(fs.lstat(file), { code: 'ENOENT' });

async function resolve(client, side) {
  const { review } = await client.backup.sync();
  assert.equal(review?.conflicts, 1);
  const details = await client.backup.review(review.token);
  assert.deepEqual(details.conflicts.map(({ path }) => path), [catalogName]);
  assert.deepEqual(details.grouped, ['one']);
  const result = await client.backup.approve(review.token, [{ path: catalogName, side }]);
  assert.equal(result.notice?.kind, 'success', JSON.stringify(result.notice));
  const saved = result.history.find((event) => event.copies);
  return client.backup.copies(saved.copies);
}

test('Given a deleted reference and a concurrent local edit When accepting deletion Then preserve the complete edited folder outside Git', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  await a.library.removeSkill(id);
  await a.sync();
  await fs.writeFile(b.local('one/mine.txt'), 'Local draft');
  const copies = await resolve(b, 'remote');
  assert.equal(await read(path.join(copies, 'local/one/mine.txt')), 'Local draft');
  assert.equal(await read(path.join(copies, 'local/one/SKILL.md')), body('one', '1'));
  await missing(b.local('one'));
  assert.equal((await b.library.list()).skills.length, 0);
  assert.deepEqual(b.files(), [catalogName]);
});

test('Given a full customization and a concurrent clean update When the other device adds an attachment Then resolve the folder and lock together in either direction', async (t) => {
  for (const side of ['local', 'remote']) {
    const a = await device(t);
    const { id } = await a.install(hub('one'));
    await a.sync();
    await fs.appendFile(a.local('one/SKILL.md'), 'First edit');
    await a.sync();
    const b = await device(t, a);
    await b.sync();
    await fs.writeFile(b.local('one/draft.txt'), 'Another edit');
    await a.update(id);
    await a.sync();
    const copies = await resolve(b, side);
    assert.equal(await read(path.join(copies, 'local/one/draft.txt')), 'Another edit');
    assert.match(await read(path.join(copies, 'local/one/SKILL.md')), /First edit/);
    if (side === 'local') {
      assert.match(a.git('show', 'HEAD:one/SKILL.md'), /First edit/);
      assert.equal(a.git('show', 'HEAD:one/draft.txt'), 'Another edit');
      assert.equal(a.catalog().installations[0].storage, 'files');
    } else {
      assert.deepEqual(a.files(), [catalogName]);
      await missing(b.local('one/draft.txt'));
      assert.equal(await read(b.local('one/SKILL.md')), body('one', '2'));
    }
    await a.sync();
    assert.deepEqual((await a.library.list()).skills, (await b.library.list()).skills);
  }
});

test('Given a remote customization and a local version upgrade When keeping the local reference Then keep a conflict copy of the remote bytes only outside the worktree', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  await fs.writeFile(a.local('one/mine.txt'), 'Remote draft');
  await a.sync();
  await b.update(id);
  const copies = await resolve(b, 'local');
  assert.equal(await read(path.join(copies, 'remote/one/mine.txt')), 'Remote draft');
  await missing(b.local('one/mine.txt'));
  assert.deepEqual(b.files(), [catalogName]);
  assert.equal(b.catalog().installations[0].origin.version, '2');
});

test('Given a sensitive concurrent edit When choosing the unmodified remote version Then never upload the edit or require consent to publish it', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  await fs.writeFile(b.local('one/.env'), 'Private draft');
  await a.update(id);
  await a.sync();
  const copies = await resolve(b, 'remote');
  assert.equal(await read(path.join(copies, 'local/one/.env')), 'Private draft');
  assert.deepEqual(b.files(), [catalogName]);
  assert(!b.git('log', '--name-only', '--pretty=format:').includes('.env'));
});

test('Given two customizations of a reference When one removes an attachment Then review the deletion and the content edit independently', async (t) => {
  const a = await device(t);
  await a.install(hub('one'));
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  await fs.appendFile(a.local('one/SKILL.md'), 'Remote changes');
  await fs.unlink(b.local('one/assets/example.bin'));
  await a.sync();
  const { review } = await b.backup.sync();
  assert.equal(review?.conflicts, 2);
  const { conflicts } = await b.backup.review(review.token);
  assert.deepEqual(conflicts.map(({ path, local, remote }) => [path, local, remote]), [
    ['one/SKILL.md', true, true],
    ['one/assets/example.bin', false, true],
  ]);
  const result = await b.backup.approve(review.token, [
    { path: 'one/SKILL.md', side: 'remote' },
    { path: 'one/assets/example.bin', side: 'local' },
  ]);
  assert.equal(result.notice.kind, 'success');
  await a.sync();
  for (const d of [a, b]) {
    await missing(d.local('one/assets/example.bin'));
    assert.match(await read(d.local('one/SKILL.md')), /Remote changes/);
  }
  const saved = await b.backup.copies(result.history[0].copies);
  assert.deepEqual(await fs.readFile(path.join(saved, 'remote/one/assets/example.bin')), Buffer.from([0, 255, 1]));
});

test('Given two customizations based on different releases When resolving a collision Then use the selected release with its own files', async (t) => {
  const a = await device(t);
  const { id } = await a.install(hub('one'));
  await a.sync();
  const b = await device(t, a);
  await b.sync();
  await a.update(id);
  await fs.writeFile(a.local('one/current.md'), 'New release');
  await a.sync();
  await fs.writeFile(b.local('one/previous.md'), 'Earlier release');
  const copies = await resolve(b, 'remote');
  assert.equal(await read(path.join(copies, 'local/one/previous.md')), 'Earlier release');
  assert.equal(await read(b.local('one/SKILL.md')), body('one', '2'));
  assert.equal(await read(b.local('one/current.md')), 'New release');
  await missing(b.local('one/previous.md'));
  assert.equal(b.catalog().installations[0].origin.version, '2');
});
