const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const { createUpstreamLookup } = require('../src/main/services/skill-updates.cjs');
const { createLibrary } = require('../src/main/services/library.cjs');

const source = { provider: 'skillhub', name: '@publisher/tool', version: '1.0.0' };

test('SkillHub checks the exact publisher and ignores earlier versions', async () => {
  const lookup = createUpstreamLookup(async (url) => {
    assert.equal(new URL(url).searchParams.get('slug'), 'tool');
    return Response.json({ data: { skills: [
      { namespace: { canonicalName: '@someone-else/tool' }, version: '9.0.0' },
      { namespace: { canonicalName: '@publisher/tool' }, version: '1.2.0' },
    ] } });
  });
  const update = await lookup({ key: 'skillhub:@publisher/tool', origin: { version: '1.1.0' } });
  assert.equal(update.status, 'available');
  assert.equal(update.source.name, '@publisher/tool');
  assert.equal(update.latest, '1.2.0');
  assert.equal((await lookup({ key: 'skillhub:@publisher/tool', origin: { version: '1.3.0' } })).status, 'current');
  await assert.rejects(lookup({ key: 'skillhub:@another-owner/tool' }), /same publisher/);
});

test('GitHub compares the skill folder tree and shares HEAD requests for the repository', async () => {
  const head = '1'.repeat(40);
  const previous = '2'.repeat(40);
  const unchanged = '3'.repeat(40);
  const changed = '4'.repeat(40);
  const requests = [];
  const lookup = createUpstreamLookup(async (url) => {
    requests.push(url);
    const ref = new URL(url).pathname.split('/').at(-1);
    return Response.json({ sha: ref === 'HEAD' ? head : previous, tree: [
      { type: 'tree', path: 'skills/tool', sha: unchanged },
      { type: 'blob', path: 'skills/tool/SKILL.md', mode: '100644' },
      { type: 'tree', path: 'skills/other', sha: ref === 'HEAD' ? changed : unchanged },
      { type: 'blob', path: 'skills/other/SKILL.md', mode: '100644' },
    ] });
  });
  const ticket = (name) => ({ key: `github:example/tools/${name}`, name, origin: { revision: previous, folder: `skills/${name}` } });
  const [first, second] = await Promise.all([lookup(ticket('tool')), lookup(ticket('other'))]);
  assert.equal(first.status, 'current');
  assert.equal(second.status, 'available');
  assert.equal(second.source.revision, head);
  assert.equal(second.source.folder, 'skills/other');
  assert.equal(requests.length, 2);
});

test('GitHub update lookup prefers the shared skill and respects a previously installed folder', async () => {
  const lookup = createUpstreamLookup(async () => Response.json({
    sha: '1'.repeat(40),
    tree: ['.claude/skills/tool', '.agents/skills/tool'].flatMap((folder, index) => [
      { type: 'tree', path: folder, sha: String(index + 2).repeat(40) },
      { type: 'blob', path: `${folder}/SKILL.md`, mode: '100644' },
    ]),
  }));
  const skill = { key: 'github:example/tools/tool', name: 'tool' };
  assert.equal((await lookup(skill)).source.folder, '.agents/skills/tool');
  const installed = { ...skill, origin: { folder: '.claude/skills/tool' } };
  assert.equal((await lookup(installed)).source.folder, '.claude/skills/tool');
});

async function fixture(t, legacy = false) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-updates-'));
  t.after(() => fs.rm(tmp, { force: true, recursive: true }));
  const root = path.join(tmp, 'library');
  const home = path.join(tmp, 'home');
  const context = { home, env: {}, platform: process.platform };
  let upstream = '1.0.0';
  let presentation = {};
  let downloads = 0;
  const download = async ({ version }, dir) => {
    downloads++;
    const description = 'Release ' + version;
    await fs.writeFile(path.join(dir, 'SKILL.md'), description);
    await fs.writeFile(path.join(dir, version === '1.0.0' ? 'before.txt' : 'after.txt'), 'fixture');
    return { name: 'tool', description, ...(legacy ? {} : { origin: { version } }) };
  };
  const makeLookup = () => createUpstreamLookup(async () => Response.json({
    data: { skills: [{ namespace: { canonicalName: source.name }, version: upstream, ...presentation }] },
  }));
  const library = createLibrary(root, { context, fetchSkill: download, makeLookup });
  const initial = await library.install(source, 'development');
  const [skill] = initial.skills;
  const canonical = path.join(root, 'skills', skill.name);
  return { root, home, canonical, skill, library, setUpstream: (version) => { upstream = version; },
    setPresentation: (value) => { presentation = value; }, downloads: () => downloads };
}

test('older installs get the marketplace avatar and author in both the library and applied presets', async (t) => {
  const { library, skill, setPresentation, downloads } = await fixture(t);
  await library.applyPreset('codex', 'development', true);
  assert.equal(skill.iconUrl, undefined);
  const iconUrl = 'https://cloudcache.tencent-cloud.com/qcloud/ui/static/tool.png';
  setPresentation({ iconUrl, upstream_url: 'https://github.com/owner/repo/tree/main/skills/tool' });
  const [update] = await library.checkUpdates();
  assert.deepEqual(update.presentation, {
    sourceUrl: 'https://github.com/owner/repo', publisher: '@publisher/tool', githubAuthor: 'owner', iconUrl,
  });
  assert.equal((await library.list()).skills[0].iconUrl, iconUrl);
  assert.equal((await library.appliedSkills('codex'))[0].iconUrl, iconUrl);
  assert.equal(downloads(), 1);
});

