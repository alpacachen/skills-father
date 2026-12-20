const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { createLibrary } = require('../src/main/services/library.cjs');
const { portableState } = require('../src/main/services/library-metadata.cjs');
const { shared, catalog, ref } = require('./helpers/sharing.cjs');
const { writeSkill } = require('./helpers/workspace.cjs');

const missing = (file) => assert.rejects(fs.lstat(file), { code: 'ENOENT' });

async function active(t, options = {}) {
  const fixture = await shared(t, options);
  fixture.gh.set('alice');
  const initial = await fixture.subscribe();
  const group = initial.subscriptions[0].groups[0];
  await fixture.library.applyPreset('codex', group.id, true);
  const folder = await fixture.library.skillLocation(initial.skills[0].id);
  const drop = () => fixture.gh.set('alice', catalog('alice', []));
  return { ...fixture, group, folder, drop, original: initial.skills[0] };
}

test('S28 Given two curators reference one installation When each drops it Then the remaining subscription inherits the same copy until the last removal', async (t) => {
  const { gh, folder, original, library, subscribe, backup, downloads, trashed, place, drop } = await active(t);
  gh.set('bob');
  const second = (await subscribe('bob')).subscriptions.find((sub) => sub.owner === 'bob').groups[0];
  await library.applyPreset('codex', second.id, true);
  const inode = (await fs.lstat(place('codex', 'one'))).ino;
  drop();
  const plan = await backup.previewSubscription('alice');
  assert.deepEqual(plan.removed, ['one']);
  assert.deepEqual(plan.uninstall, []);
  const state = await backup.confirmSubscription(plan.token);
  assert.deepEqual(state.skills[0].tags, [second.id]);
  assert.equal(state.skills[0].id, original.id);
  assert.equal((await fs.lstat(place('codex', 'one'))).ino, inode);
  assert.equal(trashed.length, 0);
  gh.set('bob', catalog('bob', []));
  assert.deepEqual((await subscribe('bob')).skills, []);
  assert.equal(trashed.length, 1);
  assert.equal(downloads.length, 1);
  await missing(folder);
  await missing(place('codex', 'one'));
});

test('S29 Given inactive personal and external references When unsubscribing Then preview and remove only the exclusive installation', async (t) => {
  const { gh, library, backup, install, subscribe, trashed } = await shared(t);
  const own = (await install('personal', 'design')).skills[0];
  gh.set('alice', catalog('alice', [ref('personal'), ref('shared'), ref('exclusive')]));
  gh.set('bob', catalog('bob', [ref('shared')]));
  await subscribe();
  const before = await subscribe('bob');
  const plan = await backup.previewSubscription('alice', true);
  assert.deepEqual(plan.removed.sort(), ['exclusive', 'personal', 'shared']);
  assert.deepEqual(plan.uninstall, ['exclusive']);
  assert.deepEqual(await library.list(), before);
  assert.equal(trashed.length, 0);
  const result = await backup.confirmSubscription(plan.token);
  assert.deepEqual(result.tags, before.tags);
  assert.deepEqual(result.skills.map((s) => s.name), ['personal', 'shared']);
  assert.deepEqual(result.skills[0], own);
  assert.deepEqual(result.skills[1].tags, [result.subscriptions[0].groups[0].id]);
  assert.equal(trashed.length, 1);
  assert.doesNotThrow(() => portableState(result));
});

test('S30 Given edits after preview When removing an exclusive skill Then require a fresh review and trash the exact edited directory', async (t) => {
  const { folder, backup, trashed, place, drop } = await active(t);
  drop();
  const old = await backup.previewSubscription('alice');
  await fs.writeFile(path.join(folder, 'draft.txt'), 'My private draft');
  await assert.rejects(backup.confirmSubscription(old.token), /review|changed/i);
  assert.equal(trashed.length, 0);
  assert.equal(await fs.readFile(place('codex', 'one', 'draft.txt'), 'utf8'), 'My private draft');
  const current = await backup.previewSubscription('alice');
  assert.deepEqual(current.modified, ['one']);
  assert(!JSON.stringify(current).includes('My private draft'));
  const result = await backup.confirmSubscription(current.token);
  assert.equal(result.skills.length, 0);
  assert.equal(await fs.readFile(path.join(trashed[0], 'draft.txt'), 'utf8'), 'My private draft');
  await missing(folder);
});

test('S31 Given a replacement with staged deletions When writing the index fails Then restore the original files, links and metadata', async (t) => {
  const { library, root, folder, gh, subscribe, place, trashed } = await active(t);
  const before = await library.list();
  const inode = (await fs.stat(folder)).ino;
  gh.set('alice', catalog('alice', [ref('two')]));
  const rename = fs.rename;
  let afterMoves = false;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (to === path.join(root, 'library.json')) {
      await missing(folder);
      await missing(place('codex', 'one'));
      assert((await fs.stat(place('codex', 'two'))).isDirectory());
      afterMoves = true;
      throw new Error('Index unavailable');
    }
    return rename(from, to);
  });
  await assert.rejects(subscribe(), /Index unavailable/);
  assert(afterMoves);
  assert.deepEqual(await library.list(), before);
  assert.equal((await fs.stat(place('codex', 'one'))).ino, inode);
  await missing(place('codex', 'two'));
  await missing(path.join(library.directory, 'two'));
  await missing(path.join(root, '.pending-transfer.json'));
  assert(!(await fs.readdir(root)).some((name) => name.startsWith('.transfer-')));
  assert.equal(trashed.length, 0);
});

