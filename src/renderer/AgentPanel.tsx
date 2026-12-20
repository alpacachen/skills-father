import { ChevronDown, FolderOpen, Search } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { SkillPage, SkillSearch, matchesSkill } from './SkillPage';
import { deployableTags } from './sharing.mjs';
import { AgentMark } from './AgentMark';
import { useLanguage } from './i18n';
import { PresetPanel } from './PresetControls';
import { ImportDialog } from './ImportDialog';
import { SkillCard, SkillSkeleton } from './SkillCard';
import type { NoteFor } from './SkillNote';
import { Button, CopyButton, Status, EmptyState } from './ui';
import type { Agent, AppliedSkill, Catalog, Library, LibrarySkill, Skill } from '../shared/types';

type AgentSkill = Skill | AppliedSkill | LibrarySkill;

const fileNotes = {
  'query-failed': 'Agent list unavailable. Local folders scanned.',
  'agent-empty': 'Agent list empty. Local folders scanned.',
} as const;

export function AgentPanel({ agent, revision, library, noteFor, onSaved, start }: {
  noteFor: NoteFor;
  agent: Agent; revision: number; library: Library | null; onSaved(state: Library): void; start: ReactNode;
}) {
  const { t, language, tagName } = useLanguage();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const local = agent.location !== null;
  const [loading, setLoading] = useState(local);
  const [failed, setFailed] = useState(false);
  const [localRevision, setLocalRevision] = useState(0);
  const [importing, setImporting] = useState<Skill | AppliedSkill | null>(null);
  const libraryById = new Map(library?.skills.map((skill) => [skill.id, skill]));

  useEffect(() => {
    if (!local) return;
    return window.skillsFather.onAgentChanged((id) => {
      if (id === agent.id) setLocalRevision((value) => value + 1);
    });
  }, [agent.id, local]);

  useEffect(() => {
    if (!local) return;
    let current = true;
    setLoading(true);
    setFailed(false);
    window.skillsFather.skills(agent.id).then(
      (value) => { if (current) { setCatalog(value); setLoading(false); } },
      () => { if (current) { setFailed(true); setLoading(false); } },
    );
    return () => { current = false; };
  }, [agent.id, local, revision, localRevision]);

  async function trashSkill(file: string) {
    if (await window.skillsFather.trashAgentSkill(agent.id, file, language)) {
      setCatalog((value) => value && { ...value, skills: value.skills.filter((skill) => skill.path !== file) });
      setLocalRevision((value) => value + 1);
    }
  }

  const note = catalog?.errors ? t('Couldn’t load {count} skills', { count: catalog.errors })
    : catalog?.source === 'files' ? t(catalog.problem ? fileNotes[catalog.problem] : 'Folder scan') : '';
  const appliedTags = library
    ? deployableTags(library).filter(({ id }) => library.presets[agent.id]?.[id])
    : [...new Map(catalog?.presetSkills.flatMap(({ presets }) => presets.map((tag) => [tag.id, tag] as const))).values()];
  const filtering = !!query.trim();
  const inherited = new Map(catalog?.skills.flatMap(({ inherited }) =>
    inherited ? [[inherited.owner, inherited.agentName] as const] : []));
  const groups = (catalog || !local) && [
    ...appliedTags.map((tag) => ({
      id: `preset:${tag.id}`,
      title: tagName(tag),
      kind: 'preset' as const,
      skills: catalog
        ? catalog.presetSkills.filter(({ presets }) => presets.some(({ id }) => id === tag.id))
        : (library?.presets[agent.id]?.[tag.id] ?? []).flatMap((id) => libraryById.get(id) ?? []),
      empty: t(!local ? 'No skills with this preset yet.' : loading ? 'Loading skills…' : 'This preset has no deployed skills.'),
    })),
    ...[...inherited].map(([id, name]) => ({
      id: 'via:' + id,
      title: t('Via {name}', { name }),
      kind: 'inherited' as const,
      skills: catalog?.skills.filter((skill) => skill.inherited?.owner === id) ?? [],
      empty: '',
    })),
    ...(catalog ? [{
      id: 'local',
      title: t('Local skills'),
      kind: 'local' as const,
      skills: catalog.skills.filter((skill) => !skill.inherited),
      empty: t('No local skills found.'),
    }] : []),
  ].map((group) => {
    const skills = group.skills.filter((skill: AgentSkill) => {
      if (!filtering) return true;
      const id = 'id' in skill ? skill.id : skill.inherited?.skill;
      const entry = id ? libraryById.get(id) : undefined;
      const text = noteFor(id)?.text;
      return matchesSkill(skill, query, text) || (entry && matchesSkill(entry, query, text));
    });
    return { ...group, skills, collapsed: !filtering && collapsed.has(group.id) };
  }).filter((group) => !filtering || group.skills.length);

  return (
    <SkillPage page="agent" header={(
      <>
        <div className="agent-heading">
          <div className="agent-tile"><AgentMark id={agent.id} /></div>
          <div className="agent-heading__text">
            <h1 id="agent-title" className="page-title">{agent.name}</h1>
            {agent.location !== null ? <p className="agent-path">
              <span title={agent.location}>{agent.location}</span>
              <CopyButton value={agent.location} />
            </p> : (
              <p className="agent-sync-note">{t('Not detected on this device. Preset changes sync across devices.')}</p>
            )}
          </div>
        </div>
        <SkillSearch value={query} onChange={setQuery} label={t('Search skills')} />
      </>
    )}>
      {library && agent.supportsPresets && (
        <PresetPanel agent={agent} state={library} onSaved={onSaved} start={start}
          deployed={loading ? undefined : catalog?.presetSkills.map(({ id }) => id)} />
      )}
      {failed && (
        <div className="notice-row u-mb-12">
          <Status tone="error">{t('Couldn’t load skills.')}</Status>
          <Button size="sm" onClick={() => setLocalRevision((value) => value + 1)}>{t('Retry')}</Button>
        </div>
      )}
      {local && !catalog && !failed && (
        <>
          <p role="status" className="sr-only">{t('Loading skills…')}</p>
          <ul className="skill-grid" aria-hidden="true">
            {Array.from({ length: 3 }, (_, index) => <SkillSkeleton key={index} />)}
          </ul>
        </>
      )}
      {groups && (
        <div className="section-stack">
          {!groups.length && <EmptyState icon={<Search size={18} />} title={t('No matching skills found.')}>
            <Button size="sm" onClick={() => setQuery('')}>{t('Clear search')}</Button>
          </EmptyState>}
          {groups.map((group) => (
            <section key={group.id} aria-label={group.title}>
              <div className="section-head">
                <h2>
                  <button className="group-toggle" type="button" aria-expanded={!group.collapsed} disabled={filtering}
                    onClick={() => setCollapsed((current) => {
                      const next = new Set(current);
                      if (next.has(group.id)) next.delete(group.id);
                      else next.add(group.id);
                      return next;
                    })}>
                    <ChevronDown size={15} aria-hidden="true" />
                    <span>{group.title}</span>
                    <span className="section-count">{group.skills.length}</span>
                  </button>
                </h2>
                {group.kind === 'local' && !failed && (note || !agent.supportsPresets) && (
                  <span className="section-note" data-tone={catalog?.errors ? 'warn' : undefined}
                    title={!agent.supportsPresets ? t('This agent uses a shared folder. You can browse its skills here.') : undefined}>
                    {note || t('Shared folders')}
                  </span>
                )}
              </div>
              {group.collapsed ? null : !group.skills.length ? (
                <EmptyState icon={<FolderOpen size={18} aria-hidden="true" />} title={group.empty} />
              ) : (
                <ul className="skill-grid">
                  {group.skills.slice().sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })).map((skill: AgentSkill, index) => {
                    if ('tags' in skill) return (
                      <SkillCard key={skill.id} name={skill.name} description={skill.description} presentation={skill} note={noteFor(skill.id)}
                        loadContent={() => window.skillsFather.readLibrarySkill(skill.id)}
                        reveal={() => window.skillsFather.revealLibrarySkill(skill.id)} />
                    );
                    const preset = 'id' in skill ? skill : null;
                    const libraryId = preset && !preset.original ? preset.id : skill.inherited?.skill;
                    const load = libraryId ? () => window.skillsFather.readLibrarySkill(libraryId)
                      : skill.path ? () => window.skillsFather.readAgentSkill(agent.id, skill.path) : undefined;
                    return (
                      <SkillCard
                        key={preset?.id ?? `${skill.name}:${skill.path}:${index}`}
                        name={skill.name}
                        note={noteFor(preset?.id ?? libraryId)}
                        description={skill.description}
                        presentation={(libraryId && libraryById.get(libraryId)) || skill}
                        loadContent={load}
                        reveal={libraryId ? () => window.skillsFather.revealLibrarySkill(libraryId)
                          : skill.path ? () => window.skillsFather.revealAgentSkill(agent.id, skill.path) : undefined}
                        trash={!preset && skill.canTrash ? () => trashSkill(skill.path) : undefined}
                        trashLink={skill.trashLink}
                        manage={library && skill.canImport ? () => setImporting(skill) : undefined}
                      >
                        {skill.enabled === false && <span className="chip" data-tone="warn">{t('Disabled')}</span>}
                        {skill.manual && skill.enabled !== false && <span className="chip">{t('Manual invocation only')}</span>}
                      </SkillCard>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}
      {importing && library && (
        <ImportDialog state={library} onSaved={onSaved} close={() => setImporting(null)}
          source={{ kind: 'organize', focus: importing.path, name: importing.name }} />
      )}
    </SkillPage>
  );
}
