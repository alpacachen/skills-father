import { ChevronRight, Download, FolderOpen, History, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import type { SyncChoice, SyncEvent, SyncReview, SyncReviewDetails } from '../shared/types';
import { useLanguage } from './i18n';
import { errorMessage, localizeNotice } from './notices';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner } from './ui';
import { Problem, Reading, useReview } from './review';
import { Lines } from './DiffView';

const actions = { add: 'Added', change: 'Modified', remove: 'Removed', history: 'Local commit' } as const;
const events = { success: 'Synced', error: 'Sync failed', review: 'Review required' } as const;

export function SyncHistory({ history, open }: { history: SyncEvent[]; open(id: string): void }) {
  const { t, language } = useLanguage();
  const [more, setMore] = useState(false);
  if (!history.length) return null;
  return (
    <section className="sync-history">
      <h2 className="review-line"><History size={15} /><strong>{t('Recent syncs')}</strong></h2>
      <ol className="review-list">
        {history.slice(0, more ? history.length : 5).map((item, index) => (
          <li className="review-row" key={item.time + index}>
            <span className="event-dot" data-kind={item.kind} />
            <div className="review-main">
              <div className="review-line">
                <strong>{t(events[item.kind])}</strong>
                {item.commit && <code>{item.commit.slice(0, 7)}</code>}
                {item.references !== undefined && item.count !== undefined &&
                  <span>{t('By reference {references} · Full files {files}', { references: item.references, files: item.count - item.references })}</span>}
                {!!item.conflicts && t('Conflicts ({count})', { count: item.conflicts })}
                {!!item.flagged && t('Possible credentials ({count})', { count: item.flagged })}
              </div>
              {item.error && <p className="review-danger">{localizeNotice(item.error, language)}</p>}
            </div>
            {item.copies && <Button size="sm" variant="ghost" onClick={() => open(item.copies!)}>
              <FolderOpen size={14} />{t('Conflict copies')}
            </Button>}
            <time className="review-caption" dateTime={item.time}>{new Date(item.time).toLocaleString(language)}</time>
          </li>
        ))}
      </ol>
      {history.length > 5 && <Button size="sm" variant="ghost" onClick={() => setMore(!more)}>
        {t(more ? 'Show less' : 'Show all')}
      </Button>}
    </section>
  );
}

type Conflict = SyncReviewDetails['conflicts'][number];
type Side = SyncChoice['side'];

function SkillGroup({ names, title, caption }: { names: string[]; title: string; caption: string }) {
  if (!names.length) return null;
  return (
    <details className="sync-references" open={names.length <= 8}>
      <summary>{title}</summary>
      <p className="review-caption">{caption}</p>
      <ul>{names.map((name) => <li className="chip" key={name}>{name}</li>)}</ul>
    </details>
  );
}

function ConflictRow({ token, file, side, choose, initial, disabled }: {
  token: string; file: Conflict; side?: Side; choose(side: Side): void; initial: boolean; disabled: boolean;
}) {
  const { t } = useLanguage();
  const [show, setShow] = useState(initial);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const diff = useReview(show ? token + file.path : '', () => window.skillsFather.compareSync(token, file.path));

  async function exportCopy(choice: Side) {
    setExporting(true);
    setError('');
    try { await window.skillsFather.exportSyncCopy(token, file.path, choice); }
    catch (issue) { setError(errorMessage(issue)); }
    finally { setExporting(false); }
  }

  return (
    <li className="sync-conflict">
      <button type="button" className="conflict-file" aria-expanded={show} onClick={() => setShow(!show)}>
        <ChevronRight size={15} /><strong>{file.path}</strong>
        {file.sensitive && <ShieldAlert size={15} />}
      </button>
      {show && <>
        <Reading {...diff} />
        {diff.value && <>
          <p className="review-line"><span className="diff-origin">− {t('Local')}</span><span className="diff-target">+ {t('Remote')}</span></p>
          <Lines diff={diff.value} />
        </>}
      </>}
      <div className="conflict-choices">
        {(['local', 'remote'] as const).map((choice) => {
          const label = t(choice === 'local' ? 'Keep local' : 'Use remote');
          const exportLabel = t(choice === 'local' ? 'Export local copy' : 'Export remote copy');
          return (
            <div key={choice} data-selected={side === choice}>
              <label className="review-check">
                <input name={file.path} type="radio" checked={side === choice} disabled={disabled} onChange={() => choose(choice)} />
                {label}{!file[choice] && <span className="review-danger"> · {t('Deleted')}</span>}
              </label>
              {file[choice] && <Button size="sm" variant="ghost" iconOnly title={exportLabel} aria-label={exportLabel}
                disabled={disabled || exporting} onClick={() => void exportCopy(choice)}><Download size={14} /></Button>}
            </div>
          );
        })}
      </div>
      <Problem message={error} />
    </li>
  );
}

