const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { workspace, writeSkill } = require('./helpers/workspace.cjs');
const { zipFiles } = require('./helpers/zip.cjs');
const { parseRepository, sourceRecords } = require('../src/main/services/source-records.cjs');
const { portableState } = require('../src/main/services/library-metadata.cjs');

const linkType = process.platform === 'win32' ? 'junction' : 'dir';
const select = (result, enable = false) => ({ token: result.token, ids: result.entries.map(({ id }) => id), tag: 'design', enable });
const text = (name) => '---\nname: ' + name + '\ndescription: Fixture\n---\nExample';

test('organizer groups aliases and identical copies, previews whole-preset expansion and stages twenty skills atomically', async (t) => {
  const { library, home, place, install, trashed } = await workspace(t);
  const clients = ['codex', 'cursor', 'minimax', 'gemini'];
  await install('already-here', 'design');
  for (let i = 0; i < 20; i++) await writeSkill(place('codex', 'tool-' + i), 'tool-' + i);
  await writeSkill(place('minimax', 'tool-0'), 'tool-0');
  await writeSkill(place('codex', 'tool-1', 'child'), 'nested');
  const extra = path.join(home, 'external');
  await writeSkill(extra, 'tool-0');
  await fs.mkdir(place('gemini'), { recursive: true });
  await fs.symlink(extra, place('gemini', 'alias'), linkType);
  await fs.symlink(extra, place('gemini', 'alias-two'), linkType);
  const result = await library.scanLocal(clients);
  assert.equal(result.entries.length, 20);
  const merged = result.entries.find(({ name }) => name === 'tool-0');
  assert.equal(merged.copies, 3);
  assert.equal(merged.placements.length, 4);
  const input = select(result, true);
  const impact = await library.previewImport(input, clients);
  assert.equal(impact.blocked, false);
  assert.equal(impact.sources.length, 23);
  assert.equal(impact.changes.filter(({ via }) => !via).length, 63);
  assert(impact.changes.some(({ agent, via }) => agent === 'cursor' && via === 'codex'));
  assert(impact.changes.some(({ skill }) => skill === 'already-here'));
  assert((await fs.lstat(place('codex', 'tool-0'))).isDirectory());
  const state = await library.applyImport(input, clients, impact.stamp);
  assert.equal(state.skills.length, 21);
  assert.equal(trashed.length, 21);
  for (const agent of ['codex', 'minimax', 'gemini']) {
    assert.equal(state.deployed[agent].length, 21);
    assert.equal(await fs.realpath(place(agent, 'tool-0')), await fs.realpath(path.join(library.directory, 'tool-0')));
  }
  assert.equal((await library.scanLocal(clients)).entries.length, 0);
  await fs.access(path.join(extra, 'SKILL.md'));
  await library.applyPreset('minimax', 'design', false);
  await assert.rejects(fs.stat(place('minimax', 'tool-1')), { code: 'ENOENT' });
  await fs.access(place('codex', 'tool-1', 'child', 'SKILL.md'));
});

test('different variants require a choice; compare scripts and refuse changes after preview', async (t) => {
  const { library, place } = await workspace(t);
  const clients = ['codex', 'gemini'];
  for (const id of clients) {
    await writeSkill(place(id, 'tool'), 'tool');
    await fs.writeFile(place(id, 'tool', 'run.sh'), 'echo ' + id + '\n');
  }
  const result = await library.scanLocal(clients);
  assert.equal(result.entries.length, 2);
  assert.equal(result.entries[0].variants, 2);
  const input = select(result);
  await assert.rejects(library.previewImport(input, clients), /one version/);
  const { diffs } = await library.compareImports(result.token, ...input.ids);
  assert.equal(diffs[0].path, 'run.sh');
  assert.deepEqual(diffs[0].lines.map(({ kind }) => kind), ['remove', 'add']);
  input.ids.pop();
  const preview = await library.previewImport(input, clients);
  assert.equal(preview.sources[0].active, false);
  await fs.writeFile(place('codex', 'tool', 'run.sh'), 'echo new');
  await assert.rejects(library.applyImport(input, clients, preview.stamp), /changed/);
  assert.deepEqual((await library.list()).skills, []);
  assert.equal(await fs.readFile(place('gemini', 'tool', 'run.sh'), 'utf8'), 'echo gemini\n');
});

