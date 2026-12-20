import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Library } from '../shared/types';
import { useLanguage } from './i18n';
import { readNotes, saveNotes, updateNote } from './skillNotes.mjs';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader } from './ui';

export type SkillNote = { text: string; save(draft: string): void };
export type NoteFor = (id?: string) => SkillNote | undefined;

export function useSkillNotes(library: Library | null): NoteFor {
  const [notes, setNotes] = useState(() => {
    try { return readNotes(localStorage); }
    catch { return new Map<string, string>(); }
  });
  const installed = useMemo(() => library && new Set(library.skills.map(({ id }) => id)), [library]);

  useEffect(() => {
    if (!installed || !notes.size) return;
    const retained = new Map([...notes].filter(([id]) => installed.has(id)));
    if (retained.size === notes.size) return;
    setNotes(retained);
    try { saveNotes(localStorage, retained); } catch { /* Retry on the next edit. */ }
  }, [installed, notes]);

  return (id) => id && installed?.has(id) ? {
    text: notes.get(id) ?? '',
    save(draft) {
      const next = updateNote(notes, id, draft);
      saveNotes(localStorage, next);
      setNotes(next);
    },
  } : undefined;
}

export function NoteEditor({ name, note, close }: { name: string; note: SkillNote; close(): void }) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState(note.text);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { input.current?.focus(); }, []);
  const changed = draft.trim() !== note.text;
  const title = t(note.text ? 'Edit note' : 'Add note');

  function save() {
    if (!changed) return;
    try { note.save(draft); }
    catch { setFailed(true); return; }
    close();
  }

  return (
    <Dialog open onOpenChange={close} size="sm">
      <DialogHeader title={title} description={<p className="dialog__desc">{name}</p>} />
      <DialogBody>
        <textarea className="input note-editor" ref={input} rows={4} aria-label={t('Personal note')}
          placeholder={t('When do you use this skill?')} value={draft}
          onChange={(event) => { setDraft(event.target.value); setFailed(false); }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              save();
            }
          }} />
        {failed && <p role="alert" className="notice u-mt-8" data-tone="error">{t('Couldn’t save the note on this device.')}</p>}
      </DialogBody>
      <DialogFooter>
        <span className="note-local">{t('Only on this device')}</span>
        <Button onClick={close}>{t('Cancel')}</Button>
        <Button variant={changed && !draft.trim() ? 'danger' : 'primary'} disabled={!changed} onClick={save}>
          {t(changed && !draft.trim() ? 'Remove note' : 'Save')}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
