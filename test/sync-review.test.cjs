const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { gitServer } = require('./helpers/git.cjs');
const { writeSkill } = require('./helpers/workspace.cjs');
const { createLibrary } = require('../src/main/services/library.cjs');
const { createGitHubBackup } = require('../src/main/services/github-backup.cjs');
const { issueCredentials } = require('../src/main/services/github-credentials.cjs');

async function scenario(t, { failure = () => null, onRetry } = {}) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-review-'));
  t.after(() => fs.rm(folder, { force: true, recursive: true }));
  const remote = await gitServer(folder);
  await remote.seed({ 'README.md': 'Library' });
  let pushes = 0;
  const create = async (name) => {
    const home = path.join(folder, name);
    const library = createLibrary(path.join(home, 'library'), {
      context: { home, env: {}, platform: process.platform },
      fetchSkill: async ({ skill }, dest) => {
        await writeSkill(dest, skill);
        return { name: skill, description: 'Example' };
      },
    });
    await fs.mkdir(library.directory, { recursive: true });
    const file = path.join(home, 'github-backup.json');
    const clientId = 'TestClient12345';
    await fs.writeFile(file, JSON.stringify({
      login: 'sample', repositoryId: 55, ...issueCredentials(clientId, { access_token: 'fixture' }),
    }), { flag: 'wx' }).catch((error) => { if (error.code !== 'EEXIST') throw error; });
    const backup = createGitHubBackup({
      directory: home, library, clientId, onRetry, installedAgents: async () => ['codex'],
      request: async (url, options) => {
        const error = failure(url);
        if (error) return error;
        if (!url.includes('.git/')) return Response.json({ private: true, id: 55, default_branch: 'main' });
        if (url.endsWith('/git-receive-pack')) pushes++;
        return remote.request(url, options);
      },
    });
    return { home, library, backup, file: (name) => path.join(library.directory, name) };
  };
  return { folder, remote, create, pushes: () => pushes };
}

test('automatic sync waits five hours from the last success across restarts and manual syncs', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const hour = 60 * 60 * 1000;
  const { create, pushes } = await scenario(t);
  const { backup, file } = await create('timer');
  await fs.writeFile(file('notes'), 'first');
  assert.equal(await backup.tick(), 5 * hour);
  assert.equal(pushes(), 0);
  const first = await backup.sync();
  await backup.approve(first.review.token, []);
  assert.equal(pushes(), 1);

  await fs.writeFile(file('notes'), 'second');
  t.mock.timers.tick(4 * hour);
  const restarted = (await create('timer')).backup;
  assert.equal(await restarted.tick(), hour);
  assert.equal(pushes(), 1);
  t.mock.timers.tick(hour - 1);
  assert.equal(await restarted.tick(), 1);
  t.mock.timers.tick(1);
  assert.equal(await restarted.tick(), 5 * hour);
  assert.equal(pushes(), 2);

  t.mock.timers.tick(hour);
  await fs.writeFile(file('notes'), 'manual');
  assert.equal((await restarted.sync()).notice.kind, 'success');
  assert.equal(pushes(), 3);
  t.mock.timers.tick(4 * hour);
  assert.equal(await restarted.tick(), hour);
  await fs.writeFile(file('notes'), 'after sleep');
  t.mock.timers.tick(10 * hour);
  assert.equal(await restarted.tick(), 5 * hour);
  assert.equal(pushes(), 4);
  assert.equal(await restarted.tick(), 5 * hour);
  assert.equal(pushes(), 4);
});

