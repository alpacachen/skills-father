import { CloudSync, Compass, Library as LibraryIcon, Moon, Rss, Settings as SettingsIcon, Sun, Terminal } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import appIcon from '../../build/icon.png';
import { AgentMark } from './AgentMark';
import { agentList, firstPreset, needsSyncAttention } from './agentList.mjs';
import { FirstPreset, StartActions } from './GettingStarted';
import { UpdateBanner, useAppUpdate } from './AppUpdate';
import { BackupPanel } from './BackupPanel';
import { useLanguage } from './i18n';
import { platform } from './platform';
import { Settings } from './Settings';
import { LibraryPanel } from './LibraryPanel';
import { libraryUpdates, trackingKey } from './libraryUpdates.mjs';
import { useSkillNotes } from './SkillNote';
import { errorMessage } from './notices';
import { useSubscriptions } from './subscriptions';
import { SharePresets } from './SharePresets';
import { SubscriptionPanel } from './SubscriptionPanel';
import { useCatalogChecks } from './useCatalogChecks';
import { useTheme } from './theme';
import { Button, Status } from './ui';
import type { Agent, BackupStatus, Library, MarketSource, SkillUpdate } from '../shared/types';
import { AgentPanel } from './AgentPanel';
import { MarketPanel } from './MarketPanel';

