const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { workspace } = require('./helpers/workspace.cjs');
const { device, github, hub, web } = require('./helpers/hybrid.cjs');
const { zipFiles } = require('./helpers/zip.cjs');
const { updateSource } = require('../src/main/services/skill-updates.cjs');

test('Given older installations When identifying an update source Then use the bound provider and ignore unrelated links', () => {
  for (const [key, expected] of [
    ['github:vendor/tools/one', 'GitHub'], ['skillhub:@vendor/one', 'SkillHub'],
    ['well-known:tools.example.org/one', 'tools.example.org'], ['local:one', null],
    ['unknown:one', null], ['github:vendor/tools', null], ['skillhub:one', null],
    ['well-known:localhost/one', null],
  ]) {
    assert.equal(updateSource({ key, sourceHint: { repo: 'vendor/tools' }, upstreamUrl: 'https://github.com/vendor/tools' }), expected, key);
  }
});

test('Given a marketplace link When identifying a provider Then require an exact match with the installed source', () => {
  const key = 'github:vendor/tools/one';
  const upstreamUrl = 'https://www.skills.sh/vendor/tools/one';
  assert.equal(updateSource({ key, upstreamUrl }), 'skills.sh');
  assert.equal(updateSource({ key, upstreamUrl: upstreamUrl + '-copy' }), 'GitHub');
  assert.equal(updateSource({ key: 'github:vendor/other/one', upstreamUrl }), 'GitHub');
  assert.equal(updateSource({ key: 'skillhub:@vendor/one', upstreamUrl }), 'SkillHub');
  assert.equal(updateSource({ key: 'local:one', upstreamUrl }), null);
});

test('Given an unbound import with a source hint When checking for updates Then no lookup runs even for a matching name', async (t) => {
  const requested = [];
  const { install, root, library } = await workspace(t, {
    makeLookup: () => async (skill) => { requested.push(skill.name); return { status: 'current' }; },
  });
  for (const name of ['adopted', 'legacy', 'remote']) await install(name, 'development');
  const file = path.join(root, 'library.json');
  const state = JSON.parse(await fs.readFile(file, 'utf8'));
  Object.assign(state.skills[0], { key: 'local:adopted', sourceHint: { repo: 'vendor/tools' } });
  state.skills[1].key = 'unknown:legacy';
  await fs.writeFile(file, JSON.stringify(state));
  assert.deepEqual((await library.list()).skills.map((s) => s.updateSource), [null, null, 'skills.sh']);
  await library.checkUpdates();
  assert.deepEqual(requested, ['remote']);
});

test('Given a skills.sh installation When explicitly relinking to GitHub Then replace the marketplace label without replacing files', async (t) => {
  const { library, install } = await workspace(t, {
    request: async () => new Response(zipFiles({ 'tools/one/SKILL.md': '---\nname: one\ndescription: Test\n---\nNew\n' })),
  });
  const { skills: [skill] } = await install('one', 'writing');
  assert.equal(skill.updateSource, 'skills.sh');
  const file = path.join(library.directory, 'one', 'SKILL.md');
  const original = await fs.readFile(file);
  const repo = await library.inspectRepository('example/replacement');
  const plan = await library.previewSource(skill.id, repo.token, repo.entries[0].id);
  const saved = await library.attachSource(skill.id, plan.token);
  assert.equal(saved.skills[0].updateSource, 'GitHub');
  assert.equal((await library.list()).skills[0].updateSource, 'GitHub');
  assert.deepEqual(await fs.readFile(file), original);
});

test('Given references and a customized skill When restoring on another device Then tracking survives independently of file storage', async (t) => {
  const first = await device(t);
  for (const source of [github('one'), web('site'), hub('two'), github('edited')]) await first.install(source);
  await fs.appendFile(first.local('edited', 'SKILL.md'), 'Extra instructions');
  await first.sync();
  const entries = first.catalog().installations;
  assert.equal(entries.find((s) => s.name === 'edited').storage, 'files');
  assert.equal(entries.find((s) => s.name === 'one').storage, 'reference');
  // v0.2.0 keeps upstreamUrl when writing a reference but drops unknown properties.
  assert.equal(entries.find((s) => s.name === 'one').upstreamUrl, 'https://www.skills.sh/vendor/tools/one');
  assert.equal(entries.find((s) => s.name === 'site').upstreamUrl, 'https://www.skills.sh/site/tools.example.org/site');
  assert(entries.every((s) => !Object.hasOwn(s, 'updateSource') && !Object.hasOwn(s, 'marketplace')));
  const second = await device(t, first);
  await second.sync();
  const restored = (await second.library.list()).skills;
  assert.deepEqual(Object.fromEntries(restored.map((s) => [s.name, s.updateSource])), {
    one: 'skills.sh', site: 'skills.sh', two: 'SkillHub', edited: 'skills.sh',
  });
  assert.equal(restored.find((s) => s.name === 'one').sourceUrl, 'https://github.com/vendor/tools');
  assert.equal(restored.find((s) => s.name === 'site').sourceUrl, 'https://tools.example.org');
});

test('Given mixed update states When opening the update center Then count only actionable remote versions and preserve individual preferences', async () => {
  const { libraryUpdates } = await import('../src/renderer/libraryUpdates.mts');
  const skills = ['new', 'local', 'locked', 'ignored', 'failed', 'current', 'pending'].map((id) => ({
    id, updateSource: id === 'local' ? null : 'GitHub', locked: id === 'locked',
  }));
  const results = ['new', 'local', 'locked', 'removed', 'ignored', 'failed', 'current'].map((id) => ({
    id, status: ({ ignored: 'ignored', failed: 'unavailable', current: 'current' })[id] || 'available',
  }));
  const view = libraryUpdates(skills, results);
  assert.deepEqual(view.available.map(({ id }) => id), ['new']);
  assert.equal(view.failed, 1);
  assert.equal(view.pending, 1);
  assert.deepEqual(view.tracked.map(({ id }) => id), ['new', 'locked', 'ignored', 'failed', 'current', 'pending']);
  assert.equal(view.byId.has('removed'), false);
  assert.equal(view.byId.has('local'), false);
  assert.equal(view.byId.get('ignored').status, 'ignored');
});

test('Given a cached update When the source, version or preferences change in place Then discard that result but retain it across tag changes', async () => {
  const { trackingKey } = await import('../src/renderer/libraryUpdates.mts');
  const skill = { id: 'one', key: 'github:studio/tools/one', updateSource: 'GitHub', origin: { tree: 'a'.repeat(40) }, tags: ['design'] };
  const original = trackingKey(skill);
  assert.equal(trackingKey({ ...skill, tags: ['writing'] }), original);
  for (const change of [
    { key: 'github:studio/other/one' }, { origin: { tree: 'b'.repeat(40) } },
    { locked: true }, { ignored: 'v2' }, { updateSource: null },
  ]) {
    assert.notEqual(trackingKey({ ...skill, ...change }), original);
  }
});
