import { Command, LayoutGrid, Rows3, Search, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLanguage } from './i18n';
import { platform } from './platform';
import type { SkillPresentation } from '../shared/types';

const mac = platform === 'darwin';

type Layout = 'grid' | 'list';

export function SkillPage({ page, hidden, header, children }: {
  page: 'agent' | 'library' | 'market';
  hidden?: boolean;
  header: ReactNode;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const key = `skill-layout-${page}`;
  const [layout, setLayout] = useState<Layout>(() => localStorage.getItem(key) === 'list' ? 'list' : 'grid');

  return (
    <section aria-labelledby={`${page}-title`} hidden={hidden} data-layout={layout}>
      <header className="page-head">
        {header}
        <div className="layout-switch" role="group" aria-label={t('View options')}>
          {([['grid', 'Grid view', LayoutGrid], ['list', 'List view', Rows3]] as const).map(([value, label, Icon]) => (
            <button key={value} type="button" aria-label={t(label)} title={t(label)} aria-pressed={layout === value}
              onClick={() => { setLayout(value); localStorage.setItem(key, value); }}>
              <Icon size={15} aria-hidden="true" />
            </button>
          ))}
        </div>
      </header>
      {children}
    </section>
  );
}

export function matchesSkill(skill: SkillPresentation & { name: string; description?: string }, query: string) {
  if (!query.trim()) return true;
  const text = [skill.name, skill.description, skill.publisher, skill.githubAuthor].join(' ').toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every((term) => text.includes(term));
}

export function SkillSearch({ value, onChange, onSearch, onSubmit, label, active = true }: {
  value: string;
  onChange(value: string): void;
  onSearch?(value: string): void;
  onSubmit?(value: string): void;
  label: string;
  active?: boolean;
}) {
  const { t } = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);

  useEffect(() => {
    if (!active) return;
    function focus(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'f' || event.altKey || event.shiftKey ||
        event.isComposing || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    }
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, [active]);

  useEffect(() => {
    if (!onSearch || !active || composing.current) return;
    const timer = window.setTimeout(() => {
      if (!composing.current) onSearch(value.trim());
    }, value.trim() ? 320 : 0);
    return () => window.clearTimeout(timer);
  }, [onSearch, active, value]);

  function change(next: string) {
    input.current?.closest('.content-scroll')?.scrollTo({ top: 0 });
    onChange(next);
  }

  function clear() {
    change('');
    onSearch?.('');
    input.current?.focus();
  }

  return (
    <div role="search" aria-label={label} className="search-field">
      <Search size={16} aria-hidden="true" />
      <input type="search" ref={input} aria-label={label} placeholder={label} maxLength={onSubmit ? 1024 : 200} value={value}
        aria-keyshortcuts={mac ? 'Meta+F' : 'Control+F'}
        onChange={(event) => change(event.target.value)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(event) => { composing.current = false; onSearch?.(event.currentTarget.value.trim()); }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') (onSubmit ?? onSearch)?.(value.trim());
          if (event.key === 'Escape') {
            event.preventDefault();
            if (value) clear();
            else event.currentTarget.blur();
          }
        }} />
      {value ? (
        <button type="button" aria-label={t('Clear search')} onClick={clear}><X size={14} /></button>
      ) : (
        <kbd aria-hidden="true">{mac ? <Command size={11} /> : 'Ctrl '}F</kbd>
      )}
    </div>
  );
}
