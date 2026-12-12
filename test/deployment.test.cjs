const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const test = require('node:test');
const { verifyUsage } = require('../src/main/services/deployment.cjs');
const { workspace, writeSkill } = require('./helpers/workspace.cjs');

test('a retag preview predicts affected and indirect agents without writing links', async (t) => {
  const { library, place, install } = await workspace(t);
  const { skills: [{ id }] } = await install('one', 'design');
  await install('two', 'review');
  await library.applyPreset('codex', 'design', true);
  await library.applyPreset('codex', 'review', true);
  await library.applyPreset('opencode', 'design', true);
  await library.applyPreset('minimax', 'review', true);
  const change = { kind: 'move', ids: [id], tag: 'review' };
  const detected = ['codex', 'opencode', 'minimax', 'cursor'];
  const before = await library.list();
  const preview = await library.previewChange(change, detected);
  assert.equal(preview.blocked, false);
  const row = (id) => preview.changes.find((entry) => entry.agent === id);
  assert.equal(row('codex').action, 'keep');
  assert.equal(row('opencode').action, 'remove');
  assert.equal(row('minimax').action, 'add');
  assert.equal(row('cursor').via, 'codex');
  assert.deepEqual(await library.list(), before);
  await fs.access(place('opencode', 'one'));
  await assert.rejects(fs.lstat(place('minimax', 'one')), { code: 'ENOENT' });

  await writeSkill(place('minimax', 'one'), 'one', 'Private');
  await assert.rejects(library.commitChange(change, detected, preview.stamp), /Review the impact again/);
  const blocked = await library.previewChange(change, detected);
  assert.equal(blocked.blocked, true);
  await assert.rejects(library.commitChange(change, detected, blocked.stamp), /already exists/);
  assert.deepEqual(await library.list(), before);
  await fs.rename(place('minimax', 'one'), place('minimax', 'saved'));
  await library.commitChange(change, detected, (await library.previewChange(change, detected)).stamp);
  await assert.rejects(fs.lstat(place('opencode', 'one')), { code: 'ENOENT' });
  await fs.access(place('minimax', 'one', 'SKILL.md'));
  assert.equal(await fs.realpath(place('codex', 'one')), await fs.realpath(place('minimax', 'one')));
});

test('usage distinguishes a native catalog match from a fallback scan, shared visibility and a missing link', async (t) => {
  const { library, context, place, install } = await workspace(t);
  const { skills: [{ id }] } = await install('one', 'writing');
  await library.applyPreset('codex', 'writing', true);
  const detected = [{ id: 'codex', executable: 'fixture' }, { id: 'cursor' }];
  const rows = await library.usage(detected);
  assert.equal(rows.find((row) => row.agent === 'cursor').via, 'codex');
  const entry = rows.find((row) => row.agent === 'codex');
  assert.equal(entry.action, 'linked');
  const skills = [{ name: 'one', path: await library.skillLocation(id) }];
  await verifyUsage(rows, detected, context, async () => ({ skills, source: 'files' }));
  assert.equal(entry.discovery, 'unknown');
  await verifyUsage(rows, detected, context, async () => ({ skills, source: 'agent' }));
  assert.equal(entry.discovery, 'found');
  await verifyUsage(rows, detected, context, async () => ({ skills: [{ ...skills[0], enabled: false }], source: 'agent' }));
  assert.equal(entry.discovery, 'disabled');
  await fs.unlink(place('codex', 'one'));
  const missing = await library.usage(detected);
  assert.equal(missing.length, 1);
  assert.equal(missing[0].action, 'missing');
});

test('bulk moves and toggles never act on stale membership', async (t) => {
  const { library, install } = await workspace(t);
  await install('first', 'development');
  const command = { kind: 'preset', agent: 'codex', tag: 'development', enabled: true };
  const detected = ['codex'];
  const preview = await library.previewChange(command, detected);
  const installed = await install('second', 'development');
  await assert.rejects(library.commitChange(command, detected, preview.stamp), /Review the impact/);
  await library.applyPreset('codex', 'development', true);
  const move = { kind: 'move', ids: installed.skills.map(({ id }) => id), tag: 'review' };
  const planned = await library.previewChange(move, detected);
  assert.equal(planned.changes.length, 2);
  const state = await library.commitChange(move, detected, planned.stamp);
  assert.deepEqual(state.deployed.codex, []);
  assert.ok(state.skills.every(({ tags }) => tags[0] === 'review'));
});

test('only configured agents can be edited while absent and a scan invalidates a configuration-only preview', async (t) => {
  const { library, install, place } = await workspace(t);
  await install('one', 'review');
  const enable = { kind: 'preset', agent: 'codex', tag: 'review', enabled: true };
  await assert.rejects(library.previewChange(enable, []), /Scan for local agents/);
  await library.applyPreset('codex', 'review', true);
  const disable = { ...enable, enabled: false };
  const plan = await library.previewChange(disable, []);
  assert.equal(plan.changes.length, 0);
  await assert.rejects(library.commitChange(disable, ['codex'], plan.stamp), /Review the impact/);
  const saved = await library.commitChange(disable, [], plan.stamp);
  assert.deepEqual(saved.configuredAgents, []);
  await fs.access(place('codex', 'one', 'SKILL.md'));
  await assert.rejects(library.previewChange(enable, []), /Scan for local agents/);
});

test('the agent catalog attributes inherited links by path and keeps a different local copy separate', async (t) => {
  const { identifyInherited } = require('../src/main/services/catalog.cjs');
  const { library, install, place } = await workspace(t);
  const { skills: [{ id }] } = await install('report', 'review');
  await library.applyPreset('codex', 'review', true);
  const direct = place('codex', 'report', 'SKILL.md');
  const other = await writeSkill(place('cursor', 'report'), 'report', 'A personal copy');
  const rows = await library.usage([{ id: 'cursor' }]);
  const [inherited, own] = await identifyInherited([{ name: 'report', path: direct }, { name: 'report', path: other }], rows);
  assert.deepEqual(inherited.inherited, { owner: 'codex', agentName: 'Codex', skill: id });
  assert.equal(own.inherited, undefined);
});

test('a removal confirmation expires if a file or affected agent changes while the dialog is open', async (t) => {
  const { library, place, install, trashed } = await workspace(t);
  const { skills: [{ id }] } = await install('remove-me', 'design');
  const detected = ['codex', 'opencode', 'cursor'];
  await library.applyPreset('codex', 'design', true);
  const before = await library.previewRemoval(id, detected);
  assert(before.rows.some((row) => row.agent === 'cursor' && row.via === 'codex'));
  await library.applyPreset('opencode', 'design', true);
  await assert.rejects(library.removeSkill(id, detected, before.stamp), /Review the impact/);
  const after = await library.previewRemoval(id, detected);
  await fs.appendFile(place('codex', 'remove-me', 'SKILL.md'), 'Local edit\n');
  await assert.rejects(library.removeSkill(id, detected, after.stamp), /Review the impact/);
  assert.equal(trashed.length, 0);
  assert.match(await fs.readFile(place('opencode', 'remove-me', 'SKILL.md'), 'utf8'), /Local edit/);
  await library.removeSkill(id, detected, (await library.previewRemoval(id, detected)).stamp);
  assert.equal(trashed.length, 1);
  assert.equal((await library.list()).skills.length, 0);
});
