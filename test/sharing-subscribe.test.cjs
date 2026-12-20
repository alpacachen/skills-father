const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { shared, catalog, ref, account } = require('./helpers/sharing.cjs');
const { writeSkill } = require('./helpers/workspace.cjs');
const { portableState } = require('../src/main/services/library-metadata.cjs');

async function subscriber(t, options) {
  const fixture = await shared(t, options);
  const repo = fixture.gh.set('alice');
  const state = await fixture.subscribe();
  const group = state.subscriptions[0].groups[0];
  return { ...fixture, group, repo, skill: state.skills[0] };
}
const missing = (file) => assert.rejects(fs.lstat(file), { code: 'ENOENT' });

test('S01 Given no GitHub sign-in When subscribing Then reject before network access', async (t) => {
  const { backup, gh } = await shared(t, { login: false });
  await assert.rejects(backup.previewSubscription('alice'), /GitHub/);
  assert.deepEqual(gh.requests, []);
});

test('S02 Given a name, profile or public repository When previewing Then show groups and sources without installing', async (t) => {
  const { backup, library, gh, downloads } = await shared(t);
  gh.set('alice');
  const before = await library.list();
  for (const input of ['alice', '@Alice', 'https://github.com/alice', 'https://github.com/alice/skills-father-public/']) {
    const draft = await backup.previewSubscription(input);
    assert.equal(draft.owner, 'alice');
    assert.equal(draft.presets[0].name, 'Curated');
    assert.equal(draft.presets[0].skills[0].source, 'github:owner/example/one');
    assert.deepEqual(draft.added, ['one']);
    assert.deepEqual(draft.removed, []);
    assert.deepEqual(draft.impact.changes, []);
    assert(!JSON.stringify(draft).includes(account.accessToken));
  }
  assert.deepEqual(downloads, []);
  assert.deepEqual(gh.writes, []);
  assert.deepEqual(await library.list(), before);
});

test('S03 Given unsafe URLs, the current owner, a private, renamed or replaced repository When subscribing Then reject the target', async (t) => {
  const { backup, gh, subscribe } = await shared(t);
  for (const url of ['sample', 'https://other.test/alice', 'https://alice:pw@github.com/alice', 'http://github.com/alice',
    'https://github.com/alice/other', 'https://github.com/alice?token=test', 'https://github.com/alice/../bob',
    'https://github.com.evil.test/alice', '../alice', 'alice/other', 'alice\nother', null]) {
    await assert.rejects(backup.previewSubscription(url), /GitHub|owner|own|repository/i);
  }
  assert.deepEqual(gh.requests, []);
  const repo = gh.set('alice');
  repo.info.private = true;
  await assert.rejects(backup.previewSubscription('alice'), /public/i);
  repo.info.private = false;
  repo.info.owner.login = 'bob';
  await assert.rejects(backup.previewSubscription('alice'), /owner|repository/i);
  repo.info.owner.login = 'alice';
  await subscribe();
  repo.info.id++;
  await assert.rejects(backup.previewSubscription('alice'), /identity|changed/i);
  assert.deepEqual(gh.writes, []);
});

test('S04 Given malformed or malicious public catalogs When reading Then fail closed without downloads or content in diagnostics', async (t) => {
  const { backup, gh, downloads } = await shared(t);
  const base = catalog('alice');
  const invalid = [
    'broken: [private-text', 'a: &ref private-text\nb: *ref', 'x'.repeat(1024 * 1024 + 1),
    { ...base, version: 9 }, { ...base, owner: 'bob' }, { ...base, presets: [...base.presets, ...base.presets] },
    { ...base, presets: [{ ...base.presets[0], id: '__proto__' }] },
    catalog('alice', [ref('one'), ref('one')]), catalog('alice', [ref('../../bad')]),
    catalog('alice', [{ ...ref('one'), folder: '../outside' }]), catalog('alice', [{ ...ref('one'), ref: 'refs/../secret' }]),
    catalog('alice', [{ name: 'one', source: 'https://user:password@example.test/fetch' }]),
    catalog('alice', [{ name: 'one', source: 'local:private-text' }]),
    catalog('alice', [{ name: 'one', source: 'well-known:localhost/one' }]),
    catalog('alice', [{ name: 'one', source: 'bundled', folder: '../elsewhere' }]),
  ];
  for (const data of invalid) {
    gh.set('alice', data);
    await assert.rejects(backup.previewSubscription('alice'), (error) => {
      assert.doesNotMatch(error.message, /private-text|password|test-private-token/);
      return /catalog|format|manifest|invalid|size/i.test(error.message);
    });
  }
  assert.deepEqual(downloads, []);
});

