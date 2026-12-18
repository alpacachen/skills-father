const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { workspace, writeSkill } = require('./helpers/workspace.cjs');
const { zipFiles } = require('./helpers/zip.cjs');
const { lineDiff } = require('../src/main/services/file-diff.cjs');
const { createUpstreamLookup } = require('../src/main/services/skill-updates.cjs');

async function fixture(t) {
  let latest = '2';
  const request = async () => new Response(zipFiles({
    'skills/one/SKILL.md': '---\nname: one\ndescription: Example\n---\nRelease 2\n',
    'skills/one/run.sh': 'echo release\n',
    'skills/two/SKILL.md': '---\nname: two\ndescription: Example\n---\nOther',
  }));
  const setup = await workspace(t, {
    request,
    fetchSkill: async ({ skill, version = '1' }, directory) => {
      await writeSkill(directory, skill, 'Release ' + version);
      await fs.writeFile(path.join(directory, 'run.sh'), 'echo release ' + version + '\n');
      return { name: skill, description: 'Release ' + version, origin: { version } };
    },
    makeLookup: () => async (skill) => ({
      status: skill.origin?.version === latest ? 'current' : 'available', latest, current: skill.origin?.version,
      source: { skill: skill.name, version: latest }, origin: { version: latest },
    }),
  });
  return { ...setup, change: (v) => { latest = v; } };
}

test('associating a GitHub folder is previewed and opt-in; changes no files, IDs, preset membership or links', async (t) => {
  const { library, home, place } = await fixture(t);
  const file = await writeSkill(place('codex', 'one'), 'one', 'My text');
  const local = await library.scanLocal(['codex']);
  const input = { token: local.token, ids: [local.entries[0].id], tag: 'writing', enable: true };
  const state = await library.applyImport(input, ['codex'], (await library.previewImport(input, ['codex'])).stamp);
  const skill = state.skills[0];
  const before = await fs.readFile(file);
  const link = await fs.lstat(place('codex', 'one'));
  const repo = await library.inspectRepository('https://github.com/example/test/tree/main');
  const [one, two] = repo.entries;
  await assert.rejects(library.previewSource(skill.id, repo.token, two.id), /same skill name/);
  const plan = await library.previewSource(skill.id, repo.token, one.id);
  assert.equal(plan.diffs[0].lines.find((line) => line.kind === 'remove').text, 'My text');
  assert.equal(plan.diffs[1].path, 'run.sh');
  assert.equal((await library.list()).skills[0].key, skill.key);
  await assert.rejects(library.applyUpdate(skill.id, plan.token), /preview again/);
  const attached = await library.attachSource(skill.id, plan.token);
  assert.deepEqual(attached.presets, state.presets);
  assert.deepEqual(attached.deployed, state.deployed);
  assert.equal(attached.skills[0].key, 'github:example/test/one');
  assert.equal(attached.skills[0].origin.folder, 'skills/one');
  assert.equal(attached.skills[0].origin.ref, 'main');
  assert.equal(attached.skills[0].origin.revision, undefined);
  assert.deepEqual(attached.skills[0].tags, ['writing']);
  assert.equal(attached.skills[0].id, skill.id);
  assert.equal((await fs.lstat(place('codex', 'one'))).ino, link.ino);
  assert.deepEqual(await fs.readFile(file), before);
  assert.equal((await library.checkUpdates())[0].status, 'available');
});

test('restore keeps version history, preset links and the ability to undo the restore', async (t) => {
  const { library, install, place } = await fixture(t);
  const { skills: [{ id }] } = await install('one', 'writing');
  await library.applyPreset('codex', 'writing', true);
  await library.checkUpdates();
  const preview = await library.previewUpdate(id);
  assert(preview.diffs.find(({ path }) => path === 'run.sh').lines.some((line) => line.kind === 'add'));
  await library.applyUpdate(id, preview.token);
  const [saved] = await library.versions(id);
  assert.equal(saved.version, '1');
  const last = await library.versionChanges(id, saved.token);
  assert.equal(last.modified, false);
  assert(last.diffs[0].lines.some((line) => line.text === 'Release 2' && line.kind === 'add'));
  await assert.rejects(library.previewRestore(id, '../wrong'), /version/);
  const restore = await library.previewRestore(id, saved.token);
  const state = await library.applyUpdate(id, restore.token);
  assert.deepEqual(state.presets.codex.writing, [id]);
  assert.deepEqual(state.skills[0].tags, ['writing']);
  assert.equal(state.skills[0].origin.version, '1');
  assert.match(await fs.readFile(place('codex', 'one', 'SKILL.md'), 'utf8'), /Release 1/);
  const history = await library.versions(id);
  assert.equal(history.length, 2);
  const undo = await library.previewRestore(id, history[0].token);
  await library.applyUpdate(id, undo.token);
  assert.match(await fs.readFile(place('codex', 'one', 'SKILL.md'), 'utf8'), /Release 2/);
});

