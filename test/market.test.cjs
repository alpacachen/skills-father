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
      description_zh: '中文描述',
      iconUrl,
      namespace: { canonicalName: '@example/find-skill' },
      version: '1.2.0',
    }] },
  }));
  const [skill] = await searchMarket('skillhub', '');
  assert.equal(skill.description, 'English description');
  assert.equal(skill.descriptionZh, '中文描述');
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
      { key: 'data-analysis', name: '数据分析', nameEn: 'Data Analysis', active: true, sortOrder: 4 },
      { key: 'retired', name: 'Old category', active: false, sortOrder: 1 },
      { key: 'dev-programming', name: '开发编程', nameEn: 'Development', active: true, sortOrder: 3 },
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