test('S05 Given a reviewed catalog When subscribing Then install once with the original source and no implicit activation', async (t) => {
  const { group, library, skill, downloads, place, subscribe } = await subscriber(t);
  assert.deepEqual(group.members, [skill.id]);
  assert.equal(skill.key, 'github:owner/example/one');
  assert.deepEqual(skill.tags, [group.id]);
  assert.equal(skill.description, 'Example');
  assert.equal(downloads[0].repo, 'owner/example');
  await missing(place('codex', 'one'));
  await subscribe();
  assert.equal(downloads.length, 1);
  assert.equal((await library.list()).subscriptions.length, 1);
});

test('S06 Given a subscription preset When toggling it Then use managed links and show its curator on the agent', async (t) => {
  const { group, library, place, skill } = await subscriber(t);
  await library.applyPreset('codex', group.id, true);
  const link = place('codex', 'one');
  assert.equal(await fs.realpath(link), await fs.realpath(await library.skillLocation(skill.id)));
  const rows = await library.appliedSkills('codex');
  assert.equal(rows[0].presets[0].id, group.id);
  assert.match(rows[0].presets[0].name, /alice/);
  await library.applyPreset('codex', group.id, false);
  await missing(link);
  assert((await fs.stat(await library.skillLocation(skill.id))).isDirectory());
});

test('S07 Given a personal skill and two curators When moving the personal assignment and unsubscribing Then retain one shared link until the last reference', async (t) => {
  const { gh, library, place, subscribe, downloads, install } = await shared(t);
  gh.set('alice');
  gh.set('bob');
  const { skills: [skill] } = await install('one', 'design');
  await library.applyPreset('codex', 'design', true);
  const inode = (await fs.lstat(place('codex', 'one'))).ino;
  await subscribe();
  const state = await subscribe('bob');
  assert.equal(state.skills.length, 1);
  assert.equal(downloads.length, 1);
  assert.deepEqual(state.skills[0].tags, ['design']);
  for (const item of state.subscriptions) await library.applyPreset('codex', item.groups[0].id, true);
  assert.equal((await library.appliedSkills('codex'))[0].presets.length, 3);
  await library.editSkillTag(skill.id, 'writing');
  await subscribe('bob', true);
  assert.equal((await fs.lstat(place('codex', 'one'))).ino, inode);
  await subscribe('alice', true);
  await missing(place('codex', 'one'));
  assert.deepEqual((await library.list()).skills[0].tags, ['writing']);
});

test('S08 Given a changed curator catalog When checking for updates Then return a pending diff without installing or deploying it', async (t) => {
  const { backup, group, library, gh, downloads, place } = await subscriber(t);
  await library.applyPreset('codex', group.id, true);
  const before = await library.list();
  assert.equal((await backup.checkSubscriptions())[0].status, 'current');
  gh.set('alice', catalog('alice', [ref('two')], 'New selection'));
  assert.equal((await backup.checkSubscriptions())[0].status, 'changed');
  const draft = await backup.previewSubscription('alice');
  assert.deepEqual(draft.added, ['two']);
  assert.deepEqual(draft.removed, ['one']);
  assert.deepEqual(draft.uninstall, ['one']);
  assert.deepEqual(draft.modified, []);
  assert(draft.impact.changes.some((row) => row.agent === 'codex'));
  assert.equal(downloads.length, 1);
  assert.deepEqual(await library.list(), before);
  assert((await fs.lstat(place('codex', 'one'))).isSymbolicLink());
  await missing(place('codex', 'two'));
});

