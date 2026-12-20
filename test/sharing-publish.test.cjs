const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const yaml = require('yaml');
const { shared, repoUrl, account } = require('./helpers/sharing.cjs');
const { writeSkill } = require('./helpers/workspace.cjs');
const { localSkillTrashTarget } = require('../src/main/services/inventory.cjs');

function manifest(repo) {
  return yaml.parse(repo.files.get('skills-father.yml').bytes.toString());
}

async function publisher(t) {
  const fixture = await shared(t);
  await fixture.install('one', 'design');
  await fixture.sync();
  return fixture;
}

test('P01 Given no sign-in or private baseline When selecting public presets Then require a completed sync', async (t) => {
  const { backup, gh, connection } = await shared(t, { login: false });
  await assert.rejects(backup.previewPublication(['design']), /GitHub/);
  await fs.writeFile(connection, JSON.stringify(account));
  await assert.rejects(backup.previewPublication(['design']), /sync/i);
  assert.deepEqual(gh.writes, []);
});

test('P02 Given a private library When syncing normally Then no public request is made', async (t) => {
  const { backup, gh, library } = await publisher(t);
  assert.equal((await backup.status()).publication.state, 'idle');
  assert(!((await library.list()).sharing?.tags.length));
  assert(gh.requests.every(({ pathname }) => pathname.endsWith('/skills-father-backup')));
});

test('P03 Given selected presets When reviewing without confirmation Then show the destination and exact scope without writing', async (t) => {
  const { backup, gh, install, library } = await publisher(t);
  await install('other', 'review');
  const before = await library.list();
  const plan = await backup.previewPublication(['design']);
  assert.equal(plan.url, repoUrl);
  assert.equal(plan.presets[0].skills[0].source, 'github:owner/example/one');
  assert.deepEqual(plan.files, []);
  assert(!JSON.stringify(plan).includes('other'));
  assert(!JSON.stringify(plan).includes(account.accessToken));
  assert.deepEqual(await library.list(), before);
  assert.deepEqual(gh.writes, []);
});

test('P04 Given explicit approval When publishing Then create an independent public commit after private sync', async (t) => {
  const { gh, library, remote, install, publish, backup } = await publisher(t);
  const { skills } = await install('hidden', 'review');
  await library.applyPreset('codex', 'design', true);
  const repo = await publish();
  assert.deepEqual([...repo.files.keys()].sort(), ['README.md', 'skills-father.yml']);
  assert.equal(manifest(repo).version, 1);
  assert.equal(manifest(repo).owner, 'sample');
  assert.equal(repo.commits.size, 1);
  const contents = [...repo.files.values()].map(({ bytes }) => bytes.toString()).join('\n');
  assert.match(contents, /github:owner\/example\/one/);
  for (const secret of ['hidden', 'codex', skills[0].id, account.accessToken, 'skills-father-backup', 'Release 1']) {
    assert(!contents.includes(secret), secret);
  }
  assert.equal(gh.writes.filter((item) => item.pathname === '/user/repos').length, 1);
  const privateState = yaml.parse(remote.git('show', 'HEAD:.skills-father.yml').toString());
  assert.deepEqual(privateState.sharing.tags, ['design']);
  assert.equal((await backup.status()).publication.url, repoUrl);
  assert.deepEqual((await library.list()).deployed.codex, [skills[0].id]);
});

test('P05 Given unmodified upstream skills When projecting Then publish provider references only', async (t) => {
  const { library, sync, publish } = await shared(t);
  await library.install({ provider: 'skills-sh', repo: 'owner/example', skill: 'one', folder: 'ui/one', ref: 'stable' }, 'design');
  await library.install({ provider: 'skillhub', name: '@vendor/two', version: '2.0' }, 'design');
  await library.install({ provider: 'well-known', host: 'example.org', skill: 'three' }, 'design');
  await sync();
  const repo = await publish();
  const items = manifest(repo).presets[0].skills;
  assert.deepEqual(items.map((s) => s.source).sort(), ['github:owner/example/one', 'skillhub:@vendor/two', 'well-known:example.org/three']);
  assert.equal(items.find((s) => s.name === 'one').folder, 'ui/one');
  assert.equal(items.find((s) => s.name === 'one').ref, 'stable');
  assert.equal(repo.files.size, 2);
});

