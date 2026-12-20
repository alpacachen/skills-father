import { Check, LoaderCircle, Pencil, Plus, RefreshCw, Undo2, Tags, X } from 'lucide-react';
import { cloneElement, isValidElement, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
import { useLanguage } from './i18n';
import { ImpactList } from './Impact';
import { Reading, useReview } from './review';
import { TagDot } from './SkillSymbol';
import { deployableTags, presetMembers } from './sharing.mjs';
import { errorMessage, localizeNotice } from './notices';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner } from './ui';
import type { Agent, Library, Impact, DeploymentChange, Tag as SkillTag } from '../shared/types';

type UpdateLibrary = (state: Library) => void;

function Popup({ trigger, title, open, onOpenChange, size = 'md', footer, children }: {
  trigger?: ReactNode;
  title: ReactNode;
  open: boolean;
  onOpenChange(open: boolean): void;
  size?: 'sm' | 'md' | 'lg';
  footer?: ReactNode;
  children: ReactNode;
}) {
  const openTrigger = isValidElement(trigger)
    ? cloneElement(trigger as ReactElement<{ onClick?: (event: unknown) => void }>, {
      onClick: (event: unknown) => {
        (trigger.props as { onClick?: (event: unknown) => void }).onClick?.(event);
        onOpenChange(true);
      },
    })
    : trigger;

  return (
    <>
      {openTrigger}
      <Dialog open={open} onOpenChange={onOpenChange} size={size}>
        <DialogHeader title={title} />
        <DialogBody>{children}</DialogBody>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </Dialog>
    </>
  );
}

export function ChooseTag({ trigger, title, action, tags, initial = '', move, sourceNote, onSave, onSaved }: {
  trigger?: ReactNode;
  title: string;
  action: string;
  tags: SkillTag[];
  initial?: string;
  move?: string;
  sourceNote?: string;
  onSave?(id: string): Promise<Library>;
  onSaved: UpdateLibrary;
}) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [checked, setChecked] = useState(initial);
  const change = move && checked && checked !== initial
    ? { kind: 'move' as const, ids: [move], tag: checked } : null;
  const impact = useReview(open && change ? JSON.stringify(change) : '', () => window.skillsFather.previewChange(change!));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  return (
    <Popup
      trigger={trigger}
      title={title}
      size={move && change ? 'lg' : 'md'}
      open={open}
      onOpenChange={(value) => {
        if (busy) return;
        if (value) { setChecked(initial); setError(''); }
        setOpen(value);
      }}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t('Cancel')}</Button>
          <Button
            variant="primary"
            disabled={!checked.length || busy || (!!move && (!impact.value || impact.value.blocked))}
            onClick={async () => {
              if (!checked.length || busy) return;
              setBusy(true);
              setError('');
              try {
                if (change && impact.value) onSaved(await window.skillsFather.commitChange(change, impact.value.stamp));
                else if (!move && onSave) onSaved(await onSave(checked));
                setOpen(false);
              }
              catch (issue) { setError(errorMessage(issue)); }
              finally { setBusy(false); }
            }}
          >
            {busy ? <><Spinner />{t('Working…')}</> : action}
          </Button>
        </>
      )}
    >
      {sourceNote && <p className="meta u-mb-12">{sourceNote}</p>}
      <PresetPicker tags={tags} checked={checked} setChecked={setChecked} busy={busy} />
      {move && checked !== initial && (
        <div className="u-mt-10">
          <Reading {...impact} />
          {impact.value && <ImpactList impact={impact.value} />}
        </div>
      )}
      {error && <p role="alert" className="notice u-mt-10" data-tone="error">{localizeNotice(error, language)}</p>}
    </Popup>
  );
}

export function PresetPicker({ tags, checked, setChecked, busy = false }: {
  tags: SkillTag[]; checked: string; setChecked(value: string): void; busy?: boolean;
}) {
  const { t, tagName } = useLanguage();
  const radioGroup = useId();
  return (
    <fieldset>
      <legend className="field-label">{t('Choose a preset')}</legend>
      {tags.length === 0
        ? <p className="notice" data-tone="warn">{t('Create a preset in the library first.')}</p>
        : (
          <div className="tag-picker">
            {tags.map((tag) => (
              <label className="radio-tile" key={tag.id}>
                <input type="radio" name={radioGroup} checked={checked === tag.id} disabled={busy} onChange={() => setChecked(tag.id)} />
                {checked === tag.id ? <Check size={13} aria-hidden="true" /> : <TagDot id={tag.id} />}
                <span className="tag-list__name">{tagName(tag)}</span>
              </label>
            ))}
          </div>
        )}
    </fieldset>
  );
}

