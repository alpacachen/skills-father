import { ArrowDownToLine, ChartNoAxesColumnIncreasing, Check, CircleAlert, FolderOpen, Layers3, Moon, RefreshCw, Search, Settings2, Star, Store, Sun, Terminal, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AgentMark } from './AgentMark';
import { UpdateBanner, useAppUpdate } from './AppUpdate';
import { useLanguage } from './i18n';
import { providers, Settings } from './Integrations';
import { ChooseTag, LibraryPanel, PresetPanel } from './LibraryPanel';
import { SkillCard, SkillSkeleton } from './SkillCard';
import { errorMessage } from './notices';
import { useTheme } from './theme';
import { Button, CopyButton } from './ui';
import type { Agent, AppliedSkill, Catalog, InstallSource, IntegrationConfig, Library, MarketCategory, MarketOptions, MarketSkill, MarketSort, MarketSource, Skill, SkillUpdate } from '../shared/types';

const initialConfig = { githubClientId: '', releaseRepository: '' };
const platform = new URLSearchParams(location.search).get('platform');
const fileNotes = {
  'query-failed': 'Agent 清单不可用，已扫描本机目录',
  'agent-empty': 'Agent 清单为空，已扫描本机目录',
} as const;

function Status({ children, tone }: { children: ReactNode; tone?: 'error' }) {
  if (tone === 'error') {
    return (
      <div role="alert" className="notice" data-tone="error">
        <CircleAlert size={14} aria-hidden="true" />
        <div>{children}</div>
      </div>
    );
  }
  return <p role="status" className="status-line">{children}</p>;
}

