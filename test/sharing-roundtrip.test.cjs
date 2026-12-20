const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { shared, repoUrl } = require('./helpers/sharing.cjs');
const { zipFiles } = require('./helpers/zip.cjs');
const { downloadSkill } = require('../src/main/services/skill-package.cjs');
const { createUpstreamLookup } = require('../src/main/services/skill-updates.cjs');

test('R01 Given two users When subscribing to a real generated catalog Then install and update from the two independent archives', async (t) => {
  const author = await shared(t);
  await author.install('original', 'design');
  await author.install('edited', 'design');
  await author.install('secret', 'review');
  const originalPath = path.join(author.library.directory, 'edited', 'SKILL.md');
  await fs.appendFile(originalPath, 'Author edit');
  await author.sync();
  const publicRepo = await author.publish();
  const subscriber = await shared(t, {
    gh: author.gh, connection: { login: 'reader' }, library: { fetchSkill: downloadSkill, makeLookup: createUpstreamLookup },
  });
  const calls = [];
  let release = '1';
  const previous = publicRepo.head;
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    assert(!new Headers(options.headers).has('authorization'));
    const { hostname, pathname } = new URL(url);
    const upstream = pathname.includes('/owner/example/');
    const folder = upstream ? 'skills/original' : 'skills/edited';
    const hash = upstream ? release.repeat(40) : publicRepo.head;
    const scopedTree = (release === '1' ? 'd' : 'e').repeat(40);
    if (hostname === 'api.github.com') {
      if (pathname.includes('%3A')) return new Response(null, { status: 404 });
      const sha = pathname.endsWith('/' + previous) ? previous : hash;
      return Response.json({ sha, tree: [
        { type: 'tree', path: folder, sha: upstream ? scopedTree : sha },
        { type: 'blob', path: folder + '/SKILL.md', mode: '100644' },
      ] });
    }
    assert.equal(hostname, 'codeload.github.com');
    calls.push(pathname);
    // A tree archive has SKILL.md at its root. A commit archive includes the repository layout.
    const name = pathname.endsWith('/' + scopedTree) ? 'SKILL.md' : 'skills/original/SKILL.md';
    const files = upstream ? { [name]: '---\nname: original\ndescription: Example\n---\nRelease ' + release + '\n' }
      : Object.fromEntries([...publicRepo.files].map(([name, file]) => [name, file.bytes]));
    return new Response(zipFiles(files));
  });
  const state = await subscriber.subscribe(repoUrl);
  const { groups: [group] } = state.subscriptions[0];
  assert.deepEqual(state.skills.map(({ name }) => name).sort(), ['edited', 'original']);
  assert(calls.some((file) => file === '/sample/skills-father-public/zip/' + previous));
  assert(calls.some((file) => file.startsWith('/owner/example/zip/')));
  await subscriber.library.applyPreset('codex', group.id, true);
  const text = (name) => fs.readFile(subscriber.place('codex', name, 'SKILL.md'), 'utf8');
  assert.match(await text('edited'), /Author edit/);
  assert.match(await text('original'), /Release 1/);

  async function update(name) {
    const { id } = state.skills.find((skill) => skill.name === name);
    const rows = await subscriber.library.checkUpdates();
    assert.equal(rows.find((row) => row.id === id).status, 'available', JSON.stringify(rows));
    const result = await subscriber.library.previewUpdate(id);
    await subscriber.library.applyUpdate(id, result.token);
  }
  release = '2';
  await update('original');
  assert.match(await text('original'), /Release 2/);
  assert.equal(publicRepo.head, previous);
  await fs.appendFile(originalPath, 'New curator change');
  await author.publish();
  await update('edited');
  assert.match(await text('edited'), /New curator change/);
  assert.equal((await subscriber.backup.checkSubscriptions())[0].status, 'current');
  await author.publish([]);
  assert.equal((await subscriber.backup.checkSubscriptions())[0].status, 'changed');
  await subscriber.subscribe(repoUrl);
  assert.deepEqual(await subscriber.library.appliedSkills('codex'), []);
  assert.deepEqual((await subscriber.library.list()).skills, []);
  assert.equal(subscriber.trashed.length, 2);
  for (const name of ['original', 'edited']) {
    await assert.rejects(fs.lstat(path.join(subscriber.library.directory, name)), { code: 'ENOENT' });
  }
});
