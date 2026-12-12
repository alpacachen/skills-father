const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { execFileSync } = require('node:child_process');
const { createLibrary } = require('../src/main/services/library.cjs');
const { syncLibrary } = require('../src/main/services/library-sync.cjs');
const { legacyArchive } = require('./helpers/legacy.cjs');
const { gitServer } = require('./helpers/git.cjs');
const { writeSkill } = require('./helpers/workspace.cjs');
const { readCatalog, groupSkills } = require('../src/main/services/catalog.cjs');

const source = { provider: 'skills-sh', repo: 'sample/tools', skill: 'example-tool' };

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-git-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = await gitServer(dir);
  function device(name) {
    const home = path.join(dir, name);
    const library = createLibrary(path.join(home, 'library'), {
      context: { home, env: {}, platform: process.platform },
      trashItem: (file) => fs.rename(file, path.join(home, 'trashed')),
      fetchSkill: async ({ skill }, destination) => {
        await fs.writeFile(path.join(destination, 'SKILL.md'), '---\nname: ' + skill + '\n---\nOriginal');
        return { name: skill, description: 'Example' };
      },
    });
    return {
      library, home, root: library.directory,
      sync: (options = {}) => syncLibrary({ library, installedAgents: async () => ['codex'],
        login: 'sample', repository: 'skills-father-backup', branch: 'main', token: 'private-token',
        request: server.request, beforePush: async () => {}, ...options }),
    };
  }
  return { ...server, first: device('one'), second: device('two') };
}

test('a real Git worktree preserves arbitrary files and syncs additions, preset links, edits and deletions', async (t) => {
  const { git, seed, first, second } = await setup(t);
  await seed({ 'README.md': 'Unrelated remote file' });
  const { skills: [skill] } = await first.library.install(source, 'review');
  await first.library.applyPreset('codex', 'review', true);
  const bytes = Buffer.from([0, 1, 2, 255]);
  await fs.writeFile(path.join(first.root, '.gitignore'), '*.dat');
  await fs.writeFile(path.join(first.root, 'unlisted.dat'), bytes);
  await fs.writeFile(path.join(first.root, skill.name, 'run'), 'test', { mode: 0o755 });
  const { commit } = await first.sync();
  assert.equal(git('rev-parse', 'HEAD').toString().trim(), commit);
  assert.deepEqual(git('show', 'HEAD:unlisted.dat'), bytes);
  assert.equal(git('show', 'HEAD:README.md').toString(), 'Unrelated remote file');
  assert.doesNotMatch(git('show', 'HEAD:.skills-father.yml').toString(), /Original|private-token|localSource|links:|\/Users\//);
  assert.doesNotMatch(await fs.readFile(path.join(first.root, '.git/config'), 'utf8'), /private-token/);
  assert.equal((await first.sync()).commit, commit);
  assert.equal((await second.sync()).commit, commit);
  const link = path.join(second.home, '.codex', 'skills', skill.name);
  assert.equal(await fs.realpath(link), await fs.realpath(path.join(second.root, skill.name)));
  if (process.platform !== 'win32') assert((await fs.stat(path.join(link, 'run'))).mode & 0o100);
  await fs.writeFile(path.join(link, 'SKILL.md'), 'Updated');
  await fs.unlink(path.join(second.root, 'unlisted.dat'));
  await fs.writeFile(path.join(first.root, '.notes'), 'Independent');
  await second.sync();
  await first.sync();
  assert.equal(await fs.readFile(path.join(first.root, skill.name, 'SKILL.md'), 'utf8'), 'Updated');
  await assert.rejects(fs.stat(path.join(first.root, 'unlisted.dat')), { code: 'ENOENT' });
  assert.equal(git('show', 'HEAD:.notes').toString(), 'Independent');
  await first.library.removeSkill(skill.id);
  await first.sync();
  await second.sync();
  await assert.rejects(fs.lstat(link), { code: 'ENOENT' });
  assert.deepEqual((await second.library.list()).skills, []);
  for (const { root } of [first, second]) {
    assert.equal(execFileSync('git', ['-C', root, 'status', '--porcelain']).length, 0);
  }
});

test('both copies survive a concurrent edit and a retry after the user resolves it', async (t) => {
  const { first, second, git, seed } = await setup(t);
  await seed({ 'notes': 'Original' });
  await first.sync();
  await second.sync();
  await fs.writeFile(path.join(first.root, 'notes'), 'One');
  await fs.writeFile(path.join(second.root, 'notes'), 'Two');
  await first.sync();
  await assert.rejects(second.sync(), /Both devices changed this file/);
  assert.equal(git('show', 'HEAD:notes').toString(), 'One');
  assert.equal(await fs.readFile(path.join(second.root, 'notes'), 'utf8'), 'Two');
  await fs.writeFile(path.join(second.root, 'notes'), 'One');
  await second.sync();
});

test('legacy migration preserves the parent commit and restores binary skill data on a new device', async (t) => {
  const { git, first, second, seed } = await setup(t);
  await first.library.install(source, 'review');
  await first.library.applyPreset('codex', 'review', true);
  const bytes = Buffer.from([0, 33, 245]);
  await fs.writeFile(path.join(first.root, source.skill, 'data.bin'), bytes);
  const archive = await legacyArchive(first.library);
  await seed({ 'skills-father.snapshot.json.gz': archive, 'README.md': 'Keep' });
  const parent = git('rev-parse', 'HEAD').toString().trim();
  await second.sync();
  assert.equal(git('rev-parse', 'HEAD^').toString().trim(), parent);
  assert.deepEqual(git('show', 'HEAD^:skills-father.snapshot.json.gz'), archive);
  assert.doesNotMatch(git('ls-tree', '--name-only', 'HEAD').toString(), /snapshot|\.gz/);
  assert.deepEqual(git('show', 'HEAD:example-tool/data.bin'), bytes);
  assert.deepEqual(await fs.readFile(path.join(second.home, '.codex/skills/example-tool/data.bin')), bytes);
});

test('a failed push retains the commit, then merges an independent remote edit without rewriting history', async (t) => {
  const { first, second, git, seed } = await setup(t);
  await seed({ 'notes': 'Original' });
  await first.sync();
  await second.sync();
  await fs.writeFile(path.join(first.root, 'local'), 'One');
  await assert.rejects(first.sync({ beforePush: async () => { throw new Error('Network interrupted'); } }), /interrupted/);
  const saved = execFileSync('git', ['-C', first.root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  await fs.writeFile(path.join(second.root, 'remote'), 'Two');
  const { commit } = await second.sync();
  await first.sync();
  assert.deepEqual(git('show', '--no-patch', '--format=%P', 'HEAD').toString().trim().split(' '), [saved, commit]);
  assert.equal(git('show', 'HEAD:local').toString(), 'One');
  assert.equal(git('show', 'HEAD:remote').toString(), 'Two');
});

test('removing a folder by hand retires its preset links on both devices', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ 'guide.md': 'Keep' });
  await first.library.install(source, 'development');
  await first.library.applyPreset('codex', 'development', true);
  await first.sync();
  await second.sync();
  await fs.rm(path.join(first.root, source.skill), { recursive: true });
  await first.sync();
  await second.sync();
  for (const device of [first, second]) {
    assert.deepEqual((await device.library.list()).skills, []);
    await assert.rejects(fs.lstat(path.join(device.home, '.codex', 'skills', source.skill)), { code: 'ENOENT' });
    assert.equal(await fs.readFile(path.join(device.root, 'guide.md'), 'utf8'), 'Keep');
  }
});