test('an invalid folder is reported, a shared directory is preserved, and stale broken links cannot be trashed', async (t) => {
  const { library, home, place, trashed } = await workspace(t);
  const clients = ['codex', 'cursor'];
  const file = await writeSkill(path.join(home, '.agents', 'skills', 'shared'), 'shared');
  await fs.writeFile(path.join(home, '.agents', '.skill-lock.json'), JSON.stringify({
    skills: { shared: { sourceType: 'github', source: 'example/tools', skillPath: 'tools/shared/SKILL.md' } },
  }));
  await fs.mkdir(place('codex', 'empty'), { recursive: true });
  const target = path.join(home, 'missing');
  await fs.symlink(target, place('codex', 'dead'), linkType);
  const scanned = await library.scanLocal(clients);
  assert.equal(scanned.entries[0].placements[0].replace, false);
  assert.deepEqual(scanned.entries[0].hint, { repo: 'example/tools', folder: 'tools/shared' });
  assert(scanned.issues.some(({ kind }) => kind === 'missing'));
  const broken = scanned.issues.find(({ kind }) => kind === 'broken');
  assert.equal(broken.canClean, true);
  assert.equal(await library.cleanBroken(scanned.token, broken.id, async () => false), false);
  await fs.mkdir(target);
  await assert.rejects(library.cleanBroken(scanned.token, broken.id, async () => true), /changed/);
  await fs.rmdir(target);
  await library.cleanBroken(scanned.token, broken.id, async () => true);
  assert.equal(trashed.length, 1);
  const input = select(scanned, true);
  const plan = await library.previewImport(input, clients);
  const state = await library.applyImport(input, clients, plan.stamp);
  assert.equal(state.skills[0].sourceHint.repo, 'example/tools');
  assert.equal(portableState(state).skills[0].sourceHint, undefined);
  assert.deepEqual(state.deployed, {});
  await fs.access(file);
});

test('a failed link creation restores all original directories and removes staged copies', async (t) => {
  const { library, place } = await workspace(t);
  const detected = ['codex'];
  for (const name of ['a', 'b']) await writeSkill(place('codex', name), name);
  const input = select(await library.scanLocal(detected), true);
  const plan = await library.previewImport(input, detected);
  const symlink = fs.symlink;
  let count = 0;
  t.mock.method(fs, 'symlink', async (...args) => {
    if (++count === 2) throw new Error('injected failure');
    return symlink(...args);
  });
  await assert.rejects(library.applyImport(input, detected, plan.stamp), /injected failure/);
  assert.equal((await library.list()).skills.length, 0);
  for (const name of ['a', 'b']) assert((await fs.lstat(place('codex', name))).isDirectory());
  assert.deepEqual(await fs.readdir(library.directory), []);
  assert.deepEqual((await fs.readdir(place('codex'))).sort(), ['a', 'b']);
});

test('repository, ZIP and folder discovery support selection, file preview, scoped roots and strict paths', async (t) => {
  const archive = zipFiles({ 'skills/tool/SKILL.md': text('tool'), 'skills/tool/run.sh': 'test', 'other/SKILL.md': text('other') });
  const requested = [];
  const { library, tmp } = await workspace(t, { request: async (url) => {
    requested.push(url);
    return new Response(archive);
  } });
  const result = await library.inspectRepository('Owner/Example');
  assert.equal(result.entries.length, 2);
  assert.equal(requested.length, 1);
  const subset = await library.inspectRepository('https://github.com/owner/example/tree/release/skills');
  assert.equal(subset.entries.length, 1);
  assert.equal(requested.at(-1), 'https://codeload.github.com/owner/example/zip/release');
  const reader = await library.readImport(subset.token, subset.entries[0].id);
  assert.equal((await reader.read('run.sh')).text, 'test');
  await reader.close();
  const zip = path.join(tmp, 'tools.zip');
  await fs.writeFile(zip, archive);
  assert.equal((await library.inspectLocal(zip)).entries.length, 2);
  await writeSkill(path.join(tmp, 'local', 'tool'), 'tool');
  assert.equal((await library.inspectLocal(path.join(tmp, 'local'))).entries[0].name, 'tool');
  const input = select(result);
  await assert.rejects(library.previewImport({ ...input, tag: '' }, []), /valid preset/);
  const preview = await library.previewImport(input, []);
  const state = await library.applyImport(input, [], preview.stamp);
  assert.equal(state.skills.length, 2);
  assert.equal(state.skills[0].origin.folder, 'skills/tool');
  assert.equal(state.skills[0].key, 'github:owner/example/tool');
  assert.deepEqual(state.deployed, {});
  await assert.rejects(library.previewImport(input, []), /expired/);
  await assert.rejects(library.previewImport(select(subset), []), /already in the library/);
  for (const url of ['https://github.com.evil.example/a/b', 'https://token@github.com/a/b', 'a/b/tree/main/../c', 'file:///x', 'a/b/unknown']) {
    assert.throws(() => parseRepository(url));
  }
});

