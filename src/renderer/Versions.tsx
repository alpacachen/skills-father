import { GitFork, History, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import type { LibrarySkill, SourceHint } from '../shared/types';
import type { LibraryDialog } from './ImportDialog';
import { useLanguage } from './i18n';
import { errorMessage } from './notices';
import { Problem, Reading, releaseImport, releaseVersion, useReview } from './review';
import { DiffView } from './DiffView';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner } from './ui';

type Props = LibraryDialog & { skill: LibrarySkill };

function hintUrl(hint: SourceHint) {
  return hint.ref ? `https://github.com/${hint.repo}/tree/${encodeURIComponent(hint.ref)}` : hint.repo;
}

export function SourceDialog({ skill, onSaved, close }: Props) {
  const { t } = useLanguage();
  const hints = useReview(skill.id, () => window.skillsFather.sourceHints(skill.id));
  const [draft, setDraft] = useState(skill.sourceUrl?.startsWith('https://github.com/') ? skill.sourceUrl : '');
  const [request, setRequest] = useState<{ input: string; folder?: string; serial: number }>();
  const [choice, setChoice] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const lookup = useReview(request ? String(request.serial) : '',
    () => window.skillsFather.inspectRepository(request!.input), releaseImport);
  const session = lookup.value;
  const matches = session?.entries.filter(({ name }) => name === skill.name);
  const folder = matches?.find((item) => item.id === choice) ??
    matches?.find((item) => request?.folder !== undefined && item.folder === request.folder) ??
    (matches?.length === 1 ? matches[0] : undefined);
  const preview = useReview(folder?.id ?? '', () => window.skillsFather.previewSource(skill.id, session!.token, folder!.id), releaseVersion);

  function inspect(input: string, suggested?: string) {
    setRequest((value) => ({ input, folder: suggested, serial: (value?.serial ?? 0) + 1 }));
    setDraft(input);
    setChoice(undefined);
    setError('');
  }

  async function submit() {
    if (!preview.value || saving) return;
    setSaving(true);
    setError('');
    try { onSaved(await window.skillsFather.attachSource(skill.id, preview.value.token)); close(); }
    catch (issue) { setError(errorMessage(issue)); }
    finally { setSaving(false); }
  }

  return (
    <Dialog open size="lg" onOpenChange={() => { if (!saving) close(); }}>
      <DialogHeader title={t('Connect source')} description={<p className="dialog__desc">{skill.name}</p>} />
      <DialogBody className="review-body">
        <form className="review-toolbar" onSubmit={(event) => { event.preventDefault(); if (draft.trim() && !saving) inspect(draft.trim()); }}>
          <input className="input" placeholder={t('GitHub URL or owner/repo')} aria-label={t('GitHub URL or owner/repo')}
            value={draft} disabled={saving} onChange={(event) => { setDraft(event.target.value); setRequest(undefined); setError(''); }} />
          <Button type="submit" disabled={!draft.trim() || lookup.loading || saving}><GitFork size={15} />{t('Find skills')}</Button>
        </form>
        {!!hints.value?.length && <div className="review-line">
          {t('Suggested source')}
          {hints.value.map((hint, index) => (
            <Button size="sm" key={index} disabled={saving} onClick={() => inspect(hintUrl(hint), hint.folder)}>
              {hint.repo}{hint.folder && '/' + hint.folder}
            </Button>
          ))}
        </div>}
        <Reading {...lookup} />
        {matches && (!matches.length ? (
          <p className="notice" data-tone="warn">{t('No SKILL.md named {name} found.', { name: skill.name })}</p>
        ) : (
          <fieldset disabled={saving}>
            <legend className="field-label">{t('Upstream folder')}</legend>
            {matches.map((entry) => (
              <label className="review-check" key={entry.id}>
                <input type="radio" name="upstream" checked={entry.id === folder?.id} onChange={() => { setChoice(entry.id); setError(''); }} />
                <span className="review-path">{entry.folder || '/'}</span>
              </label>
            ))}
          </fieldset>
        ))}
        <Reading {...preview} />
        {preview.value && <>
          <p className="review-caption">{t('Connecting keeps your files, preset and links. Updates require a separate review.')}</p>
          <DiffView key={preview.value.token} comparison={preview.value} before={t('Local')} after={t('Upstream')} />
        </>}
        <Problem message={error} />
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={saving} onClick={close}>{t('Cancel')}</Button>
        <Button variant="primary" disabled={!preview.value || saving} onClick={() => void submit()}>
          {saving && <Spinner />}{t('Connect source')}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export function VersionDialog({ skill, onSaved, close }: Props) {
  const { t, language } = useLanguage();
  const [selected, setSelected] = useState('');
  const [restore, setRestore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const history = useReview(skill.id, () => window.skillsFather.versions(skill.id));
  const version = history.value?.find(({ token }) => selected === token) ?? history.value?.[0];
  const changes = useReview(!restore && version ? version.token : '', () => window.skillsFather.versionChanges(skill.id, version!.token));
  const candidate = useReview(restore && version ? version.token : '', () => window.skillsFather.previewRestore(skill.id, version!.token), releaseVersion);
  const comparison = restore ? candidate.value : changes.value;

  async function apply() {
    if (!candidate.value || busy) return;
    setBusy(true);
    setError('');
    try { onSaved(await window.skillsFather.applySkillUpdate(skill.id, candidate.value.token)); close(); }
    catch (issue) { setError(errorMessage(issue)); }
    finally { setBusy(false); }
  }

  return (
    <Dialog open size="lg" onOpenChange={() => { if (!busy) close(); }}>
      <DialogHeader title={t('Version history')} description={<p className="dialog__desc">{skill.name}</p>} />
      <DialogBody className="review-body">
        <Reading {...history} />
        {history.value?.length === 0 && <p className="review-caption">{t('No saved versions yet.')}</p>}
        {version && <>
          <div className="review-toolbar">
            <History size={16} />
            <label className="select">
              <span className="sr-only">{t('Saved version')}</span>
              <select value={version.token} disabled={busy} onChange={(event) => {
                setSelected(event.target.value);
                setRestore(false);
                setError('');
              }}>
                {history.value?.map((item) => <option key={item.token} value={item.token}>
                  {new Date(item.savedAt).toLocaleString(language)} · {item.version ? item.version + ' · ' : ''}
                  {t(item.reason === 'restore' ? 'Before restore' : item.reason === 'sync' ? 'Before sync' : 'Before update')}
                </option>)}
              </select>
            </label>
          </div>
          <p className="review-caption">{t(restore
            ? 'Restoring replaces the current files. This version will also be saved.'
            : 'Changes from this version to the next')}</p>
          <Reading {...(restore ? candidate : changes)} />
          {comparison?.modified && <p className="notice" data-tone="warn">{t('Includes edits made after the update.')}</p>}
          {comparison && <DiffView key={version.token + restore} comparison={comparison}
            before={t(restore ? 'Current version' : 'Saved version')} after={t(restore ? 'Saved version' : 'Next version')} />}
        </>}
        <Problem message={error} />
      </DialogBody>
      {version && <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={() => { if (restore) { setRestore(false); setError(''); } else close(); }}>
          {t(restore ? 'Back' : 'Close')}
        </Button>
        <Button variant={restore ? 'primary' : 'secondary'} disabled={busy || (restore && !candidate.value?.previewTooLarge && !candidate.value?.changes.length)}
          onClick={() => { if (!restore) setRestore(true); else void apply(); }}>
          {busy ? <Spinner /> : <RotateCcw size={14} />}{t(restore ? 'Confirm restore' : 'Preview restore')}
        </Button>
      </DialogFooter>}
    </Dialog>
  );
}
