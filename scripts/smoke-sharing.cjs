// Run against compiled desktop code, with the real preload and IPC boundary.
// Every write targets a new profile, a disposable bare Git remote or the in-memory API.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { _electron: electron } = require('playwright-core');
const { createLibrary } = require('../src/main/services/library.cjs');
const { account } = require('../test/helpers/sharing.cjs');
const { source, writeSkill } = require('../test/helpers/workspace.cjs');
const chinese = require('../src/renderer/locales/zh-CN.json');
const notices = require('../src/renderer/locales/zh-CN-notices.json');

const root = path.resolve(__dirname, '..');

async function launch(t) {
  const temporary = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'sf-sharing-')));
  const profile = path.join(temporary, 'profile');
  const home = path.join(temporary, 'home');
  const bin = path.join(home, 'bin');
  const env = {
    ...process.env, ELECTRON_RENDERER_URL: '', HOME: home, USERPROFILE: home, CFFIXED_USER_HOME: home,
    PATH: bin + path.delimiter + process.env.PATH, CODEX_HOME: path.join(home, '.codex'),
    OPENCODE_CONFIG_DIR: path.join(home, '.config', 'opencode'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    DSH_HOME: path.join(home, '.dsh'), DSH_AGENTS_HOME: path.join(home, '.agents'), XDG_CONFIG_HOME: path.join(home, '.config'),
    SKILLS_FATHER_GITHUB_PROXY: 'http://127.0.0.1:1',
  };
  let app;
  t.after(async () => {
    try { await app?.close(); }
    finally { await fs.rm(temporary, { recursive: true, force: true, maxRetries: 3 }); }
  });
  await fs.mkdir(bin, { recursive: true });
  const windows = process.platform === 'win32';
  await fs.writeFile(path.join(bin, windows ? 'codex.cmd' : 'codex'), windows ? '@exit /b 1\r\n' : '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  await fs.mkdir(path.join(env.CODEX_HOME, 'skills'), { recursive: true });
  const library = createLibrary(path.join(profile, 'library'), {
    context: { home, env, platform: process.platform },
    fetchSkill: async ({ skill }, dir) => {
      await writeSkill(dir, skill);
      return { name: skill, description: 'Desktop fixture', origin: { folder: 'skills/' + skill, revision: '1'.repeat(40) } };
    },
  });
  await library.install(source('design-guide'), 'design');
  await library.install(source('custom-brush'), 'design');
  await library.install(source('private-doc'), 'writing');
  await fs.appendFile(path.join(library.directory, 'custom-brush', 'SKILL.md'), 'Custom content');
  app = await electron.launch({ executablePath: require('electron'), args: ['--user-data-dir=' + profile, root], env });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  const state = await app.evaluate(async ({ session, app, shell }, { root, temporary }) => {
    const load = process.getBuiltinModule('node:module').createRequire(root + '/package.json');
    const { gitServer } = load('./test/helpers/git.cjs');
    const { gitHub, catalog, ref } = load('./test/helpers/sharing.cjs');
    const { zipFiles } = load('./test/helpers/zip.cjs');
    const api = gitHub();
    const remote = await gitServer(temporary);
    const select = (name) => api.set('alice', catalog('alice', [ref(name, 'publisher/collection'), ref('design-guide')], 'Frontend'));
    const local = load('node:fs/promises');
    const paths = load('node:path');
    const trashed = [];
    const moveToTrash = async (file) => {
      const relative = paths.relative(temporary, await local.realpath(file));
      if (paths.isAbsolute(relative) || relative.startsWith('..')) throw new Error('Unexpected desktop path');
      await local.rename(file, paths.join(temporary, 'trash-' + trashed.length));
      trashed.push(paths.basename(file));
    };
    shell.trashItem = moveToTrash;
    if (shell.trashItem !== moveToTrash) throw new Error('The isolated trash fixture is unavailable.');
    select('remote-skill');
    const network = session.fromPartition('github-backup');
    network.fetch = (url, options) => new URL(url).hostname === 'github.com'
      ? remote.request(url, options) : api.request(url, options);
    globalThis.fetch = async (url, options = {}) => {
      if (new Headers(options.headers).has('authorization')) throw new Error('Unexpected authorization on a package request.');
      if (new URL(url).hostname !== 'codeload.github.com') return new Response(null, { status: 404 });
      const bundle = {};
      for (const name of ['remote-skill', 'second-skill']) {
        bundle['skills/' + name + '/SKILL.md'] = '---\nname: ' + name + '\ndescription: Installed from upstream\n---\nPublic example\n';
      }
      return new Response(zipFiles(bundle));
    };
    globalThis.fixture = { api, select, trashed, remote };
    return { profile: app.getPath('userData'), codex: process.env.CODEX_HOME };
  }, { root, temporary });
  assert.equal(await fs.realpath(state.profile), await fs.realpath(profile));
  assert.equal(state.codex, env.CODEX_HOME);
  return { page, app, profile, document: (name) => fs.readFile(path.join(env.CODEX_HOME, 'skills', name, 'SKILL.md'), 'utf8') };
}

test('E01 Given an isolated desktop When users cancel or approve changes Then retire only reviewed exclusive files and owned links', async (t) => {
  const { app, page, profile, document: read } = await launch(t);
  const errors = [];
  page.on('pageerror', (issue) => errors.push(issue.message));
  const button = (name, parent = page) => parent.getByRole('button', { name: chinese[name] || name, exact: true });
  const dialog = page.getByRole('dialog');
  await button('Subscriptions').click();
  await page.getByText(chinese['Connect GitHub to share or subscribe.']).waitFor();
  await fs.writeFile(path.join(profile, 'github-backup.json'), JSON.stringify(account));
  const status = await page.evaluate(async () => {
    const desktop = window.skillsFather;
    const first = await desktop.syncLibrary();
    return first.review?.first ? desktop.approveSync(first.review.token, []) : first;
  });
  assert(!JSON.stringify(status).includes(account.accessToken));
  assert.equal(status.notice?.kind, 'success');

  await page.reload();
  const library = page.locator('button[title="' + chinese.Library + '"]');
  await library.click();
  await button('Share presets').click();
  await dialog.locator('.share-options label').filter({ hasText: chinese.Design }).click();
  await button('Review publication', dialog).click();
  await dialog.getByText('skills/custom-brush/SKILL.md').waitFor();
  assert(!(await dialog.innerText()).includes('private-doc'));
  await button('Publish to GitHub', dialog).click();
  await button('Copy link', dialog).waitFor();
  await button('Done', dialog).click();
  const files = await app.evaluate(() => [...globalThis.fixture.api.repos.get('sample').files.keys()].sort());
  assert.deepEqual(files, ['README.md', 'skills-father.yml', 'skills/custom-brush/SKILL.md']);

  await button('Subscriptions').click();
  for (const action of ['Cancel', 'Subscribe']) {
    await button('Add subscription').click();
    await dialog.getByRole('textbox').fill('alice');
    await button('Review subscription', dialog).click();
    await button(action, dialog).click();
    if (action === 'Cancel') assert.equal(await page.locator('.subscription-group').count(), 0);
  }
  const section = page.locator('.subscription-group');
  await section.waitFor();
  assert.equal(await section.getByLabel(chinese['Read-only preset'] || 'Read-only preset', { exact: true }).count(), 1);
  await assert.rejects(read('remote-skill'), { code: 'ENOENT' });
  await page.locator('.rail-agents button').filter({ hasText: 'Codex' }).first().click();
  await button('@alice / Frontend').click();
  await page.locator('.skill-grid').getByText('remote-skill', { exact: true }).first().waitFor();
  assert.match(await read('remote-skill'), /Public example/);

  await app.evaluate(() => { globalThis.fixture.select('second-skill'); });
  await button('Subscriptions').click();
  await button('Check subscriptions').click();
  await button('Review changes').click();
  await dialog.getByText('second-skill', { exact: true }).first().waitFor();
  await dialog.getByText(chinese['Remove from library: {names}'].replace('{names}', 'remote-skill')).waitFor();
  await button('Cancel', dialog).click();
  assert.match(await read('remote-skill'), /Public example/);
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.trashed), []);
  await button('Review changes').click();
  await button('Apply changes', dialog).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.match(await read('second-skill'), /Public example/);
  await assert.rejects(read('remote-skill'), { code: 'ENOENT' });
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.trashed), ['remote-skill']);
  await button('Unsubscribe').click();
  await dialog.getByText(chinese['Remove from library: {names}'].replace('{names}', 'second-skill')).waitFor();
  await dialog.getByText(chinese['Still used by other presets: {names}'].replace('{names}', 'design-guide')).waitFor();
  // An edit after preview invalidates consent. Retrying must re-open the
  // unsubscribe review for the same owner and leave the files alone.
  await fs.appendFile(path.join(profile, 'library', 'skills', 'second-skill', 'SKILL.md'), 'Local edit');
  await button('Unsubscribe', dialog).click();
  await dialog.getByText(notices['The subscription changed. Review it again.']).waitFor();
  assert.equal(await dialog.getByRole('textbox').count(), 0);
  assert.match(await read('second-skill'), /Local edit/);
  await button('Retry', dialog).click();
  await dialog.getByText(chinese['Includes local edits: {names}'].replace('{names}', 'second-skill')).waitFor();
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.trashed), ['remote-skill']);
  await button('Unsubscribe', dialog).click();
  await page.locator('.subscription-empty').waitFor();
  await assert.rejects(read('second-skill'), { code: 'ENOENT' });
  await library.click();
  await page.locator('.skill-grid').getByText('design-guide', { exact: true }).waitFor();
  assert.equal(await page.locator('.skill-grid').getByText('second-skill', { exact: true }).count(), 0);
  assert.deepEqual(await app.evaluate(() => globalThis.fixture.trashed), ['remote-skill', 'second-skill']);
  const final = await page.evaluate(() => window.skillsFather.library());
  assert.deepEqual(final.skills.map((skill) => skill.name).sort(), ['custom-brush', 'design-guide', 'private-doc']);
  assert.equal(final.subscriptions.length, 0);
  assert.deepEqual(errors, []);
});