export function App() {
  const { t } = useLanguage();
  const { resolved, setTheme } = useTheme();
  const [detected, setDetected] = useState<Agent[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, navigate] = useState<'agent' | 'market' | 'library' | 'sync' | 'subscriptions'>('agent');
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [focusTag, setFocusTag] = useState<string | null>(null);
  const [library, setLibrary] = useState<Library | null>(null);
  const noteFor = useSkillNotes(library);
  const [libraryFailed, setLibraryFailed] = useState(false);
  const [source, setSource] = useState<MarketSource>(() => localStorage.getItem('market-source') === 'skills-sh' ? 'skills-sh' : 'skillhub');
  const [scanning, setScanning] = useState(true);
  const [scanFailed, setScanFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [syncStatus, setSyncStatus] = useState<BackupStatus | null>(null);
  const catalogs = useCatalogChecks(library, syncStatus);
  const subscriptions = useSubscriptions();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const update = useAppUpdate();
  const [skillUpdates, setSkillUpdates] = useState<SkillUpdate[]>([]);
  const [checkingSkills, setCheckingSkills] = useState(false);
  const [skillCheckError, setSkillCheckError] = useState('');
  const updates = useMemo(() => libraryUpdates(library?.skills ?? [], skillUpdates), [library, skillUpdates]);
  const installedVersions = updates.tracked.map(trackingKey).join(',');
  const trackedVersions = useRef(new Map<string, string>());
  const updateRequest = useRef(0);
  const availableUpdates = updates.available.length;
  const content = useRef<HTMLElement>(null);
  const agents = useMemo(() => agentList(detected, library), [detected, library]);
  const agent = agents.find(({ id }) => id === selected) ?? agents[0];
  const suggestedTag = library?.tags.find(({ id }) => id === suggestion);
  const syncAttention = needsSyncAttention(syncStatus, agents, library);
  const scanInProgress = useRef(false);

  const scan = useCallback(async () => {
    if (scanInProgress.current) return;
    scanInProgress.current = true;
    setScanning(true);
    setScanFailed(false);
    try {
      const found = await window.skillsFather.detect();
      setDetected(found);
    } catch {
      setScanFailed(true);
    } finally {
      scanInProgress.current = false;
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      void window.skillsFather.backupStatus().then((value) => {
        if (request === revision) setSyncStatus(value);
      }, () => {});
    };
    const off = window.skillsFather.onSyncStatusChanged(() => {
      refresh();
      void scan();
    });
    refresh();
    return () => { revision++; off(); };
  }, [scan]);

  useEffect(() => {
    void scan();
    // Skip brief focus changes while switching between windows.
    let timer: number;
    const cancel = () => window.clearTimeout(timer);
    const onFocus = () => {
      cancel();
      timer = window.setTimeout(scan, 350);
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', cancel);
    return () => {
      cancel();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', cancel);
    };
  }, [scan]);

  const librarySaved = useCallback((state: Library) => {
    const previous = trackedVersions.current;
    const next = new Map(state.skills.filter((skill) => skill.updateSource).map((skill) => [skill.id, trackingKey(skill)]));
    trackedVersions.current = next;
    setSkillUpdates((results) => results.filter(({ id }) => next.has(id) && previous.get(id) === next.get(id)));
    setLibrary(state);
    setLibraryFailed(false);
    setRevision((value) => value + 1);
  }, []);
  function saveChanges(state: Library) {
    setSuggestion(firstPreset(library, state));
    librarySaved(state);
  }
  function setPage(next: typeof page) {
    setSuggestion(null);
    navigate(next);
  }
  const refreshLibrary = useCallback(() => {
    void window.skillsFather.library().then(librarySaved, () => setLibraryFailed(true));
  }, [librarySaved]);
  useEffect(() => {
    refreshLibrary();
    return window.skillsFather.onLibraryRestored(refreshLibrary);
  }, [refreshLibrary]);
  const checkSkillUpdates = useCallback(async (mode?: 'background') => {
    const request = ++updateRequest.current;
    setCheckingSkills(true);
    setSkillCheckError('');
    try {
      const updates = await window.skillsFather.checkSkillUpdates(mode);
      if (request !== updateRequest.current) return;
      setSkillUpdates(updates);
      const presentations = new Map(updates.filter((entry) => entry.presentation).map(({ id, presentation }) => [id, presentation]));
      if (presentations.size) setLibrary((state) => state && ({
        ...state,
        skills: state.skills.map((skill) => presentations.has(skill.id) ? { ...skill, ...presentations.get(skill.id) } : skill),
      }));
    } catch (issue) {
      if (request === updateRequest.current) setSkillCheckError(errorMessage(issue));
    } finally {
      if (request === updateRequest.current) setCheckingSkills(false);
    }
  }, []);
  useEffect(() => {
    if (!installedVersions) {
      setCheckingSkills(false);
      setSkillCheckError('');
      return;
    }
    const refresh = () => void checkSkillUpdates('background');
    refresh();
    const timer = window.setInterval(refresh, 6 * 60 * 60 * 1000);
    return () => {
      updateRequest.current++;
      window.clearInterval(timer);
    };
  }, [installedVersions, checkSkillUpdates]);

  function reviewUpdate(id: string) {
    setSkillUpdates((updates) => updates.map((update) => update.id === id
      ? { ...update, current: update.latest, status: 'current' } : update));
  }

  function changeSource(value: MarketSource) {
    localStorage.setItem('market-source', value);
    setSource(value);
  }
  useLayoutEffect(() => { if (content.current) content.current.scrollTop = 0; }, [page, page === 'agent' ? agent?.id : null]);
  useLayoutEffect(() => {
    if (focusTag) {
      content.current?.querySelector<HTMLButtonElement>(`[data-preset="${CSS.escape(focusTag)}"]`)?.focus();
      setFocusTag(null);
    }
  }, [focusTag]);

  const start = library && <StartActions library={library} browse={() => setPage('market')}
    onSaved={saveChanges} scan={!!detected?.length} />;

  function agentNavigation(entries: Agent[], label: string) {
    if (!entries.length) return null;
    return (
      <nav className="rail__group rail-agents" aria-label={label}>
        {entries.map((entry) => {
          const missing = entry.location === null;
          const title = missing ? `${entry.name} · ${t('Not detected on this device')}` : entry.name;
          return (
            <button type="button" className="nav-row" key={entry.id} aria-current={page === 'agent' && entry.id === agent?.id ? 'page' : undefined}
              data-unavailable={missing || undefined} aria-label={title} title={title}
              onClick={() => { setSelected(entry.id); setPage('agent'); }}>
              <AgentMark id={entry.id} /><span className="nav-row__label">{entry.name}</span>
              {missing && <span className="nav-row__status">{t('Not detected')}</span>}
            </button>
          );
        })}
      </nav>
    );
  }

  return (
    <div className="app-shell" data-platform={platform}>
      <link rel="icon" type="image/png" href={appIcon} />
      <aside className="rail">
        <div className="rail__head app-drag">
          <div className="brand">
            <img className="brand__mark" src={appIcon} alt="" draggable={false} />
            <span className="brand__name">Skills Father</span>
          </div>
        </div>

        <div className="rail__scroll">
          <nav className="rail__group" aria-label={t('Skill management')}>
            <button type="button" className="nav-row" aria-current={page === 'market' ? 'page' : undefined} aria-label={t('Marketplace')} title={t('Marketplace')} onClick={() => setPage('market')}>
              <Compass size={17} aria-hidden="true" /><span className="nav-row__label">{t('Marketplace')}</span>
            </button>
            <button type="button" className="nav-row" aria-current={page === 'library' ? 'page' : undefined} aria-label={availableUpdates > 0 ? `${t('Library')} · ${t('Updates available for {count} skills', { count: availableUpdates })}` : t('Library')} title={t('Library')} onClick={() => setPage('library')}>
              <LibraryIcon size={17} aria-hidden="true" /><span className="nav-row__label">{t('Library')}</span>
              {availableUpdates > 0 && <span className="nav-badge" title={t('Updates available for {count} skills', { count: availableUpdates })}>{availableUpdates}</span>}
            </button>
            <button type="button" className="nav-row" aria-current={page === 'sync' ? 'page' : undefined} aria-label={t('GitHub sync')} title={t('GitHub sync')} onClick={() => setPage('sync')}>
              <CloudSync size={17} aria-hidden="true" /><span className="nav-row__label">{t('GitHub sync')}</span>
              {syncAttention && <span className="attention-dot" title={t('Needs attention')} aria-label={t('Needs attention')} />}
            </button>
            <button type="button" className="nav-row" aria-current={page === 'subscriptions' ? 'page' : undefined}
              aria-label={t('Subscriptions')} title={t('Subscriptions')} onClick={() => setPage('subscriptions')}>
              <Rss size={17} aria-hidden="true" /><span className="nav-row__label">{t('Subscriptions')}</span>
              {catalogs.pending > 0 && <span className="nav-badge">{catalogs.pending}</span>}
            </button>
          </nav>

          {agentNavigation(agents.filter((entry) => entry.location !== null), t('Local agents'))}
          {agentNavigation(agents.filter((entry) => entry.location === null), t('Not detected on this device'))}
        </div>

        <div className="rail__foot">
          <div className="rail__foot-row">
            <button type="button" className="nav-row" onClick={() => setSettingsOpen(true)} aria-label={t('Settings')} title={t('Settings')}>
              <SettingsIcon size={17} aria-hidden="true" /><span className="nav-row__label">{t('Settings')}</span>
            </button>
            <button type="button" className="rail-icon" aria-label={t('Toggle theme')} title={t('Toggle theme')}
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
                <Status tone="error">{t(page === 'market' ? 'The library is unavailable. Installation is paused.' : 'Couldn’t open the library.')}</Status>
                <Button size="sm" onClick={refreshLibrary}>{t('Retry')}</Button>
              </div>
            )}
            <MarketPanel active={page === 'market'} source={source} library={library} onSaved={saveChanges} />
            {page === 'library' && (library
              ? <LibraryPanel agents={agents} state={library} noteFor={noteFor} onSaved={saveChanges} updates={updates} checking={checkingSkills} checkError={skillCheckError} onCheck={() => checkSkillUpdates()} subscriptions={subscriptions}
                sharing={<SharePresets library={library} status={syncStatus} onSync={() => setPage('sync')} onStatus={setSyncStatus} />}
                onAgent={(id) => { setSelected(id); setPage('agent'); }}
                onReviewed={reviewUpdate} onBrowse={() => setPage('market')} />
              : !libraryFailed && <Status>{t('Loading library…')}</Status>)}
            {page === 'sync' && <BackupPanel library={library} agents={agents} />}
            {page === 'subscriptions' && (library
              ? <SubscriptionPanel state={library} status={syncStatus} overview={catalogs} onSaved={librarySaved}
                onSync={() => setPage('sync')} noteFor={noteFor} />
              : !libraryFailed && <Status>{t('Loading library…')}</Status>)}
            {scanFailed && (page === 'agent' || !agents.length) && (
              <div className="notice-row u-mb-12">
                <Status tone="error">{t('Couldn’t scan for agents.')}</Status>
                <Button size="sm" onClick={scan}>{t('Retry')}</Button>
              </div>
            )}
            {page === 'agent' && agent && <AgentPanel key={agent.id + ':' + agent.location} agent={agent} revision={revision}
              library={library} noteFor={noteFor} onSaved={saveChanges} start={start} />}
            {page === 'agent' && !agent && !scanFailed && (
              <section aria-label={t('Local agents')}>
                <div className="empty welcome">
                  <Terminal size={24} aria-hidden="true" />
                  <strong role="status">{t(!detected && scanning ? 'Scanning for agents…' : 'No coding agents detected.')}</strong>
                  {detected && <><p>{t('Build your library now. Enable presets after installing an agent.')}</p>{start}</>}
                </div>
              </section>
            )}
          </div>
        </main>
        {suggestedTag && <FirstPreset tag={suggestedTag} preferred={agent?.id}
          agents={agents.filter((entry) => entry.location !== null && entry.supportsPresets)}
          dismiss={() => setSuggestion(null)}
          visit={(id) => { setSelected(id); setPage('agent'); setFocusTag(suggestedTag.id); }} />}
      </div>

      <Settings
        open={settingsOpen}
        agent={page === 'agent' ? agent?.id : undefined}
        onOpenChange={setSettingsOpen}
        source={source}
        update={update}
        onSourceChange={changeSource}
      />
    </div>
  );
}