test('a scheduling pause cannot hide a small change in version history', (t) => {
  let time = 0;
  t.mock.method(Date, 'now', () => time += 90);
  const diff = lineDiff(Buffer.from('Title\nRelease 1\n'), Buffer.from('Title\nRelease 2\n'));
  assert.equal(diff.kind, 'text');
  assert(diff.lines.some((line) => line.kind === 'add' && line.text === 'Release 2'));
  // Keep a time budget for expensive comparisons.
  assert.equal(lineDiff(Buffer.from('old\n'.repeat(1000)), Buffer.from('new\n'.repeat(1000))).kind, 'large');
});

test('a skipped preview is still an update, with edit detection, integrity checks and restore', async (t) => {
  const { library, root, place, install } = await workspace(t, {
    fetchSkill: async ({ skill, version = '1' }, dir) => {
      await writeSkill(dir, skill, version);
      if (version === '2') {
        const asset = path.join(dir, 'large.bin');
        await fs.writeFile(asset, 'fixture');
        await fs.truncate(asset, 64 * 1024 * 1024 + 1);
      }
      return { name: skill, origin: { version } };
    },
    makeLookup: () => async (skill) => ({
      status: 'available', latest: '2', source: { skill: skill.name, version: '2' }, origin: { version: '2' },
    }),
  });
  const { skills: [{ id }] } = await install('large', 'design');
  await library.applyPreset('codex', 'design', true);
  const link = place('codex', 'large');
  const local = await fs.realpath(link);
  await library.checkUpdates();
  const first = await library.previewUpdate(id);
  assert.equal(first.status, 'available');
  assert.equal(first.previewTooLarge, true);
  assert.deepEqual(first.changes, []);
  assert.deepEqual(first.diffs, []);
  assert.equal(first.localChanges, false);
  await assert.rejects(library.readUpdateDiff(first.token, 'SKILL.md'), /preview again/);
  await fs.appendFile(path.join(root, '.skill-update-preview', first.token, 'large.bin'), 'tampered');
  await assert.rejects(library.applyUpdate(id, first.token), /downloaded update changed/);
  await library.discardUpdate(first.token);
  await fs.appendFile(path.join(local, 'SKILL.md'), 'Local edit');
  const next = await library.previewUpdate(id);
  assert.equal(next.localChanges, true);
  assert.equal(next.previewTooLarge, true);
  await library.applyUpdate(id, next.token);
  assert.equal((await fs.stat(path.join(link, 'large.bin'))).size, 64 * 1024 * 1024 + 1);
  await library.checkUpdates();
  assert.equal((await library.previewUpdate(id)).status, 'current');
  const [saved] = await library.versions(id);
  const restore = await library.previewRestore(id, saved.token);
  assert.equal(restore.previewTooLarge, true);
  await library.applyUpdate(id, restore.token);
  assert.equal(await fs.realpath(link), local);
  assert.match(await fs.readFile(path.join(link, 'SKILL.md'), 'utf8'), /Local edit/);
  assert.deepEqual(await fs.readdir(link), ['SKILL.md']);
});

