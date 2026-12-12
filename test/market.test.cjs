const assert = require('node:assert/strict');
const test = require('node:test');
const { marketCategories, searchMarket } = require('../src/main/services/market.cjs');

test('skills.sh uses the first leaderboard page before the user searches', async (t) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url.toString());
    return Response.json({ skills: [{ name: 'find-skills', skillId: 'find-skills', source: 'vercel-labs/skills', installs: 50 }] });
  });
  assert.deepEqual(await searchMarket('skills-sh', ''), [
    { name: 'find-skills', description: '', publisher: 'vercel-labs/skills', githubAuthor: 'vercel-labs', popularity: 50,
      sourceUrl: 'https://github.com/vercel-labs/skills',
      install: { provider: 'skills-sh', repo: 'vercel-labs/skills', skill: 'find-skills' } },
  ]);
  await searchMarket('skills-sh', 'frontend');
  assert.deepEqual(urls, ['https://skills.sh/api/skills/all-time/0', 'https://skills.sh/api/search?q=frontend&limit=24']);
});

test('SkillHub keeps both description languages and the namespaced installation source', async (t) => {
  const iconUrl = 'https://cloudcache.tencent-cloud.com/qcloud/ui/static/example.png';
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { skills: [{
      name: 'Example',
      description: 'English description',
      description_zh: '\u4e2d\u6587\u63cf\u8ff0',
      iconUrl,
      namespace: { canonicalName: '@example/find-skill' },
      version: '1.2.0',
    }] },
  }));
  const [skill] = await searchMarket('skillhub', '');
  assert.equal(skill.description, 'English description');
  assert.equal(skill.descriptionZh, '\u4e2d\u6587\u63cf\u8ff0');
  assert.equal(skill.iconUrl, iconUrl);
  assert.equal(skill.sourceUrl, 'https://skillhub.cn/skills/@example/find-skill');
  assert.deepEqual(skill.install, { provider: 'skillhub', name: '@example/find-skill', version: '1.2.0', iconUrl });
});

test('SkillHub source links prefer an upstream repository or a safe external page', async (t) => {
  const upstream = [
    'https://github.com/example/skills/tree/main/skills/test',
    'https://clawhub.ai/example/other',
    'javascript:alert(1)',
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    data: { skills: upstream.map((url, i) => ({
      name: `Example ${i}`, namespace: { canonicalName: `@example/skill-${i}` }, version: '1.2.0', upstream_url: url,
      upstream_owner_login: 'profile',
      iconUrl: 'https://unexpected.example/icon.png',
    })) },
  }));
  const skills = await searchMarket('skillhub', '');
  assert.deepEqual(skills.map(({ sourceUrl }) => sourceUrl), [
    'https://github.com/example/skills',
    'https://clawhub.ai/example/other',
    'https://skillhub.cn/skills/@example/skill-2',
  ]);
  assert.equal(skills[0].install.upstreamUrl, 'https://github.com/example/skills');
  assert.equal(skills[2].install.upstreamUrl, undefined);
  assert.equal(skills[0].githubAuthor, 'example');
  assert.equal(skills[1].githubAuthor, undefined);
  assert(skills.every((skill) => skill.iconUrl === undefined && skill.install.iconUrl === undefined));
});

test('SkillHub uses live categories and combines category, search and sort on the server', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname === '/api/v1/categories') return Response.json({ items: [
      { key: 'data-analysis', name: '\u6570\u636e\u5206\u6790', nameEn: 'Data Analysis', active: true, sortOrder: 4 },
      { key: 'retired', name: 'Old category', active: false, sortOrder: 1 },
      { key: 'dev-programming', name: '\u5f00\u53d1\u7f16\u7a0b', nameEn: 'Development', active: true, sortOrder: 3 },
    ] });
    assert.equal(url.searchParams.get('sortBy'), 'stars');
    assert.equal(url.searchParams.get('category'), 'data-analysis');
    assert.equal(url.searchParams.get('keyword'), 'excel');
    return Response.json({ data: { skills: [{ name: 'Excel', downloads: 18, stars: 9, installs: 5 }] } });
  });
  assert.deepEqual((await marketCategories('skillhub')).map(({ id }) => id), ['dev-programming', 'data-analysis']);
  const [skill] = await searchMarket('skillhub', 'excel', { category: 'data-analysis', sort: 'stars' });
  assert.deepEqual([skill.popularity, skill.stars, skill.installs], [18, 9, 5]);
});