test('sync refuses to follow a link outside the worktree or overwrite manually staged files', async (t) => {
  const { first, git, seed } = await setup(t);
  await seed({ notes: 'Original' });
  const { commit } = await first.sync();
  const outside = path.join(first.home, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'private'), 'Local');
  const link = path.join(first.root, 'linked');
  await fs.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(first.sync(), /outside the skills folder/);
  await fs.unlink(link);
  await fs.writeFile(path.join(first.root, 'notes'), 'Staged');
  execFileSync('git', ['-C', first.root, 'add', 'notes']);
  await fs.writeFile(path.join(first.root, 'notes'), 'Unstaged');
  await assert.rejects(first.sync(), /unstage/);
  assert.equal(git('rev-parse', 'HEAD').toString().trim(), commit);
  assert.equal(execFileSync('git', ['-C', first.root, 'show', ':notes']).toString(), 'Staged');
});

test('an enabled empty preset restored on a new device follows its first local install immediately', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ guide: 'Keep' });
  const { skills: [skill] } = await first.library.install(source, 'review');
  await first.library.applyPreset('codex', 'review', true);
  await first.library.removeSkill(skill.id);
  await first.sync();
  await second.sync();
  assert.deepEqual((await second.library.list()).presets.codex.review, []);
  const { skills: [installed] } = await second.library.install(source, 'review');
  assert.deepEqual((await second.library.appliedSkills('codex')).map(({ id }) => id), [installed.id]);
  assert.equal(await fs.realpath(path.join(second.home, '.codex/skills', installed.name)),
    await fs.realpath(path.join(second.root, installed.name)));
});

test('a remote reinstall can reuse the same owned link under a new library id', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ guide: 'Keep' });
  const { skills: [original] } = await first.library.install(source, 'review');
  await first.library.applyPreset('codex', 'review', true);
  await first.sync();
  await second.sync();
  await first.library.removeSkill(original.id);
  const { skills: [replacement] } = await first.library.install(source, 'review');
  await first.sync();
  await second.sync();
  assert.notEqual(replacement.id, original.id);
  assert.deepEqual((await second.library.appliedSkills('codex')).map(({ id }) => id), [replacement.id]);
  await second.library.applyPreset('codex', 'review', false);
  await assert.rejects(fs.lstat(path.join(second.home, '.codex/skills', replacement.name)), { code: 'ENOENT' });
});

