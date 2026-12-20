import { Check, ChevronRight, ExternalLink, FileText, Globe2, Link2, Share2 } from 'lucide-react';
import { useState } from 'react';
import type { BackupStatus, Library, PublicationReview, PublicPreset } from '../shared/types';
import { useLanguage } from './i18n';
import { errorMessage, localizeNotice } from './notices';
import { publicationScope, sharingAccess } from './sharing.mjs';
import { TagDot } from './SkillSymbol';
import { Button, CopyButton, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner, Status } from './ui';

export function PresetContents({ presets, files }: { presets: PublicPreset[]; files?: string[] }) {
  const { t, skillCount } = useLanguage();
  return (
    <div className="shared-contents">
      {presets.map((preset) => (
        <details key={preset.id} open={presets.length < 4}>
          <summary><ChevronRight size={14} /><strong>{preset.name}</strong><span>{skillCount(preset.skills.length)}</span></summary>
          <ul>{preset.skills.map((item) => {
            const bundled = item.source === 'bundled';
            const paths = files?.filter((file) => file.startsWith('skills/' + item.name + '/'));
            return (
              <li key={item.name}>
                <div className="shared-entry">
                  {bundled ? <FileText size={14} /> : <Link2 size={14} />}
                  <strong>{item.name}</strong>
                  <span>{bundled ? t('Included files') : item.source}</span>
                </div>
                {(item.folder || item.ref) && <code>{[item.ref, item.folder].filter(Boolean).join(' / ')}</code>}
                {paths?.map((file) => <code key={file}>{file}</code>)}
              </li>
            );
          })}</ul>
        </details>
      ))}
    </div>
  );
}

function PublicLink({ url }: { url: string }) {
  const { t } = useLanguage();
  return (
    <div className="shared-link">
      <Globe2 size={16} aria-hidden="true" />
      <button type="button" title={url} onClick={() => void window.skillsFather.openPreviewLink(url)}>
        <span>{url.replace('https://', '')}</span><ExternalLink size={13} />
      </button>
      <CopyButton value={url} label={t('Copy link')} />
    </div>
  );
}

export function SharePresets({ library, status, onSync, onStatus }: {
  library: Library; status: BackupStatus | null; onSync(): void; onStatus(status: BackupStatus): void;
}) {
  const { t, tagName, language, skillCount } = useLanguage();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [draft, setDraft] = useState<PublicationReview | null>(null);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');
  const access = sharingAccess(status);
  const publication = status?.publication;
  const attention = publication?.state === 'error' || publication?.state === 'review';
  const shared = library.sharing?.tags ?? [];
  const existing = shared.length > 0 || !!library.sharing && attention;
  const scope = draft && publicationScope(draft);
  const url = publication?.url ?? (library.sharing ? 'https://github.com/' + library.sharing.owner + '/skills-father-public' : null);

  function start() {
    setSelected(shared);
    setDraft(null);
    setComplete(false);
    setError('');
    setOpen(true);
  }

  async function proceed() {
    setError('');
    setBusy(true);
    try {
      if (!draft) {
        setDraft(await window.skillsFather.previewPublication(selected));
        return;
      }
      const result = await window.skillsFather.publish(draft.token);
      onStatus(result);
      setDraft(null);
      setComplete(result.publication?.state === 'published' && !result.review);
    } catch (issue) {
      setError(errorMessage(issue));
      setDraft(null);
    } finally { setBusy(false); }
  }

  return (
    <>
      <Button title={t('Share presets')} aria-label={t('Share presets')} onClick={start}>
        <Share2 size={15} /><span className="action-label">{t('Share')}</span>
        {attention && <span className="attention-dot" title={t('Needs attention')} />}
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }} size={draft ? 'lg' : 'md'}>
        <DialogHeader title={t(complete ? selected.length ? 'Presets shared' : 'Sharing stopped' : draft ? 'Review publication' : 'Share presets')} />
        <DialogBody className="sharing-body">
          {access !== 'ready' ? (
            <p>{t(access === 'connect' ? 'Connect GitHub to share or subscribe.' : 'Finish private sync before sharing.')}</p>
          ) : complete ? (
            <>
              {url && !!selected.length && <PublicLink url={url} />}
              <p>{t(selected.length ? 'Send this link to anyone using Skills Father.' : 'The current public catalog is empty. Your private library is unchanged.')}</p>
            </>
          ) : draft && scope ? (
            <>
              <p className="sharing-destination"><Globe2 size={16} />{draft.url}</p>
              <p className="notice" data-tone="warn">{t('Anyone can read this repository.')} {t('Removing files cannot erase Git history or copies people already have.')}</p>
              {scope.stopping ? <p>{t('All presets and included files will be removed from the public catalog.')}</p> : (
                <>
                  <p>{t('{references} references · {bundles} bundled skills · {files} files', {
                    references: scope.references, bundles: scope.bundles, files: scope.files,
                  })}</p>
                  <PresetContents presets={draft.presets} files={draft.files} />
                </>
              )}
            </>
          ) : (
            <>
              {url && existing && <PublicLink url={url} />}
              {attention && <p role="status" className="notice" data-tone="warn">
                {publication.error ? localizeNotice(publication.error, language) : t('Review changes to resume sharing.')}
              </p>}
              <p className="sharing-caption">{t('Selected presets are public. Other presets and personal notes stay private.')}</p>
              <fieldset className="share-options">
                <legend className="sr-only">{t('Share presets')}</legend>
                {library.tags.map((tag) => {
                  const active = selected.includes(tag.id);
                  const count = library.skills.filter((skill) => skill.tags[0] === tag.id).length;
                  return (
                    <label key={tag.id}>
                      <input type="checkbox" checked={active} disabled={busy} onChange={() => setSelected(active
                        ? selected.filter((id) => id !== tag.id) : [...selected, tag.id])} />
                      <TagDot id={tag.id} /><strong>{tagName(tag)}</strong><span>{skillCount(count)}</span>
                      {active && <Check size={15} />}
                    </label>
                  );
                })}
              </fieldset>
              <p className="field-help">{t('Public references follow private sync. New or changed files need your approval.')}</p>
            </>
          )}
          {error && <Status tone="error">{localizeNotice(error, language)}</Status>}
        </DialogBody>
        <DialogFooter>
          {complete ? <Button variant="primary" onClick={() => setOpen(false)}>{t('Done')}</Button> : (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => draft ? setDraft(null) : setOpen(false)}>{t(draft ? 'Back' : 'Cancel')}</Button>
              {access !== 'ready' ? <Button variant="primary" onClick={() => { setOpen(false); onSync(); }}>{t('GitHub sync')}</Button> : (
                <Button variant={scope?.stopping ? 'danger' : 'primary'} disabled={busy || (!existing && !selected.length)} onClick={() => void proceed()}>
                  {busy && <Spinner />}{t(draft ? scope?.stopping ? 'Stop sharing' : 'Publish to GitHub' : 'Review publication')}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </Dialog>
    </>
  );
}