test('deferred diffs use only reviewed file hashes and preserve sensitive file redaction', async (t) => {
  const { library, install } = await fixture(t);
  const { skills: [{ id }] } = await install('one', 'writing');
  const installed = await library.skillLocation(id);
  await fs.writeFile(path.join(installed, '.env'), 'example');
  await library.checkUpdates();
  const { token } = await library.previewUpdate(id);
  assert.deepEqual(await library.readUpdateDiff(token, '.env'), { kind: 'sensitive' });
  assert.equal((await library.readUpdateDiff(token, 'run.sh')).kind, 'text');
  await fs.writeFile(path.join(installed, 'run.sh'), 'changed after preview');
  await assert.rejects(library.readUpdateDiff(token, 'run.sh'), /files changed/);
  await fs.unlink(path.join(installed, 'run.sh'));
  await assert.rejects(library.readUpdateDiff(token, 'run.sh'), /files changed/);
  await fs.mkdir(path.join(installed, 'run.sh'));
  await assert.rejects(library.readUpdateDiff(token, 'run.sh'), /files changed/);
  await fs.writeFile(path.join(installed, 'new-file'), 'not part of the preview');
  await assert.rejects(library.readUpdateDiff(token, 'new-file'), /preview again/);
  await library.discardUpdate(token);
  await assert.rejects(library.readUpdateDiff(token, '.env'), /preview again/);
});

test('ignore applies to one release, pin rejects old previews, batch updates validate every target before replacing any file', async (t) => {
  const { library, install, change } = await fixture(t);
  await install('one', 'writing');
  const { skills } = await install('two', 'design');
  const [{ id }] = skills;
  const latest = async () => (await library.checkUpdates())[0].status;
  assert.equal(await latest(), 'available');
  await library.setUpdatePolicy(id, 'ignore');
  assert.equal(await latest(), 'ignored');
  await assert.rejects(library.previewUpdate(id), /again/);
  change('3');
  assert.equal(await latest(), 'available');
  const before = await library.previewUpdate(id);
  await library.setUpdatePolicy(id, 'lock');
  assert.equal(await latest(), 'locked');
  await assert.rejects(library.applyUpdate(id, before.token), /preview again/);
  await library.setUpdatePolicy(id, 'unlock');
  assert.equal(await latest(), 'available');
  const items = await Promise.all(skills.map(async ({ id }) => ({ id, token: (await library.previewUpdate(id)).token })));
  const file = path.join(library.directory, 'two', 'SKILL.md');
  await fs.appendFile(file, 'Local edit');
  await assert.rejects(library.applyUpdates(items), /local skill changed/);
  assert.match(await fs.readFile(path.join(library.directory, 'one', 'SKILL.md'), 'utf8'), /Release 1/);
  const updated = await library.previewUpdate(skills[1].id);
  assert.equal(updated.localChanges, true);
  items[1].token = updated.token;
  const state = await library.applyUpdates(items);
  assert.deepEqual(state.skills.map(({ origin }) => origin.version), ['3', '3']);
  assert.equal(state.skills[0].ignored, undefined);
  assert.equal((await library.versions(skills[1].id)).length, 1);
});

test('a failed second replacement recovers both earlier versions and leaves the index intact', async (t) => {
  const { library, install } = await fixture(t);
  await install('one', 'writing');
  const state = await install('two', 'design');
  await library.checkUpdates();
  const items = await Promise.all(state.skills.map(async ({ id }) => ({ id, token: (await library.previewUpdate(id)).token })));
  const rename = fs.rename;
  t.mock.method(fs, 'rename', (from, to) => {
    if (from.endsWith(items[1].token) && to.endsWith('two')) throw new Error('injected failure');
    return rename(from, to);
  });
  await assert.rejects(library.applyUpdates(items), /injected failure/);
  assert.deepEqual(await library.list(), state);
  for (const skill of state.skills) {
    assert.match(await fs.readFile(path.join(library.directory, skill.name, 'SKILL.md'), 'utf8'), /Release 1/);
    assert.equal((await library.versions(skill.id)).length, 0);
  }
});

test('explicit repository folders never drift to another skill, and binary changes stay out of text diffs', async () => {
  const lookup = createUpstreamLookup(async (url) => {
    assert.match(url, /trees\/stable\?/);
    return Response.json({ sha: 'a'.repeat(40), tree: [{ type: 'blob', mode: '100644', path: 'another/SKILL.md' }] });
  });
  await assert.rejects(lookup({ key: 'github:example/repo/one', name: 'one', origin: { folder: 'one', ref: 'stable', explicit: true } }), /no longer available/);
  assert.equal(lineDiff(Buffer.of(0), Buffer.of(1)).kind, 'binary');
  assert.equal(lineDiff(Buffer.alloc(1024 * 512), Buffer.alloc(0)).kind, 'large');
});
