const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const { createCommands } = require('../src/main/services/commands.cjs');
const { startCli } = require('../src/main/services/cli-server.cjs');
const { workspace, writeSkill } = require('./helpers/workspace.cjs');

test('the bundled CLI uses the desktop service to move skills and enable a preset on two agents', async (t) => {
  const { tmp, library, place, install } = await workspace(t);
  let changes = 0;
  const listAgents = async () => [{ id: 'codex', name: 'Codex' }, { id: 'claude', name: 'Claude Code' }];
  const run = createCommands({ library, listAgents, changed: () => { changes++; } });
  const stop = await startCli(tmp, run);
  t.after(stop);
  const cli = path.resolve(__dirname, '../skills/skills-father/scripts/skills-father.cjs');
  async function call(...args) {
    const { stdout } = await promisify(execFile)(process.execPath, [cli, ...args], {
      env: { ...process.env, SKILLS_FATHER_USER_DATA: tmp }, timeout: 10000,
    });
    return JSON.parse(stdout);
  }
  const info = await fs.stat(path.join(tmp, 'cli.json'));
  if (process.platform !== 'win32') assert.equal(info.mode & 0o077, 0);
  await install('design-review', 'review');
  await install('design-draft', 'development');
  assert.equal((await call('list')).length, 2);
  assert.equal((await call('agents')).length, 2);
  const move = await call('move', 'design', 'design-review', 'design-draft');
  assert.equal((await call('list'))[0].preset, 'Code review');
  assert.equal((await call('apply', move.plan)).applied, true);
  await assert.rejects(call('apply', move.plan), /preview expired/);
  for (const agent of ['codex', 'claude']) {
    const preview = await call('enable', agent, 'design');
    assert.equal(preview.impact.changes.length, 2);
    await call('apply', preview.plan);
    await fs.access(place(agent, 'design-draft', 'SKILL.md'));
  }
  const usage = await call('usage', 'design-review');
  assert.deepEqual(usage.map(({ action }) => action), ['linked', 'linked']);
  assert.equal(changes, 3);
  assert.equal((await call('presets')).find(({ id }) => id === 'design').skills.length, 2);
});

test('the official skill folder installs through a normal preset with its script intact', async (t) => {
  const { library, place } = await workspace(t);
  const source = await library.inspectLocal(path.resolve(__dirname, '../skills/skills-father'));
  const input = { token: source.token, ids: [source.entries[0].id], tag: 'automation' };
  const preview = await library.previewImport(input, []);
  await library.applyImport(input, [], preview.stamp);
  await library.applyPreset('codex', 'automation', true);
  await fs.access(place('codex', 'skills-father', 'scripts', 'skills-father.cjs'));
});

test('command plans expire, reject collisions and preserve external changes on adoption', async (t) => {
  const { library, place, install } = await workspace(t);
  let now = 0;
  const run = createCommands({ library, listAgents: async () => [{ id: 'gemini' }], changed() {}, now: () => now });
  const original = await writeSkill(place('gemini', 'local'), 'local');
  const scan = await run(['organize']);
  const plan = await run(['import', scan.token, 'design', scan.entries[0].id, '--enable']);
  assert.equal(plan.impact.sources[0].active, true);
  await fs.appendFile(original, 'changed');
  await assert.rejects(run(['apply', plan.plan]), /changed/);
  const another = await run(['create', 'Other']);
  now += 301000;
  await assert.rejects(run(['apply', another.plan]), /expired/);
  await install('local', 'design');
  assert.equal((await run(['enable', 'gemini', 'design'])).plan, undefined);
  await assert.rejects(run(['delete', 'local']), /Invalid command/);
  assert.match(await fs.readFile(original, 'utf8'), /changed/);
});