test('temporary sync failures retry after 1, 5 and 15 minutes, then return to the five-hour interval', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const minute = 60_000;
  const normal = 300 * minute;
  let offline = false;
  let requests = 0;
  const { create, pushes } = await scenario(t, { failure: () => {
    requests++;
    if (offline) return new Response(null, { status: 503 });
  } });
  const { backup, file } = await create('timed');
  await fs.writeFile(file('notes'), 'initial');
  const first = await backup.sync();
  const { lastSync } = await backup.approve(first.review.token, []);
  await fs.writeFile(file('notes'), 'pending');
  t.mock.timers.tick(normal);
  offline = true;
  for (const delay of [minute, 5 * minute, 15 * minute, normal]) {
    assert.equal(await backup.tick(), delay);
    const status = await backup.status();
    assert.equal(status.retryAt, Date.now() + delay);
    assert.equal(status.lastSync, lastSync);
    const count = requests;
    t.mock.timers.tick(delay - 1);
    assert.equal(await backup.tick(), 1);
    assert.equal(requests, count);
    t.mock.timers.tick(1);
  }
  offline = false;
  assert.equal(await backup.tick(), normal);
  assert.equal((await backup.status()).retryAt, null);
  assert.equal(pushes(), 2);
});

test('manual Git transport failures reschedule the timer but sign-in and initial uploads never retry unattended', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const scheduled = [];
  let failure = 'offline';
  const { create } = await scenario(t, {
    onRetry: (delay) => scheduled.push(delay),
    failure: (url) => {
      if (failure === 'offline' && url.includes('.git/')) throw new TypeError('fetch failed');
      if (failure === 'unauthorized') return new Response(null, { status: 401 });
    },
  });
  const { backup, file } = await create('manual');
  await fs.writeFile(file('notes'), 'initial');
  assert.equal((await backup.sync()).retryAt, null);
  failure = null;
  const first = await backup.sync();
  await backup.approve(first.review.token, []);
  failure = 'offline';
  assert.equal((await backup.sync()).retryAt, Date.now() + 60_000);
  assert.deepEqual(scheduled, [60_000]);
  failure = null;
  t.mock.timers.tick(60_000);
  await backup.tick();
  assert.equal((await backup.status()).notice.kind, 'success');
  failure = 'unauthorized';
  const status = await backup.sync();
  assert.equal(status.reauthorizationRequired, true);
  assert.equal(status.retryAt, null);
  assert.deepEqual(scheduled, [60_000]);
});

test('first upload covers dotfiles and ignored files; approvals expire after edits; new credential-like files pause scheduled sync', async (t) => {
  const { remote, create, pushes } = await scenario(t);
  const { home, file, backup } = await create('one');
  await fs.writeFile(file('.gitignore'), '*.dat');
  await fs.writeFile(file('sample.dat'), 'content');
  await fs.writeFile(file('.env'), 'placeholder-value');
  let state = await backup.sync();
  assert.equal(state.review.flagged, 1);
  const scope = backup.review(state.review.token);
  assert.deepEqual(scope.files.map((entry) => entry.path), ['.env', '.gitignore', '.skills-father.yml', 'sample.dat']);
  assert(!JSON.stringify(scope).includes('placeholder-value'));
  await fs.writeFile(file('sample.dat'), 'changed');
  const old = state.review.token;
  state = await backup.approve(old, []);
  assert(state.review.stale);
  assert.equal(pushes(), 0);
  await assert.rejects(backup.approve(old, []), /review changed/);
  await fs.unlink(file('.env'));
  state = await backup.sync();
  assert.equal(state.review.flagged, 0);
  const approved = await backup.approve(state.review.token, []);
  assert.equal(approved.notice.kind, 'success');
  assert.equal(pushes(), 1);
  assert.equal(remote.git('show', 'HEAD:sample.dat').toString(), 'changed');

  const saved = path.join(home, 'github-backup.json');
  const connection = JSON.parse(await fs.readFile(saved));
  await fs.writeFile(saved, JSON.stringify({ ...connection, lastSync: new Date(0).toISOString() }));
  await fs.writeFile(file('prefs.conf'), 'API_KEY=example-value-for-tests');
  await backup.tick();
  const pending = await backup.status();
  assert.equal(pending.review.flagged, 1);
  assert.equal(pushes(), 1);
  assert.equal(pending.history[0].kind, 'review');
  assert(!JSON.stringify(pending).includes('example-value-for-tests'));
  await backup.tick();
  assert.equal((await backup.status()).review.token, pending.review.token);
  const again = await create('one');
  assert((await again.backup.status()).history.some((row) => row.kind === 'success'));
  await again.backup.tick();
  const review = (await again.backup.status()).review;
  assert.equal(review.flagged, 1);
  const denied = await again.backup.approve(review.token, []);
  assert.match(denied.notice.text, /flagged files/);
  assert.equal(pushes(), 1);
  const accepted = await again.backup.approve(review.token, [], true);
  assert.equal(accepted.notice.kind, 'success');
  assert.equal(pushes(), 2);
});

