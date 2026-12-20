import { ArrowDownToLine, Bookmark, CircleHelp, GitFork, ChartNoAxesColumnIncreasing, Check, ChevronDown, Clock3, Flame, ListFilter, Medal, Search, Star, TrendingUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SkillPage, SkillSearch, matchesSkill } from './SkillPage';
import { useLanguage } from './i18n';
import { providers } from './Settings';
import { ChooseTag } from './PresetControls';
import { isRepository, marketKey, marketLookup, mergeResults, restoreSavedSkill, siteRepository } from './marketIdentity.mjs';
import { MarketImports } from './MarketImports';
import type { ImportSource } from './ImportDialog';
import { SkillCard, SkillSkeleton } from './SkillCard';
import { Button, Status, EmptyState } from './ui';
import type { Library, MarketCategory, MarketCursor, MarketOptions, MarketSkill, MarketSort, MarketSource } from '../shared/types';

type SearchResult = MarketOptions & { source: MarketSource; query: string; skills: MarketSkill[]; failed?: boolean; next?: MarketCursor | null; loading?: boolean; retry?: boolean };

const savedSkillsStorage = 'saved-market-skills-v1';

function readSaved(): MarketSkill[] {
  try {
    const items: MarketSkill[] = JSON.parse(localStorage.getItem(savedSkillsStorage) ?? '[]');
    return mergeResults([], items.filter((skill) => typeof skill?.name === 'string' && typeof skill.publisher === 'string').map(restoreSavedSkill));
  } catch { return []; }
}

