const { resolveHubRow } = require('./skillhub.cjs');
const { parseRepository } = require('./source-records.cjs');
const { repositoryTree } = require('./skill-download.cjs');
const { installSource, skillPresentation, safePath, sourceKey } = require('./skill-package.cjs');

const limit = 24;
const categoryKey = /^[a-z0-9-]{1,64}$/;
const skillHubSorts = new Set(['downloads', 'installs', 'stars', 'updated_at', 'score']);
const skillsShBoards = new Set(['all-time', 'trending', 'hot']);
const skillsShTopics = require('../locales/market-categories.json').map(([id, name, nameEn]) => ({ id, name, nameEn }));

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
      const source = segments.length === 2 && segments[0] === 'site' && segments[1].includes('.') ? segments[1] : segments.join('/');
      const description = typeof entry.description === 'string' ? entry.description : '';
      const searchable = `${entry.name} ${source} ${description}`.toLowerCase();
      if (!terms.every((term) => searchable.includes(term))) return [];
      return [{ name: entry.name, source, skillId, description, pageUrl: url.href }];
    });
  }
  throw new Error('Invalid market topic');
}

async function searchMarket(source, query, options) {
  return (await searchPage(source, query, options)).skills;
}

const boards = new Map();

async function searchPage(source, query, { sort = 'default', category = '', cursor } = {}) {
  const { page = 0, skip = 0 } = cursor || {};
  if (![page, skip].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 10000)) throw new Error('Invalid market query');
  if (typeof query !== 'string' || query.length > 200) throw new Error('Invalid market query');
  const keyword = query.trim();
  const skillhub = source === 'skillhub';
  if (!skillhub && source !== 'skills-sh') throw new Error('Unknown market source');
  if (typeof category !== 'string' || (category && !categoryKey.test(category))) throw new Error('Invalid market category');
  const pageOf = async (rows, next = null) => {
    const batch = rows.slice(skip, skip + limit);
    const resolved = skillhub ? await Promise.all(batch.map((row) => resolveHubRow(row))) : batch;
    return { skills: resolved.map((row) => marketSkill(source, row)), next };
  };
  if (!skillhub && category) {
    const rows = await readTopic(category, keyword);
    return pageOf(rows, rows.length > skip + limit ? { skip: skip + limit } : null);
  }
  if (!skillhub && keyword.length === 1) return pageOf([]);

  const board = skillsShBoards.has(sort) ? sort : 'all-time';
  const url = new URL(skillhub
    ? 'https://api.skillhub.cn/api/skills'
    : keyword ? 'https://skills.sh/api/search' : `https://skills.sh/api/skills/${board}/${page}`);
  if (skillhub) {
    url.searchParams.set('sortBy', skillHubSorts.has(sort) ? sort : keyword ? 'score' : 'downloads');
    url.searchParams.set('order', 'desc');
    url.searchParams.set('pageSize', limit);
    if (page) url.searchParams.set('page', page + 1);
    if (category) url.searchParams.set('category', category);
    if (keyword) url.searchParams.set('keyword', keyword);
  } else if (keyword) {
    url.searchParams.set('q', keyword);
    url.searchParams.set('limit', skip + limit);
  }

  // Leaderboard pages contain many more items than the grid's visible batch.
  // Reuse the same snapshot for continuations to avoid gaps during reordering.
  const cached = !skillhub && !keyword && skip && boards.get(url.href);
  const data = cached && cached.expires > Date.now() ? cached.data : await (await requestMarket(url)).json();
  if (!skillhub && !keyword) {
    boards.set(url.href, { expires: Date.now() + 60_000, data });
    if (boards.size > 8) boards.delete(boards.keys().next().value);
  }
  const rows = skillhub ? data?.data?.skills : data?.skills;
  if (!Array.isArray(rows)) throw new Error('Invalid market response');

  const skills = rows.filter((row) => typeof row?.name === 'string' && row.name.trim());
  let next = null;
  if (skillhub) {
    if (rows.length && (Number.isFinite(data.data.total) ? (page + 1) * limit < data.data.total : rows.length === limit)) next = { page: page + 1 };
  } else if (keyword) {
    if (skills.length >= skip + limit && skip + limit < 10000) next = { skip: skip + limit };
  } else if (skills.length > skip + limit) next = { page, skip: skip + limit };
  else if (data.hasMore && page < 10000) next = { page: page + 1 };
  // The search endpoint returns a growing prefix. Slice before ranking or
  // newly surfaced popular items would be dropped from every subsequent page.
  const result = await pageOf(skills, next);
  if (!skillhub && keyword && sort === 'installs') {
    result.skills.sort((a, b) => (b.popularity ?? -1) - (a.popularity ?? -1));
  }
  return result;
}

function marketSkill(source, row) {
  const skillhub = source === 'skillhub';
  const publisher = skillhub ? row.namespace?.canonicalName || row.ownerName : row.source;
  const popularity = skillhub ? row.downloads : row.installs;
  const install = installSource(source, row);
  const key = install ? sourceKey(install) : skillhub ? 'skillhub:' : '';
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
    install,
    ...(!install && { unavailable: skillhub ? 'publisher' : 'source' }),
  };
}

async function repositoryFolders(input) {
  const { repo } = parseRepository(input);
  const { tree } = await repositoryTree(repo);
  const folders = tree.filter(({ path, mode, type }) => type === 'blob' && /^100(644|755)$/.test(mode)
    && typeof path === 'string' && safePath(path) && /(^|\/)SKILL\.md$/.test(path) && !path.split('/').includes('node_modules'))
    .map(({ path }) => path === 'SKILL.md' ? '' : path.slice(0, -9));
  return { repo, folders };
}

module.exports = { marketCategories, searchMarket, searchPage, repositoryFolders };
