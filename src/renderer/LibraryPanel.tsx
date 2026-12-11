import { ArrowUpCircle, Boxes, Check, LoaderCircle, Pencil, Plus, RefreshCw, Tag, Tags, X } from 'lucide-react';
import { cloneElement, isValidElement, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
import { useLanguage } from './i18n';
import { SkillCard } from './SkillCard';
import { errorMessage, localizeNotice } from './notices';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, Spinner } from './ui';
import type { Agent, Library, LibrarySkill, SkillUpdate, SkillUpdatePreview, Tag as SkillTag } from '../shared/types';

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

export function ChooseTag({ trigger, title, action, tags, initial = '', hint, open: controlledOpen, onOpenChange, onSave, onSaved }: {
  trigger?: ReactNode;
  title: string;
  action: string;
  tags: SkillTag[];
  initial?: string;
  hint?(id: string): string;
  open?: boolean;
  onOpenChange?(value: boolean): void;
  onSave(id: string): Promise<Library>;
  onSaved: UpdateLibrary;
}) {
  const { t, language, tagName } = useLanguage();
  const [opened, setOpened] = useState(false);
  const open = controlledOpen ?? opened;
  const setOpen = onOpenChange ?? setOpened;
  const [checked, setChecked] = useState(initial);
  const radioGroup = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  return (
    <Popup
      trigger={trigger}
      title={title}
      open={open}
      onOpenChange={(value) => {
        if (busy) return;
        if (value) { setChecked(initial); setError(''); }
        setOpen(value);
      }}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{t('取消')}</Button>
          <Button
            variant="primary"
            disabled={!checked.length || busy}
            onClick={async () => {
              if (!checked.length || busy) return;
              setBusy(true);
              setError('');
              try { onSaved(await onSave(checked)); setOpen(false); }
              catch (issue) { setError(errorMessage(issue)); }
              finally { setBusy(false); }
            }}
          >
            {busy ? <><Spinner />{t('处理中…')}</> : action}
          </Button>
        </>
      )}
    >
      <fieldset>
        <legend className="field-label">{t('选择一个标签')}</legend>
        {tags.length === 0
          ? <p className="notice" data-tone="warn">{t('请先在技能库添加标签。')}</p>
          : (
            <div className="tag-picker">
              {tags.map((tag) => (
                <label className="radio-tile" key={tag.id}>
                  <input type="radio" name={radioGroup} checked={checked === tag.id} disabled={busy} onChange={() => setChecked(tag.id)} />
                  {checked === tag.id ? <Check size={13} aria-hidden="true" /> : <Tag size={13} aria-hidden="true" />}
                  <span className="tag-list__name tag-list__name--static">{tagName(tag)}</span>
                </label>
              ))}
            </div>
          )}
        {hint && checked && <p className="notice u-mt-10">{hint(checked)}</p>}
        {error && <p role="alert" className="notice u-mt-10" data-tone="error">{localizeNotice(error, language)}</p>}
      </fieldset>
    </Popup>
  );
}

