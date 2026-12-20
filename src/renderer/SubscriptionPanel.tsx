import { BookmarkPlus, Check, CircleAlert, CloudSync, ExternalLink, LockKeyhole, Plus, RefreshCw, Rss, Search } from 'lucide-react';
import { useState } from 'react';
import type { BackupStatus, Library, SubscriptionReview } from '../shared/types';
import { useLanguage } from './i18n';
import { ImpactList } from './Impact';
import { errorMessage, localizeNotice } from './notices';
import { ChooseTag } from './PresetControls';
import { PresetContents } from './SharePresets';
import { sharingAccess, subscriptionRemovals } from './sharing.mjs';
import { SkillCard } from './SkillCard';
import type { NoteFor } from './SkillNote';
import { matchesSkill, SkillPage, SkillSearch } from './SkillPage';
import { TagDot } from './SkillSymbol';
import type { useCatalogChecks } from './useCatalogChecks';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner, Status } from './ui';

function SubscriptionChanges({ draft }: { draft: SubscriptionReview }) {
  const { t } = useLanguage();
  const { uninstall, retained, modified } = subscriptionRemovals(draft);
  return (
    <>
      {draft.existing && <div className="subscription-diff">
        {draft.current && <p>{t('This subscription is up to date.')}</p>}
        {!draft.remove && draft.groupChanges.map(({ previous, current, added, removed }) => (
          <p key={JSON.stringify([previous, current])}>
            <strong>{previous && current && previous !== current ? previous + ' → ' + current : current || previous}</strong>
            {!previous && <span>{t('New preset')}</span>}
            {!current && <span>{t('Preset removed')}</span>}
            {!!added.length && <span>{t('Joining: {names}', { names: added.join(', ') })}</span>}
            {!!removed.length && <span>{t('Leaving: {names}', { names: removed.join(', ') })}</span>}
          </p>
        ))}
        {!!retained.length && <p>{t('Still used by other presets: {names}', { names: retained.join(', ') })}</p>}
      </div>}
      {!!uninstall.length && (
        <div className="notice subscription-removals" data-tone="warn">
          <strong>{t('Remove from library: {names}', { names: uninstall.join(', ') })}</strong>
          {!!modified.length && <p>{t('Includes local edits: {names}', { names: modified.join(', ') })}</p>}
          <p>{t('These folders will move to the system trash. Private sync will remove them from your other devices.')}</p>
        </div>
      )}
      {draft.remove ? <p>{t('This subscription and its preset switches will be removed.')}</p> : (
        <>
          <PresetContents presets={draft.presets} />
          {!draft.presets.length && <p>{t('This public catalog is empty.')}</p>}
          {!draft.existing && <p className="field-help">{t('The publisher manages these presets. Review each change before applying it. Save skills to a personal preset to keep them independently.')}</p>}
        </>
      )}
      {!draft.current && (draft.existing || !!draft.impact.changes.length) && <ImpactList impact={draft.impact} />}
    </>
  );
}

type Props = {
  state: Library; status: BackupStatus | null; overview: ReturnType<typeof useCatalogChecks>;
  noteFor: NoteFor; onSaved(state: Library): void; onSync(): void;
};

type Action = 'add' | 'review' | 'remove';

