import { ArrowDownToLine, ChevronRight, GitFork, Globe2, History, LockKeyhole, LockKeyholeOpen, Package, RefreshCw, Store, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { LibrarySkill, SkillUpdatePreview, UpdatePreference } from '../shared/types';
import type { LibraryUpdates } from './libraryUpdates.mjs';
import { errorMessage } from './notices';
import { useLanguage } from './i18n';
import { Problem, releaseVersion } from './review';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner } from './ui';
import { DiffView } from './DiffView';
import type { LibraryDialog } from './ImportDialog';
import type { Subscriptions } from './subscriptions';
import { VersionDialog } from './Versions';
import { SkillSymbol } from './SkillSymbol';

type Props = LibraryDialog & {
  updates: LibraryUpdates;
  checking: boolean;
  checkError: string;
  initial?: string;
  preview?: boolean;
  subscriptions: Subscriptions;
  onCheck(): Promise<void>;
  onReviewed(id: string): void;
  onImport(repo: string, folder: string): void;
};

const statusNames = {
  available: 'Update available', current: 'Up to date', unavailable: 'Check failed',
  locked: 'Version locked', ignored: 'Version ignored',
} as const;

function UpdateSource({ skill }: { skill: LibrarySkill }) {
  const { t } = useLanguage();
  const source = skill.updateSource;
  if (!source) return null;
  const Icon = source === 'skills.sh' ? Store : source === 'SkillHub' ? Package : source === 'GitHub' ? GitFork : Globe2;
  return (
    <span className="update-source" title={skill.sourceUrl ?? source}>
      <Icon size={14} aria-hidden="true" />
      <span className="sr-only">{t('Source')} </span><span>{source}</span>
    </span>
  );
}