function ManageTags({ state, onSaved }: { state: Library; onSaved: UpdateLibrary }) {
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
      title={t('标签管理')}
      trigger={<Button variant="secondary" aria-label={t('标签管理')} title={t('标签管理')} onClick={() => setOpen(true)}>
        <Tags size={15} aria-hidden="true" /><span className="action-label">{t('标签管理')}</span>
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
          aria-label={editing ? t('修改标签名') : t('新标签名')}
          placeholder={t('标签名')}
          value={name}
          maxLength={32}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" variant="primary" disabled={!name.trim() || busy}>{editing ? t('保存') : t('添加')}</Button>
        {editing && <Button variant="ghost" onClick={() => { setEditing(null); setName(''); }}>{t('取消')}</Button>}
      </form>
      <ul className="tag-list" aria-label={t('标签列表')}>
        {state.tags.map((tag) => (
          <li key={tag.id}>
            <Tag size={13} aria-hidden="true" className="u-icon-muted" />
            <span className="tag-list__name" title={tagName(tag)}>{tagName(tag)}</span>
            {removing === tag.id ? (
              <span className="inline-confirm">
                <button type="button" disabled={busy} onClick={() => change(() => window.skillsFather.removeTag(tag.id))}>{t('确认删除')}</button>
                <button type="button" onClick={() => setRemoving(null)}>{t('取消')}</button>
              </span>
            ) : (
              <>
                <Button variant="ghost" size="sm" iconOnly aria-label={t('编辑标签 {name}', { name: tagName(tag) })} title={t('编辑标签 {name}', { name: tagName(tag) })}
                  onClick={() => { setEditing(tag.id); setName(tagName(tag)); setRemoving(null); }}>
                  <Pencil size={12} />
                </Button>
                <Button variant="ghost" size="sm" iconOnly aria-label={t('删除标签 {name}', { name: tagName(tag) })} title={t('删除标签 {name}', { name: tagName(tag) })}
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

const fileStatus = { added: '新增', changed: '修改', removed: '已删除' } as const;

function UpdateSkill({ skill, onSaved, onReviewed }: {
  skill: LibrarySkill; onSaved: UpdateLibrary; onReviewed(id: string): void;
}) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<SkillUpdatePreview | null>(null);
  const [error, setError] = useState('');
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    let token = '';
    setPreview(null);
    setError('');
    window.skillsFather.previewSkillUpdate(skill.id).then(
      (result) => {
        if (result.status === 'available') token = result.token;
        if (active) setPreview(result);
        else if (token) void window.skillsFather.discardSkillUpdate(token).catch(() => {});
      },
      (issue) => { if (active) setError(errorMessage(issue)); },
    );
    return () => {
      active = false;
      if (token) void window.skillsFather.discardSkillUpdate(token).catch(() => {});
    };
  }, [open, skill.id]);

  async function apply(token: string) {
    setApplying(true);
    setError('');
    try {
      onSaved(await window.skillsFather.applySkillUpdate(skill.id, token));
      onReviewed(skill.id);
      setOpen(false);
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setApplying(false);
    }
  }

  const available = preview?.status === 'available' ? preview : null;

  return (
    <Popup
      trigger={(
        <Button size="sm" variant="secondary" aria-label={t('查看 {name} 的更新', { name: skill.name })} onClick={() => setOpen(true)}>
          <ArrowUpCircle size={13} aria-hidden="true" />{t('有更新')}
        </Button>
      )}
      title={t('更新 · {name}', { name: skill.name })}
      open={open}
      onOpenChange={(value) => {
        if (applying) return;
        if (!value && preview?.status === 'current') onReviewed(skill.id);
        if (value) { setError(''); setPreview(null); }
        setOpen(value);
      }}
      footer={(
        <>
          <Button variant="ghost" disabled={applying} onClick={() => setOpen(false)}>{t('取消')}</Button>
          <Button variant="primary" disabled={applying || !available} onClick={() => available && void apply(available.token)}>
            {applying ? <><Spinner />{t('正在更新…')}</> : t('确认更新')}
          </Button>
        </>
      )}
    >
      {available && (
        <>
          {available.latest && <p className="revision-line">
            {available.current ? `${available.current} → ${available.latest}` : available.latest}
          </p>}
          <ul className="update-list" aria-label={t('变更文件')}>
            {available.changes.map((change) => (
              <li key={change.path}><span data-change={change.status}>{t(fileStatus[change.status])}</span><code>{change.path}</code></li>
            ))}
          </ul>
          <p className="field-help" data-tone={available.localChanges ? 'warn' : undefined}>
            {t(available.localChanges ? '有本地修改。更新前的文件会保存在本机。' : '更新后的标签和预设照常使用，旧版保存在本机。')}
          </p>
        </>
      )}
      {preview?.status === 'current' && <p className="status-line" role="status">{t('已是最新版本。')}</p>}
      {!preview && !error && <p className="status-line" role="status"><Spinner />{t('正在比较文件…')}</p>}
      {error && <p role="alert" className="notice" data-tone="error">{localizeNotice(error, language)}</p>}
    </Popup>
  );
}

export function LibraryPanel({ state, onSaved, updates, checking, checkError, onCheck, onReviewed, onBrowse }: {
  state: Library; onSaved: UpdateLibrary; updates: SkillUpdate[]; checking: boolean; checkError: string;
  onCheck(): Promise<void>; onReviewed(id: string): void; onBrowse(): void;
}) {
  const { t, tagName, language } = useLanguage();
  const [selected, setSelected] = useState('');
  const filter = state.tags.some((tag) => tag.id === selected) ? selected : '';
  const counts = new Map<string, number>();
  for (const skill of state.skills) {
    const tag = skill.tags[0];
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  const skills = filter ? state.skills.filter((skill) => skill.tags[0] === filter) : state.skills;
  const updatesBySkill = new Map(updates.map((update) => [update.id, update]));
  const installedIds = new Set(state.skills.map(({ id }) => id));
  const unavailable = updates.filter((update) => installedIds.has(update.id) && update.status === 'unavailable').length;
  const available = updates.filter((update) => installedIds.has(update.id) && update.status === 'available').length;

  return (
    <section aria-labelledby="library-title">
      <header className="page-head">
        <div className="page-head__main">
          <h1 id="library-title" className="page-title">{t('技能库')}</h1>
        </div>
        <div className="page-actions">
          <Button variant="secondary" disabled={checking || !state.skills.some(({ key }) => !key.startsWith('local:'))}
            title={unavailable ? t('{count} 个技能暂无法检查更新', { count: unavailable }) : undefined}
            onClick={() => void onCheck()}>
            <RefreshCw size={14} className={checking ? 'spin' : ''} aria-hidden="true" />
            {t(checking ? '检查中…' : '检查更新')}
          </Button>
          <ManageTags state={state} onSaved={onSaved} />
        </div>
      </header>

      {checkError && <div className="u-mb-14"><p role="alert" className="notice" data-tone="error">{localizeNotice(checkError, language)}</p></div>}
      {unavailable > 0 && <p role="status" className="sr-only">{t('{count} 个技能暂无法检查更新', { count: unavailable })}</p>}
      {available > 0 && <p role="status" className="sr-only">{t('{count} 个技能有更新', { count: available })}</p>}

      <div className="tag-filters" role="group" aria-label={t('按标签筛选')}>
        <button type="button" className="plain-chip" aria-pressed={!filter} onClick={() => setSelected('')}>
          <span>{t('全部技能')}</span><span className="plain-chip__count">{state.skills.length}</span>
        </button>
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
          <Tag size={18} aria-hidden="true" />
          <p role="status"><strong>{t(filter ? '此标签下暂无技能。' : '技能库为空')}</strong></p>
          {filter
            ? <Button size="sm" onClick={() => setSelected('')}>{t('查看全部')}</Button>
            : <Button size="sm" variant="primary" onClick={onBrowse}>{t('浏览市场')}</Button>}
        </div>
      ) : (
        <ul className="skill-grid" aria-label={t('技能库列表')}>
          {skills.map((skill) => {
            const tag = state.tags.find((entry) => entry.id === skill.tags[0]);
            const update = updatesBySkill.get(skill.id);
            return (
              <SkillCard
                key={skill.id}
                name={skill.name}
                description={skill.description}
                presentation={skill}
                loadContent={() => window.skillsFather.readLibrarySkill(skill.id)}
                reveal={() => window.skillsFather.revealLibrarySkill(skill.id)}
                trash={async () => {
                  const next = await window.skillsFather.trashLibrarySkill(skill.id, language);
                  if (next) onSaved(next);
                }}
              >
                {tag && (
                  <ChooseTag
                    trigger={(
                      <button type="button" className="chip chip-button" aria-label={t('更换 {name} 的标签', { name: skill.name })} title={t('更换 {name} 的标签', { name: skill.name })}>
                        <Tag size={11} aria-hidden="true" />
                        <span>{tagName(tag)}</span>
                      </button>
                    )}
                    title={t('编辑标签 · {name}', { name: skill.name })}
                    action={t('保存')}
                    tags={state.tags}
                    initial={skill.tags[0]}
                    onSave={(id) => window.skillsFather.editSkillTag(skill.id, id)}
                    onSaved={onSaved}
                  />
                )}
                <div className="skill-actions">
                  {update?.status === 'available' && <UpdateSkill skill={skill} onSaved={onSaved} onReviewed={onReviewed} />}
                </div>
              </SkillCard>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function PresetPanel({ state, agent, onSaved, deployed }: {
  state: Library; agent: Agent; onSaved: UpdateLibrary; deployed?: string[];
}) {
  const { t, language, tagName } = useLanguage();
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState('');
  const applied = state.presets[agent.id] || {};

  async function apply(tag: string, enabled: boolean) {
    if (working) return;
    setWorking(tag);
    setError('');
    try { onSaved(await window.skillsFather.applyPreset(agent.id, tag, enabled)); }
    catch (issue) { setError(errorMessage(issue)); }
    finally { setWorking(null); }
  }

  const groups = state.tags
    .map((tag) => ({ ...tag, members: state.skills.filter((skill) => skill.tags[0] === tag.id).map((skill) => skill.id) }))
    .filter((tag) => tag.members.length || applied[tag.id]);

  return (
    <section className="presets" aria-labelledby="presets-title">
      <h2 className="presets__title" id="presets-title"><Boxes size={13} aria-hidden="true" />{t('预设')}</h2>
      {!groups.length ? (
        <p className="presets__hint">{t('入库技能按标签组成预设。')}</p>
      ) : (
        <ul className="presets__list">
          {groups.map((tag) => {
            const enabled = applied[tag.id];
            const pending = !!enabled && !!deployed && enabled.some((id) => !deployed.includes(id));
            const changed = enabled && (enabled.length !== tag.members.length || tag.members.some((id) => !enabled.includes(id)));
            const name = tagName(tag);
            const refresh = t(pending ? '重新应用预设 {name}' : '更新预设 {name}', { name });
            const toggle = t(enabled ? '停用预设 {name}' : '应用预设 {name}', { name });
            return (
              <li key={tag.id} className="preset-item">
                <button
                  type="button"
                  className="preset-chip"
                  title={pending ? t('部分技能尚未部署') : toggle}
                  aria-label={name}
                  aria-pressed={!!enabled}
                  aria-disabled={!!working || undefined}
                  data-pending={pending || undefined}
                  onClick={() => void apply(tag.id, !enabled)}
                >
                  {working === tag.id ? <LoaderCircle size={12} className="spin" aria-hidden="true" />
                    : enabled ? <Check size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                  <span className="preset-chip__name">{name}</span>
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
      {error && <p role="alert" className="notice u-basis-full" data-tone="error">{localizeNotice(error, language)}</p>}
    </section>
  );
}