export function SubscriptionPanel({ state, status, overview, noteFor, onSaved, onSync }: Props) {
  const { t, language, skillCount, tagName } = useLanguage();
  const [query, setQuery] = useState('');
  const [owner, setOwner] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const [draft, setDraft] = useState<SubscriptionReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const connected = sharingAccess(status) !== 'connect';
  const items = state.subscriptions ?? [];
  const byId = new Map(state.skills.map((skill) => [skill.id, skill]));

  function start() {
    setError('');
    setOwner('');
    setDraft(null);
    setAction('add');
  }

  async function preview(input: string, request: Action) {
    setOwner(input);
    setDraft(null);
    setError('');
    setAction(request);
    setBusy(true);
    try { setDraft(await window.skillsFather.previewSubscription(input, request === 'remove')); }
    catch (issue) { setError(errorMessage(issue)); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await window.skillsFather.confirmSubscription(draft.token);
      onSaved(next);
      setQuery('');
      setAction(null);
    } catch (issue) {
      setDraft(null);
      setError(errorMessage(issue));
    } finally { setBusy(false); }
  }

  const filter = query.trim().toLowerCase();
  const rows = items.map((item) => ({
    ...item,
    groups: item.groups.map((group) => ({
      ...group,
      skills: group.members.flatMap((id) => byId.get(id) ?? []).filter((skill) =>
        item.owner.includes(filter) || group.name.toLowerCase().includes(filter) || matchesSkill(skill, query, noteFor(skill.id)?.text)),
    })).filter((group) => !filter || group.skills.length),
  })).filter((item) => !filter || item.groups.length || item.owner.includes(filter));

  const addLabel = t(connected ? 'Add subscription' : 'GitHub sync');
  const dialogTitle = action === 'add' && !draft ? t('Add subscription')
    : t(action === 'remove' ? 'Unsubscribe' : 'Review subscription') + ' · @' + (draft?.owner ?? owner);
  const add = <Button variant="primary" title={addLabel} aria-label={addLabel} onClick={connected ? start : onSync}>
    {connected ? <Plus size={15} /> : <CloudSync size={15} />}<span className="action-label">{addLabel}</span>
  </Button>;

  return (
    <SkillPage page="subscriptions" header={(
      <>
        <div className="page-head__main"><h1 className="page-title" id="subscriptions-title">{t('Subscriptions')}</h1></div>
        {!!items.length && <>
          <SkillSearch value={query} onChange={setQuery} label={t('Search skills')} />
          <div className="page-actions">
            {connected && <Button iconOnly disabled={overview.checking} onClick={() => void overview.refresh()}
              title={t('Check subscriptions')} aria-label={t('Check subscriptions')}>
              {overview.checking ? <Spinner /> : <RefreshCw size={15} />}
            </Button>}
            {add}
          </div>
        </>}
      </>
    )}>
      {overview.error && <Status tone="error">{localizeNotice(overview.error, language)}</Status>}
      {!items.length ? (
        <div className="empty subscription-empty">
          <Rss size={22} />
          <strong>{t('Follow a public skill library')}</strong>
          <p>{t(connected ? 'Use a GitHub username or a Skills Father repository link.' : 'Connect GitHub to share or subscribe.')}</p>
          {add}
        </div>
      ) : !rows.length ? <div className="empty"><Search size={20} />{t('No matching skills found.')}</div> : rows.map((item) => {
        const check = overview.checks.find((row) => row.owner === item.owner);
        const url = 'https://github.com/' + item.owner + '/skills-father-public';
        return (
          <section className="subscription-owner" key={item.owner}>
            <header>
              <button className="subscription-title" title={url} onClick={() => void window.skillsFather.openPreviewLink(url)}>
                @{item.owner}<ExternalLink size={13} />
              </button>
              {check?.status === 'unavailable' && <span className="chip" data-tone="warn"><CircleAlert size={13} />{t('Source unavailable')}</span>}
              {connected && <div className="subscription-actions">
                <Button variant="ghost" size="sm" onClick={() => void preview(item.owner, 'remove')}>{t('Unsubscribe')}</Button>
                <Button variant={check?.status === 'changed' ? 'primary' : 'secondary'} size="sm" onClick={() => void preview(item.owner, 'review')}>
                  {t(check?.status === 'changed' ? 'Review changes' : 'Review subscription')}
                </Button>
              </div>}
            </header>
            {!item.groups.length && <p className="field-help">{t('This public catalog is empty.')}</p>}
            {item.groups.map((group) => (
              <section className="subscription-group" key={group.id}>
                <h2>
                  <TagDot id={group.id} />{group.name}
                  <span role="img" className="subscription-readonly" aria-label={t('Read-only preset')} title={t('Read-only preset')}>
                    <LockKeyhole size={13} aria-hidden="true" />
                  </span>
                  <span>{skillCount(group.skills.length)}</span>
                </h2>
                <ul className="skill-grid" aria-label={group.name}>
                  {group.skills.map((skill) => {
                    const personal = state.tags.find((tag) => tag.id === skill.tags[0]);
                    return (
                      <SkillCard key={skill.id} name={skill.name} description={skill.description} note={noteFor(skill.id)}
                        presentation={skill} loadContent={() => window.skillsFather.readLibrarySkill(skill.id)}
                        reveal={() => window.skillsFather.revealLibrarySkill(skill.id)}>
                        {personal ? <span className="chip"><Check size={13} />{tagName(personal)}</span> :
                          <ChooseTag tags={state.tags} title={t('Save to personal preset')} action={t('Save')} onSaved={onSaved}
                            move={skill.id} trigger={<button className="chip chip-button" type="button">
                              <BookmarkPlus size={13} />{t('Save to personal preset')}
                            </button>} />}
                      </SkillCard>
                    );
                  })}
                </ul>
              </section>
            ))}
          </section>
        );
      })}
      <Dialog open={action !== null} onOpenChange={(value) => { if (!busy && !value) setAction(null); }} size={draft ? 'lg' : 'md'}>
        <DialogHeader title={dialogTitle} />
        <DialogBody className="sharing-body">
          {draft ? <SubscriptionChanges draft={draft} /> : action === 'add' ? (
            <form id="subscribe-form" onSubmit={(event) => { event.preventDefault(); if (!busy && owner.trim()) void preview(owner, 'add'); }}>
              <label htmlFor="catalog-owner" className="field-label">{t('GitHub username or repository URL')}</label>
              <input id="catalog-owner" className="input" value={owner} disabled={busy} autoFocus autoComplete="off" spellCheck={false}
                placeholder="https://github.com/owner/skills-father-public" onChange={(event) => setOwner(event.target.value)} />
            </form>
          ) : busy && <p className="field-help"><Spinner /> {t('Loading…')}</p>}
          {error && <Status tone="error">{localizeNotice(error, language)}</Status>}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => setAction(null)}>{t(draft?.current ? 'Close' : 'Cancel')}</Button>
          {draft?.current ? null : draft ? <Button variant={draft.remove || draft.uninstall.length ? 'danger' : 'primary'} disabled={busy || draft.impact.blocked} onClick={() => void confirm()}>
            {busy && <Spinner />}{t(draft.remove ? 'Unsubscribe' : draft.existing ? 'Apply changes' : 'Subscribe')}
          </Button> : action === 'add' ? <Button variant="primary" form="subscribe-form" type="submit" disabled={busy || !owner.trim()}>
            {busy && <Spinner />}{t('Review subscription')}
          </Button> : action && !busy && <Button variant="primary" onClick={() => void preview(owner, action)}>{t('Retry')}</Button>}
        </DialogFooter>
      </Dialog>
    </SkillPage>
  );
}