function Repositories({ subscriptions, onImport, state }: Props) {
  const { t } = useLanguage();
  const [input, setInput] = useState('');
  const repos = new Set(subscriptions.items.map(({ repo }) => repo));
  const suggestions = [...new Set(state.skills.map((skill) =>
    skill.sourceUrl?.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)/i)?.[1]?.toLowerCase())
    .filter((repo): repo is string => !!repo && !repos.has(repo)))];
  return (
    <div className="review-body">
      <form className="review-toolbar" onSubmit={(event) => {
        event.preventDefault();
        if (input.trim()) void subscriptions.check(input.trim());
      }}>
        <input className="input" value={input} placeholder={t('GitHub URL or owner/repo')} aria-label={t('GitHub URL or owner/repo')}
          onChange={(event) => setInput(event.target.value)} />
        <Button type="submit" disabled={subscriptions.checking || !input.trim()}>{t('Follow')}</Button>
      </form>
      <Problem message={subscriptions.error} />
      <p className="review-caption">{t('Find new SKILL.md folders on the default branch every six hours while the app is open.')}</p>
      {suggestions.length > 0 && <div className="review-line">
        {suggestions.slice(0, 6).map((repo) => <Button key={repo} size="sm" disabled={subscriptions.checking}
          onClick={() => setInput(repo)}><GitFork size={13} />{repo}</Button>)}
      </div>}
      <ul className="review-list">
        {subscriptions.items.map(({ repo, added, folders, error }) => (
          <li key={repo} className="review-row">
            <GitFork size={16} />
            <div className="review-main">
              <div className="review-line"><strong>{repo}</strong><span>{t('Skill folders ({count})', { count: folders.length })}</span></div>
              <Problem message={error} />
              {!!added.length && <div className="review-line u-mt-8">
                {added.map((folder) => <Button key={folder} size="sm" onClick={() => onImport(repo, folder)}>
                  <ArrowDownToLine size={13} />{folder || '/'}
                </Button>)}
                <Button variant="ghost" size="sm" onClick={() => subscriptions.markRead(repo)}>{t('Mark as read')}</Button>
              </div>}
            </div>
            <Button size="sm" variant="ghost" iconOnly aria-label={t('Unfollow {repo}', { repo })} title={t('Unfollow {repo}', { repo })}
              onClick={() => subscriptions.remove(repo)}><X size={15} /></Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Result = { skill: LibrarySkill; preview?: SkillUpdatePreview; error?: string };

function Batch({ skills, onSaved, onReviewed, close, back }: Props & { skills: LibrarySkill[]; back(): void }) {
  const { t } = useLanguage();
  const [results, setResults] = useState<Result[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(skills[0].id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const items = results.flatMap(({ skill, preview }) => preview?.status === 'available' && selected.includes(skill.id)
    ? [{ id: skill.id, token: preview.token }] : []);

  useEffect(() => {
    let live = true;
    const tokens: string[] = [];
    async function load() {
      for (const skill of skills) {
        if (!live) break;
        try {
          const preview = await window.skillsFather.previewSkillUpdate(skill.id);
          if (preview.status === 'available') {
            if (!live) { await releaseVersion(preview).catch(() => {}); break; }
            tokens.push(preview.token);
            if (!preview.localChanges) setSelected((ids) => [...ids, skill.id]);
          } else if (live) onReviewed(skill.id);
          if (live) setResults((rows) => [...rows, { skill, preview }]);
        } catch (issue) {
          if (live) setResults((rows) => [...rows, { skill, error: errorMessage(issue) }]);
        }
      }
    }
    queueMicrotask(() => void load());
    return () => {
      live = false;
      for (const token of tokens) void releaseVersion({ token }).catch(() => {});
    };
  }, [skills]);

  async function apply() {
    setBusy(true);
    setError('');
    try {
      const library = await window.skillsFather.applyUpdates(items);
      for (const item of items) onReviewed(item.id);
      onSaved(library);
      close();
    } catch (issue) { setError(errorMessage(issue)); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open size="xl" className="update-dialog" onOpenChange={() => { if (!busy) back(); }}>
      <DialogHeader title={t('Review updates')} />
      <DialogBody className="review-body">
        {results.map(({ skill, preview, error }) => {
          const available = preview?.status === 'available' ? preview : null;
          return (
            <div key={skill.id} className="review-section update-result">
              <div className="review-toolbar">
                <label className="review-check">
                  <input type="checkbox" disabled={busy || !available} checked={selected.includes(skill.id)}
                    onChange={(event) => setSelected(event.target.checked ? [...selected, skill.id] : selected.filter((id) => id !== skill.id))} />
                  <strong>{skill.name}</strong>
                  <UpdateSource skill={skill} />
                  {available && <span className="review-caption">{[available.current, available.latest].filter(Boolean).join(' → ')}</span>}
                </label>
                {available && !available.previewTooLarge && <Button variant="ghost" size="sm" aria-expanded={expanded === skill.id}
                  onClick={() => setExpanded(expanded === skill.id ? '' : skill.id)}>
                  {t('Changed files ({count})', { count: available.changes.length })}<ChevronRight size={14} />
                </Button>}
                {preview?.status === 'current' && <span className="review-caption">{t('Already up to date.')}</span>}
              </div>
              <Problem message={error} />
              {available?.localChanges && <p className="notice" data-tone="warn">{t('Updating will replace local edits. Select this skill to continue.')}</p>}
              {available?.previewTooLarge
                ? <p className="review-caption">{t('Too large to preview. You can still update.')}</p>
                : available && expanded === skill.id && <DiffView comparison={available} before={t('Local')} after={t('Upstream')} />}
            </div>
          );
        })}
        {results.length !== skills.length && <p className="status-line"><Spinner />{t('Comparing files…')} {results.length}/{skills.length}</p>}
        <p className="review-caption">{t('Previous versions are saved locally.')}</p>
      </DialogBody>
      {error && <div className="review-error"><Problem message={error} /></div>}
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={back}>{t('Back')}</Button>
        <Button variant="primary" disabled={busy || !items.length || results.length !== skills.length} onClick={() => void apply()}>
          {busy && <Spinner />}{t('Update selected ({count})', { count: items.length })}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export function UpdateCenter(props: Props) {
  const { initial, checking, checkError, onSaved, close, updates, subscriptions } = props;
  const { t } = useLanguage();
  const { byId, tracked, available } = updates;
  const rows = initial ? tracked.filter((skill) => skill.id === initial) : available;
  const canSelect = !initial && available.length > 1;
  const [tab, setTab] = useState<'updates' | 'repositories'>('updates');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<LibrarySkill>();
  const [selected, setSelected] = useState<string[]>([]);
  const [batch, setBatch] = useState<LibrarySkill[]>(() =>
    props.preview ? available.filter((skill) => skill.id === initial) : []);
  const chosen = available.filter(({ id }) => selected.includes(id));
  const showAll = chosen.length === available.length;
  const loading = checking || subscriptions.checking;
  const Item = canSelect ? 'label' : 'div';

  async function setPolicy(skill: LibrarySkill, action: UpdatePreference) {
    setBusy(true);
    setError('');
    try {
      const next = await window.skillsFather.setUpdatePolicy(skill.id, action);
      onSaved(next);
      setSelected((ids) => ids.filter((id) => id !== skill.id));
    } catch (issue) { setError(errorMessage(issue)); }
    finally { setBusy(false); }
  }

  if (batch.length) return <Batch {...props} skills={batch} back={props.preview ? close : () => setBatch([])} />;

  return (
    <Dialog open size="lg" onOpenChange={() => { if (!busy) close(); }}>
      <DialogHeader title={t(initial ? 'Update preferences' : 'Update center')} actions={(
        <Button size="sm" disabled={busy || loading} onClick={() => { void props.onCheck(); void subscriptions.check(); }}>
          <RefreshCw size={13} className={loading ? 'spin' : ''} />{t(loading ? 'Checking…' : 'Check for updates')}
        </Button>
      )} />
      <DialogBody className="review-body">
        {!initial && <div className="review-toolbar">
          <div className="sort-options">
            <button type="button" aria-pressed={tab === 'updates'} onClick={() => setTab('updates')}>
              {t('Updates')} · {available.length}
            </button>
            <button type="button" aria-pressed={tab === 'repositories'} onClick={() => setTab('repositories')}>
              {t('Following')}{!!subscriptions.unread && <span className="nav-badge">{subscriptions.unread}</span>}
            </button>
          </div>
          {canSelect && tab === 'updates' && <label className="review-check">
            <input type="checkbox" checked={showAll} disabled={busy || checking}
              onChange={() => setSelected(showAll ? [] : available.map((item) => item.id))} />
            {t('Select all updates')}
          </label>}
        </div>}
        <Problem message={error} />
        {tab === 'updates' && <Problem message={checkError} />}
        {tab === 'updates' && !initial && !checking && !checkError && updates.failed > 0 && (
          <p className="review-caption" role="status">{t('Couldn’t check updates for {count} skills', { count: updates.failed })}</p>
        )}
        {tab === 'repositories' ? <Repositories {...props} /> : !rows.length ? (
          !checkError && (checking || !updates.failed) && <p className="review-caption" role="status">
            {t(!tracked.length ? 'Connect a source to track updates for a local skill.'
              : checking ? 'Checking…' : updates.pending ? 'Not checked' : 'No updates available.')}
          </p>
        ) : (
          <ul className="review-list">
            {rows.map((skill) => {
              const update = byId.get(skill.id);
              const status = skill.locked ? 'locked' : update?.status;
              const lockLabel = t(skill.locked ? 'Unlock version' : 'Lock current version');
              return (
                <li key={skill.id} className="review-row update-row" data-selected={canSelect && chosen.includes(skill)}>
                  <Item className="review-check review-main">
                    {canSelect && <input type="checkbox" aria-label={skill.name} disabled={busy || checking}
                      checked={chosen.includes(skill)} onChange={(event) => setSelected(event.target.checked
                        ? [...selected, skill.id] : selected.filter((id) => id !== skill.id))} />}
                    <SkillSymbol name={skill.name} />
                    <span className="review-main">
                      <strong>{skill.name}</strong>
                      <span className="review-line">
                        {initial && <span data-status={status}>{status ? t(statusNames[status]) : t(checking ? 'Checking…' : 'Not checked')}</span>}
                        {[update?.current, status !== 'current' && update?.latest].filter(Boolean).join(' → ')}
                      </span>
                    </span>
                  </Item>
                  <UpdateSource skill={skill} />
                  <div className="review-tools">
                    {status === 'available' && <>
                      {initial && <Button size="sm" disabled={busy || checking} variant="ghost"
                        onClick={() => void setPolicy(skill, 'ignore')}>{t('Ignore version')}</Button>}
                      <Button size="sm" disabled={busy || checking} onClick={() => setBatch([skill])}>{t('View update')}</Button>
                    </>}
                    {status === 'ignored' && <Button size="sm" disabled={busy || checking}
                      onClick={() => void setPolicy(skill, 'unignore')}>{t('Stop ignoring')}</Button>}
                    {initial && <Button size="sm" variant="ghost" iconOnly title={lockLabel} aria-label={lockLabel} disabled={busy || checking}
                      onClick={() => void setPolicy(skill, skill.locked ? 'unlock' : 'lock')}>
                      {skill.locked ? <LockKeyhole size={14} /> : <LockKeyholeOpen size={14} />}
                    </Button>}
                    {initial && <Button size="sm" variant="ghost" iconOnly title={t('Version history')} aria-label={t('Version history')}
                      onClick={() => setHistory(skill)}><History size={15} /></Button>}
                  </div>
                  {update?.error && <Problem message={update.error} />}
                </li>
              );
            })}
          </ul>
        )}
      </DialogBody>
      {tab === 'updates' && canSelect && (
        <DialogFooter>
          <Button variant="primary" disabled={!chosen.length || busy || checking} onClick={() => setBatch(chosen)}>
            {t('Review selected ({count})', { count: chosen.length })}
          </Button>
        </DialogFooter>
      )}
      {history && <VersionDialog {...props} skill={history} close={() => setHistory(undefined)} />}
    </Dialog>
  );
}