test('review and apply update in place, preserving group links, labels, and original files', async (t) => {
  const { library, root, home, canonical, skill, setUpstream, downloads } = await fixture(t);
  await library.applyPreset('codex', 'development', true);
  setUpstream('1.1.0');
  const [result] = await library.checkUpdates();
  assert.equal(result.status, 'available');
  assert.equal(downloads(), 1);

  const original = await library.previewUpdate(skill.id);
  assert.deepEqual(original.changes, [
    { path: 'SKILL.md', status: 'changed' },
    { path: 'after.txt', status: 'added' },
    { path: 'before.txt', status: 'removed' },
  ]);
  assert.equal(await fs.readFile(path.join(canonical, 'SKILL.md'), 'utf8'), 'Release 1.0.0');
  await fs.writeFile(path.join(canonical, 'SKILL.md'), 'My local edit');
  await assert.rejects(library.applyUpdate(skill.id, original.token), /The local skill changed/);
  const reviewed = await library.previewUpdate(skill.id);
  assert.equal(reviewed.localChanges, true);
  const updated = await library.applyUpdate(skill.id, reviewed.token);
  assert.deepEqual(updated.skills[0].tags, ['development']);
  assert.equal(updated.skills[0].id, skill.id);
  assert.deepEqual(updated.presets.codex.development, [skill.id]);
  assert.equal(await fs.realpath(path.join(home, '.codex', 'skills', 'tool')), await fs.realpath(canonical));
  assert.equal(await fs.readFile(path.join(canonical, 'SKILL.md'), 'utf8'), 'Release 1.1.0');
  assert.equal(await fs.readFile(path.join(root, 'previous', skill.id, reviewed.token, 'tool', 'SKILL.md'), 'utf8'), 'My local edit');
  assert.equal((await library.checkUpdates())[0].status, 'current');
});

test('a legacy skill with identical upstream files establishes a version baseline once', async (t) => {
  const { library, canonical, downloads } = await fixture(t, true);
  assert.equal((await library.checkUpdates())[0].current, '1.0.0');
  assert.equal((await library.list()).skills[0].origin.version, '1.0.0');
  assert.equal((await library.checkUpdates())[0].status, 'current');
  assert.equal(downloads(), 2);
  assert.equal(await fs.readFile(path.join(canonical, 'SKILL.md'), 'utf8'), 'Release 1.0.0');
});

test('recovering an interrupted directory swap restores the last committed version', async (t) => {
  const { library, root, canonical, skill } = await fixture(t);
  const token = randomUUID();
  const history = path.join(root, 'previous', skill.id, token);
  await fs.mkdir(history, { recursive: true });
  await fs.writeFile(path.join(root, '.pending-skill-update.json'),
    JSON.stringify({ id: skill.id, token, named: true, origin: JSON.stringify({ version: '1.1.0' }) }));
  await fs.rename(canonical, path.join(history, 'tool'));
  await fs.mkdir(canonical);
  await fs.writeFile(path.join(canonical, 'SKILL.md'), 'Uncommitted');
  const restored = await library.list();
  assert.equal(restored.skills[0].origin.version, '1.0.0');
  assert.equal(await fs.readFile(path.join(canonical, 'SKILL.md'), 'utf8'), 'Release 1.0.0');
  await assert.rejects(fs.stat(path.join(root, '.pending-skill-update.json')), { code: 'ENOENT' });
});

test('checks shared across an in-flight install also cover the new skill', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-check-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const library = createLibrary(root, {
    context: { home: root, env: {}, platform: process.platform },
    fetchSkill: async ({ skill }, dir) => {
      await fs.writeFile(path.join(dir, 'SKILL.md'), skill);
      return { name: skill, description: 'Example' };
    },
    makeLookup: () => async ({ name }) => {
      started.resolve();
      await release.promise;
      return { status: 'current', latest: name };
    },
  });
  const sourceFor = (skill) => ({ provider: 'skills-sh', repo: 'example/tools', skill });
  await library.install(sourceFor('first'), 'review');
  const first = library.checkUpdates();
  await started.promise;
  await library.install(sourceFor('second'), 'review');
  const second = library.checkUpdates();
  release.resolve();
  await first;
  assert.deepEqual((await second).map(({ latest }) => latest), ['first', 'second']);
});

test('background checks refresh only changed entries and never suppress a manual check', async (t) => {
  const { createUpdateCatalog } = require('../src/main/services/update-catalog.cjs');
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const item = (id) => ({ id, name: id, key: 'github:example/tools/' + id, origin: { tree: '1'.repeat(40) } });
  const state = { skills: [item('first')] };
  const calls = [];
  const catalog = createUpdateCatalog({
    read: () => structuredClone(state), serialize: (task) => task(),
    makeLookup: (_, { background }) => async (skill) => {
      calls.push([skill.id, background]);
      return { status: 'current', current: 'a', latest: 'a' };
    },
  });
  await catalog.check('background');
  state.skills.push(item('second'));
  await catalog.check('background');
  assert.deepEqual(calls, [['first', true], ['second', true]]);
  state.skills[1].origin.tree = '2'.repeat(40);
  await catalog.check('background');
  assert.deepEqual(calls.slice(2), [['second', true]]);
  t.mock.timers.tick(5 * 60_000);
  await catalog.check('background');
  assert.deepEqual(calls.slice(3), [['first', true], ['second', true]]);
  await Promise.all([catalog.check('background'), catalog.check(), catalog.check()]);
  assert.deepEqual(calls.slice(5), [['first', false], ['second', false]]);
});
