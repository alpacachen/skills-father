const { installSource, skillPresentation } = require('./skill-package.cjs');

const limit = 24;
const categoryKey = /^[a-z0-9-]{1,64}$/;
const skillHubSorts = new Set(['downloads', 'installs', 'stars', 'updated_at', 'score']);
const skillsShBoards = new Set(['all-time', 'trending', 'hot']);
const skillsShTopics = [
  ['react', 'React', 'React'], ['nextjs', 'Next.js', 'Next.js'],
  ['design', '设计与界面', 'Design & UI'], ['mobile', '移动端', 'Mobile'],
  ['agent-workflows', 'Agent 工作流', 'Agent workflows'], ['databases', '数据库', 'Databases'],
  ['testing', '测试', 'Testing'], ['marketing', '营销', 'Marketing'],
].map(([id, name, nameEn]) => ({ id, name, nameEn }));

async function requestMarket(url, accept = 'application/json') {
  const response = await fetch(url, { headers: { Accept: accept }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Market request failed (${response.status})`);
  return response;
}

async function marketCategories(source) {
  if (source === 'skills-sh') return skillsShTopics;
  if (source !== 'skillhub') throw new Error('Unknown market source');
  const response = await requestMarket(new URL('https://api.skillhub.cn/api/v1/categories'));
  const { items } = await response.json();
  if (!Array.isArray(items)) throw new Error('Invalid market categories');
  return items.filter((item) => item?.active === true && typeof item.key === 'string' && categoryKey.test(item.key) && typeof item.name === 'string')
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(({ key, name, nameEn }) => ({ id: key, name, nameEn: typeof nameEn === 'string' ? nameEn : name }));
}

async function readTopic(category, keyword) {
  if (!skillsShTopics.some(({ id }) => id === category)) throw new Error('Unknown market topic');
  const response = await requestMarket(new URL(`https://www.skills.sh/topic/${category}`), 'text/html');
  const html = await response.text();
  const terms = keyword.toLowerCase().split(/\s+/).filter(Boolean);

  for (const script of html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(script[1]); } catch { continue; }
    if (data?.['@type'] !== 'CollectionPage' || !Array.isArray(data.hasPart)) continue;
    return data.hasPart.flatMap((entry) => {
      if (entry?.['@type'] !== 'SoftwareApplication' || typeof entry.name !== 'string' || typeof entry.url !== 'string') return [];
      const url = URL.parse(entry.url);
      if (!url || !['https://www.skills.sh', 'https://skills.sh'].includes(url.origin)) return [];
      const segments = url.pathname.slice(1).split('/');
      if (segments.length < 2 || segments.length > 3 || !segments.every((part) => /^[a-z0-9][a-z0-9._-]*$/i.test(part))) return [];
      const skillId = segments.pop();
      const source = segments.join('/');
      const description = typeof entry.description === 'string' ? entry.description : '';
      const searchable = `${entry.name} ${source} ${description}`.toLowerCase();
      if (!terms.every((term) => searchable.includes(term))) return [];
      return [{ name: entry.name, source, skillId, description, pageUrl: url.href }];
    });
  }
  throw new Error('Invalid market topic');
}

async function searchMarket(source, query, { sort = 'default', category = '' } = {}) {
  if (typeof query !== 'string' || query.length > 200) throw new Error('Invalid market query');
  const keyword = query.trim();
  const skillhub = source === 'skillhub';
  if (!skillhub && source !== 'skills-sh') throw new Error('Unknown market source');
  if (typeof category !== 'string' || (category && !categoryKey.test(category))) throw new Error('Invalid market category');
  if (!skillhub && category) return (await readTopic(category, keyword)).slice(0, limit).map((row) => marketSkill(source, row));
  if (!skillhub && keyword.length === 1) return [];

  const board = skillsShBoards.has(sort) ? sort : 'all-time';
  const url = new URL(skillhub
    ? 'https://api.skillhub.cn/api/skills'
    : keyword ? 'https://skills.sh/api/search' : `https://skills.sh/api/skills/${board}/0`);
  if (skillhub) {
    url.searchParams.set('sortBy', skillHubSorts.has(sort) ? sort : keyword ? 'score' : 'downloads');
    url.searchParams.set('order', 'desc');
    url.searchParams.set('pageSize', limit);
    if (category) url.searchParams.set('category', category);
    if (keyword) url.searchParams.set('keyword', keyword);
  } else if (keyword) {
    url.searchParams.set('q', keyword);
    url.searchParams.set('limit', limit);
  }

  const response = await requestMarket(url);
  const data = await response.json();
  const rows = skillhub ? data?.data?.skills : data?.skills;
  if (!Array.isArray(rows)) throw new Error('Invalid market response');

  const skills = rows.filter((row) => typeof row?.name === 'string' && row.name.trim());
  if (!skillhub && keyword && sort === 'installs') {
    skills.sort((a, b) => (b.installs ?? -1) - (a.installs ?? -1));
  }
  return skills.slice(0, limit).map((row) => marketSkill(source, row));
}

function marketSkill(source, row) {
  const skillhub = source === 'skillhub';
  const publisher = skillhub ? row.namespace?.canonicalName || row.ownerName : row.source;
  const popularity = skillhub ? row.downloads : row.installs;
  const key = skillhub ? `skillhub:${row.namespace?.canonicalName || ''}` : `github:${row.source}/${row.skillId}`;
  const presentation = skillPresentation(key, row.upstream_url, row.iconUrl);
  return {
    name: row.name,
    description: typeof row.description === 'string' ? row.description : '',
    ...(skillhub && typeof row.description_zh === 'string' ? { descriptionZh: row.description_zh } : {}),
    ...presentation,
    publisher: presentation.publisher ?? (typeof publisher === 'string' ? publisher : ''),
    sourceUrl: presentation.sourceUrl ?? row.pageUrl,
    popularity: Number.isFinite(popularity) ? popularity : null,
    ...(skillhub && Number.isFinite(row.installs) && { installs: row.installs }),
    ...(skillhub && Number.isFinite(row.stars) && { stars: row.stars }),
    ...(skillhub && Number.isFinite(row.updated_at) && { updatedAt: row.updated_at }),
    ...(!skillhub && Number.isFinite(row.change) && { change: row.change }),
    install: installSource(source, row),
  };
}

module.exports = { marketCategories, searchMarket };