test('P06 Given local and customized skills When approving the file list Then preserve actual files and executable bits', async (t) => {
  const { library, place, backup, publish, root, context } = await publisher(t);
  const file = await writeSkill(place('codex', 'personal'), 'personal', 'Original writing');
  const selected = await localSkillTrashTarget('codex', file, root, context);
  await library.importLocal('codex', file, 'design', selected, ['codex']);
  await fs.writeFile(path.join(library.directory, 'one', 'run.sh'), 'echo ok', { mode: 0o755 });
  const asset = Buffer.from([0, 10, 255, 42]);
  await fs.writeFile(path.join(library.directory, 'personal', 'logo.png'), asset);
  await fs.writeFile(path.join(library.directory, 'unrelated'), 'never shared');
  const plan = await backup.previewPublication(['design']);
  assert.deepEqual(plan.files.slice().sort(), ['skills/one/SKILL.md', 'skills/one/run.sh', 'skills/personal/SKILL.md', 'skills/personal/logo.png']);
  assert(!JSON.stringify(plan).includes(root));
  const repo = await publish();
  assert(manifest(repo).presets[0].skills.every(({ source }) => source === 'bundled'));
  assert.deepEqual(repo.files.get('skills/personal/logo.png').bytes, asset);
  if (process.platform !== 'win32') assert.equal(repo.files.get('skills/one/run.sh').mode, '100755');
  assert(!repo.files.has('unrelated'));
});

