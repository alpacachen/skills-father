const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { agents } = require('../src/main/services/agents.cjs');
const logoFiles = require('../src/renderer/agent-logo-files.json');
const { detectAgents, findLocalSkillLinks, localSkillTrashTarget, scanSkills } = require('../src/main/services/inventory.cjs');
const { normalizeRows, readCatalog, withGlobalSkillSources } = require('../src/main/services/catalog.cjs');
const { readLocalSkill } = require('../src/main/services/skill-package.cjs');

test('every supported Agent has a bundled logo', async () => {
  assert.deepEqual(Object.keys(logoFiles).sort(), agents.map(({ id }) => id).sort());
  const assets = path.join(__dirname, '..', 'src', 'renderer', 'public', 'agents');
  for (const file of new Set(Object.values(logoFiles))) {
    assert.match(file, /^[a-z0-9-]+\.(svg|png)$/);
    assert((await fs.stat(path.join(assets, file))).isFile(), `Missing logo: ${file}`);
  }
});

async function fixture(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return home;
}

test('nested runtime skills collapse into a visible installation unless independently linked', async (t) => {
  const home = await fixture(t);
  const context = { home, env: {}, platform: process.platform };
  const source = path.join(home, 'manager', 'skill');
  const manifest = path.join(source, 'SKILL.md');
  const child = path.join(source, 'nested');
  const childManifest = path.join(child, 'SKILL.md');
  const agentRoot = path.join(home, '.agents', 'skills');
  const link = path.join(agentRoot, 'renamed-link');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  await fs.mkdir(child, { recursive: true });
  await fs.mkdir(agentRoot, { recursive: true });
  await fs.writeFile(manifest, '---\nname: bundle\n---\n# Skill');
  await fs.writeFile(childManifest, '# Nested skill');
  await fs.symlink(source, link, linkType);

  const resolve = (locations = [manifest, childManifest]) => findLocalSkillLinks('codex', locations, path.join(home, 'library'), context);
  const links = await resolve();
  const match = links.get(manifest);
  assert.equal(match.file, path.join(link, 'SKILL.md'));
  assert.equal(match.target.target, link);
  assert.equal(match.target.isLink, true);
  assert.deepEqual(links.get(childManifest), { nested: true });
  assert.equal((await resolve([childManifest])).has(childManifest), false);

  const childLink = path.join(agentRoot, 'standalone-child');
  await fs.symlink(child, childLink, linkType);
  assert.equal((await resolve()).get(childManifest).target.target, childLink);

  await fs.symlink(source, path.join(agentRoot, 'second-link'), linkType);
  assert.equal((await resolve()).has(manifest), false);
});

test('nested runtime skills also collapse inside a regular installed directory', async (t) => {
  const home = await fixture(t);
  const context = { home, env: {}, platform: process.platform };
  const parent = path.join(home, '.agents', 'skills', 'bundle');
  const child = path.join(parent, 'nested');
  await fs.mkdir(child, { recursive: true });
  const parentFile = path.join(parent, 'SKILL.md');
  const childFile = path.join(child, 'SKILL.md');
  await fs.writeFile(parentFile, '# Bundle');
  await fs.writeFile(childFile, '# Nested skill');

  const links = await findLocalSkillLinks('codex', [parentFile, childFile], path.join(home, 'library'), context);
  assert.equal(links.has(parentFile), false);
  assert.deepEqual(links.get(childFile), { nested: true });
});

test('global install records only brand skills that resolve to the recorded installation', async (t) => {
  const home = await fixture(t);
  const global = path.join(home, '.agents', 'skills', 'tool');
  const local = path.join(home, '.codex', 'skills', 'tool');
  const linked = path.join(home, '.codex', 'skills', 'linked-tool');
  for (const directory of [global, local]) {
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'SKILL.md'), '# Tool');
  }
  await fs.symlink(global, linked, process.platform === 'win32' ? 'junction' : 'dir');
  await fs.writeFile(path.join(home, '.agents', '.skill-lock.json'), JSON.stringify({
    skills: { tool: { sourceType: 'github', source: 'example/repo' } },
  }));
  const handmade = { name: 'tool', path: path.join(local, 'SKILL.md') };
  const [installed, authored] = await withGlobalSkillSources([{ name: 'tool', path: linked }, handmade], { home });
  assert.equal(installed.githubAuthor, 'example');
  assert.equal(installed.sourceUrl, 'https://github.com/example/repo');
  assert.deepEqual(authored, handmade);
});

