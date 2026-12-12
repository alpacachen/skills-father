const assert = require('node:assert/strict');
const test = require('node:test');
const { configuredAgents } = require('../src/main/services/agents.cjs');

const local = { id: 'opencode', name: 'OpenCode', location: 'fixture', supportsPresets: true };
const presets = { opencode: { review: ['one'] }, minimax: { design: [] }, codex: { review: ['one'] }, cursor: {} };
const library = { presets, configuredAgents: configuredAgents(presets), deployed: {} };

test('sidebar distinguishes an empty enabled preset from an agent with no presets', async () => {
  const { agentList } = await import('../src/renderer/agentList.mts');
  assert.deepEqual(agentList(null, library), []);
  assert.deepEqual(agentList([local], null), [local]);
  const agents = agentList([local], library);
  assert.deepEqual(agents, [local,
    { id: 'codex', name: 'Codex', location: null, supportsPresets: true },
    { id: 'minimax', name: 'MiniMax Code', location: null, supportsPresets: true },
  ]);
  assert.equal(agentList([], library).length, 3);
});

test('the GitHub page and sidebar discard stale pending warnings but keep actionable failures', async () => {
  const { agentList, pendingAgents, needsSyncAttention } = await import('../src/renderer/agentList.mts');
  const agents = agentList([local], library);
  const stale = { pendingAgents: ['codex', 'minimax'], history: [{ kind: 'success' }] };
  assert.deepEqual(pendingAgents(stale, agents, library), []);
  assert.equal(needsSyncAttention(stale, agents, library), false);
  const conflict = { ...stale, pendingAgents: [...stale.pendingAgents, 'opencode'] };
  assert.deepEqual(pendingAgents(conflict, agents, library), [local]);
  assert.equal(needsSyncAttention(conflict, agents, library), true);
  assert.equal(needsSyncAttention(conflict, agents, { ...library, deployed: { opencode: ['one'] } }), false);
  assert.equal(needsSyncAttention({ ...stale, review: {} }, agents, library), true);
  assert.equal(needsSyncAttention({ ...stale, history: [{ kind: 'error' }] }, agents, library), true);
});
