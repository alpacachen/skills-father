const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { groupSkills } = require('../src/main/services/catalog.cjs');
const { legacyArchive, importLegacy } = require('./helpers/legacy.cjs');
const { createLibrary } = require('../src/main/services/library.cjs');
const { localSkillTrashTarget } = require('../src/main/services/inventory.cjs');

const source = (skill) => ({ provider: 'skills-sh', repo: 'test/example', skill });

async function fixture(t, trashItem) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-library-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'library');
  const home = path.join(tmp, 'home');
  const context = { home, env: {}, platform: process.platform };
  const library = createLibrary(root, {
    context, trashItem,
    fetchSkill: async ({ skill }, dir) => {
      await fs.writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${skill}\ndescription: Test fixture\n---\n`);
      return { name: skill, description: 'Test fixture' };
    },
  });
  const importLocal = async (agent, file, tag, installedAgents) => library.importLocal(agent, file, tag,
    await localSkillTrashTarget(agent, file, root, context), installedAgents);
  return { root, home, library, importLocal };
}

test('installation requires one label and preset links share a single folder across agents', async (t) => {
  const { root, home, library } = await fixture(t);
  await assert.rejects(library.install(source('check-review'), ''), /valid preset/);
  await assert.rejects(library.install(source('check-review'), ['development', 'review']), /valid preset/);
  const state = await library.install(source('check-review'), 'development');
  assert.equal(state.skills[0].sourceUrl, 'https://github.com/test/example');
  const preview = await library.readSkill(state.skills[0].id);
  assert.deepEqual(preview.files, ['SKILL.md']);
  const document = await preview.read(preview.entry);
  assert.match(document.text, /^---\nname: check-review\ndescription: Test fixture\n---/);
  await assert.rejects(library.readSkill('missing'), /This skill could not be found/);
  const canonical = path.join(root, 'skills', 'check-review');
  const codexDir = path.join(home, '.codex', 'skills');
  const codexLink = path.join(codexDir, 'check-review');
  const openCodeLink = path.join(home, '.config', 'opencode', 'skills', 'check-review');
  await assert.rejects(fs.stat(codexLink), { code: 'ENOENT' });
  await library.applyPreset('codex', 'development', true);
  const moved = await library.editSkillTag(state.skills[0].id, 'review');
  assert.deepEqual(moved.presets.codex.development, []);
  await assert.rejects(fs.lstat(codexLink), { code: 'ENOENT' });
  await library.applyPreset('codex', 'review', true);
  await library.applyPreset('opencode', 'review', true);
  assert.equal(await fs.realpath(codexLink), await fs.realpath(canonical));
  assert.equal(await fs.realpath(openCodeLink), await fs.realpath(canonical));

  await library.install(source('new-review'), 'review');
  const newLink = path.join(codexDir, 'new-review');
  assert((await fs.lstat(path.join(path.dirname(openCodeLink), 'new-review'))).isSymbolicLink());
  assert((await fs.lstat(newLink)).isSymbolicLink());
  await library.applyPreset('codex', 'development', false);
  assert((await fs.lstat(codexLink)).isSymbolicLink());
  await library.applyPreset('codex', 'review', false);
  await assert.rejects(fs.lstat(codexLink), { code: 'ENOENT' });
  await assert.rejects(fs.lstat(newLink), { code: 'ENOENT' });
  assert((await fs.lstat(openCodeLink)).isSymbolicLink());
  assert((await fs.stat(path.join(canonical, 'SKILL.md'))).isFile());
});

test('adoption replaces an enabled original with a link to the library and tracks preset changes', async (t) => {
  const trashed = [];
  const { home, library, importLocal } = await fixture(t, async (file) => {
    trashed.push(await fs.readFile(path.join(file, 'SKILL.md'), 'utf8'));
    await fs.rm(file, { recursive: true });
  });
  const original = path.join(home, '.codex', 'skills', 'manual-tool');
  const file = path.join(original, 'SKILL.md');
  const manifest = '---\nname: manual-tool\ndescription: Original\n---\nBody';
  await fs.mkdir(path.join(original, '.git'), { recursive: true });
  await fs.writeFile(file, manifest);
  await fs.writeFile(path.join(original, 'script.txt'), 'bundled file');
  await fs.writeFile(path.join(original, '.git', 'config'), 'VCS metadata');
  const { skills: [marker] } = await library.install(source('market-marker'), 'development');
  await library.applyPreset('codex', 'development', true);
  await library.applyPreset('opencode', 'development', true);
  await assert.rejects(importLocal('codex', file, ''), /valid preset/);

  const state = await importLocal('codex', file, 'development', ['codex', 'opencode']);
  const skill = state.skills.find(({ name }) => name === 'manual-tool');
  const canonical = await library.skillLocation(skill.id);
  const link = path.join(home, '.config', 'opencode', 'skills', 'manual-tool');
  assert.deepEqual(trashed, [manifest]);
  assert.deepEqual(skill.tags, ['development']);
  assert.equal(skill.localSource, undefined);
  assert.deepEqual(state.presets.codex.development, [marker.id, skill.id]);
  assert.deepEqual(state.deployed.codex, [marker.id, skill.id]);
  assert.equal(await fs.realpath(original), await fs.realpath(canonical));
  assert.equal(await fs.realpath(link), await fs.realpath(canonical));
  assert.deepEqual((await fs.readdir(canonical)).sort(), ['SKILL.md', 'script.txt']);

  const runtime = { source: 'agent', skills: [{ name: skill.name, description: 'Agent description', path: file }] };
  const grouped = await groupSkills(runtime, await library.appliedSkills('codex'));
  assert.equal(grouped.skills.length, 0);
  assert.equal(grouped.presetSkills.find(({ id }) => id === skill.id).original, undefined);
  await library.applyPreset('codex', 'development', false);
  await assert.rejects(fs.lstat(original), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(link, 'SKILL.md'), 'utf8'), manifest);
  await library.applyPreset('codex', 'development', true);
  assert.equal(await fs.realpath(original), await fs.realpath(canonical));
});

test('adopting a linked skill only replaces the Agent’s link, and waits for an inactive preset', async (t) => {
  const { home, library, importLocal } = await fixture(t);
  const managedElsewhere = path.join(home, 'other-manager', 'flat-tool');
  const folder = path.join(home, '.dsh', 'skills');
  const original = path.join(folder, 'old-folder');
  const manifest = '---\nname: flat-tool\ndescription: Linked\n---\nBody';
  await fs.mkdir(managedElsewhere, { recursive: true });
  await fs.writeFile(path.join(managedElsewhere, 'SKILL.md'), manifest);
  await fs.mkdir(folder, { recursive: true });
  await fs.symlink(managedElsewhere, original, process.platform === 'win32' ? 'junction' : 'dir');
  const state = await importLocal('dsh', path.join(original, 'SKILL.md'), 'development');
  const [skill] = state.skills;
  assert.equal(state.presets.dsh, undefined);
  assert.deepEqual(await fs.readdir(folder), []);
  assert.equal(await fs.readFile(path.join(managedElsewhere, 'SKILL.md'), 'utf8'), manifest);
  await library.applyPreset('dsh', 'development', true);
  assert.equal(await fs.realpath(path.join(folder, 'flat-tool')), await fs.realpath(await library.skillLocation(skill.id)));
});

test('flat adoption moves only the selected Markdown and refuses shared installations', async (t) => {
  const { home, library, importLocal } = await fixture(t, (file) => fs.rm(file, { recursive: true }));
  const folder = path.join(home, '.dsh', 'skills');
  const file = path.join(folder, 'original.md');
  const manifest = '---\nname: flat-tool\ndescription: Flat\n---\nBody';
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(file, manifest);
  await fs.writeFile(path.join(folder, 'unrelated.txt'), 'not part of the skill');
  const shared = path.join(home, '.agents', 'skills', 'flat-tool');
  await fs.mkdir(shared, { recursive: true });
  await fs.writeFile(path.join(shared, 'SKILL.md'), manifest);
  await assert.rejects(importLocal('dsh', path.join(shared, 'SKILL.md'), 'development'), /folder shared by multiple agents/);
  const state = await importLocal('dsh', file, 'development');
  const preview = await library.readSkill(state.skills[0].id);
  assert.deepEqual(preview.files, ['SKILL.md']);
  assert.equal((await preview.read('SKILL.md')).text, manifest);
  assert.equal(await fs.readFile(path.join(shared, 'SKILL.md'), 'utf8'), manifest);
  assert.deepEqual(await fs.readdir(folder), ['unrelated.txt']);
});

test('previously imported skills keep their library ID and do not silently overwrite diverging copies', async (t) => {
  const { home, root, library, importLocal } = await fixture(t, (file) => fs.rm(file, { recursive: true }));
  const { skills: [skill] } = await library.install(source('old-import'), 'development');
  const original = path.join(home, '.codex', 'skills', 'old-import');
  await fs.mkdir(original, { recursive: true });
  const file = path.join(original, 'SKILL.md');
  const manifest = '---\nname: old-import\ndescription: Test fixture\n---\n';
  await fs.writeFile(file, manifest);
  const index = path.join(root, 'library.json');
  const legacy = JSON.parse(await fs.readFile(index, 'utf8'));
  legacy.skills[0].key = 'local:legacy';
  legacy.skills[0].localSource = { file, allowFlat: false };
  await fs.writeFile(index, JSON.stringify(legacy));
  await library.applyPreset('codex', 'development', true);
  const applied = await library.appliedSkills('codex');
  const runtime = { source: 'agent', skills: [{ name: skill.name, description: 'Agent description', path: file }] };
  assert.equal((await groupSkills(runtime, applied)).presetSkills[0].original, true);

  await fs.appendFile(file, 'local edits');
  await assert.rejects(importLocal('codex', file, 'development'), /library copy differ/);
  assert.match(await fs.readFile(file, 'utf8'), /local edits/);
  await fs.writeFile(file, manifest);
  const adopted = await importLocal('codex', file, 'development');
  assert.deepEqual(adopted.skills.map(({ id }) => id), [skill.id]);
  assert.equal(adopted.skills[0].localSource, undefined);
  assert.deepEqual(adopted.deployed.codex, [skill.id]);
  assert((await fs.lstat(original)).isSymbolicLink());
});

test('an interrupted adoption restores the original if the new library entry was never committed', async (t) => {
  const { home, root, library } = await fixture(t);
  const id = randomUUID();
  const token = randomUUID();
  const name = 'interrupted';
  const folder = path.join(home, '.codex', 'skills');
  const original = path.join(folder, name);
  const hidden = path.join(folder, `.skills-father-${token}`, name);
  const canonical = path.join(root, 'skills', id, name);
  await fs.mkdir(hidden, { recursive: true });
  await fs.writeFile(path.join(hidden, 'SKILL.md'), 'original');
  await fs.mkdir(canonical, { recursive: true });
  await fs.writeFile(path.join(canonical, 'SKILL.md'), 'copied');
  await fs.symlink(canonical, original, process.platform === 'win32' ? 'junction' : 'dir');
  await fs.writeFile(path.join(root, '.pending-skill-adoption.json'), JSON.stringify({
    id, token, name, original, isNew: true, isLink: false, operations: [{ file: original, target: canonical, create: true }],
  }));
  assert.deepEqual((await library.list()).skills, []);
  assert.deepEqual(await fs.readdir(folder), [name]);
  assert.equal(await fs.readFile(path.join(original, 'SKILL.md'), 'utf8'), 'original');
  await assert.rejects(fs.lstat(canonical), { code: 'ENOENT' });
});

test('tags can be created, renamed and deleted while installed Skills keep a tag', async (t) => {
  const { home, library } = await fixture(t);
  assert((await library.list()).tags.length > 0);
  const added = await library.editTag(null, 'Acceptance');
  const tag = added.tags.find(({ name }) => name === 'Acceptance');
  assert(tag);
  assert((await library.editTag(tag.id, 'Release acceptance')).tags.some(({ name }) => name === 'Release acceptance'));
  const state = await library.install(source('launch-review'), tag.id);
  await assert.rejects(library.removeTag(tag.id), /Move them to another preset/);
  await assert.rejects(library.editSkillTag(state.skills[0].id, [tag.id, 'review']), /valid preset/);

  const foreign = path.join(home, '.codex', 'skills', 'launch-review');
  await fs.mkdir(foreign, { recursive: true });
  await assert.rejects(library.applyPreset('codex', tag.id, true), /A file already exists/);
  assert((await fs.lstat(foreign)).isDirectory());
  assert.equal((await library.list()).presets.codex, undefined);
  await library.editSkillTag(state.skills[0].id, 'review');
  assert(!(await library.removeTag(tag.id)).tags.some(({ id }) => id === tag.id));
  assert.deepEqual((await library.list()).skills[0].tags, ['review']);
});

test('Agent catalogs combine verified preset deployments with distinct local Skills', async (t) => {
  const { root, home, library } = await fixture(t);
  const { skills: [{ id, name }] } = await library.install(source('review-tool'), 'development');
  await library.applyPreset('codex', 'development', true);
  await library.editSkillTag(id, 'review');
  await library.install(source('review-extra'), 'review');
  await library.applyPreset('codex', 'review', true);
  const index = path.join(root, 'library.json');
  const legacy = JSON.parse(await fs.readFile(index, 'utf8'));
  legacy.presets.codex.development = [id];
  await fs.writeFile(index, JSON.stringify(legacy));

  const alias = path.join(home, 'library-alias');
  await fs.symlink(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const aliasedLibrary = createLibrary(alias, { context: { home, env: {}, platform: process.platform } });
  const applied = await aliasedLibrary.appliedSkills('codex');
  const first = applied.find((skill) => skill.id === id);
  assert.deepEqual(first.presets.map((tag) => tag.id), ['development', 'review']);
  assert.equal(first.sourceUrl, 'https://github.com/test/example');
  assert.deepEqual(await library.appliedSkills('opencode'), []);
  const localFile = path.join(home, '.agents', 'skills', name, 'SKILL.md');
  await fs.mkdir(path.dirname(localFile), { recursive: true });
  await fs.writeFile(localFile, '# Separate local skill');
  const local = { name, path: localFile };
  const catalog = await groupSkills({ source: 'agent', skills: [
    { name, path: first.canonicalPath, manual: true },
    { name, path: path.dirname(first.path) },
    local,
  ] }, applied);
  assert.deepEqual(catalog.skills, [local]);
  assert.deepEqual(catalog.presetSkills.map((skill) => skill.name), ['review-tool', 'review-extra']);
  assert.equal(catalog.presetSkills[0].manual, true);

  const link = path.dirname(first.path);
  await fs.unlink(link);
  await fs.mkdir(link);
  await fs.writeFile(first.path, '# Replaced with a local skill');
  const replacement = { name, path: first.path };
  const updated = await groupSkills({ source: 'files', skills: [local, replacement] }, await library.appliedSkills('codex'));
  assert.deepEqual(updated.skills, [local, replacement]);
  assert.deepEqual(updated.presetSkills.map((skill) => skill.name), ['review-extra']);
});

test('removing a library skill trashes only its files and withdraws it from deployed and pending presets', async (t) => {
  const removed = [];
  const { library, home, root } = await fixture(t, async (file) => {
    const destination = path.join(path.dirname(root), 'trashed-skill');
    await fs.rename(file, destination);
    removed.push(destination);
  });
  const installed = await library.install(source('old-skill'), 'development');
  const [{ id }] = installed.skills;
  const keep = (await library.install(source('keep-skill'), 'development')).skills[1];
  await library.applyPreset('codex', 'development', true);
  await library.applyPreset('opencode', 'development', true);
  const codex = path.join(home, '.codex', 'skills');
  const opencode = path.join(home, '.config', 'opencode', 'skills');
  const foreign = path.join(opencode, 'old-skill');
  await fs.unlink(foreign);
  await fs.mkdir(foreign);
  await fs.writeFile(path.join(foreign, 'SKILL.md'), 'Keep this unmanaged skill');
  const index = path.join(root, 'library.json');
  const current = JSON.parse(await fs.readFile(index, 'utf8'));
  current.presets.minimax = { development: [id] };
  await fs.writeFile(index, JSON.stringify(current));

  const saved = await library.removeSkill(id);
  assert.deepEqual(saved.skills.map((skill) => skill.id), [keep.id]);
  assert.deepEqual(saved.presets, {
    codex: { development: [keep.id] }, opencode: { development: [keep.id] }, minimax: { development: [] },
  });
  assert.deepEqual(saved.deployed, { codex: [keep.id], opencode: [keep.id] });
  await assert.rejects(fs.lstat(path.join(codex, 'old-skill')), { code: 'ENOENT' });
  await assert.rejects(fs.lstat(path.join(root, 'skills', 'old-skill')), { code: 'ENOENT' });
  assert((await fs.lstat(path.join(codex, 'keep-skill'))).isSymbolicLink());
  assert.equal(await fs.readFile(path.join(foreign, 'SKILL.md'), 'utf8'), 'Keep this unmanaged skill');
  assert.equal(removed.length, 1);
  assert.match(await fs.readFile(path.join(removed[0], 'SKILL.md'), 'utf8'), /name: old-skill/);
  await assert.rejects(library.readSkill(id), /This skill could not be found/);
  await assert.rejects(library.install(source('old-skill'), 'development'), /A file already exists/);
  assert.deepEqual((await library.list()).skills.map((skill) => skill.id), [keep.id]);
});

test('a failed system trash rolls back the library index and managed links', async (t) => {
  const { library, home, root } = await fixture(t, async () => { throw new Error('Trash unavailable'); });
  const installed = await library.install(source('preserve-skill'), 'development');
  const [{ id }] = installed.skills;
  const before = await library.applyPreset('codex', 'development', true);
  await assert.rejects(library.removeSkill(id), /system trash/);
  assert.deepEqual(await library.list(), before);
  assert.equal(await fs.realpath(path.join(home, '.codex', 'skills', 'preserve-skill')), await fs.realpath(await library.skillLocation(id)));
  await assert.rejects(fs.stat(path.join(root, '.pending-skill-removal.json')), { code: 'ENOENT' });
});

test('recovers an interrupted library removal on either side of the index write', async (t) => {
  const { home, root, library } = await fixture(t, (file) => fs.rename(file, path.join(home, 'trashed')));
  const { skills: [{ id, name }] } = await library.install(source('interrupted-removal'), 'development');
  const before = await library.applyPreset('codex', 'development', true);
  const file = path.join(home, '.codex', 'skills', name);
  const journal = path.join(root, '.pending-skill-removal.json');
  const removal = { id, name, named: true, agents: ['codex'] };

  await fs.writeFile(journal, JSON.stringify(removal));
  await fs.unlink(file);
  assert.deepEqual(await library.list(), before);
  assert((await fs.lstat(file)).isSymbolicLink());

  const index = path.join(root, 'library.json');
  const state = JSON.parse(await fs.readFile(index, 'utf8'));
  await fs.writeFile(journal, JSON.stringify(removal));
  await fs.unlink(file);
  await fs.writeFile(index, JSON.stringify({ ...state, skills: [], presets: { codex: { development: [] } }, links: { codex: {} } }));
  assert.deepEqual((await library.list()).skills, []);
  assert.match(await fs.readFile(path.join(home, 'trashed', 'SKILL.md'), 'utf8'), /name: interrupted-removal/);
  await assert.rejects(fs.stat(journal), { code: 'ENOENT' });
});

test('adding to an applied preset preserves other agents and rolls back on a local collision', async (t) => {
  const { home, library } = await fixture(t);
  await library.install(source('initial-tool'), 'development');
  await library.applyPreset('codex', 'development', true);
  await library.applyPreset('opencode', 'development', true);

  const codex = path.join(home, '.codex', 'skills', 'new-tool');
  const opencode = path.join(home, '.config', 'opencode', 'skills', 'new-tool');
  await fs.mkdir(opencode);
  await fs.writeFile(path.join(opencode, 'SKILL.md'), 'Keep local content');
  const before = await library.list();
  await assert.rejects(library.install(source('new-tool'), 'development'), /A file already exists/);
  assert.deepEqual(await library.list(), before);
  await assert.rejects(fs.lstat(codex), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(opencode, 'SKILL.md'), 'utf8'), 'Keep local content');
});

test('an enabled preset survives losing its last member and a restart, while a disabled one stays off', async (t) => {
  const { home, root, library } = await fixture(t);
  const { skills: [first] } = await library.install(source('first-tool'), 'review');
  const { skills } = await library.install(source('next-tool'), 'development');
  const next = skills.find(({ name }) => name === 'next-tool');
  const codex = path.join(home, '.codex', 'skills');
  const opencode = path.join(home, '.config', 'opencode', 'skills');
  await library.applyPreset('codex', 'review', true);
  await library.applyPreset('opencode', 'review', true);
  await library.applyPreset('opencode', 'development', true);
  await library.editSkillTag(first.id, 'development');
  assert.deepEqual(await fs.readdir(codex), []);
  assert.deepEqual((await fs.readdir(opencode)).sort(), ['first-tool', 'next-tool']);
  await library.applyPreset('opencode', 'review', false);

  const restarted = createLibrary(root, { context: { home, env: {}, platform: process.platform } });
  await restarted.editSkillTag(next.id, 'review');
  assert.deepEqual(await fs.readdir(codex), ['next-tool']);
  assert.deepEqual(await fs.readdir(opencode), ['first-tool']);
  assert.equal(await fs.realpath(path.join(codex, next.name)), await fs.realpath(path.join(root, 'skills', next.name)));
  assert.deepEqual((await restarted.appliedSkills('codex')).map(({ id }) => id), [next.id]);
  assert.deepEqual((await restarted.appliedSkills('opencode')).map(({ id }) => id), [first.id]);
});

test('queued changes to a shared preset preserve invocation order and leave no stale links', async (t) => {
  const { home, library } = await fixture(t, (file) => fs.rm(file, { recursive: true }));
  const { skills: [first] } = await library.install(source('initial-tool'), 'review');
  await library.applyPreset('codex', 'review', true);
  await library.applyPreset('opencode', 'review', true);
  await Promise.all([
    library.install(source('replacement'), 'review'),
    library.applyPreset('codex', 'review', false),
    library.removeSkill(first.id),
    library.applyPreset('codex', 'review', true),
    library.applyPreset('opencode', 'review', false),
  ]);
  const state = await library.list();
  assert.deepEqual(state.skills.map(({ name }) => name), ['replacement']);
  assert.deepEqual(state.presets.codex.review, [state.skills[0].id]);
  assert.equal(state.presets.opencode?.review, undefined);
  assert.deepEqual(await fs.readdir(path.join(home, '.codex', 'skills')), ['replacement']);
  assert.deepEqual(await fs.readdir(path.join(home, '.config', 'opencode', 'skills')), []);
});

test('MiniMax and DeepSeek Harness deploy, sync and restore independent presets', async (t) => {
  const { home, root, library } = await fixture(t);
  const receiver = await fixture(t);
  await library.install(source('shared-workflow'), 'development');
  await library.applyPreset('minimax', 'development', true);
  await library.applyPreset('dsh', 'development', true);
  await library.install(source('followup-workflow'), 'development');

  const canonical = path.join(root, 'skills', 'shared-workflow');
  const miniMax = path.join(home, '.minimax', 'skills', 'shared-workflow');
  const deepSeek = path.join(home, '.dsh', 'skills', 'shared-workflow');
  assert.equal(await fs.realpath(miniMax), await fs.realpath(canonical));
  assert.equal(await fs.realpath(deepSeek), await fs.realpath(canonical));
  assert.deepEqual((await library.appliedSkills('dsh')).map(({ name }) => name), ['shared-workflow', 'followup-workflow']);

  const { count, skipped } = await importLegacy(t, receiver.library, await legacyArchive(library), ['dsh', 'minimax']);
  assert.deepEqual({ count, skipped }, { count: 2, skipped: [] });
  assert.equal((await receiver.library.appliedSkills('minimax')).length, 2);
  await library.applyPreset('dsh', 'development', false);
  await assert.rejects(fs.lstat(deepSeek), { code: 'ENOENT' });
  assert.equal(await fs.realpath(miniMax), await fs.realpath(canonical));
});

test('presets cannot deploy into a shared directory, including through a local alias', async (t) => {
  const { home, library } = await fixture(t);
  await library.install(source('reviewer'), 'review');
  assert.equal(library.supportsAgent('warp'), false);
  await assert.rejects(library.applyPreset('warp', 'review', true), /doesn’t support presets/);
  const shared = path.join(home, '.agents', 'skills');
  const dshHome = path.join(home, '.dsh');
  await fs.mkdir(shared, { recursive: true });
  await fs.mkdir(dshHome, { recursive: true });
  await fs.symlink(shared, path.join(dshHome, 'skills'), 'junction');
  await assert.rejects(library.applyPreset('dsh', 'review', true), /shared directory/);
  assert.deepEqual(await fs.readdir(shared), []);
});

test('restoring a backup keeps tags, binary files and presets while protecting existing Agent files', async (t) => {
  const origin = await fixture(t);
  const receiver = await fixture(t);
  const labeled = await origin.library.editTag(null, 'Release acceptance');
  const label = labeled.tags.find(({ name }) => name === 'Release acceptance');
  const installed = await origin.library.install(source('release-review'), label.id);
  const [{ id, name }] = installed.skills;
  const skill = path.join(origin.root, 'skills', name);
  await fs.mkdir(path.join(skill, 'assets'));
  const asset = Buffer.from([0, 9, 120, 255]);
  await fs.writeFile(path.join(skill, 'assets', 'fixture.bin'), asset);
  await origin.library.applyPreset('codex', label.id, true);
  await origin.library.applyPreset('opencode', label.id, true);

  const conflict = path.join(receiver.home, '.config', 'opencode', 'skills', name);
  await fs.mkdir(conflict, { recursive: true });
  await fs.writeFile(path.join(conflict, 'SKILL.md'), 'Keep me');
  const bytes = await legacyArchive(origin.library);
  const { count, skipped } = await importLegacy(t, receiver.library, bytes, ['codex', 'opencode']);
  assert.equal(count, 1);
  assert.deepEqual(skipped, ['opencode']);
  const restored = await receiver.library.list();
  assert.deepEqual(restored.tags, installed.tags);
  assert.deepEqual(restored.skills, installed.skills);
  assert.deepEqual(restored.presets, { codex: { [label.id]: [id] }, opencode: { [label.id]: [id] } });
  assert.deepEqual(restored.deployed, { codex: [id] });
  const canonical = path.join(receiver.root, 'skills', name);
  const symlink = path.join(receiver.home, '.codex', 'skills', name);
  assert.equal(await fs.realpath(symlink), await fs.realpath(canonical));
  assert.deepEqual(await fs.readFile(path.join(canonical, 'assets', 'fixture.bin')), asset);
  assert.equal(await fs.readFile(path.join(conflict, 'SKILL.md'), 'utf8'), 'Keep me');

});

test('invalid snapshots leave the current library intact', async (t) => {
  const { library, root } = await fixture(t);
  await library.editTag(null, 'Keep');
  const before = await library.list();
  const { gzipSync, gunzipSync } = require('node:zlib');
  const snapshot = JSON.parse(gunzipSync(await legacyArchive(library)));
  snapshot.files.push({ skill: 'nonexistent', path: '../escape', data: '', executable: false });
  await assert.rejects(importLegacy(t, library, gzipSync(JSON.stringify(snapshot)), []), /backup is corrupted/);
  assert.deepEqual(await library.list(), before);
  assert.deepEqual(await fs.readdir(path.join(root, 'skills')), ['.git']);
});

test('older libraries and backups keep the first skill label and preserve applied presets', async (t) => {
  const origin = await fixture(t);
  const receiver = await fixture(t);
  const state = await origin.library.install(source('legacy-tool'), 'review');
  const [{ id, name }] = state.skills;
  await origin.library.applyPreset('codex', 'review', true);
  const index = path.join(origin.root, 'library.json');
  const legacy = JSON.parse(await fs.readFile(index, 'utf8'));
  legacy.skills[0].tags = ['development', 'review'];
  await fs.writeFile(index, JSON.stringify(legacy));
  const listed = await origin.library.list();
  assert.deepEqual(listed.skills[0].tags, ['development']);
  assert.deepEqual(listed.presets.codex.review, [id]);
  assert.deepEqual(listed.deployed.codex, [id]);

  await importLegacy(t, receiver.library, await legacyArchive(origin.library), ['codex']);
  const restored = await receiver.library.list();
  assert.deepEqual(restored.skills[0].tags, ['development']);
  assert.deepEqual(restored.presets.codex.review, [id]);
  const link = path.join(receiver.home, '.codex', 'skills', name);
  assert.equal(await fs.realpath(link), await fs.realpath(path.join(receiver.root, 'skills', name)));
});

test('migration flattens UUID folders, keeps user files, and only retargets owned links', async (t) => {
  const { library, root, home } = await fixture(t);
  const { skills: [{ id, name }] } = await library.install(source('named-tool'), 'review');
  await library.applyPreset('codex', 'review', true);
  await library.applyPreset('opencode', 'review', true);
  const book = JSON.parse(await fs.readFile(path.join(root, 'library.json'), 'utf8'));
  const owned = book.links.codex[id];
  const replaced = book.links.opencode[id];
  const dir = path.join(root, 'skills');
  const target = path.join(dir, name);
  const old = path.join(dir, id, name);
  await fs.mkdir(path.dirname(old));
  await fs.rename(target, old);
  await fs.unlink(owned);
  await fs.symlink(old, owned, process.platform === 'win32' ? 'junction' : 'dir');
  await fs.unlink(replaced);
  await fs.writeFile(replaced, 'mine');
  await fs.writeFile(target, 'collision');
  const upgraded = createLibrary(root, { context: { home, env: {}, platform: process.platform } });
  await assert.rejects(upgraded.list(), /Cannot move/);
  assert.equal(await fs.readFile(target, 'utf8'), 'collision');
  assert.equal(await fs.realpath(owned), await fs.realpath(old));
  await fs.unlink(target);
  assert.equal(await upgraded.skillLocation(id), target);
  assert.deepEqual(await fs.readdir(dir), [name]);
  assert.equal(await fs.realpath(owned), await fs.realpath(target));
  assert.equal(await fs.readFile(replaced, 'utf8'), 'mine');
  await upgraded.applyPreset('codex', 'review', false);
  await assert.rejects(fs.lstat(owned), { code: 'ENOENT' });
});

test('deployment requires the actual manifest and cannot leave a partially applied preset', async (t) => {
  const { library, home } = await fixture(t);
  await library.install(source('ready'), 'design');
  await library.install(source('incomplete'), 'design');
  await fs.unlink(path.join(library.directory, 'incomplete', 'SKILL.md'));
  await assert.rejects(library.applyPreset('codex', 'design', true), /missing files/);
  assert.equal((await library.list()).presets.codex, undefined);
  await assert.rejects(fs.lstat(path.join(home, '.codex/skills/ready')), { code: 'ENOENT' });
});

test('a MiniMax profile switch never reports the old profile as deployed in the new one', async (t) => {
  const { library, home, root } = await fixture(t);
  await library.install(source('review-tool'), 'review');
  await library.applyPreset('minimax', 'review', true);
  const alternate = createLibrary(root, { context: { home, platform: process.platform, env: { MINIMAX_PROFILE: 'work' } } });
  assert.deepEqual(await alternate.appliedSkills('minimax'), []);
  assert.deepEqual((await alternate.list()).deployed.minimax, []);
  const old = path.join(home, '.minimax/skills/review-tool');
  const next = path.join(home, '.minimax-work/skills/review-tool');
  await fs.mkdir(next, { recursive: true });
  await assert.rejects(alternate.applyPreset('minimax', 'review', true), /already exists/);
  assert((await fs.lstat(old)).isSymbolicLink());
  await fs.rmdir(next);
  await alternate.applyPreset('minimax', 'review', true);
  assert.equal(await fs.realpath(next), await fs.realpath(path.join(library.directory, 'review-tool')));
  await assert.rejects(fs.lstat(old), { code: 'ENOENT' });
  assert.equal((await alternate.appliedSkills('minimax')).length, 1);
});

test('an inherited preset link cannot be deleted through a different agent catalog', async (t) => {
  const { home, root, library } = await fixture(t);
  const context = { home, env: {}, platform: process.platform };
  await library.install(source('lint'), 'review');
  await library.applyPreset('codex', 'review', true);
  const file = path.join(home, '.codex/skills/lint/SKILL.md');
  await assert.rejects(localSkillTrashTarget('cursor', file, root, context), /agent’s skill folders/);
  assert.equal((await library.appliedSkills('codex')).length, 1);
  await library.applyPreset('codex', 'review', false);
  await assert.rejects(fs.lstat(path.dirname(file)), { code: 'ENOENT' });
});

test('two agent roots that resolve to one folder cannot accept independent deployments', async (t) => {
  const { home, library } = await fixture(t);
  await library.install(source('lint'), 'review');
  const shared = path.join(home, '.codex', 'skills');
  await fs.mkdir(shared, { recursive: true });
  await fs.mkdir(path.join(home, '.dsh'));
  await fs.symlink(shared, path.join(home, '.dsh/skills'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const id of ['dsh', 'codex']) {
    await assert.rejects(library.applyPreset(id, 'review', true), /shared directory/);
  }
  assert.deepEqual(await fs.readdir(shared), []);
});