export function MarketPanel({ active, source, library, onSaved }: { active: boolean; source: MarketSource; library: Library | null; onSaved(state: Library): void }) {
  const { t, language } = useLanguage();
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [saved, setSaved] = useState(readSaved);
  const [onlySaved, setOnlySaved] = useState(false);
  const [savingFailed, setSavingFailed] = useState(false);
  const [importing, setImporting] = useState<ImportSource>();
  const direct = isRepository(draft);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [filters, setFilters] = useState<Partial<Record<MarketSource, MarketOptions>>>({});
  const [categoryRevision, setCategoryRevision] = useState(0);
  const [categories, setCategories] = useState<{ source: MarketSource; items: MarketCategory[]; failed?: boolean }>();
  const skillHub = source === 'skillhub';
  const category = filters[source]?.category ?? '';
  const topic = !skillHub && !!category;
  const needsMore = !onlySaved && !skillHub && !topic && query.length === 1;
  const sortOptions = skillHub ? [
    ['default', query ? 'Relevance' : 'Download count'], ...(query ? [['downloads', 'Download count']] as const : []),
    ['installs', 'Installs'], ['stars', 'Stars'], ['updated_at', 'Recently updated'], ...(!query ? [['score', 'Overall score']] as const : []),
  ] as const : query ? [
    ['default', 'Relevance'], ['installs', 'Installs in results'],
  ] as const : [
    ['default', 'Top installed'], ['trending', 'Trending'], ['hot', 'Hot right now'],
  ] as const;
  const selectedSort = filters[source]?.sort;
  const sort: MarketSort = !topic && selectedSort && sortOptions.some(([value]) => value === selectedSort) ? selectedSort : 'default';
  const sortIcons = {
    default: query ? Search : skillHub ? ArrowDownToLine : ChartNoAxesColumnIncreasing,
    downloads: ArrowDownToLine, installs: ChartNoAxesColumnIncreasing, stars: Star, updated_at: Clock3,
    score: Medal, trending: TrendingUp, hot: Flame,
  };
  function changeSort(next: MarketSort) {
    setFilters((previous) => ({ ...previous, [source]: { category, sort: next } }));
  }
  const categoryList = categories?.source === source ? categories : undefined;

  useEffect(() => {
    if (!active) return;
    let current = true;
    window.skillsFather.marketCategories(source).then(
      (items) => { if (current) setCategories({ source, items }); },
      () => { if (current) setCategories({ source, items: [], failed: true }); },
    );
    return () => { current = false; };
  }, [active, source, revision, categoryRevision]);

  useEffect(() => {
    if (!active || needsMore || onlySaved || direct || isRepository(query)) return;
    let current = true;

    window.skillsFather.searchMarket(source, query, { sort, category }).then(
      ({ skills, next }) => { if (current) setResult({ source, query, sort, category, skills: mergeResults([], skills), next }); },
      () => { if (current) setResult({ source, query, sort, category, skills: [], failed: true }); },
    );
    return () => { current = false; };
  }, [active, needsMore, query, revision, source, sort, category, onlySaved, direct]);

  const current: SearchResult | null = onlySaved ? {
    source, query, sort, category, skills: saved.filter((skill) => matchesSkill(skill, query)),
  } : result?.source === source && result.query === query && result.sort === sort && result.category === category ? result : null;
  const installed = marketLookup(library?.skills ?? []);
  const bookmarks = marketLookup(saved);

  function saveForLater(skill: MarketSkill, previous?: MarketSkill) {
    const next = previous ? saved.filter((item) => item !== previous) : [skill, ...saved];
    try {
      localStorage.setItem(savedSkillsStorage, JSON.stringify(next));
      setSaved(next);
      setSavingFailed(false);
    } catch { setSavingFailed(true); }
  }
  function openRepo() {
    if (direct && library) setImporting({ kind: 'github', repo: draft.trim() });
  }
  async function loadMore() {
    if (!current?.next || current.loading) return;
    const request = { ...current, loading: true, retry: false };
    setResult(request);
    try {
      const page = await window.skillsFather.searchMarket(source, query, { sort, category, cursor: current.next });
      const skills = mergeResults(current.skills, page.skills);
      if (!skillHub && query && sort === 'installs') {
        skills.sort((a, b) => (b.popularity ?? -1) - (a.popularity ?? -1));
      }
      setResult((latest) => latest === request ? {
        ...request, skills, next: page.skills.length ? page.next : null, loading: false,
      } : latest);
    } catch {
      setResult((latest) => latest === request ? { ...request, loading: false, retry: true } : latest);
    }
  }
  const categoryName = (item: MarketCategory) => language === 'en' ? item.nameEn : item.name;

  return (
    <SkillPage page="market" hidden={!active} header={(
      <>
        <div className="page-head__main">
          <h1 id="market-title" className="page-title">{t('Marketplace')}</h1>
        </div>
        <SkillSearch value={draft} onChange={setDraft} onSearch={setQuery} active={active} label={t('Search or paste GitHub URL')}
          onSubmit={(value) => { if (direct) openRepo(); else setQuery(value); }} />
        <div className="page-actions">
          <Button iconOnly className="bookmark" aria-pressed={onlySaved} aria-label={t('Saved for later')} title={t('Saved for later')}
            onClick={() => { setOnlySaved(!onlySaved); setDraft(''); setQuery(''); }}>
            <Bookmark size={15} />
          </Button>
          {library && active && <MarketImports library={library} onSaved={onSaved} source={importing} setSource={setImporting} />}
        </div>
      </>
    )}>
      {savingFailed && <Status tone="error">{t('Couldn’t save bookmarks.')}</Status>}
      {onlySaved && !direct && <div className="review-toolbar market-controls"><strong>{t('Saved for later')} · {saved.length}</strong>
        <Button variant="ghost" size="sm" onClick={() => setOnlySaved(false)}>{t('Show all')}</Button>
      </div>}
      {!onlySaved && !direct && <div className="market-controls">
        {!topic && (
          <>
            <div className="sort-options" role="group" aria-label={t('Sort by')}>
              {sortOptions.map(([value, label]) => {
                const Icon = sortIcons[value];
                return (
                  <button type="button" key={value} aria-pressed={sort === value}
                    onClick={() => changeSort(value)}>
                    <Icon size={15} aria-hidden="true" />{t(label)}
                  </button>
                );
              })}
            </div>
            <label className="select compact-sort">
              <span className="sr-only">{t('Sort by')}</span>
              <select value={sort} onChange={(event) => changeSort(event.target.value as MarketSort)}>
                {sortOptions.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
              </select>
              <ChevronDown size={13} aria-hidden="true" />
            </label>
          </>
        )}
        {categoryList?.failed ? (
          <Button variant="ghost" size="sm" disabled={!!current?.failed} onClick={() => {
            setCategories(undefined);
            setCategoryRevision((value) => value + 1);
          }}>
            {t('Couldn’t load categories')} · {t('Retry')}
          </Button>
        ) : (
          <label className="select category-select">
            <ListFilter size={15} aria-hidden="true" />
            <span className="sr-only">{t(skillHub ? 'Category' : 'Curated topics')}</span>
            <select value={category} disabled={!categoryList?.items.length} onChange={(event) => {
              const next = event.target.value;
              setFilters((previous) => ({ ...previous, [source]: { sort: selectedSort ?? 'default', category: next } }));
            }}>
              <option value="">{t(skillHub ? 'All categories' : 'All topics')}</option>
              {categoryList?.items.map((item) => <option key={item.id} value={item.id}>{categoryName(item)}</option>)}
            </select>
            <ChevronDown size={13} aria-hidden="true" />
          </label>
        )}
      </div>}

      {query && current && !current.failed && (
        <span role="status" className="sr-only">{t('Search results')} {current.skills.length}</span>
      )}

      {direct ? (
        <div className="repo-result review-row">
          <GitFork size={18} /><span className="review-main">{draft.trim()}</span>
          <Button variant="primary" onClick={openRepo} disabled={!library}>{t('Find skills')}</Button>
        </div>
      ) : needsMore ? <Status>{t('Enter at least two characters to search.')}</Status>
        : !current ? (
          <ul className="skill-grid" aria-hidden="true">
            {Array.from({ length: 9 }, (_, index) => <SkillSkeleton key={index} />)}
          </ul>
        ) : current.failed ? (
          <div className="notice-row">
            <div className="u-grow">
              <Status tone="error">{t('Couldn’t connect to {provider}.', { provider: providers[source] })}</Status>
            </div>
            <Button size="sm" onClick={() => { setResult(null); setRevision((value) => value + 1); }}>{t('Retry')}</Button>
          </div>
        ) : !current.skills.length ? (
          <EmptyState icon={<Search size={18} aria-hidden="true" />} title={t(onlySaved && !query ? 'No saved skills yet.' : 'No matching skills found.')}>
            {!onlySaved && t('Try another keyword, or adjust the category and sort.')}
          </EmptyState>
        ) : (
          <ul className="skill-grid" aria-label={t('Marketplace skills')}>
            {current.skills.map((skill) => {
              const description = (language === 'zh-CN' ? skill.descriptionZh : skill.description) || skill.description || skill.descriptionZh;
              const install = skill.install;
              const existing = installed(skill);
              const installedId = existing?.id;
              const repo = siteRepository(skill);
              const bookmark = bookmarks(skill);
              const unavailable = skill.unavailable === 'publisher'
                ? t('SkillHub could not verify this publisher and version.')
                : t('This listing has no supported download source.');
              const label = t(bookmark ? 'Remove bookmark' : 'Save for later');
              const baseLabel = t(skillHub ? 'Download count' : sort === 'trending' ? 'Recent installs' : sort === 'hot' ? 'Installs this hour' : 'Installs');
              const stat = sort === 'stars' ? { value: skill.stars, label: t('Stars'), Icon: Star }
                : skillHub && sort === 'installs' ? { value: skill.installs, label: t('Installs'), Icon: ChartNoAxesColumnIncreasing }
                  : sort === 'hot' && skill.change !== undefined ? { value: skill.change, label: t('Hourly change vs. yesterday'), Icon: TrendingUp }
                    : { value: skill.popularity, label: baseLabel, Icon: ChartNoAxesColumnIncreasing };
              const format = (value: number) => value.toLocaleString(language, { signDisplay: stat.Icon === TrendingUp ? 'exceptZero' : 'auto' });
              return (
                <SkillCard
                  key={marketKey(skill)}
                  name={skill.name}
                  description={description}
                  presentation={repo ? existing ?? {
                    publisher: repo, githubAuthor: repo.split('/')[0], sourceUrl: `https://github.com/${repo}`,
                  } : skill}
                  unavailableMessage={!install ? unavailable : undefined}
                  listingUrl={install?.provider === 'well-known' && !installedId
                    ? `https://www.skills.sh/site/${install.host}/${install.skill}` : undefined}
                  action={!install ? (
                    <span className="unavailable-flag" title={unavailable} role="img" aria-label={unavailable}>
                      <CircleHelp size={15} aria-hidden="true" />
                    </span>
                  ) : library && (installedId ? (
                    <span className="installed-flag" title={t('In library')}>
                      <Check size={15} aria-hidden="true" /><span>{t('In library')}</span>
                    </span>
                  ) : (
                    <ChooseTag
                      trigger={(
                        <Button size="sm" variant="ghost" className="skill-install" iconOnly
                          aria-label={t('Add {name} to library', { name: skill.name })} title={t('Add to library')}>
                          <ArrowDownToLine size={15} aria-hidden="true" />
                        </Button>
                      )}
                      title={t('Add to library · {name}', { name: skill.name })}
                      sourceNote={repo && t('Install and track updates from GitHub · {repo}', { repo })}
                      action={t('Add to library')}
                      tags={library.tags}
                      onSave={(tag) => window.skillsFather.install(install, tag)}
                      onSaved={onSaved}
                    />
                  ))}
                  loadContent={installedId ? () => window.skillsFather.readLibrarySkill(installedId) : install ? () => window.skillsFather.readMarketSkill(install) : undefined}
                >
                  {stat.value != null && (
                    <span className="skill-stat" title={`${stat.label} ${format(stat.value)}`}>
                      <stat.Icon size={13} aria-hidden="true" />
                      <span aria-hidden="true">{stat.value.toLocaleString(language, { notation: 'compact', maximumFractionDigits: 1, signDisplay: stat.Icon === TrendingUp ? 'exceptZero' : 'auto' })}</span>
                      <span className="sr-only">{stat.label} {format(stat.value)}</span>
                    </span>
                  )}
                  <Button variant="ghost" size="sm" iconOnly className="bookmark" aria-label={label} title={label}
                    aria-pressed={!!bookmark} onClick={() => saveForLater(skill, bookmark)}>
                    <Bookmark size={14} />
                  </Button>
                </SkillCard>
              );
            })}
          </ul>
        )}
      {!direct && current?.next && <div className="market-more">
        <Button disabled={current.loading} onClick={() => void loadMore()}>
          {t(current.loading ? 'Loading…' : current.retry ? 'Retry' : 'Load more')}
        </Button>
      </div>}
    </SkillPage>
  );
}