test('S32 Given an unavailable system trash When restarting after commit Then retry outside the private worktree without touching a replacement', async (t) => {
  const { root, tmp, library, context, folder, subscribe, drop } = await active(t, {
    library: { trashItem: async () => { throw new Error('Unavailable'); } },
  });
  drop();
  assert.deepEqual((await subscribe()).skills, []);
  await missing(folder);
  assert.deepEqual(await fs.readdir(library.directory), []);
  await writeSkill(folder, 'one', 'Replacement');
  const restored = createLibrary(root, { context, trashItem: (file) => fs.rename(file, path.join(tmp, 'trash')) });
  assert.deepEqual((await restored.list()).skills, []);
  assert.match(await fs.readFile(path.join(tmp, 'trash', 'SKILL.md'), 'utf8'), /Release 1/);
  assert.match(await fs.readFile(path.join(folder, 'SKILL.md'), 'utf8'), /Replacement/);
  await missing(path.join(root, '.pending-transfer.json'));
});

test('Given open update previews When cache cleanup fails after removal Then report success and invalidate all preview tokens', async (t) => {
  const { root, library, original, subscribe, drop, folder, place } = await active(t, { library: {
    makeLookup: () => async () => ({
      status: 'available', current: '1', latest: '2', source: { skill: 'one', version: '2' }, origin: { version: '2' },
    }),
  } });
  await library.checkUpdates();
  const first = await library.previewUpdate(original.id);
  const second = await library.previewUpdate(original.id);
  const cache = path.join(root, '.skill-update-preview');
  const remove = fs.rm;
  t.mock.method(fs, 'rm', async (file, options) => {
    if (file === path.join(cache, first.token)) throw Object.assign(new Error('Busy'), { code: 'EBUSY' });
    return remove(file, options);
  });
  drop();
  const next = await subscribe();
  assert.deepEqual(next.skills, []);
  await missing(folder);
  await missing(place('codex', 'one'));
  await missing(path.join(cache, second.token));
  for (const preview of [first, second]) {
    await assert.rejects(library.readUpdateDiff(preview.token, 'SKILL.md'), /preview again/i);
  }
});

test('S33 Given two private restores When the first device accepts a removal Then sync removes the file, links and update offers from both devices', async (t) => {
  const first = await active(t);
  await first.sync();
  const second = await shared(t, { gh: first.gh, remote: first.remote });
  await second.sync();
  assert((await fs.stat(second.place('codex', 'one'))).isDirectory());
  first.drop();
  await first.subscribe();
  await first.sync();
  const paths = first.remote.git('ls-tree', '-r', '--name-only', 'HEAD').toString().trim().split('\n');
  assert.deepEqual(paths, ['.skills-father.yml']);
  await second.sync();
  for (const device of [first, second]) {
    const state = await device.library.list();
    assert.deepEqual(state.skills, []);
    assert.deepEqual(state.presets.codex[first.group.id], []);
    assert.deepEqual(await device.library.checkUpdates(), []);
    assert.equal((await device.backup.checkSubscriptions())[0].status, 'current');
    await missing(device.place('codex', 'one'));
    await missing(path.join(device.library.directory, 'one'));
  }
});

test('S34 Given an agent link was replaced by a local folder When its subscription drops the skill Then only the library directory is retired', async (t) => {
  const { folder, place, drop, subscribe, trashed } = await active(t);
  await fs.unlink(place('codex', 'one'));
  const file = await writeSkill(place('codex', 'one'), 'one', 'Unmanaged');
  drop();
  const state = await subscribe();
  assert.deepEqual(state.skills, []);
  assert.deepEqual(state.deployed.codex, []);
  await missing(folder);
  assert.match(await fs.readFile(file, 'utf8'), /Unmanaged/);
  assert.equal(trashed.length, 1);
});

test('S35 Given a pending download When a retiring skill changes mid-transfer Then preserve the edit and abort the whole batch', async (t) => {
  const { library, folder, subscribe, gh, place, trashed } = await active(t, { library: {
    fetchSkill: async ({ skill }, dir) => {
      await writeSkill(dir, skill);
      if (skill === 'two') await fs.appendFile(path.join(folder, 'SKILL.md'), 'Later edit');
      return { name: skill };
    },
  } });
  const before = await library.list();
  gh.set('alice', catalog('alice', [ref('two')]));
  await assert.rejects(subscribe(), /changed|review/i);
  assert.deepEqual(await library.list(), before);
  assert.equal(trashed.length, 0);
  assert.match(await fs.readFile(place('codex', 'one', 'SKILL.md'), 'utf8'), /Later edit/);
  await missing(path.join(library.directory, 'two'));
  await missing(place('codex', 'two'));
});

