import { ArrowUpCircle, FolderSearch, Globe2, HardDrive, History, Link2, LockKeyhole, RefreshCw, Search, Tag } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Agent, Library, LibrarySkill } from '../shared/types';
import type { LibraryUpdates } from './libraryUpdates.mjs';
import { useLanguage } from './i18n';
import { SkillPage, SkillSearch, matchesSkill } from './SkillPage';
import { TagDot } from './SkillSymbol';
import { SkillCard } from './SkillCard';
import type { NoteFor } from './SkillNote';
import { ChooseTag, ManageTags } from './PresetControls';
import { UsageButton, UsageDialog, useUsage } from './Impact';
import { ImportDialog } from './ImportDialog';
import { SourceDialog, VersionDialog } from './Versions';
import { UpdateCenter } from './UpdateCenter';
import type { Subscriptions } from './subscriptions';
import { Button } from './ui';
import { localizeNotice } from './notices';
import { deployableTags, presetMembers, subscribed } from './sharing.mjs';

type Detail = { kind: 'source' | 'usage' | 'versions'; skill: LibrarySkill }
  | { kind: 'updates'; id?: string; preview?: boolean }
  | { kind: 'import'; repo?: string; folder?: string };

export function LibraryPanel({ agents, state, noteFor, onSaved, updates, checking, checkError, onCheck, onReviewed, onBrowse, onAgent, subscriptions, sharing }: {
  sharing: ReactNode;
  noteFor: NoteFor;
  agents: Agent[]; state: Library; onSaved(state: Library): void; updates: LibraryUpdates; checking: boolean; checkError: string;
  onCheck(): Promise<void>; onReviewed(id: string): void; onBrowse(): void; onAgent(id: string): void;
  subscriptions: Subscriptions;
}) {
  const { t, tagName, language } = useLanguage();
  const [detail, setDetail] = useState<Detail | null>(null);
  const dialogs = { state, onSaved, close: () => setDetail(null) };
  const usage = useUsage(state, agents);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const tags = deployableTags(state);
  const filter = tags.some((tag) => tag.id === selected) ? selected : '';
  const members = new Map(tags.map(({ id }) => [id, new Set(presetMembers(state, id))]));
  const { byId: updatesBySkill, failed: unavailable } = updates;
  const available = updates.available.length;
  const showUpdates = selected === 'updates' && available > 0;
  const skills = state.skills.filter((skill) => (!filter || members.get(filter)?.has(skill.id))
    && (!showUpdates || updatesBySkill.get(skill.id)?.status === 'available')
    && matchesSkill(skill, query, noteFor(skill.id)?.text));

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
          <Button variant="secondary" className="updates-button" title={t('Update center')} aria-label={t('Update center')}
            onClick={() => setDetail({ kind: 'updates' })}>
            <ArrowUpCircle size={15} /><span className="action-label">{t('Update center')}</span>
            {available > 0 && <span className="nav-badge">{available}</span>}
            {!!subscriptions.unread && <span className="attention-dot" title={t('Following')} />}
          </Button>
          <ManageTags state={state} onSaved={onSaved} />
          {sharing}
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
        {tags.map((tag) => {
          const count = members.get(tag.id)?.size ?? 0;
          return (
            <button type="button" key={tag.id} className="plain-chip" aria-pressed={filter === tag.id} data-empty={count === 0 || undefined} onClick={() => setSelected(tag.id)}>
              {state.sharing?.tags.includes(tag.id) && <Globe2 size={13} aria-label={t('Public preset')} />}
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
            const tag = tags.find((entry) => entry.id === skill.tags[0]);
            const inSubscription = subscribed(state, skill.id);
            const personal = state.tags.some((entry) => entry.id === skill.tags[0]);
            const update = updatesBySkill.get(skill.id);
            return (
              <SkillCard
                key={skill.id}
                name={skill.name}
                subtitle={skill.updateSource ? (
                  <><RefreshCw size={12} aria-hidden="true" className="tracking-icon" />{t('Third-party · Tracked')}</>
                ) : (
                  <><HardDrive size={12} aria-hidden="true" />{t('Local · Untracked')}</>
                )}
                note={noteFor(skill.id)}
                description={skill.description}
                presentation={skill}
                more={[
                  ...(inSubscription ? [] : [{ Icon: Link2, label: t('Connect source'), run: () => setDetail({ kind: 'source', skill }) }]),
                  { Icon: History, label: t('Version history'), run: () => setDetail({ kind: 'versions', skill }) },
                  ...(skill.updateSource ? [{
                    Icon: ArrowUpCircle, label: t('Update preferences'), run: () => setDetail({ kind: 'updates', id: skill.id }),
                  }] : []),
                ]}
                action={skill.updateSource && (update?.status === 'available' || skill.locked) && (
                  <Button size="sm" variant="ghost" className={skill.locked ? undefined : 'skill-update'} iconOnly
                    title={t(skill.locked ? 'Version locked' : 'View update for {name}', { name: skill.name })}
                    aria-label={t(skill.locked ? 'Version locked' : 'View update for {name}', { name: skill.name })}
                    onClick={() => setDetail({ kind: 'updates', id: skill.id, preview: !skill.locked })}>
                    {skill.locked ? <LockKeyhole size={14} /> : <ArrowUpCircle size={17} />}
                  </Button>
                )}
                loadContent={() => window.skillsFather.readLibrarySkill(skill.id)}
                reveal={() => window.skillsFather.revealLibrarySkill(skill.id)}
                trash={inSubscription ? undefined : async () => {
                  const next = await window.skillsFather.trashLibrarySkill(skill.id, language);
                  if (next) onSaved(next);
                }}
              >
                <UsageButton skill={skill} rows={usage.get(skill.id) ?? []} open={() => setDetail({ kind: 'usage', skill })} />
                {tag && (
                  <ChooseTag
                    trigger={(
                      <button type="button" className="chip chip-button" aria-label={t(personal ? 'Change preset for {name}' : 'Save to personal preset', { name: skill.name })}
                        title={personal ? tagName(tag) : t('Save to personal preset')}>
                        <TagDot id={tag.id} /><span>{tagName(tag)}</span>
                      </button>
                    )}
                    title={t(personal ? 'Edit preset for {name}' : 'Save to personal preset', { name: skill.name })}
                    action={t('Save')}
                    tags={state.tags}
                    initial={personal ? skill.tags[0] : ''}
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
      {detail?.kind === 'updates' && <UpdateCenter {...dialogs} updates={updates} checking={checking} checkError={checkError} initial={detail.id}
        preview={detail.preview} onCheck={onCheck} onReviewed={onReviewed} subscriptions={subscriptions}
        onImport={(repo, folder) => setDetail({ kind: 'import', repo, folder })} />}
    </SkillPage>
  );
}