test('metadata suggestions use a read-only manager database and an explicit Git remote', async (t) => {
  const { home, context } = await workspace(t);
  const { DatabaseSync } = require('node:sqlite');
  await fs.mkdir(path.join(home, '.skills-manager'), { recursive: true });
  const db = new DatabaseSync(path.join(home, '.skills-manager', 'skills-manager.db'));
  db.exec('CREATE TABLE skills (name, central_path, source_ref_resolved, source_ref, source_subpath, source_branch)');
  db.prepare('INSERT INTO skills VALUES (?, ?, ?, ?, ?, ?)').run('test', path.join(home, 'central'), 'https://github.com/team/project.git', null, 'skills/test', 'beta');
  db.close();
  const records = await sourceRecords(context);
  assert.deepEqual(records.hints('test'), [{ repo: 'team/project', folder: 'skills/test', ref: 'beta' }]);
  const dir = path.join(home, 'checkout');
  await fs.mkdir(path.join(dir, '.git'), { recursive: true });
  await fs.writeFile(path.join(dir, '.git/config'), '[remote "origin"]\n  url = git@github.com:org/repo.git\n[branch "main"]\n');
  assert.deepEqual(await records.match(dir, 'test'), { repo: 'org/repo', folder: '' });
});

test('a linked skill with a long Markdown body can be adopted, linked to its source and toggled intact', async (t) => {
  const name = 'long-guide';
  const content = text(name) + '\n' + 'Detailed example.\n'.repeat(26000) + 'Last line.\n';
  const archive = zipFiles({ 'SKILL.md': content });
  const { library, home, place, trashed } = await workspace(t, { request: async () => new Response(archive) });
  const original = path.join(home, 'other-manager', name);
  await fs.mkdir(original, { recursive: true });
  await fs.writeFile(path.join(original, 'SKILL.md'), content);
  await fs.mkdir(place('codex'), { recursive: true });
  await fs.symlink(original, place('codex', name), linkType);
  const clients = ['codex'];
  const scan = await library.scanLocal(clients);
  assert.deepEqual(scan.entries.map((item) => item.name), [name]);
  assert.deepEqual(scan.issues, []);
  assert.equal(scan.entries[0].placements[0].link, true);
  const choice = select(scan, true);
  const impact = await library.previewImport(choice, clients);
  const adopted = await library.applyImport(choice, clients, impact.stamp);
  const { id } = adopted.skills[0];
  const target = path.join(library.directory, name);
  assert.equal(await fs.realpath(place('codex', name)), await fs.realpath(target));
  assert.equal(await fs.readFile(path.join(target, 'SKILL.md'), 'utf8'), content);

  const repo = await library.inspectRepository('example/long-guide');
  const preview = await library.previewSource(id, repo.token, repo.entries[0].id);
  assert.deepEqual(preview.changes, []);
  const linked = await library.attachSource(id, preview.token);
  assert.equal(linked.skills[0].id, id);
  assert.equal(linked.skills[0].key, 'github:example/long-guide/long-guide');
  assert.deepEqual(linked.skills[0].tags, ['design']);
  await library.applyPreset('codex', 'design', false);
  await assert.rejects(fs.lstat(place('codex', name)), { code: 'ENOENT' });
  await library.applyPreset('codex', 'design', true);
  assert.equal(await fs.readFile(place('codex', name, 'SKILL.md'), 'utf8'), content);
  assert.equal(await fs.readFile(path.join(original, 'SKILL.md'), 'utf8'), content);
  assert.equal(trashed.length, 0);
});

test('a malformed local installation reports its own issue even if a different agent has a valid copy', async (t) => {
  const { focusImport } = await import('../src/renderer/importSelection.mts');
  const { library, place } = await workspace(t);
  const file = await writeSkill(place('codex', 'guide'), 'guide');
  await fs.writeFile(file, '---\nname: guide\ndescription: ' + 'x'.repeat(129 * 1024) + '\n---\nGuide');
  const other = await writeSkill(place('gemini', 'guide'), 'guide');
  const scan = await library.scanLocal(['codex', 'gemini']);
  const blocked = focusImport(scan, file, process.platform === 'win32');
  assert.equal(blocked.entries.length, 0);
  assert.equal(blocked.issues.length, 1);
  assert.equal(blocked.issues[0].kind, 'invalid');
  assert.match(blocked.issues[0].reason, /128 KiB/);
  assert.equal(focusImport(scan, place('codex', 'guide'), false).issues[0].id, blocked.issues[0].id);
  const ok = focusImport(scan, other.toUpperCase().replaceAll('/', '\\'), true);
  assert.equal(ok.initial.name, 'guide');
  assert.equal(ok.issues.length, 0);
});
