import { FileText, GitCompare, GitFork, Link2, Trash2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { batchLimit, bulkSelection, focusImport, importOptions } from './importSelection.mjs';
import { platform } from './platform';
import { AgentMark } from './AgentMark';
import { useLanguage } from './i18n';
import { ImpactList } from './Impact';
import { DiffView } from './DiffView';
import { PresetPicker } from './PresetControls';
import { errorMessage, localizeNotice } from './notices';
import { Problem, Reading, releaseImport, useReview } from './review';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner, Status } from './ui';
import type { Impact, ImportEntry, ImportIssue, ImportSelection, ImportSession, Library } from '../shared/types';

const SkillDocument = lazy(() => import('./SkillDocument'));
const issueLabels = {
  broken: 'Broken link', invalid: 'Invalid skill', unreadable: 'Unreadable folder', missing: 'Missing SKILL.md',
} as const;

export type ImportSource =
  | { kind: 'github'; repo: string; folder?: string }
  | { kind: 'organize'; focus?: string; name?: string }
  | { kind: 'drop'; file: File }
  | { kind: 'folder' | 'zip' | 'official' };
export type LibraryDialog = { state: Library; onSaved(state: Library): void; close(): void };

function inspect(source: ImportSource) {
  switch (source.kind) {
    case 'github': return window.skillsFather.inspectRepository(source.repo);
    case 'organize': return window.skillsFather.organize();
    case 'drop': return window.skillsFather.dropImport(source.file);
    default: return window.skillsFather.inspectFile(source.kind);
  }
}

function entryLabel(entry: ImportEntry) {
  return entry.placements?.[0]?.file || entry.folder || '/';
}

function EntryReview({ session, entry, other, close }: {
  session: ImportSession; entry: ImportEntry; other?: ImportEntry | 'library'; close(): void;
}) {
  const { t } = useLanguage();
  const library = other === 'library';
  const result = useReview(other ? entry.id : '', () => library
    ? window.skillsFather.compareImports(session.token, entry.id)
    : window.skillsFather.compareImports(session.token, (other as ImportEntry).id, entry.id));
  return (
    <Dialog open size="xl" onOpenChange={close}>
      <DialogHeader title={entry.name} />
      {other ? (
        <DialogBody className="review-body">
          <Reading {...result} />
          {result.value && <DiffView comparison={result.value} before={library ? t('Library') : entryLabel(other)} after={entryLabel(entry)} />}
        </DialogBody>
      ) : (
        <DialogBody>
          <div className="skill-detail">
            <Suspense fallback={<Spinner />}>
              <SkillDocument load={() => window.skillsFather.readImport(session.token, entry.id)} />
            </Suspense>
          </div>
        </DialogBody>
      )}
    </Dialog>
  );
}

function Locations({ entry }: { entry: ImportEntry }) {
  const { t } = useLanguage();
  if (!entry.placements) return <span className="review-path">{entry.folder || '/'}</span>;
  return (
    <div className="placement-paths">
      {entry.placements.map(({ file, readers, replace, link }) => (
        <div className="review-line" key={file}>
          {readers.map((id) => <span title={id} key={id}><AgentMark id={id} /></span>)}
          {link && <Link2 size={12} />}
          <span className="review-path" title={file}>{file}</span>
          {!replace && <span>{t('Copy only')}</span>}
        </div>
      ))}
    </div>
  );
}