test('S09 Given an active subscribed preset When approving a replacement Then update links and retire the last reference together', async (t) => {
  const { library, group, gh, subscribe, place, skill, trashed } = await subscriber(t);
  const before = await library.list();
  const folder = await library.skillLocation(skill.id);
  await library.applyPreset('codex', group.id, true);
  gh.set('alice', catalog('alice', [ref('two')], 'New selection'));
  const state = await subscribe();
  assert.equal(state.subscriptions[0].groups[0].id, group.id);
  assert.equal(state.subscriptions[0].groups[0].name, 'New selection');
  assert.deepEqual(state.presets.codex[group.id], [state.skills.find((s) => s.name === 'two').id]);
  assert((await fs.lstat(place('codex', 'two'))).isSymbolicLink());
  await missing(place('codex', 'one'));
  assert.deepEqual(state.skills.map((s) => s.name), ['two']);
  assert.deepEqual(state.tags, before.tags);
  assert.deepEqual(state.deployed.codex, [state.skills[0].id]);
  await missing(folder);
  assert.equal(trashed.length, 1);
  assert.match(await fs.readFile(path.join(trashed[0], 'SKILL.md'), 'utf8'), /name: one/);
  await assert.rejects(library.skillLocation(skill.id));
});

test('S10 Given a deleted group When approving an empty catalog Then retire its switch and exclusive skills while keeping the subscription', async (t) => {
  const { library, group, gh, subscribe, place, trashed } = await subscriber(t);
  await library.applyPreset('codex', group.id, true);
  gh.set('alice', { version: 1, owner: 'alice', presets: [] });
  const next = await subscribe();
  assert.deepEqual(next.subscriptions[0].groups, []);
  assert(!next.presets.codex?.[group.id]);
  assert.equal(next.skills.length, 0);
  assert.equal(trashed.length, 1);
  await missing(path.join(library.directory, 'one'));
  await missing(place('codex', 'one'));
});

test('S11 Given an upstream release without a curator change When updating Then follow the developer and honor lock and history', async (t) => {
  const seen = [];
  const { skill, backup, library } = await subscriber(t, { library: {
    makeLookup: () => async (item) => {
      seen.push(item.key);
      return { status: 'available', current: '1', latest: '2', source: { skill: 'one', version: '2' }, origin: { version: '2' } };
    },
  } });
  await library.setUpdatePolicy(skill.id, 'lock');
  assert.equal((await library.checkUpdates())[0].status, 'locked');
  await library.setUpdatePolicy(skill.id, 'unlock');
  assert.equal((await library.checkUpdates())[0].status, 'available');
  const draft = await library.previewUpdate(skill.id);
  const next = await library.applyUpdate(skill.id, draft.token);
  assert.equal(next.skills[0].origin.version, '2');
  assert.equal((await library.versions(skill.id))[0].version, '1');
  assert.equal(seen.at(-1), 'github:owner/example/one');
  assert.equal((await backup.checkSubscriptions())[0].status, 'current');
});

test('S12 Given bundled content When installing and checking again Then pin the preview and follow the explicit curator folder', async (t) => {
  const { gh, subscribe, backup, downloads, library } = await shared(t, { library: {
    makeLookup: () => async (item) => ({
      status: item.origin.explicit && item.origin.folder === 'skills/custom' ? 'available' : 'unavailable',
      source: { skill: 'custom', version: '2' }, latest: '2', origin: { version: '2' },
    }),
  } });
  const data = catalog('alice', [{ name: 'custom', source: 'bundled' }]);
  const repo = gh.set('alice', data);
  const { skills: [skill] } = await subscribe();
  assert.equal(skill.key, 'github:alice/skills-father-public/custom');
  assert.equal(downloads[0].revision, repo.head);
  assert.equal(downloads[0].folder, 'skills/custom');
  gh.set('alice', data);
  assert.equal((await backup.checkSubscriptions())[0].status, 'current');
  assert.equal((await library.checkUpdates())[0].status, 'available');
});

test('S13 Given a customized subscription skill When saving personally and unsubscribing Then keep the canonical copy and personal deployment', async (t) => {
  const { library, group, skill, place, subscribe } = await subscriber(t);
  await library.applyPreset('codex', group.id, true);
  const folder = await library.skillLocation(skill.id);
  await fs.appendFile(path.join(folder, 'SKILL.md'), 'Custom changes');
  const membership = (await library.list()).subscriptions;
  const personal = await library.editSkillTag(skill.id, 'design');
  assert.deepEqual(personal.subscriptions, membership);
  assert.deepEqual(personal.presets.codex[group.id], [skill.id]);
  await library.applyPreset('codex', 'design', true);
  const state = await subscribe('alice', true);
  assert.equal(state.subscriptions?.length ?? 0, 0);
  assert.deepEqual(state.skills[0].tags, ['design']);
  assert.equal(await library.skillLocation(skill.id), folder);
  assert((await fs.readFile(place('codex', 'one', 'SKILL.md'), 'utf8')).endsWith('Custom changes'));
});

