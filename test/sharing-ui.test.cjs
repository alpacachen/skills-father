const test = require('node:test');
const assert = require('node:assert/strict');
const locale = require('../src/renderer/locales/zh-CN.json');

const model = () => import('../src/renderer/sharing.mts');
const connected = { login: 'sample', needsFirstSync: false, reauthorizationRequired: false };
const library = {
  tags: [{ id: 'design', name: 'Design' }],
  skills: [{ id: 'one', tags: ['design'] }, { id: 'two', tags: ['external'] }],
  subscriptions: [{ owner: 'author', groups: [{ id: 'external', name: 'Design', members: ['one', 'two'] }] }],
};

test('U01 Given a signed-out or unsynced profile When sharing Then show the right GitHub entry point', async () => {
  const { sharingAccess } = await model();
  assert.equal(sharingAccess(null), 'connect');
  assert.equal(sharingAccess({ ...connected, reauthorizationRequired: true }), 'connect');
  assert.equal(sharingAccess({ ...connected, needsFirstSync: true }), 'sync');
  assert.equal(sharingAccess(connected), 'ready');
});

test('U02 Given a publication review When showing scope Then distinguish uploaded skills, references and removed presets', async () => {
  const { publicationScope } = await model();
  const draft = { presets: [{ skills: [{ source: 'bundled' }, { source: 'skillhub:@one/two' }] }], files: ['one', 'two'] };
  assert.deepEqual(publicationScope(draft), { references: 1, bundles: 1, files: 2, stopping: false });
  assert.equal(publicationScope({ presets: [], files: [] }).stopping, true);
});

test('U03 Given multiple curators When showing pending checks Then only count changes for current subscriptions', async () => {
  const { pendingSubscriptions } = await model();
  const checks = [{ owner: 'missing', status: 'changed' }, { owner: 'author', status: 'unavailable' }];
  assert.equal(pendingSubscriptions(library, checks), 0);
  assert.equal(pendingSubscriptions(library, [{ owner: 'author', status: 'changed' }]), 1);
});

test('U04 Given overlapping personal and subscribed groups When listing available presets Then retain memberships without making external tags writable', async () => {
  const { deployableTags, presetMembers, subscribed } = await model();
  const tags = deployableTags(library);
  assert.equal(tags[0].name, 'Design');
  assert.match(tags[1].name, /@author/);
  assert.equal(tags[1].id, 'external');
  assert.equal(library.tags.length, 1);
  assert.deepEqual(presetMembers(library, 'external'), ['one', 'two']);
  assert.deepEqual(presetMembers(library, 'design'), ['one']);
  assert.equal(subscribed(library, 'one'), true);
  assert.equal(subscribed(library, 'two'), true);
  assert.equal(subscribed(library, 'other'), false);
});

test('U05 Given both locales When rendering sharing actions Then translate every primary action and warning', () => {
  for (const text of ['Share presets', 'Subscriptions', 'Review publication', 'Publish to GitHub', 'Copy link',
    'Review subscription', 'Subscribe', 'Unsubscribe', 'Apply changes', 'Stop sharing', 'Read-only preset',
    'Remove from library: {names}', 'Still used by other presets: {names}', 'Includes local edits: {names}',
    'Removing files cannot erase Git history or copies people already have.']) {
    assert(locale[text] && locale[text] !== text, text);
  }
});

test('U06 Given a mixed change When rendering removals Then distinguish exclusive, locally edited and shared skills without counting group moves', async () => {
  const { subscriptionRemovals } = await model();
  const draft = {
    removed: ['one', 'two', 'three'], uninstall: ['one', 'three'], modified: ['three'],
    groupChanges: [{ previous: 'A', removed: ['one', 'two', 'three', 'moved'] }, { current: 'B', added: ['moved'] }],
  };
  assert.deepEqual(subscriptionRemovals(draft), { uninstall: ['one', 'three'], retained: ['two'], modified: ['three'] });
  assert.deepEqual(subscriptionRemovals({ ...draft, removed: [], uninstall: [], modified: [] }),
    { uninstall: [], retained: [], modified: [] });
});