test('a second device edits synced presets without local installs or copying unmanaged OpenCode skills', async (t) => {
  const { first, second, seed, git } = await setup(t);
  await seed({ guide: 'Keep' });
  const all = { installedAgents: async () => ['opencode', 'codex', 'minimax'] };
  const partial = { installedAgents: async () => ['opencode'] };
  const local = (device, name) => writeSkill(path.join(device.home, '.config/opencode/skills', name), name);
  await local(first, 'only-on-a');
  await local(second, 'only-on-b');
  const { skills: [active] } = await first.library.install(source, 'review');
  const { skills: [, other] } = await first.library.install({ ...source, skill: 'another-tool' }, 'design');
  for (const agent of await all.installedAgents()) await first.library.applyPreset(agent, 'review', true);
  await first.sync(all);
  const incoming = await second.sync(partial);
  assert.deepEqual(incoming.skipped, []);
  const state = await second.library.list();
  assert.deepEqual(state.configuredAgents.map(({ id }) => id).sort(), ['codex', 'minimax', 'opencode']);
  assert.deepEqual(state.deployed, { opencode: [active.id] });
  const rows = await second.library.usage([{ id: 'opencode' }]);
  assert.deepEqual(rows.filter((row) => row.action === 'unavailable').map((row) => row.agent).sort(), ['codex', 'minimax']);
  assert(!rows.some((row) => row.action === 'pending'));
  const context = { home: second.home, env: {}, platform: process.platform };
  const catalog = await groupSkills(await readCatalog({ id: 'opencode' }, context), await second.library.appliedSkills('opencode'));
  assert.deepEqual(catalog.skills.map(({ name }) => name), ['only-on-b']);
  assert.deepEqual(catalog.presetSkills.map(({ id }) => id), [active.id]);
  const toggle = async (agent, tag, enabled) => {
    const change = { kind: 'preset', agent, tag, enabled };
    const detected = await partial.installedAgents();
    const preview = await second.library.previewChange(change, detected);
    assert(!preview.changes.some(({ action }) => ['add', 'remove', 'blocked'].includes(action)));
    return second.library.commitChange(change, detected, preview.stamp);
  };
  await toggle('codex', 'design', true);
  await toggle('codex', 'review', false);
  const updated = await toggle('minimax', 'review', false);
  assert.deepEqual(updated.presets.codex, { design: [other.id] });
  assert(!updated.configuredAgents.some(({ id }) => id === 'minimax'));
  const outgoing = await second.sync(partial);
  assert.deepEqual(outgoing.skipped, []);
  for (const dir of ['.codex', '.minimax']) await assert.rejects(fs.stat(path.join(second.home, dir)), { code: 'ENOENT' });
  assert.doesNotMatch(git('ls-tree', '-r', '--name-only', 'HEAD').toString(), /only-on-/);
  assert.doesNotMatch(git('show', 'HEAD:.skills-father.yml').toString(), /only-on-|configuredAgents|suspended/);
  await first.sync(all);
  assert.deepEqual((await first.library.appliedSkills('codex')).map(({ id }) => id), [other.id]);
  assert.deepEqual(await first.library.appliedSkills('minimax'), []);
  const detected = await second.sync(all);
  assert.equal(detected.commit, outgoing.commit);
  assert.equal(detected.changed, true);
  assert.deepEqual((await second.library.appliedSkills('codex')).map(({ id }) => id), [other.id]);
  await assert.rejects(fs.stat(path.join(second.home, '.minimax')), { code: 'ENOENT' });
});

test('a previously installed agent resumes only on detection, including when no new commit arrives', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ guide: 'Keep' });
  await first.library.install(source, 'review');
  await first.library.applyPreset('codex', 'review', true);
  await first.sync();
  await second.sync();
  const dir = path.join(second.home, '.codex');
  await fs.rm(dir, { recursive: true });
  const absent = { installedAgents: async () => [] };
  await second.sync(absent);
  await first.library.install({ ...source, skill: 'added-later' }, 'review');
  await first.sync();
  const waiting = await second.sync(absent);
  assert.deepEqual(waiting.skipped, []);
  await assert.rejects(fs.stat(dir), { code: 'ENOENT' });
  const resumed = await second.sync();
  assert.equal(resumed.commit, waiting.commit);
  assert.equal(resumed.changed, true);
  assert.equal((await second.library.appliedSkills('codex')).length, 2);
  assert.equal((await second.sync()).changed, false);
});