test('S14 Given a conflicting skill name or a source alias When reviewing Then preserve existing ownership', async (t) => {
  const { library, gh, backup, install, downloads } = await shared(t);
  const before = await install('one', 'review');
  for (const item of [ref('one', 'other/repo'), { ...ref('one'), name: 'alias' }, { ...ref('one'), folder: 'different' }]) {
    gh.set('alice', catalog('alice', [item]));
    await assert.rejects(backup.previewSubscription('alice'), /conflict|already|different/i);
  }
  assert.equal(downloads.length, 1);
  assert.deepEqual(await library.list(), before);
});

test('S15 Given partial downloads, name mismatches or a link collision When applying Then roll back the entire subscription change', async (t) => {
  let failure = 'offline';
  const { gh, library, subscribe, place, group } = await subscriber(t, { library: {
    fetchSkill: async ({ skill }, dir) => {
      if (skill === 'three' && failure === 'offline') throw new Error('Offline');
      await writeSkill(dir, skill);
      return { name: skill === 'three' && failure === 'name' ? 'another' : skill, description: 'Test' };
    },
  } });
  await library.applyPreset('codex', group.id, true);
  const before = await library.list();
  gh.set('alice', catalog('alice', [ref('two'), ref('three')]));
  for (failure of ['offline', 'name', 'occupied']) {
    if (failure === 'occupied') await writeSkill(place('codex', 'three'), 'three', 'Unmanaged');
    await assert.rejects(subscribe());
    assert.deepEqual(await library.list(), before);
    await missing(path.join(library.directory, 'two'));
    await missing(place('codex', 'two'));
    assert((await fs.lstat(place('codex', 'one'))).isSymbolicLink());
  }
  assert.match(await fs.readFile(place('codex', 'three', 'SKILL.md'), 'utf8'), /Unmanaged/);
});

test('S16 Given a stale review When confirming Then reject a new revision, changed deployment, account switch or replay', async (t) => {
  const { backup, gh, connection, library } = await shared(t);
  gh.set('alice');
  const stale = () => backup.previewSubscription('alice');
  const accept = (draft) => backup.confirmSubscription(draft.token);
  const first = await stale();
  gh.set('alice', catalog('alice', [ref('two')]));
  await assert.rejects(accept(first), /changed|review/i);
  const second = await stale();
  await library.editTag('design', 'Changed');
  await assert.rejects(accept(second), /changed|review/i);
  const third = await stale();
  await fs.writeFile(connection, JSON.stringify({ ...account, login: 'sam' }));
  await assert.rejects(accept(third), /changed|review|account/i);
  await fs.writeFile(connection, JSON.stringify(account));
  const last = await stale();
  await accept(last);
  await assert.rejects(accept(last), /changed|review/i);
});

test('S17 Given a missing repository When checking then explicitly unsubscribing Then only the approved unsubscribe removes files', async (t) => {
  const { gh, backup, library, subscribe, skill, trashed } = await subscriber(t);
  const folder = await library.skillLocation(skill.id);
  const before = await library.list();
  gh.repos.delete('alice');
  assert.equal((await backup.checkSubscriptions())[0].status, 'unavailable');
  assert.deepEqual(await library.list(), before);
  assert((await fs.stat(folder)).isDirectory());
  assert.equal(trashed.length, 0);
  const requests = gh.requests.length;
  await subscribe('alice', true);
  assert.equal(gh.requests.length, requests);
  assert.equal((await library.list()).skills.length, 0);
  assert.equal(trashed.length, 1);
  await missing(folder);
});

test('S18 Given subscribed membership When editing directly Then reject source, deletion, tag and installation mutations', async (t) => {
  const { library, group, skill, install } = await subscriber(t);
  await assert.rejects(library.editTag(group.id, 'New'));
  await assert.rejects(library.removeTag(group.id));
  await assert.rejects(install('something', group.id));
  await assert.rejects(library.editSkillTag(skill.id, group.id));
  await assert.rejects(library.previewChange({ kind: 'move', ids: [skill.id], tag: group.id }));
  await assert.rejects(library.previewRemoval(skill.id), /subscription|subscribed/i);
  await assert.rejects(library.removeSkill(skill.id), /subscription|subscribed/i);
  await assert.rejects(library.previewSource(skill.id, 'none', 'none'), /subscription|subscribed/i);
  assert.equal((await library.list()).skills.length, 1);
});