export function ManageTags({ state, onSaved }: { state: Library; onSaved: UpdateLibrary }) {
  const { t, language, tagName } = useLanguage();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const currentTag = state.tags.find((tag) => tag.id === editing);

  async function change(operation: () => Promise<Library>) {
    setBusy(true);
    setError('');
    try { onSaved(await operation()); setEditing(null); setName(''); setRemoving(null); }
    catch (issue) { setError(errorMessage(issue)); }
    finally { setBusy(false); }
  }

  return (
    <Popup
      title={t('Manage presets')}
      trigger={<Button variant="secondary" aria-label={t('Manage presets')} title={t('Manage presets')} onClick={() => setOpen(true)}>
        <Tags size={15} aria-hidden="true" /><span className="action-label">{t('Manage presets')}</span>
      </Button>}
      open={open}
      onOpenChange={(value) => { if (!busy) { setOpen(value); setEditing(null); setRemoving(null); setError(''); setName(''); } }}
    >
      <form className="tag-edit-form" onSubmit={(event) => {
        event.preventDefault();
        if (!busy && name.trim()) {
          void change(() => window.skillsFather.editTag(editing, currentTag && name.trim() === tagName(currentTag) ? currentTag.name : name));
        }
      }}>
        <input
          className="input"
          aria-label={editing ? t('Rename preset') : t('New preset name')}
          placeholder={t('Preset name')}
          value={name}
          maxLength={32}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" variant="primary" disabled={!name.trim() || busy}>{editing ? t('Save') : t('Add')}</Button>
        {editing && <Button variant="ghost" onClick={() => { setEditing(null); setName(''); }}>{t('Cancel')}</Button>}
      </form>
      <ul className="tag-list" aria-label={t('Presets')}>
        {state.tags.map((tag) => (
          <li key={tag.id}>
            <TagDot id={tag.id} />
            <span className="tag-list__name" title={tagName(tag)}>{tagName(tag)}</span>
            {removing === tag.id ? (
              <span className="inline-confirm">
                <button type="button" disabled={busy} onClick={() => change(() => window.skillsFather.removeTag(tag.id))}>{t('Confirm deletion')}</button>
                <button type="button" onClick={() => setRemoving(null)}>{t('Cancel')}</button>
              </span>
            ) : (
              <>
                <Button variant="ghost" size="sm" iconOnly aria-label={t('Edit preset {name}', { name: tagName(tag) })} title={t('Edit preset {name}', { name: tagName(tag) })}
                  onClick={() => { setEditing(tag.id); setName(tagName(tag)); setRemoving(null); }}>
                  <Pencil size={12} />
                </Button>
                <Button variant="ghost" size="sm" iconOnly aria-label={t('Delete preset {name}', { name: tagName(tag) })} title={t('Delete preset {name}', { name: tagName(tag) })}
                  onClick={() => { setRemoving(tag.id); setError(''); }}>
                  <X size={14} />
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="notice u-mt-10" data-tone="error">{localizeNotice(error, language)}</p>}
    </Popup>
  );
}

export function PresetPanel({ state, agent, onSaved, deployed, start }: {
  state: Library; agent: Agent; onSaved: UpdateLibrary; deployed?: string[]; start: ReactNode;
}) {
  const { t, language, tagName } = useLanguage();
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState('');
  const applied = state.presets[agent.id] || {};
  type Plan = { change: Extract<DeploymentChange, { kind: 'preset' }>; impact: Impact };
  const [review, setReview] = useState<Plan | null>(null);
  const [undo, setUndo] = useState<Plan | null>(null);

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), 6500);
    return () => window.clearTimeout(timer);
  }, [undo]);

  async function commit({ change, impact }: Plan, reverting = false) {
    const toggled = !!applied[change.tag] !== change.enabled;
    setWorking(change.tag);
    setError('');
    setUndo(null);
    try {
      const next = await window.skillsFather.commitChange(change, impact.stamp);
      onSaved(next);
      setReview(null);
      const stillListed = agent.location !== null || Object.keys(next.presets[agent.id] || {}).length > 0;
      if (!reverting && toggled && stillListed) {
        const reverse = { ...change, enabled: !change.enabled };
        const preview = await window.skillsFather.previewChange(reverse).catch(() => null);
        if (preview && !preview.blocked) setUndo({ change: reverse, impact: preview });
      }
    } catch (issue) {
      setError(errorMessage(issue));
    } finally { setWorking(null); }
  }

  async function apply(tag: string, enabled: boolean) {
    if (working) return;
    setWorking(tag);
    setError('');
    setUndo(null);
    try {
      const change = { kind: 'preset' as const, agent: agent.id, tag, enabled };
      const impact = await window.skillsFather.previewChange(change);
      const links = impact.changes.filter((row) => ['add', 'remove'].includes(row.action));
      if (impact.blocked || links.length >= 10 || links.some((row) => row.via)) setReview({ change, impact });
      else await commit({ change, impact });
    }
    catch (issue) { setError(errorMessage(issue)); }
    finally { setWorking(null); }
  }

  const groups = deployableTags(state)
    .map((tag) => ({ ...tag, members: presetMembers(state, tag.id) }))
    .filter((tag) => tag.members.length || applied[tag.id]);

  return (
    <section className="presets" aria-labelledby="presets-title">
      <h2 className="presets__title" id="presets-title">{t('Presets')}</h2>
      {!groups.length ? (
        start
      ) : (
        <ul className="presets__list">
          {groups.map((tag) => {
            const enabled = applied[tag.id];
            const pending = !!enabled && !!deployed && enabled.some((id) => !deployed.includes(id));
            const changed = enabled && (enabled.length !== tag.members.length || tag.members.some((id) => !enabled.includes(id)));
            const name = tagName(tag);
            const refresh = t(pending ? 'Reapply {name} preset' : 'Refresh {name} preset', { name });
            const toggle = t(enabled ? 'Disable {name} preset' : 'Apply {name} preset', { name });
            return (
              <li key={tag.id} className="preset-item">
                <button
                  type="button"
                  className="preset-chip"
                  data-preset={tag.id}
                  title={pending ? t('Some skills have not been deployed') : toggle}
                  aria-label={name}
                  aria-pressed={!!enabled}
                  aria-disabled={!!working || undefined}
                  data-pending={pending || undefined}
                  onClick={() => void apply(tag.id, !enabled)}
                >
                  {working === tag.id ? <LoaderCircle size={12} className="spin" aria-hidden="true" />
                    : enabled ? <Check size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                  <span className="preset-chip__name">{name}</span>
                  <span className="preset-total" aria-hidden="true">{tag.members.length}</span>
                </button>
                {(changed || pending) && !!tag.members.length && (
                  <button type="button" className="preset-refresh" aria-label={refresh} title={refresh}
                    aria-disabled={!!working || undefined} onClick={() => void apply(tag.id, true)}>
                    <RefreshCw size={11} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {undo && (
        <div className="undo-preset" role="status">
          <span>{t(undo.change.enabled ? 'Preset disabled' : 'Preset enabled')}</span>
          <Button size="sm" variant="ghost" onClick={() => void commit(undo, true)}><Undo2 size={13} />{t('Undo')}</Button>
        </div>
      )}
      {review ? (
        <Dialog open size="lg" onOpenChange={() => { if (!working) { setReview(null); setError(''); } }}>
          <DialogHeader title={t('Review preset changes')} />
          <DialogBody className="review-body">
            <ImpactList impact={review.impact} />
            {error && <p role="alert" className="notice" data-tone="error">{localizeNotice(error, language)}</p>}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" disabled={!!working} onClick={() => { setReview(null); setError(''); }}>{t('Cancel')}</Button>
            <Button variant="primary" disabled={!!working || review.impact.blocked} onClick={() => void commit(review)}>
              {working && <Spinner />}{t(review.change.enabled ? 'Enable preset' : 'Disable preset')}
            </Button>
          </DialogFooter>
        </Dialog>
      ) : error && <p role="alert" className="notice u-basis-full" data-tone="error">{localizeNotice(error, language)}</p>}
    </section>
  );
}
