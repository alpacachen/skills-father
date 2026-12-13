import { Check, ChevronDown, Compass, FolderSearch, X } from 'lucide-react';
import { useState } from 'react';
import type { Agent, Library, Tag } from '../shared/types';
import { ImportDialog } from './ImportDialog';
import { useLanguage } from './i18n';
import { Button } from './ui';

export function StartActions({ library, browse, onSaved, scan }: {
  library: Library; browse(): void; onSaved(state: Library): void; scan: boolean;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <div className="start-actions">
      <Button size="sm" variant="primary" onClick={browse}><Compass size={15} />{t('Browse marketplace')}</Button>
      <Button size="sm" onClick={() => setOpen(true)} title={t(scan ? 'Organize local skills' : 'Choose folder')}>
        <FolderSearch size={15} />{t(scan ? 'Organize' : 'Import local folder')}
      </Button>
      {open && <ImportDialog state={library} source={{ kind: scan ? 'organize' : 'folder' }}
        onSaved={onSaved} close={() => setOpen(false)} />}
    </div>
  );
}

export function FirstPreset({ tag, agents, preferred, visit, dismiss }: {
  tag: Tag; agents: Agent[]; preferred?: string; visit(id: string): void; dismiss(): void;
}) {
  const { t, tagName } = useLanguage();
  const [choice, choose] = useState(preferred);
  const target = agents.find(({ id }) => id === choice) ?? agents[0];
  return (
    <aside className="first-preset" aria-label={t('Enable preset')}>
      <Check size={16} aria-hidden="true" />
      <strong role="status">{t('Added to “{name}”', { name: tagName(tag) })}</strong>
      {target ? (
        <>
          <label className="select">
            <select aria-label={t('Choose an agent')} value={target.id} onChange={(e) => choose(e.target.value)}>
              {agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </label>
          <Button size="sm" variant="primary" onClick={() => visit(target.id)}>{t('Go to presets')}</Button>
        </>
      ) : <span>{t('Install a supported agent to enable this preset.')}</span>}
      <Button variant="ghost" size="sm" iconOnly aria-label={t('Close')} onClick={dismiss}><X size={15} /></Button>
    </aside>
  );
}