test('local skill removal targets a dedicated directory, a link, or a flat manifest', async (t) => {
  const home = await fixture(t);
  const context = { home, env: {}, platform: process.platform };
  const root = path.join(home, '.config', 'opencode', 'skills');
  const protectedRoot = path.join(home, 'library');
  const dedicated = path.join(root, 'dedicated');
  const central = path.join(protectedRoot, 'central');
  const link = path.join(root, 'linked');
  const flat = path.join(root, 'flat.md');
  await fs.mkdir(dedicated, { recursive: true });
  await fs.mkdir(central, { recursive: true });
  await fs.symlink(central, link, process.platform === 'win32' ? 'junction' : 'dir');
  for (const file of [flat, path.join(dedicated, 'SKILL.md'), path.join(central, 'SKILL.md')]) {
    await fs.writeFile(file, '# Skill');
  }

  const target = async (file) => (await localSkillTrashTarget('opencode', file, protectedRoot, context)).target;
  assert.equal(await target(path.join(dedicated, 'SKILL.md')), dedicated);
  assert.equal(await target(path.join(link, 'SKILL.md')), link);
  assert.equal(await target(flat), flat);
  const alias = path.join(home, 'opencode-alias');
  await fs.symlink(path.dirname(root), alias, process.platform === 'win32' ? 'junction' : 'dir');
  const aliased = { ...context, env: { OPENCODE_CONFIG_DIR: alias } };
  const physical = await fs.realpath(flat);
  assert.equal((await localSkillTrashTarget('opencode', physical, protectedRoot, aliased)).target, physical);
  await assert.rejects(target(path.join(central, 'SKILL.md')), /agent’s skill folders/);
  await fs.mkdir(path.join(central, 'nested'));
  await fs.writeFile(path.join(central, 'nested', 'SKILL.md'), '# Nested');
  await assert.rejects(target(path.join(link, 'nested', 'SKILL.md')), /agent’s skill folders/);
});

test('detects a Windows npm CLI and desktop app while ignoring leftover skill directories', async (t) => {
  const home = await fixture(t);
  const roaming = path.join(home, 'AppData', 'Roaming');
  const local = path.join(home, 'AppData', 'Local');
  const cli = path.join(roaming, 'npm', 'codex.cmd');
  const cursor = path.join(local, 'Programs', 'Cursor', 'Cursor.exe');
  const minimax = path.join(local, 'Programs', 'MiniMax Code', 'MiniMax Code.exe');

  for (const file of [cli, cursor, minimax]) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'fixture');
  }
  await fs.mkdir(path.join(home, '.claude', 'skills'), { recursive: true });

  const found = await detectAgents({ home, platform: 'win32', env: { APPDATA: roaming, LOCALAPPDATA: local } });
  assert.deepEqual(found.map(({ id, executable, appPath }) => [id, executable, appPath]), [
    ['codex', cli, null],
    ['cursor', null, cursor],
    ['minimax', null, minimax],
  ]);
});

test('detects multiple CLIs, installed editor extensions and desktop clients together', async (t) => {
  const home = await fixture(t);
  const programs = path.join(home, 'Apps');
  const bin = path.join(home, 'bin');
  const files = [
    path.join(bin, 'dsh.cmd'), path.join(bin, 'qwen.cmd'), path.join(bin, 'kimi.exe'),
    path.join(programs, 'Warp', 'Warp.exe'), path.join(programs, 'TRAE CN', 'TRAE.exe'),
  ];
  for (const file of files) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'fixture');
  }
  const extensions = path.join(home, '.vscode', 'extensions');
  for (const [key, publisher, name] of [
    ['github.copilot-chat-1.0.0', 'GitHub', 'copilot-chat'],
    ['saoudrizwan.claude-dev-1.0.0', 'saoudrizwan', 'claude-dev'],
    ['kilocode.kilo-code-1.0.0', 'kilocode', 'kilo-code'],
  ]) {
    await fs.mkdir(path.join(extensions, key), { recursive: true });
    await fs.writeFile(path.join(extensions, key, 'package.json'), JSON.stringify({ publisher, name }));
  }
  await fs.writeFile(path.join(extensions, '.obsolete'), JSON.stringify({ 'kilocode.kilo-code-1.0.0': true }));
  await fs.mkdir(path.join(home, '.agents', 'skills'), { recursive: true });
  const found = await detectAgents({ home, platform: 'win32', env: { PATH: bin, ProgramFiles: programs } });
  assert.deepEqual(found.map(({ id }) => id), ['copilot', 'dsh', 'qwen', 'kimi', 'cline', 'trae-cn', 'warp']);
});