export function SyncApproval({ review, busy, approve, close, error }: {
  review: SyncReview; busy: boolean; approve(choices: SyncChoice[], includeSensitive: boolean): void; close(): void; error?: string;
}) {
  const { t } = useLanguage();
  const [choices, setChoices] = useState(new Map<string, Side>());
  const [allow, setAllow] = useState(false);
  const [limit, setLimit] = useState(50);
  const details = useReview(review.token, () => window.skillsFather.syncReview(review.token));
  const inventory = choices.get('.skills-father.yml') === 'remote' ? details.value?.remoteInventory : details.value;
  const { references = [], fullSkills = [] } = inventory ?? {};
  const files = details.value?.files.filter((file) => file.action === 'history' || choices.get(file.choice ?? file.path) !== 'remote')
    .sort((a, b) => Number(b.sensitive) - Number(a.sensitive)) ?? [];
  const flagged = files.filter((file) => file.sensitive);
  const canApprove = !!details.value && !busy && choices.size === review.conflicts && (!flagged.length || allow);

  return (
    <Dialog open size="lg" className="sync-approval" onOpenChange={() => { if (!busy) close(); }}>
      <DialogHeader title={t(review.conflicts ? 'Resolve sync conflicts' : review.migration ? 'Upgrade private sync' : 'Review upload')} />
      <DialogBody className="review-body">
        {review.stale && <p className="notice" data-tone="warn">{t('Files changed. Review the new list before continuing.')}</p>}
        {review.migration && (
          <p className="notice" data-tone="warn">
            {t('Update Skills Father on every device first. This upgrade removes verified third-party files from the latest private commit. Local copies and Git history stay intact.')}
          </p>
        )}
        <Reading {...details} />
        {(review.first || review.migration) && <>
          <SkillGroup names={references} title={t('By reference ({count})', { count: references.length })}
            caption={t('New devices download and verify the same version.')} />
          <SkillGroup names={fullSkills} title={t('Full files ({count})', { count: fullSkills.length })}
            caption={t('Includes your own skills, edited copies and packages without a verifiable version.')} />
        </>}
        {!!review.conflicts && (
          <section className="review-section">
            <h3 className="field-label">{t('Conflicts ({count})', { count: review.conflicts })}</h3>
            <p className="review-caption">{t('Both versions are saved outside the library when you resolve a conflict.')}</p>
            {!!details.value?.grouped.length && (
              <p className="notice" data-tone="warn">
                {t('Your .skills-father.yml choice also decides which files to keep for {names}.', { names: details.value.grouped.join(', ') })}
              </p>
            )}
            <ul>
              {details.value?.conflicts.map((file, index) => (
                <ConflictRow key={file.path} token={review.token} file={file} side={choices.get(file.path)} initial={!index}
                  disabled={busy} choose={(side) => { setChoices(new Map(choices).set(file.path, side)); setAllow(false); }} />
              ))}
            </ul>
          </section>
        )}
        {!!details.value && <section className="review-section">
          <h3 className="field-label">{t('Changes to GitHub ({count})', { count: files.length })}</h3>
          {review.first && <p className="review-caption">{t('Sync includes hidden files and files listed in .gitignore.')}</p>}
          {files.some((file) => file.action === 'history') && <p className="notice" data-tone="warn">
            {t('Unpublished commits include older files. Removing them from the folder does not remove them from Git history.')}
          </p>}
          {!!flagged.length && <p className="notice" data-tone="warn">
            {t('Possible credentials ({count})', { count: flagged.length })} · {t('Remove private data and rescan before uploading.')}
          </p>}
          <ul className="review-list">
            {files.slice(0, limit).map((file) => (
              <li key={JSON.stringify([file.commit, file.path])} className="review-row sync-file" data-flagged={file.sensitive}>
                <span className="review-main">{file.path}</span>
                {file.sensitive && <span className="review-warn">{t('Possible credential')}</span>}
                <span className="review-caption">{t(actions[file.action])}{file.commit && <code> {file.commit.slice(0, 7)}</code>}</span>
              </li>
            ))}
          </ul>
          {limit < files.length && <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 100)}>{t('Load more')}</Button>}
        </section>}
      </DialogBody>
      {!!flagged.length && <label className="review-check sync-consent">
        <input type="checkbox" checked={allow} disabled={busy} onChange={(event) => setAllow(event.target.checked)} />
        {t('I reviewed the flagged files and want to include them.')}
      </label>}
      {error && <div className="review-error"><Problem message={error} /></div>}
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={close}>{t('Cancel')}</Button>
        <Button variant="primary" disabled={!canApprove}
          onClick={() => approve([...choices].map(([path, side]) => ({ path, side })), allow)}>
          {busy && <Spinner />}{t(review.migration ? 'Upgrade and sync' : files.length ? 'Confirm and sync' : 'Apply choices')}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