test('E02 Given legacy private files When the owner reviews and approves migration Then preserve edited skills and show how the latest sync stored them', async (t) => {
  const { app, page, profile } = await launch(t);
  const errors = [];
  page.on('pageerror', (issue) => errors.push(issue.message));
  const button = (key, parent = page) => parent.getByRole('button', { name: chinese[key] || key, exact: true });
  const dialog = page.getByRole('dialog');
  const { tags, skills, presets } = JSON.parse(await fs.readFile(path.join(profile, 'library/library.json'), 'utf8'));
  const files = { '.skills-father.yml': require('yaml').stringify({ tags, skills, presets }, { lineWidth: 0 }) };
  for (const { name } of skills) {
    files[name + '/SKILL.md'] = await fs.readFile(path.join(profile, 'library/skills', name, 'SKILL.md'), 'utf8');
  }
  const head = await app.evaluate(async (_, files) => {
    const { remote } = globalThis.fixture;
    await remote.seed(files);
    return remote.git('rev-parse', 'HEAD').toString().trim();
  }, files);
  const cache = path.join(profile, 'library/skills/design-guide/scripts/__pycache__/guide.cpython-313.pyc');
  await fs.mkdir(path.dirname(cache), { recursive: true });
  await fs.writeFile(cache, 'Generated bytecode');
  await fs.writeFile(path.join(profile, 'github-backup.json'), JSON.stringify({ ...account, gitHead: head, lastSync: new Date().toISOString() }));
  await page.reload();
  await button('GitHub sync').click();
  await button('Sync now').click();
  await button('Review changes').click();
  const heading = chinese['Upgrade private sync'] || 'Upgrade private sync';
  await dialog.getByText(heading, { exact: true }).waitFor({ timeout: 3000 });
  await dialog.getByText('design-guide', { exact: true }).waitFor();
  await dialog.getByText('private-doc', { exact: true }).waitFor();
  const folders = dialog.locator('.sync-references');
  assert.deepEqual(await folders.nth(0).locator('li').allTextContents(), ['design-guide', 'private-doc']);
  assert.deepEqual(await folders.nth(1).locator('li').allTextContents(), ['custom-brush']);
  await button('Cancel', dialog).click();
  assert.equal(await app.evaluate(() => globalThis.fixture.remote.git('rev-parse', 'HEAD').toString().trim()), head);
  await button('Review changes').click();
  await button('Upgrade and sync', dialog).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByText(chinese['By reference {references} · Full files {files}'].replace('{references}', '2').replace('{files}', '1')).waitFor();
  const tree = await app.evaluate(() => globalThis.fixture.remote.git('ls-tree', '-r', '--name-only', 'HEAD').toString().trim().split('\n'));
  assert.deepEqual(tree, ['.skills-father.yml', 'custom-brush/SKILL.md']);
  assert.equal(await fs.readFile(cache, 'utf8'), 'Generated bytecode');
  for (const { name } of skills) assert.equal(await fs.readFile(path.join(profile, 'library/skills', name, 'SKILL.md'), 'utf8'), files[name + '/SKILL.md']);
  assert.deepEqual(errors, []);
});