test('skills.sh uses its own hot and trending rankings and sorts keyword results separately', async (t) => {
  const paths = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    paths.push(url.pathname);
    return Response.json({ skills: [
      { name: 'first', source: 'example/skills', skillId: 'first', installs: 4, ...(url.pathname.includes('/hot/') && { change: 3 }) },
      { name: 'second', source: 'example/skills', skillId: 'second', installs: 7 },
    ] });
  });
  const trending = await searchMarket('skills-sh', '', { sort: 'trending' });
  assert.deepEqual(trending.map(({ name }) => name), ['first', 'second']);
  assert.equal((await searchMarket('skills-sh', '', { sort: 'hot' }))[0].change, 3);
  const search = await searchMarket('skills-sh', 'example', { sort: 'installs' });
  assert.equal(search[0].name, 'second');
  assert.deepEqual(paths, ['/api/skills/trending/0', '/api/skills/hot/0', '/api/search']);
});

test('skills.sh topic search uses the curated skill list and retains repository installation', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url.toString(), 'https://www.skills.sh/topic/react');
    return new Response(`<script type="application/ld+json">{"@type":"CollectionPage","hasPart":[
      {"@type":"SoftwareApplication","name":"react","description":"Performance patterns","url":"https://www.skills.sh/example/skills/react"},
      {"@type":"SoftwareApplication","name":"testing","description":"TDD","url":"https://www.skills.sh/example/skills/testing"},
      {"@type":"SoftwareApplication","name":"external","url":"https://example.net/example/skills/external"}
    ]}</script>`);
  });
  const skills = await searchMarket('skills-sh', 'performance', { category: 'react' });
  assert.equal(skills.length, 1);
  assert.deepEqual(skills[0].install, { provider: 'skills-sh', repo: 'example/skills', skill: 'react' });
  assert.equal(skills[0].popularity, null);
});

test('pagination respects SkillHub pages, large leaderboard chunks and cumulative search limits', async (t) => {
  const { searchPage } = require('../src/main/services/market.cjs');
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url);
    const size = Number(url.searchParams.get('limit') || url.searchParams.get('pageSize') || 28);
    const skills = Array.from({ length: size }, (_, i) => ({ name: 'skill-' + i }));
    return Response.json(url.hostname === 'api.skillhub.cn' ? { data: { skills, total: 39 } } : { skills, hasMore: true });
  });
  const first = await searchPage('skills-sh', '');
  assert.equal(first.skills.length, 24);
  const next = await searchPage('skills-sh', '', { cursor: first.next });
  assert.equal(next.skills.length, 4);
  assert.equal(next.skills[0].name, 'skill-24');
  assert.equal(urls.length, 1);
  await searchPage('skills-sh', '', { cursor: next.next });
  assert.equal(urls.at(-1).pathname, '/api/skills/all-time/1');
  const second = await searchPage('skills-sh', 'abc', { cursor: { skip: 24 } });
  assert.equal(second.skills[0].name, 'skill-24');
  assert.equal(urls.at(-1).searchParams.get('limit'), '48');
  const hub = await searchPage('skillhub', '', { cursor: { page: 1 } });
  assert.equal(urls.at(-1).searchParams.get('page'), '2');
  assert.equal(hub.next, null);
  await assert.rejects(searchPage('skills-sh', '', { cursor: { page: -1 } }));
});