test('S19 Given an accepted subscription When restoring private sync Then retain version, membership and deployment and reject malformed relationships', async (t) => {
  const first = await subscriber(t);
  await first.library.applyPreset('codex', first.group.id, true);
  await first.sync();
  const second = await shared(t, { gh: first.gh, remote: first.remote });
  await second.sync();
  const original = await first.library.list();
  const restored = await second.library.list();
  assert.deepEqual(restored.subscriptions, original.subscriptions);
  assert.equal(restored.skills[0].origin.digest, original.skills[0].origin.digest);
  assert.equal((await second.library.appliedSkills('codex')).length, 1);
  assert.deepEqual(second.downloads.map(({ skill }) => skill), ['one']);
  assert.deepEqual(first.gh.writes, []);
  for (const corrupt of [
    (state) => { state.subscriptions[0].groups[0].members = ['missing']; },
    (state) => { state.subscriptions[0].groups[0].id = 'review'; },
    (state) => { state.subscriptions[0].owner = '../path'; },
    (state) => { state.presets.codex[first.group.id] = []; },
    (state) => { state.sharing = { tags: [first.group.id] }; },
  ]) {
    const invalid = structuredClone(restored);
    corrupt(invalid);
    assert.throws(() => portableState(invalid));
  }
});

test('S20 Given SkillHub and website references When subscribing Then use existing providers and track the original keys', async (t) => {
  const { gh, subscribe, downloads } = await shared(t, { library: {
    makeLookup: () => async () => ({ source: { provider: 'skillhub', name: '@vendor/hub', version: '9' } }),
  } });
  gh.set('alice', catalog('alice', [{ name: 'hub', source: 'skillhub:@vendor/hub' }, { name: 'web', source: 'well-known:example.org/web' }]));
  const state = await subscribe();
  assert.deepEqual(state.skills.map((s) => s.key).sort(), ['skillhub:@vendor/hub', 'well-known:example.org/web']);
  assert.equal(downloads.find((s) => s.provider === 'skillhub').version, '9');
  assert.equal(downloads.find((s) => s.provider === 'well-known').host, 'example.org');
});

test('S21 Given simultaneous signed-out requests When reading both previews Then both show the same sign-in action', async (t) => {
  const { backup, gh } = await shared(t, { login: false });
  const errors = await Promise.allSettled([backup.previewPublication(['design']), backup.previewSubscription('alice')]);
  for (const item of errors) {
    assert.equal(item.status, 'rejected');
    assert.match(item.reason.message, /Connect GitHub/);
  }
  assert.deepEqual(gh.requests, []);
});

