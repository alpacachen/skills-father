import { ArrowUpCircle, FolderSearch, History, Link2, LockKeyhole, Search, Tag } from 'lucide-react';
import { useState } from 'react';
import type { Agent, Library, LibrarySkill, SkillUpdate } from '../shared/types';
import { useLanguage } from './i18n';
import { SkillPage, SkillSearch, matchesSkill } from './SkillPage';
import { TagDot } from './SkillSymbol';
import { SkillCard } from './SkillCard';
import { ChooseTag, ManageTags } from './PresetControls';
import { UsageButton, UsageDialog, useUsage } from './Impact';
import { ImportDialog } from './ImportDialog';
import { SourceDialog, VersionDialog } from './Versions';
import { UpdateCenter } from './UpdateCenter';
import type { Subscriptions } from './subscriptions';
import { Button } from './ui';
import { localizeNotice } from './notices';

type Detail = { kind: 'source' | 'usage' | 'versions'; skill: LibrarySkill }
  | { kind: 'updates'; id?: string }
  | { kind: 'import'; repo?: string; folder?: string };

export function LibraryPanel({ agents, state, onSaved, updates, checking, checkError, onCheck, onReviewed, onBrowse, onAgent, subscriptions }: {
  agents: Agent[]; state: Library; onSaved(state: Library): void; updates: SkillUpdate[]; checking: boolean; checkError: string;
  onCheck(): Promise<void>; onReviewed(id: string): void; onBrowse(): void; onAgent(id: string): void;
  subscriptions: Subscriptions;
}) {
  const { t, tagName, language } = useLanguage();
  const [detail, setDetail] = useState<Detail | null>(null);
  const dialogs = { state, onSaved, close: () => setDetail(null) };
  const usage = useUsage(state, agents);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const filter = state.tags.some((tag) => tag.id === selected) ? selected : '';
  const counts = new Map<string, number>();
  for (const skill of state.skills) {
    const tag = skill.tags[0];
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const updatesBySkill = new Map(updates.map((update) => [update.id, update]));
  const installedIds = new Set(state.skills.map(({ id }) => id));
  const unavailable = updates.filter((update) => installedIds.has(update.id) && update.status === 'unavailable').length;
  const available = updates.filter((update) => installedIds.has(update.id) && update.status === 'available').length;
  const showUpdates = selected === 'updates' && available > 0;
  const skills = state.skills.filter((skill) => (!filter || skill.tags[0] === filter)
    && (!showUpdates || updatesBySkill.get(skill.id)?.status === 'available')
    && matchesSkill(skill, query));

  return (
    <SkillPage page="library" header={(
      <>
        <div className="page-head__main">
          <h1 id="library-title" className="page-title">{t('Library')}</h1>
        </div>
        <SkillSearch value={query} onChange={setQuery} label={t('Search skills')} />
        <div className="page-actions">
          <Button variant="secondary" title={t('Organize local skills')} aria-label={t('Organize local skills')}
            onClick={() => setDetail({ kind: 'import' })}>
            <FolderSearch size={15} /><span className="action-label">{t('Organize')}</span>
          </Button>
          <Button variant="secondary" title={t('Update center')} aria-label={t('Update center')}
            onClick={() => setDetail({ kind: 'updates' })}>
            <ArrowUpCircle size={15} /><span className="action-label">{t('Update center')}</span>
            {!!subscriptions.unread && <span className="nav-badge">{subscriptions.unread}</span>}
          </Button>
          <ManageTags state={state} onSaved={onSaved} />
        </div>
      </>
    )}>
      {checkError && <div className="u-mb-14"><p role="alert" className="notice" data-tone="error">{localizeNotice(checkError, language)}</p></div>}
      {unavailable > 0 && <p role="status" className="sr-only">{t('Couldn’t check updates for {count} skills', { count: unavailable })}</p>}
      {available > 0 && <p role="status" className="sr-only">{t('Updates available for {count} skills', { count: available })}</p>}

      <div className="tag-filters" role="group" aria-label={t('Filter by preset')}>
        <button type="button" className="plain-chip" aria-pressed={!filter && !showUpdates} onClick={() => setSelected('')}>
          <span>{t('All skills')}</span><span className="plain-chip__count">{state.skills.length}</span>
        </button>
        {available > 0 && (
          <button type="button" className="plain-chip updates-filter" aria-pressed={showUpdates} onClick={() => setSelected('updates')}>
            <ArrowUpCircle size={14} aria-hidden="true" />{t('Updates')}<span className="plain-chip__count">{available}</span>
          </button>
        )}
        {state.tags.map((tag) => {
          const count = counts.get(tag.id) ?? 0;
          return (
            <button type="button" key={tag.id} className="plain-chip" aria-pressed={filter === tag.id} data-empty={count === 0 || undefined} onClick={() => setSelected(tag.id)}>
              <span>{tagName(tag)}</span><span className="plain-chip__count">{count}</span>
            </button>
          );
        })}
      </div>

      {!skills.length ? (
        <div className="empty">
          {query.trim() ? <Search size={18} aria-hidden="true" /> : <Tag size={18} aria-hidden="true" />}
          <p role="status"><strong>{t(query.trim() ? 'No matching skills found.' : filter ? 'No skills with this preset yet.' : 'Your library is empty')}</strong></p>
          {query.trim() ? <Button size="sm" onClick={() => setQuery('')}>{t('Clear search')}</Button> : filter
            ? <Button size="sm" onClick={() => setSelected('')}>{t('Show all')}</Button>
            : <Button size="sm" variant="primary" onClick={onBrowse}>{t('Browse marketplace')}</Button>}
        </div>
      ) : (
        <ul className="skill-grid" aria-label={t('Skills in library')}>
          {skills.map((skill) => {
            const tag = state.tags.find((entry) => entry.id === skill.tags[0]);
            const update = updatesBySkill.get(skill.id);
            return (
              <SkillCard
                key={skill.id}
                name={skill.name}
                description={skill.description}
                presentation={skill}
                more={[
                  { Icon: Link2, label: t('Connect source'), run: () => setDetail({ kind: 'source', skill }) },
                  { Icon: History, label: t('Version history'), run: () => setDetail({ kind: 'versions', skill }) },
                  ...(!skill.key.startsWith('local:') ? [{
                    Icon: ArrowUpCircle, label: t('Update preferences'), run: () => setDetail({ kind: 'updates', id: skill.id }),
                  }] : []),
                ]}
                action={(update?.status === 'available' || skill.locked) && (
                  <Button size="sm" variant="ghost" className="skill-update" iconOnly
                    title={t(skill.locked ? 'Version locked' : 'View update for {name}', { name: skill.name })}
                    aria-label={t(skill.locked ? 'Version locked' : 'View update for {name}', { name: skill.name })}
                    onClick={() => setDetail({ kind: 'updates', id: skill.id })}>
                    {skill.locked ? <LockKeyhole size={14} /> : <ArrowUpCircle size={17} />}
                  </Button>
                )}
                loadContent={() => window.skillsFather.readLibrarySkill(skill.id)}
                reveal={() => window.skillsFather.revealLibrarySkill(skill.id)}
                trash={async () => {
                  const next = await window.skillsFather.trashLibrarySkill(skill.id, language);
                  if (next) onSaved(next);
                }}
              >
                <UsageButton skill={skill} rows={usage.get(skill.id) ?? []} open={() => setDetail({ kind: 'usage', skill })} />
                {tag && (
                  <ChooseTag
                    trigger={(
                      <button type="button" className="chip chip-button" aria-label={t('Change preset for {name}', { name: skill.name })}
                        title={tagName(tag)}>
                        <TagDot id={tag.id} /><span>{tagName(tag)}</span>
                      </button>
                    )}
                    title={t('Edit preset for {name}', { name: skill.name })}
                    action={t('Save')}
                    tags={state.tags}
                    initial={skill.tags[0]}
                    move={skill.id}
                    onSaved={onSaved}
                  />
                )}
              </SkillCard>
            );
          })}
        </ul>
      )}
      {detail?.kind === 'usage' && <UsageDialog {...dialogs} agents={agents} skill={detail.skill} rows={usage.get(detail.skill.id) ?? []} onAgent={onAgent} />}
      {detail?.kind === 'source' && <SourceDialog {...dialogs} skill={detail.skill} />}
      {detail?.kind === 'versions' && <VersionDialog {...dialogs} skill={detail.skill} />}
      {detail?.kind === 'import' && <ImportDialog {...dialogs} source={detail.repo
        ? { kind: 'github', repo: detail.repo, folder: detail.folder }
        : { kind: 'organize' }} />}
      {detail?.kind === 'updates' && <UpdateCenter {...dialogs} updates={updates} checking={checking} initial={detail.id}
        onCheck={onCheck} onReviewed={onReviewed} subscriptions={subscriptions}
        onImport={(repo, folder) => setDetail({ kind: 'import', repo, folder })} />}
    </SkillPage>
  );
}