test('includes standalone user Skills while excluding bundled and plugin Skills', async (t) => {
  const home = await fixture(t);
  const context = { home, platform: process.platform, env: {} };
  for (const dir of ['.minimax/skills', '.minimax/.builtin-skills', '.minimax/.internal-skills', '.codex/skills', '.codex/skills/.system']) {
    const file = path.join(home, dir, 'review', 'SKILL.md');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '---\nname: review\ndescription: Checks a patch\n---\n');
  }
  for (const id of ['codex', 'minimax']) {
    const { skills } = await scanSkills(id, context);
    assert.deepEqual(skills.map((skill) => skill.path), [path.join(home, `.${id}`, 'skills', 'review', 'SKILL.md')]);
  }

  const installed = { name: 'review', path: '/example/review/SKILL.md' };
  const builtin = { name: 'review', path: 'skill://review/SKILL.md' };
  const codexRows = [
    installed,
    { name: 'review', scope: 'system' },
    { name: 'review', scope: 'user', pluginId: 'review-kit@example' },
  ];
  assert.deepEqual(normalizeRows('codex', codexRows).map((row) => row.path), [installed.path]);
  assert.deepEqual(normalizeRows('copilot', [installed, { name: 'review', source: 'builtin' }]).map((row) => row.path), [installed.path]);
  assert.deepEqual(normalizeRows('opencode', [installed, builtin, { name: 'review', location: '/builtin/review.md' }]).map((row) => row.path), [installed.path]);
});

test('reads shared skills through directory links and preserves the visible install path', async (t) => {
  const home = await fixture(t);
  const library = path.join(home, 'library', 'review');
  const shared = path.join(home, '.agents', 'skills');
  await fs.mkdir(library, { recursive: true });
  await fs.mkdir(shared, { recursive: true });
  await fs.writeFile(path.join(library, 'SKILL.md'), '\ufeff---\r\nname: review\r\ndescription: >\r\n  Check the patch.\r\n---\r\nInstructions');
  await fs.symlink(library, path.join(shared, 'review'), 'junction');
  await fs.symlink(shared, path.join(shared, 'cycle'), 'junction');

  const context = { home, platform: process.platform, env: {} };
  const { skills } = await scanSkills('opencode', context);
  assert.deepEqual(skills, [{ name: 'review', description: 'Check the patch.', path: path.join(shared, 'review', 'SKILL.md') }]);

  const catalog = await readCatalog({ id: 'opencode', executable: null }, context);
  assert.equal(catalog.source, 'files');
  assert.deepEqual(catalog.skills, skills);
});

test('finds DeepSeek Harness flat skills and reads the active MiniMax profile', async (t) => {
  const home = await fixture(t);
  const dshHome = path.join(home, 'dsh-custom');
  const context = { home, platform: process.platform, env: { DSH_HOME: dshHome, MINIMAX_PROFILE: 'team' } };
  const dshFile = path.join(dshHome, 'skills', 'dsh-local.md');
  const minimaxFile = path.join(home, '.minimax-team', 'skills', 'minimax-local', 'SKILL.md');
  for (const file of [dshFile, minimaxFile]) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '---\nname: local-skill\ndescription: Fixture\n---\n# Local skill');
  }
  assert.deepEqual((await scanSkills('dsh', context)).skills.map(({ path: file }) => file), [dshFile]);
  assert.deepEqual((await scanSkills('minimax', context)).skills.map(({ path: file }) => file), [minimaxFile]);
  const flat = await readLocalSkill(dshFile, true);
  assert.deepEqual(flat.files, ['dsh-local.md']);
  assert.match((await flat.read(flat.entry)).text, /# Local skill/);
});