test('S22 Given a slow read-only catalog check When the user syncs Then the private transaction still runs', async (t) => {
  const { backup, gh, library, remote } = await subscriber(t);
  const original = gh.request;
  const ready = Promise.withResolvers();
  const release = Promise.withResolvers();
  gh.request = async (url, init) => {
    if (url.endsWith('/alice/skills-father-public')) {
      ready.resolve();
      await release.promise;
    }
    return original(url, init);
  };
  const checking = backup.checkSubscriptions();
  await ready.promise;
  try {
    const first = await backup.sync();
    assert(first.review?.first);
    const result = await backup.approve(first.review.token, []);
    assert.equal(result.notice.kind, 'success');
    assert.match(remote.git('show', 'HEAD:.skills-father.yml').toString(), /github:owner\/example\/one/);
    assert.doesNotMatch(remote.git('ls-tree', '-r', '--name-only', 'HEAD').toString(), /one\//);
    assert.equal((await library.list()).subscriptions.length, 1);
  } finally { release.resolve(); await checking; }
});

test('S23 Given a subscribed preset When using list, presets and enable from the CLI Then preserve read-only group semantics', async (t) => {
  const { createCommands } = require('../src/main/services/commands.cjs');
  const { library, group, place } = await subscriber(t);
  const run = createCommands({ library, changed() {}, listAgents: async () => [{ id: 'codex', name: 'Codex' }] });
  const [skill] = await run(['list']);
  assert.equal(skill.preset, '@alice / Curated');
  const preset = (await run(['presets'])).find(({ id }) => id === group.id);
  assert.deepEqual(preset.skills, ['one']);
  const plan = await run(['enable', 'codex', group.id]);
  await run(['apply', plan.plan]);
  await fs.access(place('codex', 'one', 'SKILL.md'));
  await assert.rejects(run(['move', group.id, 'one']));
});

test('S24 Given renamed presets and a skill moved between groups When previewing Then show the affected groups even when totals stay equal', async (t) => {
  const { library, gh, backup, group, place, downloads } = await subscriber(t);
  await library.applyPreset('codex', group.id, true);
  const next = catalog('alice', [], 'Renamed');
  next.presets.push({ id: 'studio', name: 'Studio', skills: [ref('one')] });
  gh.set('alice', next);
  const plan = await backup.previewSubscription('alice');
  assert.deepEqual(plan.removed, []);
  assert.deepEqual(plan.added, []);
  assert.deepEqual(plan.uninstall, []);
  assert.deepEqual(plan.groupChanges, [
    { previous: 'Curated', current: 'Renamed', added: [], removed: ['one'] },
    { current: 'Studio', added: ['one'], removed: [] },
  ]);
  const state = await backup.confirmSubscription(plan.token);
  assert.equal(state.subscriptions[0].groups[0].id, group.id);
  assert.deepEqual(state.presets.codex[group.id], []);
  assert.deepEqual(state.skills[0].tags, [state.subscriptions[0].groups[1].id]);
  assert.equal(downloads.length, 1);
  await missing(place('codex', 'one'));
});

test('S25 Given no membership changes When checking a followed catalog Then mark it current and avoid a redundant write', async (t) => {
  const { backup, root, gh } = await subscriber(t);
  const index = path.join(root, 'library.json');
  const before = await fs.readFile(index, 'utf8');
  gh.set('alice');
  const draft = await backup.previewSubscription('alice');
  assert.equal(draft.current, true);
  await backup.confirmSubscription(draft.token);
  assert.equal(await fs.readFile(index, 'utf8'), before);
});

test('S26 Given a previously saved personal skill When another subscription ends Then preserve the personal preset and never create a fallback', async (t) => {
  const { library, gh, subscribe, place, skill } = await subscriber(t);
  const tags = (await library.editTag(null, 'Saved skills')).tags;
  const saved = tags.at(-1).id;
  await library.editSkillTag(skill.id, saved);
  await subscribe('alice', true);
  await library.applyPreset('codex', saved, true);
  gh.set('bob', catalog('bob', [ref('another')]));
  await subscribe('bob');
  const next = await subscribe('bob', true);
  assert.deepEqual(next.tags, tags);
  assert.deepEqual(next.skills.map((item) => item.id), [skill.id]);
  assert.deepEqual(next.presets.codex[saved], [next.skills[0].id]);
  assert((await fs.lstat(place('codex', 'one'))).isSymbolicLink());
  await missing(place('codex', 'another'));
  assert.doesNotThrow(() => portableState(next));
});

test('S27 Given a synced subscription When an external client deletes a directory Then retire the links on both devices and require review to reinstall', async (t) => {
  const first = await subscriber(t);
  await first.library.applyPreset('codex', first.group.id, true);
  first.gh.set('bob', catalog('bob', [ref('one'), ref('two')]));
  await first.subscribe('bob');
  await first.sync();
  const other = await shared(t, { gh: first.gh, remote: first.remote });
  await other.sync();
  assert((await fs.stat(other.place('codex', 'one'))).isDirectory());
  await fs.rm(path.join(first.library.directory, 'one'), { recursive: true });
  await first.sync();
  await other.sync();
  for (const device of [first, other]) {
    const state = await device.library.list();
    assert.deepEqual(state.skills.map((skill) => skill.name), ['two']);
    assert.deepEqual(state.subscriptions.map((sub) => sub.groups[0].members), [[], [state.skills[0].id]]);
    assert.deepEqual(state.presets.codex[first.group.id], []);
    assert.deepEqual((await device.backup.checkSubscriptions()).map((item) => item.status), ['changed', 'changed']);
    await missing(device.place('codex', 'one'));
  }
  const draft = await other.backup.previewSubscription('alice');
  assert.deepEqual(draft.added, ['one']);
  assert.deepEqual(other.downloads.map(({ skill }) => skill).sort(), ['one', 'two']);
  await other.backup.confirmSubscription(draft.token);
  assert.equal(other.downloads.length, 3);
  assert((await fs.stat(other.place('codex', 'one'))).isDirectory());
});