test('two profiles resolve concurrent edits per file, export either side, preserve both copies and keep preset links', async (t) => {
  const { folder, remote, create, pushes } = await scenario(t);
  const a = await create('a');
  const b = await create('b');
  await a.library.install({ provider: 'skills-sh', repo: 'org/demo', skill: 'example' }, 'review');
  await a.library.applyPreset('codex', 'review', true);
  const file = 'example/SKILL.md';
  await fs.writeFile(a.file('note.txt'), 'base');
  await a.backup.approve((await a.backup.sync()).review.token, []);
  assert.equal((await b.backup.sync()).notice.kind, 'success');
  const link = path.join(b.home, '.codex', 'skills', 'example');
  await fs.access(link);
  for (const [device, label] of [[a, 'remote'], [b, 'local']]) {
    await fs.appendFile(device.file(file), label + '\n');
    await fs.writeFile(device.file('note.txt'), label);
  }
  await a.backup.sync();
  const before = pushes();
  const state = await b.backup.sync();
  const { token } = state.review;
  assert.equal(state.review.conflicts, 2);
  const detail = b.backup.review(token);
  assert.deepEqual(detail.conflicts.map(({ path }) => path), [file, 'note.txt']);
  const diff = await b.backup.compare(token, file);
  assert(diff.lines.some((line) => line.kind === 'remove' && line.text === 'local'));
  assert(diff.lines.some((line) => line.kind === 'add' && line.text === 'remote'));
  await assert.rejects(b.backup.approve(token, []), /every conflict/);
  await assert.rejects(b.backup.exportCopy(token, file, 'remote', b.library.directory), /outside/);
  const exported = await b.backup.exportCopy(token, file, 'local', folder);
  assert.match(await fs.readFile(exported, 'utf8'), /local/);
  assert.equal(pushes(), before);
  assert.match(await fs.readFile(b.file(file), 'utf8'), /local/);
  const resolved = await b.backup.approve(token, [{ path: file, side: 'remote' }, { path: 'note.txt', side: 'local' }]);
  assert.equal(resolved.notice.kind, 'success');
  assert.equal(resolved.review, null);
  assert.equal(remote.git('show', 'HEAD:note.txt').toString(), 'local');
  assert.match(await fs.readFile(path.join(link, 'SKILL.md'), 'utf8'), /remote/);
  const repeated = await b.backup.sync();
  assert.deepEqual(repeated.history, resolved.history);
  const saved = await b.backup.copies(repeated.history[0].copies);
  assert.match(await fs.readFile(path.join(saved, 'local', file), 'utf8'), /local/);
  assert.match(await fs.readFile(path.join(saved, 'remote', file), 'utf8'), /remote/);
  await a.backup.sync();
  assert.equal(await fs.readFile(a.file('note.txt'), 'utf8'), 'local');
});

test('an upstream change after comparison invalidates the entire decision and keeps the local content', async (t) => {
  const { create } = await scenario(t);
  const a = await create('a');
  const b = await create('b');
  await fs.writeFile(a.file('notes'), 'v1');
  await a.backup.approve((await a.backup.sync()).review.token, []);
  await b.backup.sync();
  await fs.writeFile(a.file('notes'), 'v2');
  await fs.writeFile(b.file('notes'), 'local');
  await a.backup.sync();
  const conflict = await b.backup.sync();
  await fs.writeFile(a.file('notes'), 'v3');
  await a.backup.sync();
  const result = await b.backup.approve(conflict.review.token, [{ path: 'notes', side: 'remote' }]);
  assert(result.review.stale);
  assert.equal(await fs.readFile(b.file('notes'), 'utf8'), 'local');
});