test('repository watches expose safe skill paths and reject a truncated upstream listing', async (t) => {
  const { repositoryFolders } = require('../src/main/services/market.cjs');
  let truncated = false;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ sha: 'a'.repeat(40), truncated,
    tree: ['SKILL.md', 'skills/a/SKILL.md', 'node_modules/x/SKILL.md', '../outside/SKILL.md', 'README.md']
      .map((path) => ({ path, mode: '100644', type: 'blob' })) }));
  assert.deepEqual(await repositoryFolders('Owner/Example'), { repo: 'owner/example', folders: ['', 'skills/a'] });
  truncated = true;
  await assert.rejects(repositoryFolders('owner/example'), /complete/);
});

test('a later search page keeps high-popularity arrivals when ranking cumulative results', async (t) => {
  const { searchPage } = require('../src/main/services/market.cjs');
  t.mock.method(globalThis, 'fetch', async (url) => Response.json({
    skills: Array.from({ length: Number(url.searchParams.get('limit')) }, (_, i) => ({
      name: 'item-' + i, skillId: 'item-' + i, source: 'studio/tools', installs: i,
    })),
  }));
  const first = await searchPage('skills-sh', 'item', { sort: 'installs' });
  const second = await searchPage('skills-sh', 'item', { sort: 'installs', cursor: first.next });
  assert.equal(second.skills[0].name, 'item-47');
  assert.equal(new Set([...first.skills, ...second.skills].map((item) => item.name)).size, 48);
});

test('matching across markets requires the same GitHub repository and slug', async () => {
  const { identityKeys, mergeResults, isRepository } = await import('../src/renderer/marketIdentity.mts');
  const { parseRepository } = require('../src/main/services/source-records.cjs');
  const fromSh = { name: 'Notes', install: { provider: 'skills-sh', repo: 'Owner/Repo', skill: 'notes' } };
  const fromHub = { name: 'Notes', sourceUrl: 'https://github.com/owner/repo', install: { provider: 'skillhub', name: '@studio/notes', version: '1' } };
  const [id] = identityKeys(fromSh);
  assert(identityKeys(fromHub).includes(id));
  assert(!identityKeys({ ...fromHub, sourceUrl: 'https://github.com/other/repo' }).includes(id));
  assert(!identityKeys({ ...fromHub, install: { ...fromHub.install, name: '@studio/quotes' } }).includes(id));
  assert.equal(mergeResults([fromSh], [fromSh]).length, 1);
  for (const input of ['owner/repo', 'github.com/Owner/Repo', 'https://github.com/owner/repo.git', 'git@github.com:owner/repo.git']) {
    assert(isRepository(input));
    assert.equal(parseRepository(input).repo, 'owner/repo');
  }
  assert(!isRepository('something about design'));
});

test('pasted URLs go to the repository validator even when they are not valid GitHub sources', async () => {
  const { isRepository } = await import('../src/renderer/marketIdentity.mts');
  const { parseRepository } = require('../src/main/services/source-records.cjs');
  for (const input of ['https://user:example@github.com/org/repo', 'https://example.com/a?key=example', 'ssh://example.com/org/repo', 'git@other:org/repo']) {
    assert(isRepository(input));
    assert.throws(() => parseRepository(input), /Enter a GitHub/);
  }
});

test('bulk selection caps large imports and keeps explicit choices outside a filter', async () => {
  const { batchLimit, bulkSelection, importOptions } = await import('../src/renderer/importSelection.mts');
  const many = Array.from({ length: 510 }, (_, i) => String(i));
  const batch = bulkSelection(['other'], many);
  assert.equal(batch.ids.length, batchLimit);
  assert.equal(batch.ids[0], 'other');
  assert.equal(batch.limited, true);
  assert.deepEqual(bulkSelection(batch.ids, many.slice(0, batchLimit - 1)).ids, ['other']);
  const entries = [
    { name: 'same', id: 'one', inLibrary: 'same', placements: [{ replace: true }] },
    { name: 'same', id: 'two', inLibrary: 'different' },
    { name: 'another', id: 'three', key: 'local:1' },
  ];
  const options = importOptions(entries, { skills: [{ name: 'same', key: 'local:1' }] });
  assert.equal(options.variants.get('same').length, 2);
  assert(options.canSelect(entries[0]));
  assert(!options.canSelect(entries[1]));
  assert(!options.canSelect(entries[2]));
});