test('P07 Given dangerous files When preparing public content Then refuse secrets, links and nested Git files', async (t) => {
  const { library, gh, backup } = await publisher(t);
  const dir = path.join(library.directory, 'one');
  for (const [name, bytes] of [['.env', 'hidden'], ['config.txt', 'token=private-key-for-testing'], ['.git/config', 'data']]) {
    const file = path.join(dir, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
    await assert.rejects(backup.previewPublication(['design']), /sensitive|unsafe|publish/i);
    await fs.rm(path.join(dir, name.split('/')[0]), { recursive: true });
  }
  if (process.platform !== 'win32') {
    await fs.symlink('SKILL.md', path.join(dir, 'also.md'));
    await assert.rejects(backup.previewPublication(['design']), /link|unsafe|publish/i);
  }
  assert.deepEqual(gh.writes, []);
});

test('P08 Given a changed file or replayed token When confirming Then require a new preview', async (t) => {
  const { library, backup, gh } = await publisher(t);
  const changed = await backup.previewPublication(['design']);
  await fs.appendFile(path.join(library.directory, 'one', 'SKILL.md'), 'edit');
  await assert.rejects(backup.publish(changed.token), /changed|review/i);
  assert.deepEqual(gh.writes, []);
  const current = await backup.previewPublication(['design']);
  await backup.publish(current.token);
  await assert.rejects(backup.publish(current.token), /changed|review/i);
});

test('P09 Given public references When adding, renaming and removing Then sync the selection and skip redundant commits', async (t) => {
  const { publish, install, sync, library } = await publisher(t);
  const repo = await publish();
  const id = manifest(repo).presets[0].id;
  await sync();
  assert.equal(repo.commits.size, 1);
  const { skills } = await install('two', 'design');
  await library.editTag('design', 'Better design');
  await sync();
  assert.equal(repo.commits.size, 2);
  assert.equal(manifest(repo).presets[0].id, id);
  assert.equal(manifest(repo).presets[0].name, 'Better design');
  assert.equal(manifest(repo).presets[0].skills.length, 2);
  await library.editSkillTag(skills[0].id, 'review');
  await sync();
  assert.deepEqual(manifest(repo).presets[0].skills.map((s) => s.name), ['two']);
});

test('P10 Given unreviewed bundle changes When private sync succeeds Then pause public writes until reapproved', async (t) => {
  const { publish, library, sync, remote } = await publisher(t);
  const repo = await publish();
  const file = path.join(library.directory, 'one', 'SKILL.md');
  for (const change of ['New file content', 'Yet another revision']) {
    const head = repo.head;
    await fs.appendFile(file, change);
    assert.equal((await sync()).publication.state, 'review');
    assert.equal(repo.head, head);
    assert(remote.git('show', 'HEAD:one/SKILL.md').toString().endsWith(change));
    await publish();
    assert(repo.files.get('skills/one/SKILL.md').bytes.toString().endsWith(change));
  }
});

test('P11 Given multiple published presets When hiding all Then clear the public tree without touching local files or history', async (t) => {
  const { publish, install, library, place, sync } = await publisher(t);
  await install('two', 'review');
  await library.applyPreset('codex', 'design', true);
  await fs.appendFile(path.join(library.directory, 'one', 'SKILL.md'), 'customized');
  const repo = await publish(['design', 'review']);
  await publish(['review']);
  assert.equal(manifest(repo).presets.length, 1);
  assert.equal(repo.files.size, 2);
  await publish([]);
  assert.deepEqual(manifest(repo).presets, []);
  assert.equal(repo.commits.size, 3);
  assert((await fs.readFile(place('codex', 'one', 'SKILL.md'), 'utf8')).endsWith('customized'));
  await sync();
  assert.equal(repo.commits.size, 3);
});

test('P12 Given a reserved-name collision or private target When publishing Then never replace another repository', async (t) => {
  const { backup, gh } = await publisher(t);
  const repo = gh.set('sample');
  for (const privateValue of [true, false]) {
    repo.info.private = privateValue;
    await assert.rejects(backup.previewPublication(['design']), /repository/i);
  }
  assert.deepEqual(gh.writes, []);
});

test('P13 Given a missing, replaced or externally changed target When auto publishing Then refuse unsafe writes and never force a ref', async (t) => {
  const { publish, install, sync, gh } = await publisher(t);
  const repo = await publish();
  await install('more', 'design');
  const before = gh.writes.length;
  const oldHead = repo.head;
  repo.head = 'd'.repeat(40);
  assert.equal((await sync()).publication.state, 'error');
  repo.head = oldHead;
  repo.info.id++;
  assert.equal((await sync()).publication.state, 'error');
  repo.info.id--;
  assert.equal(gh.writes.length, before);
  gh.race = true;
  assert.equal((await sync()).publication.state, 'error');
  assert.equal(repo.head, oldHead);
  gh.race = false;
  gh.repos.delete('sample');
  assert.equal((await sync()).publication.state, 'error');
  assert(!gh.repos.has('sample'));
  const next = await publish();
  assert.notEqual(next.info.id, repo.info.id);
});

test('P14 Given a private review or outage When syncing Then never advance the public branch', async (t) => {
  const { publish, install, library, gh, backup } = await publisher(t);
  const repo = await publish();
  await install('more', 'design');
  const before = gh.writes.length;
  gh.fail = (endpoint) => endpoint.endsWith('skills-father-backup');
  assert.equal((await backup.sync()).notice.kind, 'error');
  gh.fail = null;
  await fs.writeFile(path.join(library.directory, '.env'), 'not published');
  assert((await backup.sync()).review.flagged);
  assert.equal(gh.writes.length, before);
  assert.equal(repo.commits.size, 1);
});

test('P15 Given a public failure When private sync succeeds Then report it separately and recover on retry', async (t) => {
  const { gh, publish, install, sync, remote } = await publisher(t);
  const repo = await publish();
  await install('another', 'design');
  gh.fail = (endpoint) => endpoint.endsWith('/git/trees');
  const status = await sync();
  assert.equal(status.publication.state, 'error');
  assert(!JSON.stringify(status).includes(account.accessToken));
  assert.match(remote.git('show', 'HEAD:.skills-father.yml').toString(), /github:owner\/example\/another/);
  assert.doesNotMatch(remote.git('ls-tree', '-r', '--name-only', 'HEAD').toString(), /another\//);
  assert.equal(repo.commits.size, 1);
  gh.fail = null;
  assert.equal((await sync()).publication.state, 'published');
  assert.equal(repo.commits.size, 2);
});

test('P16 Given a second device or another account When restoring Then require independent permission to publish', async (t) => {
  const first = await publisher(t);
  const repo = await first.publish();
  const second = await shared(t, { remote: first.remote, gh: first.gh });
  await second.sync();
  assert.deepEqual((await second.library.list()).sharing.tags, ['design']);
  await second.install('another', 'design');
  assert.equal((await second.sync()).publication.state, 'review');
  assert.equal(repo.commits.size, 1);
  const draft = await first.backup.previewPublication(['design']);
  await fs.writeFile(first.connection, JSON.stringify({ ...account, login: 'someone', gitHead: 'a'.repeat(40) }));
  await assert.rejects(first.backup.publish(draft.token), /account|changed|review/i);
  assert(!first.gh.repos.has('someone'));
});

test('P17 Given a private upstream When reviewing references Then refuse to disclose its location or upload the files', async (t) => {
  const { backup, gh } = await publisher(t);
  gh.unavailable.add('example');
  await assert.rejects(backup.previewPublication(['design']), /public|private/i);
  assert.deepEqual(gh.writes, []);
});

test('P18 Given an invalid or subscription selection When preparing a public catalog Then only personal presets are accepted', async (t) => {
  const { backup, gh, subscribe } = await publisher(t);
  gh.set('alice', { version: 1, owner: 'alice', presets: [{ id: 'preset', name: 'Example', skills: [{ name: 'external', source: 'bundled' }] }] });
  const result = await subscribe();
  for (const ids of [[], null, ['unknown'], ['design', 'design'], [result.subscriptions[0].groups[0].id]]) {
    await assert.rejects(backup.previewPublication(ids), /preset/i);
  }
  assert.deepEqual(gh.writes, []);
});

test('P19 Given an unchanged publication When repeating approval or discovering deletion Then avoid duplicate commits and surface lost destinations', async (t) => {
  const { publish, sync, gh } = await publisher(t);
  const repo = await publish();
  await publish();
  assert.equal(repo.commits.size, 1);
  gh.repos.delete('sample');
  assert.equal((await sync()).publication.state, 'error');
  assert(!gh.repos.has('sample'));
});

test('P20 Given an interrupted public upload When restarting Then show the failure until a successful retry', async (t) => {
  const { publish, gh, sync, install, restart } = await publisher(t);
  await publish();
  await install('extra', 'design');
  gh.fail = (file) => file.endsWith('/git/trees');
  assert.equal((await sync()).publication.state, 'error');
  const fresh = restart();
  assert.equal((await fresh.status()).publication.state, 'error');
  gh.fail = null;
  assert.equal((await fresh.sync()).publication.state, 'published');
  assert.equal((await restart().status()).publication.state, 'published');
});

test('P21 Given two authorized devices When the other device already published this exact tree Then acknowledge it without rewriting the branch', async (t) => {
  const first = await publisher(t);
  const repo = await first.publish();
  const second = await shared(t, { gh: first.gh, remote: first.remote });
  await second.sync();
  await second.install('added', 'design');
  await second.publish();
  const head = repo.head;
  const count = first.gh.writes.length;
  assert.equal((await first.sync()).publication.state, 'published');
  assert.equal(first.gh.writes.length, count);
  assert.equal(repo.head, head);
  await first.install('third', 'design');
  assert.equal((await first.sync()).publication.state, 'published');
  assert.equal(repo.commits.size, 3);
});

test('P22 Given a lost reply after GitHub advanced the branch When retrying Then accept an identical tree without another write', async (t) => {
  const { publish, gh, sync, install } = await publisher(t);
  const repo = await publish();
  const send = gh.request;
  gh.request = async (url, options) => {
    const reply = await send(url, options);
    if (options.method === 'PATCH') throw new Error('fetch failed');
    return reply;
  };
  await install('extra', 'design');
  assert.equal((await sync()).publication.state, 'error');
  gh.request = send;
  const count = gh.writes.length;
  assert.equal((await sync()).publication.state, 'published');
  assert.equal(repo.commits.size, 2);
  assert.equal(gh.writes.length, count);
});

test('P23 Given a file edit during upload When publishing Then only the confirmed private commit reaches the public tree', async (t) => {
  const { publish, gh, library, sync, restart } = await publisher(t);
  const file = path.join(library.directory, 'one', 'SKILL.md');
  await fs.appendFile(file, 'Approved edit');
  let injected = false;
  const send = gh.request;
  gh.request = async (url, options) => {
    if (!injected && url.endsWith('/git/blobs')) {
      injected = true;
      await fs.appendFile(file, 'Unapproved edit');
    }
    return send(url, options);
  };
  const repo = await publish();
  assert(injected);
  assert(repo.files.get('skills/one/SKILL.md').bytes.toString().endsWith('Approved edit'));
  assert((await fs.readFile(file, 'utf8')).endsWith('Unapproved edit'));
  assert.equal((await sync()).publication.state, 'review');
  assert.equal((await restart().status()).publication.state, 'review');
});

test('P24 Given interrupted initialization When GitHub already created our repository Then allow a fresh review without a name collision', async (t) => {
  const { backup, gh, restart } = await publisher(t);
  const draft = await backup.previewPublication(['design']);
  gh.fail = (endpoint) => endpoint.endsWith('/git/ref/heads/main');
  await assert.rejects(backup.publish(draft.token));
  gh.fail = null;
  const repo = gh.repos.get('sample');
  assert(repo);
  assert.equal(repo.commits.size, 0);
  const fresh = restart();
  const retry = await fresh.previewPublication(['design']);
  assert.equal((await fresh.publish(retry.token)).publication.state, 'published');
  assert.equal(gh.writes.filter(({ pathname }) => pathname === '/user/repos').length, 1);
  assert.equal(repo.commits.size, 1);
});

test('P25 Given an unrelated file added to a generated repository When authorizing another device Then do not replace that file', async (t) => {
  const first = await publisher(t);
  const repo = await first.publish();
  const extra = require('../src/main/services/git-files.cjs').blob(Buffer.from('Unrelated contents'));
  repo.files.set('unrelated.txt', extra);
  const other = await shared(t, { gh: first.gh, remote: first.remote });
  await other.sync();
  const count = first.gh.writes.length;
  await assert.rejects(other.backup.previewPublication(['design']), /repository|branch/);
  assert.equal(first.gh.writes.length, count);
});

test('P26 Given a successfully stopped publication When the public repository is later deleted Then ordinary private sync makes no public request', async (t) => {
  const { publish, gh, sync } = await publisher(t);
  await publish();
  await publish([]);
  gh.repos.delete('sample');
  gh.requests.length = 0;
  const status = await sync();
  assert.notEqual(status.publication.state, 'error');
  assert(gh.requests.every(({ pathname }) => pathname.endsWith('/skills-father-backup')));
});

test('P27 Given the user disconnects GitHub When the same account reconnects Then require fresh consent before auto publishing', async (t) => {
  const { publish, backup, install, connection, restart } = await publisher(t);
  const repo = await publish();
  const identity = await fs.readFile(connection, 'utf8');
  await backup.disconnect();
  await fs.writeFile(connection, identity);
  await install('new-reference', 'design');
  const status = await restart().sync();
  assert.equal(status.publication.state, 'review');
  assert.equal(repo.commits.size, 1);
});

test('P28 Given Finder or Explorer metadata When publishing ordinary or edited skills Then omit device metadata without reclassifying references', async (t) => {
  const { library, install, publish } = await publisher(t);
  await install('other', 'design');
  for (const name of ['one', 'other']) {
    for (const file of ['.DS_Store', 'Thumbs.db', 'desktop.ini']) {
      await fs.writeFile(path.join(library.directory, name, file), 'Local folder details');
    }
  }
  await fs.appendFile(path.join(library.directory, 'other', 'SKILL.md'), 'Modified');
  const repo = await publish();
  assert.equal(manifest(repo).presets[0].skills.find((s) => s.name === 'one').source, 'github:owner/example/one');
  assert.deepEqual([...repo.files.keys()].sort(), ['README.md', 'skills-father.yml', 'skills/other/SKILL.md']);
});

test('P29 Given an unexpected tree on creation When reading the first branch tip Then leave the files intact and send no library data', async (t) => {
  const { backup, gh, library } = await publisher(t);
  const draft = await backup.previewPublication(['design']);
  const send = gh.request;
  gh.request = async (url, options) => {
    const response = await send(url, options);
    if (url.endsWith('/user/repos')) {
      const repo = gh.repos.get('sample');
      repo.files.set('unrelated.md', require('../src/main/services/git-files.cjs').blob(Buffer.from('Independent content')));
    }
    return response;
  };
  await assert.rejects(backup.publish(draft.token), /branch|repository/);
  assert.deepEqual(gh.writes.map((request) => request.pathname), ['/user/repos']);
  assert.equal(gh.repos.get('sample').files.get('unrelated.md').bytes.toString(), 'Independent content');
  assert.equal((await library.list()).sharing, undefined);
});