test('retrying a pending deployment notifies the renderer even if the Git tree is unchanged', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ guide: 'Keep' });
  await first.library.install(source, 'review');
  await first.library.applyPreset('codex', 'review', true);
  await first.sync();
  const link = path.join(second.home, '.codex', 'skills', source.skill);
  await fs.mkdir(link, { recursive: true });
  const pending = await second.sync();
  assert.deepEqual(pending.skipped, ['codex']);
  await fs.rmdir(link);
  const retried = await second.sync();
  assert.equal(retried.commit, pending.commit);
  assert.deepEqual(retried.skipped, []);
  assert.equal((await second.library.appliedSkills('codex')).length, 1);
  assert.equal(retried.changed, true);
  assert.equal((await second.sync()).changed, false);
});

test('valid edits to local portable metadata are applied and synced without a manual Git commit', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ guide: 'Keep' });
  await first.sync();
  const file = path.join(first.root, '.skills-father.yml');
  const metadata = await fs.readFile(file, 'utf8');
  await fs.writeFile(file, metadata.replace('Development', 'Engineering'));
  await first.sync();
  await second.sync();
  for (const { library } of [first, second]) assert.equal((await library.list()).tags[0].name, 'Engineering');
});

test('a new metadata entry with no manifest cannot create a phantom install on either device', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ guide: 'Keep' });
  await first.library.install(source, 'review');
  await fs.rm(path.join(first.root, source.skill), { recursive: true });
  await assert.rejects(first.sync(), /missing files/);
  await second.sync();
  assert.deepEqual((await second.library.list()).skills, []);
});

test('reinstalling never takes over a user replacement at a previously owned link', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ guide: 'Keep' });
  const { skills: [original] } = await first.library.install(source, 'review');
  await first.library.applyPreset('codex', 'review', true);
  await first.sync();
  await second.sync();
  const link = path.join(second.home, '.codex/skills', source.skill);
  await fs.unlink(link);
  await fs.mkdir(link);
  await fs.writeFile(path.join(link, 'SKILL.md'), 'Local edits');
  await first.library.removeSkill(original.id);
  await first.library.install(source, 'review');
  await first.sync();
  await assert.rejects(second.sync(), /already exists/);
  assert.equal((await second.library.list()).skills[0].id, original.id);
  assert.equal(await fs.readFile(path.join(link, 'SKILL.md'), 'utf8'), 'Local edits');
});

test('a failed push still publishes the committed local restore once', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ guide: 'Keep' });
  await first.sync();
  await second.sync();
  await first.library.install(source, 'review');
  await first.sync();
  await fs.writeFile(path.join(second.root, 'notes.txt'), 'Unpublished edits');
  let restored = 0;
  const onRestore = () => { restored++; };
  await assert.rejects(second.sync({ onRestore, beforePush: async () => { throw new Error('Offline'); } }), /Offline/);
  assert.equal((await second.library.list()).skills[0].name, source.skill);
  assert.equal(restored, 1);
  await second.sync({ onRestore });
  assert.equal(restored, 1);
});

test('a rejected preset merge leaves no new empty folders or partial files', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ guide: 'Keep' });
  await first.library.install(source, 'review');
  await first.library.applyPreset('codex', 'review', true);
  await first.sync();
  await second.sync();
  const extra = { ...source, skill: 'extra' };
  await first.library.install(extra, 'review');
  await fs.mkdir(path.join(first.root, 'extra', 'assets'));
  await fs.writeFile(path.join(first.root, 'extra/assets/notes'), 'Remote');
  await first.sync();
  const conflict = path.join(second.home, '.codex/skills/extra');
  await fs.mkdir(conflict);
  await assert.rejects(second.sync(), /already exists/);
  await assert.rejects(fs.lstat(path.join(second.root, 'extra')), { code: 'ENOENT' });
  assert((await fs.stat(conflict)).isDirectory());
  await fs.rmdir(conflict);
  await second.sync();
  assert.equal(await fs.readFile(path.join(conflict, 'assets/notes'), 'utf8'), 'Remote');
});

test('ordinary files can become directories and back on another device', async (t) => {
  const { first, second, seed } = await setup(t);
  await seed({ notes: 'Original' });
  await first.sync();
  await second.sync();
  await fs.unlink(path.join(first.root, 'notes'));
  await fs.mkdir(path.join(first.root, 'notes'));
  await fs.writeFile(path.join(first.root, 'notes/today'), 'New');
  await first.sync();
  await second.sync();
  assert.equal(await fs.readFile(path.join(second.root, 'notes/today'), 'utf8'), 'New');
  await fs.rm(path.join(first.root, 'notes'), { recursive: true });
  await fs.writeFile(path.join(first.root, 'notes'), 'Back');
  await first.sync();
  await second.sync();
  assert.equal(await fs.readFile(path.join(second.root, 'notes'), 'utf8'), 'Back');
});