function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty" role="status">
      {icon}
      <p><strong>{title}</strong></p>
      {children && <p>{children}</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ Agent */

function AgentPanel({ agent, revision, library, onSaved }: { agent: Agent; revision: number; library: Library | null; onSaved(state: Library): void }) {
  const { t, language, tagName } = useLanguage();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [localRevision, setLocalRevision] = useState(0);
  const [importing, setImporting] = useState<Skill | AppliedSkill | null>(null);
  const libraryById = new Map(library?.skills.map((skill) => [skill.id, skill]));

  useEffect(() => window.skillsFather.onAgentChanged((id) => {
    if (id === agent.id) setLocalRevision((value) => value + 1);
  }), [agent.id]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setFailed(false);
    window.skillsFather.skills(agent.id).then(
      (value) => { if (current) { setCatalog(value); setLoading(false); } },
      () => { if (current) { setFailed(true); setLoading(false); } },
    );
    return () => { current = false; };
  }, [agent.id, revision, localRevision]);

  async function trashSkill(file: string) {
    if (await window.skillsFather.trashAgentSkill(agent.id, file, language)) {
      setCatalog((value) => value && { ...value, skills: value.skills.filter((skill) => skill.path !== file) });
      setLocalRevision((value) => value + 1);
    }
  }

  const note = catalog?.errors ? t('{count} 个技能读取失败', { count: catalog.errors })
    : catalog?.source === 'files' ? t(catalog.problem ? fileNotes[catalog.problem] : '目录扫描') : '';
  const appliedTags = library
    ? library.tags.filter(({ id }) => library.presets[agent.id]?.[id])
    : [...new Map(catalog?.presetSkills.flatMap(({ presets }) => presets.map((tag) => [tag.id, tag] as const))).values()];
  const groups = catalog && [
    ...appliedTags.map((tag) => ({
      id: `preset:${tag.id}`,
      title: tagName(tag),
      kind: 'preset' as const,
      skills: catalog.presetSkills.filter(({ presets }) => presets.some(({ id }) => id === tag.id)),
      empty: t(loading ? '正在读取 Skills…' : '此预设暂无已部署的 Skills。'),
    })),
    {
      id: 'local',
      title: t('本机 Skills'),
      kind: 'local' as const,
      skills: catalog.skills,
      empty: t('没有找到本机 Skills。'),
    },
  ];

  return (
    <section aria-labelledby="agent-title">
      <header className="page-head">
        <div className="agent-heading">
          <div className="agent-tile"><AgentMark id={agent.id} /></div>
          <div className="agent-heading__text">
            <h1 id="agent-title" className="page-title">{agent.name}</h1>
            <p className="agent-path">
              <span title={agent.location}>{agent.location}</span>
              <CopyButton value={agent.location} />
            </p>
          </div>
        </div>
      </header>

      {library && agent.supportsPresets && (
        <PresetPanel agent={agent} state={library} onSaved={onSaved} deployed={loading ? undefined : catalog?.presetSkills.map(({ id }) => id)} />
      )}
      {failed && (
        <div className="notice-row u-mb-12">
          <Status tone="error">{t('无法读取技能。')}</Status>
          <Button size="sm" onClick={() => setLocalRevision((value) => value + 1)}>{t('重试')}</Button>
        </div>
      )}
      {!catalog && !failed && (
        <>
          <p role="status" className="sr-only">{t('正在读取 Skills…')}</p>
          <ul className="skill-grid" aria-hidden="true">
            {Array.from({ length: 3 }, (_, index) => <SkillSkeleton key={index} />)}
          </ul>
        </>
      )}
      {groups && (
        <div className="section-stack">
          {groups.map((group) => (
            <section key={group.id} aria-label={group.title}>
              <div className="section-head">
                <h2>{group.title}</h2>
                <span className="section-count">{group.skills.length}</span>
                {group.kind === 'local' && !failed && (note || !agent.supportsPresets) && (
                  <span className="section-note" data-tone={catalog?.errors ? 'warn' : undefined}
                    title={!agent.supportsPresets ? t('此 Agent 使用共享技能目录，支持查看技能。') : undefined}>
                    {note || t('共享目录')}
                  </span>
                )}
              </div>
              {!group.skills.length ? (
                <EmptyState icon={<FolderOpen size={18} aria-hidden="true" />} title={group.empty} />
              ) : (
                <ul className="skill-grid">
                  {group.skills.slice().sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })).map((skill: Skill | AppliedSkill, index) => {
                    const preset = 'id' in skill ? skill : null;
                    const load = preset && !preset.original ? () => window.skillsFather.readLibrarySkill(preset.id)
                      : skill.path ? () => window.skillsFather.readAgentSkill(agent.id, skill.path) : undefined;
                    return (
                      <SkillCard
                        key={preset?.id ?? `${skill.name}:${skill.path}:${index}`}
                        name={skill.name}
                        description={skill.description}
                        presentation={(preset && libraryById.get(preset.id)) || skill}
                        loadContent={load}
                        reveal={(!preset || preset.original) && skill.path ? () => window.skillsFather.revealAgentSkill(agent.id, skill.path) : undefined}
                        trash={!preset && skill.canTrash ? () => trashSkill(skill.path) : undefined}
                        trashLink={skill.trashLink}
                        manage={library && skill.canImport ? () => setImporting(skill) : undefined}
                      >
                        {skill.enabled === false && <span className="chip" data-tone="warn">{t('已禁用')}</span>}
                        {skill.manual && skill.enabled !== false && <span className="chip">{t('仅手动调用')}</span>}
                      </SkillCard>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
      {importing && library && (
        <ChooseTag title={t('接管 · {name}', { name: importing.name })} action={t('接管技能')}
          open onOpenChange={(value) => { if (!value) setImporting(null); }} tags={library.tags}
          initial={('id' in importing ? libraryById.get(importing.id) : library.skills.find(({ localSource }) => localSource?.file === importing.path))?.tags[0]}
          hint={(tag) => t(library.presets[agent.id]?.[tag]
            ? '原安装将替换为指向技能库的链接。'
            : '原安装将移除。此 Agent 启用所选预设后才会加载该技能。')}
          onSave={(tag) => window.skillsFather.importAgentSkill(agent.id, importing.path, tag)} onSaved={onSaved} />
      )}
    </section>
  );
}

/* ----------------------------------------------------------------- Market */

type SearchResult = MarketOptions & { source: MarketSource; query: string; skills: MarketSkill[]; failed?: boolean };

function marketKey(source: InstallSource) {
  return (source.provider === 'skillhub' ? `skillhub:${source.name}` : `github:${source.repo}/${source.skill}`).toLowerCase();
}

function MarketPanel({ active, source, library, onSaved }: { active: boolean; source: MarketSource; library: Library | null; onSaved(state: Library): void }) {
  const { t, language } = useLanguage();
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [filters, setFilters] = useState<Partial<Record<MarketSource, MarketOptions>>>({});
  const [categories, setCategories] = useState<{ source: MarketSource; items: MarketCategory[]; failed?: boolean }>();
  const skillHub = source === 'skillhub';
  const category = filters[source]?.category ?? '';
  const topic = !skillHub && !!category;
  const needsMore = !skillHub && !topic && query.length === 1;
  const sortOptions = skillHub ? [
    ['default', query ? '相关度' : '下载量'], ...(query ? [['downloads', '下载量']] as const : []),
    ['installs', '安装量'], ['stars', '收藏数'], ['updated_at', '最近更新'], ...(!query ? [['score', '综合评分']] as const : []),
  ] as const : query ? [
    ['default', '相关度'], ['installs', '按结果安装量'],
  ] as const : [
    ['default', '安装总榜'], ['trending', '趋势榜'], ['hot', '实时热榜'],
  ] as const;
  const selectedSort = filters[source]?.sort;
  const sort: MarketSort = !topic && selectedSort && sortOptions.some(([value]) => value === selectedSort) ? selectedSort : 'default';
  const categoryList = categories?.source === source ? categories : undefined;

  useEffect(() => {
    if (!active) return;
    let current = true;
    window.skillsFather.marketCategories(source).then(
      (items) => { if (current) setCategories({ source, items }); },
      () => { if (current) setCategories({ source, items: [], failed: true }); },
    );
    return () => { current = false; };
  }, [active, source]);

  useEffect(() => {
    if (!active || needsMore) return;
    let current = true;
    setResult(null);
    window.skillsFather.searchMarket(source, query, { sort, category }).then(
      (skills) => { if (current) setResult({ source, query, sort, category, skills }); },
      () => { if (current) setResult({ source, query, sort, category, skills: [], failed: true }); },
    );
    return () => { current = false; };
  }, [active, needsMore, query, revision, source, sort, category]);

  const current = result?.source === source && result.query === query && result.sort === sort && result.category === category ? result : null;
  const installed = new Map(library?.skills.map((skill) => [skill.key, skill.id]));
  const categoryName = (item: MarketCategory) => language === 'en' ? item.nameEn : item.name;

  return (
    <section hidden={!active} aria-labelledby="market-title">
      <header className="page-head">
        <div className="page-head__main">
          <h1 id="market-title" className="page-title">{t('Skill 市场')}</h1>
        </div>
      </header>

      <form role="search" className="toolbar" onSubmit={(event) => {
        event.preventDefault();
        setQuery(draft.trim());
        setRevision((value) => value + 1);
      }}>
        <div className="toolbar-search">
          <label className="search-field">
            <Search size={16} aria-hidden="true" />
            <input type="search" aria-label={t('搜索市场 Skill')} placeholder={t('搜索 Skill')} maxLength={200} value={draft} onChange={(event) => {
              const value = event.target.value;
              setDraft(value);
              if (!value.trim()) setQuery('');
            }} />
          </label>
          <Button type="submit" variant="primary">{t('搜索')}</Button>
        </div>
        <div className="toolbar-filters">
          <label className="select">
            <span className="sr-only">{t(skillHub ? '分类' : '精选主题')}</span>
            <select value={category} disabled={!categoryList?.items.length} onChange={(event) => {
              const nextCategory = event.target.value;
              setFilters((previous) => ({ ...previous, [source]: { sort: selectedSort ?? 'default', category: nextCategory } }));
            }}>
              <option value="">{t(categoryList?.failed ? '分类加载失败' : skillHub ? '全部分类' : '全部主题')}</option>
              {categoryList?.items.map((item) => <option key={item.id} value={item.id}>{categoryName(item)}</option>)}
            </select>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </label>
          {!topic && (
            <label className="select">
              <span className="sr-only">{t('排序')}</span>
              <select value={sort} onChange={(event) => {
                const nextSort = event.target.value as MarketSort;
                setFilters((previous) => ({ ...previous, [source]: { category, sort: nextSort } }));
              }}>
                {sortOptions.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
              </select>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </label>
          )}
        </div>
      </form>

      {query && (
        <div className="result-head">
          <h2>{t('搜索结果')}</h2>
          <span>{current && !current.failed ? current.skills.length : ''}</span>
        </div>
      )}

      {needsMore ? <Status>{t('输入至少两个字符搜索。')}</Status>
        : !current ? (
          <ul className="skill-grid" aria-hidden="true">
            {Array.from({ length: 6 }, (_, index) => <SkillSkeleton key={index} />)}
          </ul>
        ) : current.failed ? (
          <div className="notice-row">
            <div className="u-grow">
              <Status tone="error">{t('暂时无法连接 {provider}。', { provider: providers[source] })}</Status>
            </div>
            <Button size="sm" onClick={() => setRevision((value) => value + 1)}>{t('重试')}</Button>
          </div>
        ) : !current.skills.length ? (
          <EmptyState icon={<Search size={18} aria-hidden="true" />} title={t('没有找到匹配的 Skill。')}>
            {t('换个关键词，或调整分类与排序。')}
          </EmptyState>
        ) : (
          <ul className="skill-grid" aria-label={t('市场 Skill 列表')}>
            {current.skills.map((skill, index) => {
              const description = (language === 'zh-CN' ? skill.descriptionZh : skill.description) || skill.description || skill.descriptionZh;
              const install = skill.install;
              const installedId = install && installed.get(marketKey(install));
              const baseLabel = t(skillHub ? '下载量' : sort === 'trending' ? '近期安装量' : sort === 'hot' ? '本小时安装量' : '安装量');
              const stat = sort === 'stars' ? { value: skill.stars, label: t('收藏数'), Icon: Star }
                : skillHub && sort === 'installs' ? { value: skill.installs, label: t('安装量'), Icon: ChartNoAxesColumnIncreasing }
                  : sort === 'hot' && skill.change !== undefined ? { value: skill.change, label: t('同小时安装变化'), Icon: TrendingUp }
                    : { value: skill.popularity, label: baseLabel, Icon: ChartNoAxesColumnIncreasing };
              const format = (value: number) => value.toLocaleString(language, { signDisplay: stat.Icon === TrendingUp ? 'exceptZero' : 'auto' });
              return (
                <SkillCard
                  key={`${skill.publisher}:${skill.name}:${index}`}
                  name={skill.name}
                  description={description}
                  presentation={skill}
                  loadContent={installedId ? () => window.skillsFather.readLibrarySkill(installedId) : install ? () => window.skillsFather.readMarketSkill(install) : undefined}
                >
                  {stat.value != null && (
                    <span className="skill-stat" title={`${stat.label} ${format(stat.value)}`}>
                      <stat.Icon size={13} aria-hidden="true" />
                      <span aria-hidden="true">{stat.value.toLocaleString(language, { notation: 'compact', maximumFractionDigits: 1, signDisplay: stat.Icon === TrendingUp ? 'exceptZero' : 'auto' })}</span>
                      <span className="sr-only">{stat.label} {format(stat.value)}</span>
                    </span>
                  )}
                  {install && library && (installedId
                    ? <span className="installed-flag"><Check size={12} aria-hidden="true" />{t('已入库')}</span>
                    : <ChooseTag
                      trigger={<Button size="sm" variant="ghost" className="skill-install" iconOnly aria-label={t('安装到库 {name}', { name: skill.name })} title={t('安装到库')}><ArrowDownToLine size={15} aria-hidden="true" /></Button>}
                      title={t('安装到技能库 · {name}', { name: skill.name })}
                      action={t('安装到库')}
                      tags={library.tags}
                      onSave={(tag) => window.skillsFather.install(install, tag)}
                      onSaved={onSaved}
                    />)}
                </SkillCard>
              );
            })}
          </ul>
        )}
    </section>
  );
}

/* -------------------------------------------------------------------- App */

export function App() {
  const { t, language } = useLanguage();
  const { resolved, setTheme } = useTheme();
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState<'agent' | 'market' | 'library'>('agent');
  const [library, setLibrary] = useState<Library | null>(null);
  const [libraryFailed, setLibraryFailed] = useState(false);
  const [source, setSource] = useState<MarketSource>(() => localStorage.getItem('market-source') === 'skills-sh' ? 'skills-sh' : 'skillhub');
  const [scanning, setScanning] = useState(true);
  const [scanFailed, setScanFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [config, setConfig] = useState<IntegrationConfig>(initialConfig);
  const update = useAppUpdate();
  const [skillUpdates, setSkillUpdates] = useState<SkillUpdate[]>([]);
  const [checkingSkills, setCheckingSkills] = useState(false);
  const [skillCheckError, setSkillCheckError] = useState('');
  const [agentQuery, setAgentQuery] = useState('');
  const skillIds = library?.skills.filter(({ key }) => !key.startsWith('local:')).map(({ id }) => id).join(',') || '';
  const availableUpdates = skillUpdates.filter((update) => update.status === 'available').length;
  const content = useRef<HTMLElement>(null);
  const agent = agents.find(({ id }) => id === selected);
  const visibleAgents = useMemo(() => {
    const needle = agentQuery.trim().toLowerCase();
    return needle ? agents.filter(({ name, id }) => `${name} ${id}`.toLowerCase().includes(needle)) : agents;
  }, [agents, agentQuery]);

  const scan = useCallback(async () => {
    setScanning(true);
    setScanFailed(false);
    try {
      const found = await window.skillsFather.detect();
      setAgents(found);
      setSelected((last) => found.some(({ id }) => id === last) ? last : found[0]?.id ?? null);
      setRevision((value) => value + 1);
    } catch {
      setScanFailed(true);
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => { void scan(); }, [scan]);
  const refreshLibrary = useCallback(() => {
    window.skillsFather.library().then((state) => {
      setLibrary(state);
      setLibraryFailed(false);
      setRevision((value) => value + 1);
    }, () => setLibraryFailed(true));
  }, []);
  useEffect(() => {
    refreshLibrary();
    return window.skillsFather.onLibraryRestored(refreshLibrary);
  }, [refreshLibrary]);
  useEffect(() => {
    window.skillsFather.integrations().then(setConfig, () => {});
  }, []);
  const checkSkillUpdates = useCallback(async () => {
    setCheckingSkills(true);
    setSkillCheckError('');
    try {
      const updates = await window.skillsFather.checkSkillUpdates();
      setSkillUpdates(updates);
      const presentations = new Map(updates.filter((entry) => entry.presentation).map(({ id, presentation }) => [id, presentation]));
      if (presentations.size) setLibrary((state) => state && ({
        ...state,
        skills: state.skills.map((skill) => presentations.has(skill.id) ? { ...skill, ...presentations.get(skill.id) } : skill),
      }));
    } catch (issue) {
      setSkillCheckError(errorMessage(issue));
    } finally {
      setCheckingSkills(false);
    }
  }, []);
  useEffect(() => {
    if (!skillIds) return;
    void checkSkillUpdates();
    const timer = window.setInterval(checkSkillUpdates, 6 * 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [skillIds, checkSkillUpdates]);

  function reviewUpdate(id: string) {
    setSkillUpdates((updates) => updates.map((update) => update.id === id
      ? { ...update, current: update.latest, status: 'current' } : update));
  }

  async function saveSettings(value: MarketSource, next: IntegrationConfig) {
    const saved = await window.skillsFather.saveIntegrations(next);
    localStorage.setItem('market-source', value);
    setSource(value);
    setConfig(saved);
    setSettingsOpen(false);
  }
  useLayoutEffect(() => { if (content.current) content.current.scrollTop = 0; }, [page, selected]);

  function librarySaved(state: Library) {
    const installedIds = new Set(state.skills.map(({ id }) => id));
    setSkillUpdates((updates) => updates.filter(({ id }) => installedIds.has(id)));
    setLibrary(state);
    setRevision((value) => value + 1);
  }

  return (
    <div className="app-shell" data-platform={platform ?? 'web'}>
      <aside className="rail">
        <div className="rail__head app-drag">
          <div className="brand">
            <span className="brand__mark"><Layers3 size={15} aria-hidden="true" /></span>
            <span className="brand__name">Skills Father</span>
          </div>
        </div>

        <div className="rail__scroll">
          <nav className="rail__group" aria-label={t('技能管理')}>
            <button type="button" className="nav-row" aria-current={page === 'market' ? 'page' : undefined} aria-label={t('Skill 市场')} title={t('Skill 市场')} onClick={() => setPage('market')}>
              <Store size={16} aria-hidden="true" /><span className="nav-row__label">{t('Skill 市场')}</span>
            </button>
            <button type="button" className="nav-row" aria-current={page === 'library' ? 'page' : undefined} aria-label={availableUpdates > 0 ? `${t('技能库')} · ${t('{count} 个技能有更新', { count: availableUpdates })}` : t('技能库')} title={t('技能库')} onClick={() => setPage('library')}>
              <FolderOpen size={16} aria-hidden="true" /><span className="nav-row__label">{t('技能库')}</span>
              {availableUpdates > 0 && <span className="nav-badge" title={t('{count} 个技能有更新', { count: availableUpdates })}>{availableUpdates}</span>}
            </button>
          </nav>

          <div className="rail__section">
            <span className="rail__label" id="agents-title">{t('本机 Agent')}</span>
            <button type="button" className="rail-icon" onClick={scan} disabled={scanning} aria-label={t('重新扫描')} title={t('重新扫描')}>
              <RefreshCw size={13} className={scanning ? 'spin' : ''} aria-hidden="true" />
            </button>
          </div>
          <label className="rail-filter">
            <Search size={12} aria-hidden="true" />
            <input type="search" placeholder={t('搜索 Agent')} aria-label={t('搜索 Agent')} value={agentQuery} maxLength={60} onChange={(event) => setAgentQuery(event.target.value)} />
          </label>
          <nav className="rail__group" aria-labelledby="agents-title">
            {visibleAgents.map((entry) => (
              <button type="button" className="nav-row" key={entry.id} aria-current={page === 'agent' && entry.id === selected ? 'page' : undefined} aria-label={entry.name} title={entry.name} onClick={() => { setSelected(entry.id); setPage('agent'); }}>
                <AgentMark id={entry.id} /><span className="nav-row__label">{entry.name}</span>
              </button>
            ))}
          </nav>
          {!visibleAgents.length && !scanning && !scanFailed && <p className="rail__empty">{t('没有匹配的 Agent。')}</p>}
          {scanFailed && <p role="status" className="rail-error">{t('扫描失败，请重试。')}</p>}
        </div>

        <div className="rail__foot">
          <div className="rail__foot-row">
            <button type="button" className="nav-row" onClick={() => setSettingsOpen(true)} aria-label={t('设置')} title={t('设置')}>
              <Settings2 size={16} aria-hidden="true" /><span className="nav-row__label">{t('设置')}</span>
              {update?.current && <span className="rail-version">v{update.current}</span>}
            </button>
            <button type="button" className="rail-icon" aria-label={t('切换主题')} title={t('切换主题')}
              onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}>
              {resolved === 'dark' ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </aside>

      <div className="app-body">
        <div className="window-bar app-drag" />
        <main ref={content} className="content-scroll">
          <div className="page">
            <UpdateBanner update={update} />
            {libraryFailed && page !== 'agent' && (
              <div className="notice-row u-mb-12">
                <Status tone="error">{t(page === 'market' ? '技能库不可用，暂时无法安装。' : '无法打开技能库。')}</Status>
                <Button size="sm" onClick={refreshLibrary}>{t('重试')}</Button>
              </div>
            )}
            <MarketPanel active={page === 'market'} source={source} library={library} onSaved={librarySaved} />
            {page === 'library' && (library
              ? <LibraryPanel state={library} onSaved={librarySaved} updates={skillUpdates} checking={checkingSkills} checkError={skillCheckError} onCheck={checkSkillUpdates} onReviewed={reviewUpdate} onBrowse={() => setPage('market')} />
              : !libraryFailed && <Status>{t('正在读取技能库…')}</Status>)}
            {page === 'agent' && (agent ? <AgentPanel key={agent.id} agent={agent} revision={revision} library={library} onSaved={librarySaved} /> : (
              <section aria-label={t('本机 Agent')}>
                <EmptyState icon={<Terminal size={20} aria-hidden="true" />} title={t(scanning ? '正在扫描本机…' : scanFailed ? '本机扫描失败。' : '暂无已检测到的 Agent。')}>
                  {!scanning && !scanFailed && t('安装一个 Coding Agent 后重新扫描。')}
                </EmptyState>
              </section>
            ))}
          </div>
        </main>
      </div>

      <Settings
        library={library}
        agents={agents}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        source={source}
        config={config}
        update={update}
        onSave={saveSettings}
      />
    </div>
  );
}