function OriginalChanges({ impact }: { impact: Impact }) {
  const { t } = useLanguage();
  if (!impact.sources?.length) return null;
  return (
    <div className="review-section">
      <h3 className="field-label">{t('Original installations')}</h3>
      <ul className="review-list">
        {impact.sources.map(({ agent, path, link, active, replace, skill }) => (
          <li className="review-row" key={path}>
            {agent && <AgentMark id={agent} />}
            <div className="review-main"><strong>{skill}</strong><p className="review-path" title={path}>{path}</p></div>
            <div className="placement-state" data-action={replace && !active ? 'remove' : undefined}>
              <span>{t(!replace ? 'Keep original' : link ? 'Remove original link' : platform === 'win32' ? 'Move original to Recycle Bin' : 'Move original to Trash')}</span>
              {replace && <small>{t(active ? 'Use library link' : 'Preset stays off')}</small>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ImportPicker({ session, source, state, onSaved, close, busy, setBusy, retry }: LibraryDialog & {
  session: ImportSession; source: ImportSource; busy: boolean; setBusy(value: boolean): void; retry(): void;
}) {
  const { t, tagName, language } = useLanguage();
  const focus = source.kind === 'organize' && source.focus
    ? focusImport(session, source.focus, platform === 'win32') : null;
  const entries = focus?.entries ?? session.entries;
  const { variants, canSelect } = importOptions(entries, state);
  const upstream = source.kind === 'github' ? entries.find((item) => item.folder === source.folder) : undefined;
  const initial = focus?.initial ?? upstream ?? (entries.length === 1 ? entries[0] : null);
  const [ids, setIds] = useState<string[]>(() => initial && canSelect(initial) ? [initial.id] : []);
  const [tag, setTag] = useState(() => state.skills.find((skill) => skill.id === initial?.libraryId)?.tags[0] ?? '');
  const [enable, setEnable] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<{ entry: ImportEntry; other?: ImportEntry | 'library' }>();
  const [issues, setIssues] = useState(focus?.issues ?? session.issues);
  const [plan, setPlan] = useState<{ input: ImportSelection; impact: Impact }>();
  const filtered = entries.filter(({ name, folder }) => (name + ' ' + (folder || '')).toLowerCase().includes(query.trim().toLowerCase()));
  const included = new Set(ids);
  const selected = entries.filter((entry) => included.has(entry.id));
  const byName = new Map(selected.map((entry) => [entry.name, entry]));
  const unique = filtered.filter((entry) => canSelect(entry) && variants.get(entry.name)?.length === 1).map(({ id }) => id);
  const bulk = bulkSelection(ids, unique);
  const full = ids.length >= batchLimit;
  const canEnable = selected.some((entry) => entry.placements?.some(({ replace, owner }) =>
    replace && owner && !state.presets[owner]?.[tag]));
  const preset = state.tags.find((item) => item.id === tag);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (issue) { setError(errorMessage(issue)); }
    finally { setBusy(false); }
  }

  function removeBroken(issue: ImportIssue) {
    void run(async () => {
      if (await window.skillsFather.cleanBroken(session.token, issue.id, language)) {
        setIssues((previous) => previous.filter(({ id }) => id !== issue.id));
      }
    });
  }

  function toggle(entry: ImportEntry) {
    if (included.has(entry.id)) setIds(ids.filter((id) => id !== entry.id));
    else setIds([...selected.filter((item) => item.name !== entry.name).map(({ id }) => id), entry.id]);
  }

  if (focus && !entries.length) {
    const issue = issues[0];
    return (
      <>
        <DialogBody className="review-body">
          <Status tone="error">{issue?.reason ? localizeNotice(issue.reason, language) :
            issue ? t(issueLabels[issue.kind]) : t('This installation is no longer available. Check the original folder and try again.')}</Status>
          {issue && <p className="review-path">{issue.file}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{t('Close')}</Button>
          <Button onClick={retry}>{t('Retry')}</Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogBody className="review-body" key={plan ? 'review' : 'select'}>
        {plan ? (
          <>
            <div className="review-line"><strong>{preset && tagName(preset)}</strong>{selected.map(({ name }) =>
              <span className="chip" key={name}>{name}</span>)}</div>
            <OriginalChanges impact={plan.impact} />
            <ImpactList impact={plan.impact} />
          </>
        ) : (
          <>
            {!!entries.length && <PresetPicker tags={state.tags} checked={tag} setChecked={setTag} busy={busy} />}
            {canEnable && <label className="review-check">
              <input type="checkbox" checked={enable} disabled={busy} onChange={(event) => setEnable(event.target.checked)} />
              {t('Enable the entire preset for the original agents')}
            </label>}
            {entries.length > 1 && (
              <div className="review-toolbar">
                {unique.length > 0 && <label className="review-check">
                  <input type="checkbox" checked={bulk.all} disabled={busy || (full && !bulk.all)}
                    onChange={() => setIds(bulk.ids)} />
                  {t('Select unique skills')}
                </label>}
                {full && !bulk.all && <Button variant="ghost" size="sm" disabled={busy} onClick={() => setIds([])}>
                  {t('Clear selection')}
                </Button>}
                {entries.length > 6 && <input className="input" aria-label={t('Search skills')} placeholder={t('Search skills')}
                  value={query} onChange={(event) => setQuery(event.target.value)} />}
              </div>
            )}
            {filtered.length ? (
              <ul className="review-list">
                {filtered.map((entry) => {
                  const group = variants.get(entry.name)!;
                  const chosen = byName.get(entry.name);
                  const disabled = !canSelect(entry);
                  const other = chosen && chosen !== entry ? chosen : group.find((item) => item !== entry);
                  return (
                    <li key={entry.id} className="review-row import-entry" data-selected={included.has(entry.id)}>
                      <label className="review-check">
                        <input type="checkbox" checked={included.has(entry.id)} disabled={busy || disabled || (full && !chosen)} onChange={() => toggle(entry)} />
                        <span className="review-main">
                          <span className="review-line">
                            <strong>{entry.name}</strong>
                            {disabled && <span>{t(entry.inLibrary === 'different' ? 'Different library copy' : 'Already in library')}</span>}
                            {!disabled && entry.inLibrary && <span>{t('Merge with library copy')}</span>}
                            {!!entry.copies && entry.copies > 1 && <span>{t('{count} identical copies', { count: entry.copies })}</span>}
                            {group.length > 1 && <span className="review-warn">{t('Choose one version')}</span>}
                          </span>
                          {entry.description && <span className="review-description">{entry.description}</span>}
                        </span>
                      </label>
                      <div className="review-tools">
                        {other && <Button size="sm" variant="ghost" onClick={() => setPreview({ entry, other })}>
                          <GitCompare size={14} />{t('Compare')}
                        </Button>}
                        {entry.inLibrary === 'different' && <Button size="sm" variant="ghost" onClick={() => setPreview({ entry, other: 'library' })}>
                          {t('Compare with library')}
                        </Button>}
                        <Button size="sm" variant="ghost" iconOnly title={t('View details for {name}', { name: entry.name })}
                          aria-label={t('View details for {name}', { name: entry.name })} onClick={() => setPreview({ entry })}>
                          <FileText size={15} />
                        </Button>
                      </div>
                      <div className="import-location">
                        <Locations entry={entry} />
                        {entry.hint && <p className="review-line"><GitFork size={12} />{t('Suggested source')} · {entry.hint.repo}</p>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="review-caption">{t(query ? 'No matching skills found.' : 'No local skills found.')}</p>}
            {!!issues.length && (
              <div>
                <h3 className="field-label">{t('Needs attention')} · {issues.length}</h3>
                <ul className="review-list">
                  {issues.map((issue) => (
                    <li key={issue.id} className="review-row">
                      <div className="review-main">
                        <strong>{issue.reason ? localizeNotice(issue.reason, language) : t(issueLabels[issue.kind])}</strong>
                        <p className="review-path" title={issue.file}>{issue.file}</p>
                      </div>
                      {issue.canClean && <Button size="sm" disabled={busy} onClick={() => removeBroken(issue)}>
                        <Trash2 size={13} />{t('Remove link')}
                      </Button>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </DialogBody>
      {error && <div className="review-error"><Problem message={error} /></div>}
      <DialogFooter align="between">
        <span className="review-caption">{t('{count} selected', { count: ids.length })}
          {!plan && (full || bulk.limited) && <> · {t('Up to {count} per import', { count: batchLimit })}</>}</span>
        <div className="review-tools">
          <Button variant="ghost" disabled={busy} onClick={() => {
            if (plan) { setPlan(undefined); setError(''); } else close();
          }}>{t(plan ? 'Back' : 'Cancel')}</Button>
          <Button variant="primary" disabled={busy || !preset || !ids.length || ids.length > batchLimit || plan?.impact.blocked}
            onClick={() => void run(async () => {
              if (plan) {
                onSaved(await window.skillsFather.applyImport(plan.input, plan.impact.stamp));
                close();
              } else {
                const input = { token: session.token, ids, tag, enable: canEnable && enable };
                setPlan({ input, impact: await window.skillsFather.previewImport(input) });
              }
            })}>
            {busy && <Spinner />}{t(plan ? 'Confirm import' : 'Review changes')}
          </Button>
        </div>
      </DialogFooter>
      {preview && <EntryReview session={session} {...preview} close={() => setPreview(undefined)} />}
    </>
  );
}

export function ImportDialog({ source, ...props }: LibraryDialog & { source: ImportSource }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const result = useReview(String(retry), () => inspect(source), async (value) => { if (value) await releaseImport(value); });
  useEffect(() => { if (result.value === null) props.close(); }, [result.value, props.close]);
  const title = source.kind === 'organize'
    ? source.name ? t('Manage {name}', { name: source.name }) : t('Organize local skills')
    : result.value?.repository?.repo || t('Import skills');
  return (
    <Dialog open size="lg" className="import-dialog" onOpenChange={() => { if (!busy) props.close(); }}>
      <DialogHeader title={title} />
      {result.value ? (
        <ImportPicker {...props} session={result.value} source={source} busy={busy} setBusy={setBusy} retry={() => setRetry((value) => value + 1)} />
      ) : (
        <DialogBody className="review-body">
          <Reading {...result} />
          {result.error && <Button onClick={() => setRetry((value) => value + 1)}>{t('Retry')}</Button>}
        </DialogBody>
      )}
    </Dialog>
  );
}
