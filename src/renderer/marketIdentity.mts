import type { LibrarySkill, MarketSkill } from '../shared/types';
import siteRepositories from '../shared/site-repositories.json' with { type: 'json' };

const repositories = new Map(Object.entries(siteRepositories));

// Loading a list must not spend the public REST quota needed for skill directories.
export function githubAvatarUrl(author?: string) {
  return typeof author === 'string' && /^[a-z\d][a-z\d-]{0,38}$/i.test(author)
    ? `https://avatars.githubusercontent.com/${author.toLowerCase()}?s=64`
    : undefined;
}

// Route pasted URLs to the import validator. Never submit an unsupported
// URL (especially one containing credentials) to a marketplace search API.
export function isRepository(value: string) {
  return /^(?:[a-z][a-z\d+.-]*:\/\/|git@|(?:www\.)?github\.com[/:]|[a-z0-9][\w.-]{0,127}\/[a-z0-9][\w.-]{0,127}\/?$)/i.test(value.trim());
}

export function marketKey(skill: MarketSkill) {
  const { install } = skill;
  if (install?.provider === 'skills-sh') return `github:${install.repo}/${install.skill}`.toLowerCase();
  if (install?.provider === 'well-known') return `well-known:${install.host.toLowerCase()}/${install.skill}`;
  if (install?.provider === 'skillhub') return `skillhub:${install.name}`.toLowerCase();
  return [skill.sourceUrl, skill.publisher, skill.name].join(':');
}

export function siteRepository(skill: MarketSkill) {
  return skill.install?.provider === 'well-known' ? repositories.get(marketKey(skill))?.repo : undefined;
}

// A display name alone is never evidence that two different authors published
// the same skill. Match the complete repository and the canonical skill slug.
export function identityKeys(skill: MarketSkill | LibrarySkill) {
  const key = 'install' in skill ? marketKey(skill) : skill.key;
  const keys = [key];
  if ('install' in skill && skill.install?.provider === 'well-known') {
    const repo = siteRepository(skill);
    if (repo) keys.push(`github:${repo}/${skill.install.skill}`.toLowerCase());
  }
  if (key.startsWith('skillhub:')) {
    const repo = skill.sourceUrl?.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/?$/i)?.[1];
    if (repo) {
      const slug = key.split('/').at(-1)!;
      keys.push(`github:${repo}/${slug}`.toLowerCase());
      if (!('install' in skill) && skill.name.toLowerCase() !== slug) keys.push(`github:${repo}/${skill.name}`.toLowerCase());
    }
  }
  return keys;
}

// Older bookmarks stored website listings with no install source. Topic links could
// also be mistaken for a repository owned by a GitHub user named "site".
export function restoreSavedSkill(skill: MarketSkill): MarketSkill {
  const { install } = skill;
  if (install && !(
    (install.provider === 'skills-sh' && typeof install.repo === 'string' && typeof install.skill === 'string')
    || (install.provider === 'well-known' && typeof install.host === 'string' && typeof install.skill === 'string')
    || (install.provider === 'skillhub' && typeof install.name === 'string' && typeof install.version === 'string')
  )) return { ...skill, install: null, unavailable: 'source' };
  const fromTopic = install?.provider === 'skills-sh' && install.repo.startsWith('site/');
  if (install === undefined) return { ...skill, install: null, unavailable: 'source' };
  if (skill.unavailable || (install && !fromTopic)) return skill;
  const host = (fromTopic ? install.repo.slice(5) : skill.publisher).toLowerCase();
  const name = fromTopic ? install.skill : skill.name;
  if (!/^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}$/.test(host) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return skill;
  if (!fromTopic && skill.sourceUrl && !/^https:\/\/(?:www\.)?skills\.sh\//.test(skill.sourceUrl)) return skill;
  return { ...skill, publisher: host, githubAuthor: undefined, sourceUrl: `https://${host}`,
    install: { provider: 'well-known', host, skill: name } };
}

// An exact installed source wins over a cross-market alias. Two separate SkillHub
// publishers may both point at the same GitHub repository.
export function marketLookup<T extends LibrarySkill | MarketSkill>(rows: T[]) {
  const exact = new Map<string, T>();
  const aliases = new Map<string, T | undefined>();
  for (const row of rows) {
    const [key, ...other] = identityKeys(row);
    exact.set(key, row);
    for (const alias of other) aliases.set(alias, aliases.has(alias) ? undefined : row);
  }
  return (skill: MarketSkill) => {
    const [key, ...other] = identityKeys(skill);
    return exact.get(key) ?? aliases.get(key) ?? other.map((alias) => exact.get(alias)).find(Boolean);
  };
}

export function mergeResults(current: MarketSkill[], more: MarketSkill[]) {
  const seen = new Set(current.map(marketKey));
  return [...current, ...more.filter((skill) => {
    const key = marketKey(skill);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  })];
}
