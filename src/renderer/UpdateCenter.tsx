import { ArrowDownToLine, ChevronRight, GitFork, History, LockKeyhole, LockKeyholeOpen, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { LibrarySkill, SkillUpdate, SkillUpdatePreview, UpdatePreference } from '../shared/types';
import { errorMessage } from './notices';
import { useLanguage } from './i18n';
import { Problem, releaseVersion } from './review';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner } from './ui';
import { DiffView } from './DiffView';
import type { LibraryDialog } from './ImportDialog';
import type { Subscriptions } from './subscriptions';
import { VersionDialog } from './Versions';

type Props = LibraryDialog & {
  updates: SkillUpdate[];
  checking: boolean;
  initial?: string;
  subscriptions: Subscriptions;
  onCheck(): Promise<void>;
  onReviewed(id: string): void;
  onImport(repo: string, folder: string): void;
};

const statusNames = {
  available: 'Update available', current: 'Up to date', unavailable: 'Check failed',
  locked: 'Version locked', ignored: 'Version ignored',
} as const;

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
  const { state, initial, checking, onSaved, close, updates, subscriptions } = props;
  const { t } = useLanguage();
  const lookup = new Map(updates.map((update) => [update.id, update]));
  const all = state.skills.filter((skill) => !skill.key.startsWith('local:'));
  const available = all.filter((skill) => !skill.locked && lookup.get(skill.id)?.status === 'available');
  const [tab, setTab] = useState<'updates' | 'repositories'>('updates');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState<LibrarySkill>();
  const [selected, setSelected] = useState(() => available.filter(({ id }) => id === initial).map(({ id }) => id));
  const [batch, setBatch] = useState<LibrarySkill[]>([]);
  const chosen = available.filter(({ id }) => selected.includes(id));
  const showAll = chosen.length === available.length;
  const rank = (skill: LibrarySkill) => skill.id === initial ? -1 : lookup.get(skill.id)?.status === 'available' ? 0 : 1;
  const loading = checking || subscriptions.checking;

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

  if (batch.length) return <Batch {...props} skills={batch} back={() => setBatch([])} />;

  return (
    <Dialog open size="lg" onOpenChange={() => { if (!busy) close(); }}>
      <DialogHeader title={t('Update center')} actions={(
        <Button size="sm" disabled={busy || loading} onClick={() => { void props.onCheck(); void subscriptions.check(); }}>
          <RefreshCw size={13} className={loading ? 'spin' : ''} />{t(loading ? 'Checking…' : 'Check for updates')}
        </Button>
      )} />
      <DialogBody className="review-body">
        <div className="review-toolbar">
          <div className="sort-options">
            <button type="button" aria-pressed={tab === 'updates'} onClick={() => setTab('updates')}>
              {t('Updates')} · {available.length}
            </button>
            <button type="button" aria-pressed={tab === 'repositories'} onClick={() => setTab('repositories')}>
              {t('Following')}{!!subscriptions.unread && <span className="nav-badge">{subscriptions.unread}</span>}
            </button>
          </div>
          {!!available.length && tab === 'updates' && <label className="review-check">
            <input type="checkbox" checked={showAll} disabled={busy || checking}
              onChange={() => setSelected(showAll ? [] : available.map((item) => item.id))} />
            {t('Select all updates')}
          </label>}
        </div>
        <Problem message={error} />
        {tab === 'repositories' ? <Repositories {...props} /> : !all.length ? (
          <p className="review-caption">{t('Connect a source to track updates for a local skill.')}</p>
        ) : (
          <ul className="review-list">
            {all.sort((a, b) => rank(a) - rank(b)).map((skill) => {
              const update = lookup.get(skill.id);
              const status = skill.locked ? 'locked' : update?.status;
              const lockLabel = t(skill.locked ? 'Unlock version' : 'Lock current version');
              return (
                <li key={skill.id} className="review-row" data-selected={chosen.includes(skill)}>
                  <label className="review-check review-main">
                    <input type="checkbox" aria-label={skill.name} disabled={busy || checking || status !== 'available'}
                      checked={chosen.includes(skill)} onChange={(event) => setSelected(event.target.checked
                        ? [...selected, skill.id] : selected.filter((id) => id !== skill.id))} />
                    <span className="review-main">
                      <strong>{skill.name}</strong>
                      <span className="review-line">
                        <span data-status={status}>{status ? t(statusNames[status]) : t(checking ? 'Checking…' : 'Not checked')}</span>
                        {[update?.current, status !== 'current' && update?.latest].filter(Boolean).join(' → ')}
                      </span>
                    </span>
                  </label>
                  <div className="review-tools">
                    {status === 'available' && <>
                      <Button size="sm" disabled={busy || checking} variant="ghost"
                        onClick={() => void setPolicy(skill, 'ignore')}>{t('Ignore version')}</Button>
                      <Button size="sm" disabled={busy || checking} onClick={() => setBatch([skill])}>{t('Compare')}</Button>
                    </>}
                    {status === 'ignored' && <Button size="sm" disabled={busy || checking}
                      onClick={() => void setPolicy(skill, 'unignore')}>{t('Stop ignoring')}</Button>}
                    <Button size="sm" variant="ghost" iconOnly title={lockLabel} aria-label={lockLabel} disabled={busy || checking}
                      onClick={() => void setPolicy(skill, skill.locked ? 'unlock' : 'lock')}>
                      {skill.locked ? <LockKeyhole size={14} /> : <LockKeyholeOpen size={14} />}
                    </Button>
                    <Button size="sm" variant="ghost" iconOnly title={t('Version history')} aria-label={t('Version history')}
                      onClick={() => setHistory(skill)}><History size={15} /></Button>
                  </div>
                  {update?.error && <Problem message={update.error} />}
                </li>
              );
            })}
          </ul>
        )}
      </DialogBody>
      {tab === 'updates' && !!available.length && (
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