test('pulling a change saves the replaced skill as one restorable local version without changing deployment', async (t) => {
  const { create } = await scenario(t);
  const a = await create('first');
  const b = await create('second');
  const { skills: [{ id }] } = await a.library.install({ provider: 'skills-sh', repo: 'org/demo', skill: 'example' }, 'design');
  await a.library.applyPreset('codex', 'design', true);
  await a.backup.approve((await a.backup.sync()).review.token, []);
  await b.backup.sync();
  assert.deepEqual(await b.library.versions(id), []);
  const original = await fs.readFile(b.file('example/SKILL.md'), 'utf8');
  await fs.appendFile(a.file('example/SKILL.md'), '\nEdit from another machine\n');
  await a.backup.sync();
  assert.equal((await b.backup.sync()).notice.kind, 'success');
  assert.match(await fs.readFile(b.file('example/SKILL.md'), 'utf8'), /another machine/);
  await b.backup.sync();
  const versions = await b.library.versions(id);
  assert.equal(versions.length, 1);
  assert.equal(versions[0].reason, 'sync');
  const restore = await b.library.previewRestore(id, versions[0].token);
  assert.deepEqual(restore.changes, [{ path: 'SKILL.md', status: 'changed' }]);
  await b.library.applyUpdate(id, restore.token);
  assert.equal(await fs.readFile(b.file('example/SKILL.md'), 'utf8'), original);
  assert.equal((await b.library.appliedSkills('codex'))[0].id, id);
});

test('sensitive configuration is flagged without storing parser excerpts or rendering its values in file comparisons', async (t) => {
  const { suspect, safeSyncMessage } = require('../src/main/services/sensitive.cjs');
  const { compareDirectories } = require('../src/main/services/file-diff.cjs');
  const { folder } = await scenario(t);
  const before = path.join(folder, 'before');
  const after = path.join(folder, 'after');
  await fs.mkdir(before);
  await fs.mkdir(after);
  const example = JSON.stringify({ api_key: 'example-only-placeholder' });
  await fs.writeFile(path.join(after, 'options.json'), example);
  assert(suspect('options.json', Buffer.from(example)));
  assert(suspect('docs/.env.example', Buffer.alloc(0)));
  assert(!suspect('SKILL.md', Buffer.from('Get the token from an environment variable.')));
  const change = await compareDirectories(before, after);
  assert.equal(change.diffs[0].kind, 'sensitive');
  assert(!JSON.stringify(change).includes('example-only-placeholder'));
  assert.equal(safeSyncMessage(new Error('Invalid YAML\n' + example)), 'GitHub sync failed.');
  assert.equal(safeSyncMessage(new Error('Bearer example')), 'GitHub sync failed.');
  assert.equal(safeSyncMessage(new Error('GitHub request failed (HTTP 503).')), 'GitHub request failed (HTTP 503).');
});

test('a file removed from disk still requires review when an unpublished Git commit contains it', async (t) => {
  const { create, pushes, remote } = await scenario(t);
  const { backup, library, file } = await create('local');
  const initial = await backup.sync();
  await backup.approve(initial.review.token, []);
  const before = pushes();
  const tip = remote.git('rev-parse', 'HEAD').toString();
  const git = require('isomorphic-git');
  const repo = { dir: library.directory, fs: require('node:fs') };
  const author = { name: 'Example', email: 'example@example.org' };
  await fs.writeFile(file('old.conf'), 'api_key=example-value-for-history');
  await git.add({ ...repo, filepath: 'old.conf' });
  const commit = await git.commit({ ...repo, author, message: 'Local change' });
  await fs.unlink(file('old.conf'));
  await git.remove({ ...repo, filepath: 'old.conf' });
  await git.commit({ ...repo, author, message: 'Remove from worktree' });
  const state = await backup.sync();
  assert.equal(pushes(), before);
  assert.equal(state.review.flagged, 1);
  const scope = backup.review(state.review.token);
  assert.deepEqual(scope.files, [{ path: 'old.conf', action: 'history', commit, sensitive: true }]);
  assert(!JSON.stringify(scope).includes('example-value-for-history'));
  assert.equal((await backup.approve(state.review.token, [])).notice.kind, 'error');
  assert.equal(remote.git('rev-parse', 'HEAD').toString(), tip);
  assert.equal(pushes(), before);
});