test('S36 Given a replaced library directory When previewing a removal Then reject links and unrelated directories without moving either', async (t) => {
  const { folder, backup, tmp, drop, trashed } = await active(t);
  const external = path.join(tmp, 'other');
  await fs.rename(folder, external);
  await fs.symlink(external, folder, process.platform === 'win32' ? 'junction' : 'dir');
  drop();
  await assert.rejects(backup.previewSubscription('alice'), /link|changed|folder|directory/i);
  await fs.unlink(folder);
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder, 'unrelated.txt'), 'Do not move');
  await assert.rejects(backup.previewSubscription('alice'), /changed|folder|directory/i);
  await fs.writeFile(path.join(folder, 'SKILL.md'), 'Unrelated document');
  await assert.rejects(backup.previewSubscription('alice'), /changed|folder|directory/i);
  await writeSkill(folder, 'another-skill');
  await assert.rejects(backup.previewSubscription('alice'), /changed|folder|directory/i);
  assert.equal(await fs.readFile(path.join(folder, 'unrelated.txt'), 'utf8'), 'Do not move');
  assert((await fs.stat(path.join(external, 'SKILL.md'))).isFile());
  assert.equal(trashed.length, 0);
});

test('S37 Given a previewed deletion When the subscriber saves a personal reference before approval Then reject stale cleanup and keep the skill on fresh approval', async (t) => {
  const { original, library, drop, backup, folder, trashed, place } = await active(t);
  drop();
  const draft = await backup.previewSubscription('alice');
  assert.deepEqual(draft.uninstall, ['one']);
  await library.editSkillTag(original.id, 'design');
  await assert.rejects(backup.confirmSubscription(draft.token), /changed|review/i);
  const fresh = await backup.previewSubscription('alice');
  assert.deepEqual(fresh.uninstall, []);
  assert.deepEqual(fresh.removed, ['one']);
  const state = await backup.confirmSubscription(fresh.token);
  assert.deepEqual(state.skills[0].tags, ['design']);
  assert.equal(trashed.length, 0);
  assert((await fs.stat(folder)).isDirectory());
  await missing(place('codex', 'one'));
});

test('S38 Given a previously deployed agent is unavailable When the final subscription reference is removed Then retire its link without recreating absent folders', async (t) => {
  const { folder, place, group, library, subscribe, drop } = await active(t, { installedAgents: async () => [] });
  await library.applyPreset('opencode', group.id, true);
  await fs.rm(place('opencode'), { recursive: true });
  drop();
  const next = await subscribe();
  assert.deepEqual(next.skills, []);
  assert.deepEqual(next.deployed.codex, []);
  assert.deepEqual(next.deployed.opencode, []);
  await missing(place('codex', 'one'));
  await missing(place('opencode'));
  await missing(folder);
});

const twoAgents = async () => ['codex', 'opencode'];

test('A01 Given two agents use only the same subscription When an author removes a skill Then keep both links until approval and retire both together', async (t) => {
  const { group, folder, drop, library, place, backup, trashed } = await active(t, { installedAgents: twoAgents });
  await library.applyPreset('opencode', group.id, true);
  drop();
  const draft = await backup.previewSubscription('alice');
  assert.deepEqual(draft.uninstall, ['one']);
  for (const agent of await twoAgents()) {
    assert.equal(await fs.realpath(place(agent, 'one')), await fs.realpath(folder));
    assert(draft.impact.changes.some((change) => change.agent === agent && change.action === 'remove'));
  }
  const result = await backup.confirmSubscription(draft.token);
  assert.equal(result.skills.length, 0);
  assert.equal(trashed.length, 1);
  await missing(folder);
  for (const agent of await twoAgents()) {
    await missing(place(agent, 'one'));
    assert.deepEqual(await library.appliedSkills(agent), []);
  }
});

test('A02 Given only OpenCode also uses a personal preset When both agents lose the subscription reference Then keep OpenCode and the original source', async (t) => {
  const { group, original, folder, drop, library, place, backup, trashed, downloads } = await active(t, {
    installedAgents: twoAgents,
    library: { makeLookup: () => async (skill) => {
      assert.equal(skill.key, 'github:owner/example/one');
      return { status: 'available', current: '1', latest: '2' };
    } },
  });
  await library.applyPreset('opencode', group.id, true);
  await library.editSkillTag(original.id, 'design');
  await library.applyPreset('opencode', 'design', true);
  drop();
  const draft = await backup.previewSubscription('alice');
  assert.deepEqual(draft.removed, ['one']);
  assert.deepEqual(draft.uninstall, []);
  const result = await backup.confirmSubscription(draft.token);
  await missing(place('codex', 'one'));
  assert.equal(await fs.realpath(place('opencode', 'one')), await fs.realpath(folder));
  assert.deepEqual(result.skills[0].tags, ['design']);
  assert.equal(result.skills[0].id, original.id);
  assert.equal((await library.checkUpdates())[0].status, 'available');
  assert.equal(downloads.length, 1);
  assert.equal(trashed.length, 0);
});
