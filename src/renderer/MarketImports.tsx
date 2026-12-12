import { Archive, Bot, FolderOpen, GitFork, Import, UploadCloud } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLanguage } from './i18n';
import { ImportDialog, type ImportSource } from './ImportDialog';
import { Button, Dialog, DialogBody, DialogHeader } from './ui';
import type { Library } from '../shared/types';

export function MarketImports({ library, onSaved, source, setSource }: {
  library: Library; onSaved(state: Library): void; source?: ImportSource; setSource(source?: ImportSource): void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [repo, setRepo] = useState('');
  const [dragging, setDragging] = useState(false);
  const [multiple, setMultiple] = useState(false);

  function select(item: ImportSource) {
    setOpen(false);
    setMultiple(false);
    setSource(item);
  }

  useEffect(() => {
    function allow(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      if (source || (!open && document.querySelector('dialog[open]'))) return;
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    }
    function leave(event: DragEvent) {
      if (!event.relatedTarget) setDragging(false);
    }
    function drop(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      setDragging(false);
      if (source || (!open && document.querySelector('dialog[open]'))) return;
      const files = event.dataTransfer.files;
      if (files.length === 1) select({ kind: 'drop', file: files[0] });
      else { setMultiple(true); setOpen(true); }
    }
    window.addEventListener('dragover', allow);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', allow);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [source, open, setSource]);

  return (
    <>
      <Button title={t('Import skills')} aria-label={t('Import skills')} onClick={() => { setOpen(true); setMultiple(false); }}>
        <Import size={15} /><span className="action-label">{t('Import')}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogHeader title={t('Import skills')} />
        <DialogBody className="review-body">
          <form className="review-toolbar" onSubmit={(event) => {
            event.preventDefault();
            if (repo.trim()) select({ kind: 'github', repo: repo.trim() });
          }}>
            <input className="input" aria-label={t('GitHub URL or owner/repo')} placeholder={t('GitHub URL or owner/repo')}
              value={repo} onChange={(event) => setRepo(event.target.value)} />
            <Button type="submit" disabled={!repo.trim()} variant="primary"><GitFork size={15} />{t('Find skills')}</Button>
          </form>
          <div className="import-drop" data-active={dragging}>
            <UploadCloud size={22} />
            <p>{t('Drop a skill folder or ZIP here')}</p>
            <div className="review-tools">
              <Button size="sm" onClick={() => select({ kind: 'folder' })}><FolderOpen size={14} />{t('Choose folder')}</Button>
              <Button size="sm" onClick={() => select({ kind: 'zip' })}><Archive size={14} />{t('Choose ZIP')}</Button>
            </div>
          </div>
          {multiple && <p className="notice" data-tone="warn">{t('Drop one folder or ZIP at a time.')}</p>}
          <div className="review-toolbar">
            <div className="review-main">
              <strong>{t('Official Skills Father skill')}</strong>
              <p className="review-caption">{t('Let agents inspect this library and propose preset changes through the CLI.')}</p>
            </div>
            <Button onClick={() => select({ kind: 'official' })}><Bot size={15} />{t('Import')}</Button>
          </div>
        </DialogBody>
      </Dialog>
      {dragging && !open && <div className="drop-overlay"><UploadCloud size={24} />{t('Drop a skill folder or ZIP here')}</div>}
      {source && <ImportDialog source={source} state={library} onSaved={onSaved} close={() => setSource(undefined)} />}
    </>
  );
}
