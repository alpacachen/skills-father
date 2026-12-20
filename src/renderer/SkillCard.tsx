import { ArrowUpRight, BookPlus, Ellipsis, FileText, FolderOpen, StickyNote, Trash2, type LucideIcon } from 'lucide-react';
import { lazy, Suspense, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { SkillSymbol } from './SkillSymbol';
import { NoteEditor, type SkillNote } from './SkillNote';
import { useLanguage } from './i18n';
import { githubAvatarUrl } from './marketIdentity.mjs';
import { platform } from './platform';
import { errorMessage, localizeNotice } from './notices';
import type { SkillPresentation, SkillPreview } from '../shared/types';
import { Button, Dialog, DialogBody, DialogHeader, Spinner } from './ui';

const SkillDocument = lazy(() => import('./SkillDocument'));

export function SkillSkeleton() {
  return (
    <li aria-hidden="true">
      <div className="skeleton-card">
        <div className="sk-head">
          <span className="sk-avatar" />
          <div className="sk-lines">
            <span className="sk-line sk-line--title" />
            <span className="sk-line sk-line--tiny" />
          </div>
        </div>
        <span className="sk-line" />
        <span className="sk-line sk-line--short" />
      </div>
    </li>
  );
}

function navigateActions(event: KeyboardEvent<HTMLDivElement>, trigger: HTMLButtonElement | null) {
  const { currentTarget, key } = event;
  if (key === 'Tab' || key === 'Escape') {
    if (key === 'Escape') event.preventDefault();
    currentTarget.hidePopover();
    trigger?.focus({ preventScroll: true });
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
  const items = [...currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  if (!items.length) return;
  const selected = items.findIndex((item) => item === document.activeElement);
  const step = key === 'ArrowDown' ? 1 : -1;
  const index = key === 'Home' || (selected === -1 && key === 'ArrowDown') ? 0
    : key === 'End' || selected === -1 ? items.length - 1
      : (selected + step + items.length) % items.length;
  event.preventDefault();
  items[index].focus();
}

export function SkillCard({ name, subtitle, description, note, presentation, loadContent, unavailableMessage, listingUrl, reveal, trash, trashLink, manage, more = [], action, children }: {
  name: string;
  subtitle?: ReactNode;
  description?: string;
  note?: SkillNote;
  presentation: SkillPresentation;
  loadContent?: () => Promise<SkillPreview>;
  unavailableMessage?: string;
  listingUrl?: string;
  reveal?: () => Promise<void>;
  trash?: () => Promise<void>;
  trashLink?: boolean;
  manage?: () => void;
  more?: { Icon: LucideIcon; label: string; run(): void }[];
  action?: ReactNode;
  children?: ReactNode;
}) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [editingNote, setEditingNote] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [failedIcon, setFailedIcon] = useState<string>();
  const [failedAvatar, setFailedAvatar] = useState<string>();
  const [loadedAvatar, setLoadedAvatar] = useState<string>();
  const menuId = useId();
  const subtitleId = useId();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const { publisher, githubAuthor, iconUrl, sourceUrl } = presentation;
  const officialIcon = iconUrl && failedIcon !== iconUrl ? iconUrl : undefined;
  const githubIcon = githubAvatarUrl(githubAuthor);
  const avatar = officialIcon ?? (githubIcon !== failedAvatar ? githubIcon : undefined);
  const initials = (publisher || githubAuthor || name).replace(/^@/, '').slice(0, 1).toUpperCase();
  const trashLabel = t(trashLink ? 'Remove local link' : platform === 'win32' ? 'Move to Recycle Bin' : 'Move to Trash');
  const folderLabel = t('Show in folder');
  const manageLabel = t('Manage with Skills Father');
  const noteLabel = t(note?.text ? 'Edit note' : 'Add note');
  const actions = [
    ...(note ? [{ key: 'note', Icon: StickyNote, label: noteLabel, tip: noteLabel, execute: () => setEditingNote(true) }] : []),
    ...(manage ? [{ key: 'manage', Icon: BookPlus, label: manageLabel, tip: manageLabel, execute: () => {
      setOpen(false);
      manage();
    } }] : []),
    ...more.map(({ Icon, label, run }) => ({ key: label, Icon, label, tip: label, execute: () => {
      setOpen(false);
      run();
    } })),
    ...(reveal ? [{ key: 'folder', Icon: FolderOpen, label: folderLabel, tip: folderLabel, execute: reveal }] : []),
    ...(trash ? [{ key: 'trash', Icon: Trash2, label: t('Delete'), tip: trashLabel, execute: trash }] : []),
  ];

  async function run(action: () => void | Promise<void>) {
    menu.current?.hidePopover();
    setWorking(true);
    setError('');
    try { await action(); }
    catch (issue) {
      setError(errorMessage(issue));
      setOpen(true);
    }
    finally { setWorking(false); }
  }

  return (
    <li>
      <article className="skill-card">
        <button
          type="button"
          className="skill-card__hit"
          title={note?.text || name}
          aria-label={t('View details for {name}', { name })}
          aria-describedby={subtitle ? subtitleId : undefined}
          onClick={() => setOpen(true)}
        />
        <div className="skill-card__main">
          <div className="skill-card__top">
            <SkillSymbol name={name} />
            <span className="skill-heading">
              <span className="skill-name" title={name}>{name}</span>
              {subtitle && <span id={subtitleId} className="skill-subtitle">{subtitle}</span>}
            </span>
            <div className="skill-controls">
              {action}
              {actions.length > 0 && (
                <>
                  <Button ref={menuTrigger} size="sm" variant="ghost" iconOnly className="skill-card__more" disabled={working}
                    aria-haspopup="menu" aria-label={t('More actions for {name}', { name })} title={t('More')}
                    popoverTarget={menuId}>
                    <Ellipsis size={17} aria-hidden="true" />
                  </Button>
                  <div id={menuId} ref={menu} popover="auto" className="skill-action-menu" role="menu"
                    aria-label={t('More actions for {name}', { name })}
                    onToggle={(event) => {
                      if (event.currentTarget.matches(':popover-open')) event.currentTarget.querySelector('button')?.focus();
                    }}
                    onKeyDown={(event) => navigateActions(event, menuTrigger.current)}>
                    {actions.map(({ key, Icon, label, tip, execute }) => (
                      <button key={key} type="button" role="menuitem" tabIndex={-1} title={tip}
                        data-tone={key === 'trash' ? 'danger' : undefined} disabled={working} onClick={() => void run(execute)}>
                        <Icon size={15} aria-hidden="true" />{label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
          {note?.text ? (
            <p className="skill-desc" dir="auto">
              <StickyNote size={13} aria-hidden="true" /><span className="sr-only">{t('Personal note')} </span>{note.text}
            </p>
          ) : description && <p className="skill-desc" title={description}>{description}</p>}
        </div>
        <div className="skill-card__foot">
          {(publisher || githubAuthor || avatar) && (
            <span className="skill-byline" title={publisher || githubAuthor}>
              <span className="skill-avatar" aria-hidden="true">
                {(!avatar || loadedAvatar !== avatar) && initials}
                {avatar && (
                  <img src={avatar} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false}
                    onLoad={() => setLoadedAvatar(avatar)} onError={() => {
                      if (avatar === officialIcon) setFailedIcon(avatar);
                      else setFailedAvatar(avatar);
                    }} />
                )}
              </span>
              <span>{publisher || githubAuthor}</span>
            </span>
          )}
          {children}
        </div>
      </article>

      <Dialog open={open} onOpenChange={(value) => { setOpen(value); if (!value) setError(''); }} size="xl">
        <DialogHeader
          title={<span className="detail-name"><SkillSymbol name={name} /><span>{name}</span></span>}
          description={!sourceUrl && publisher ? <p className="dialog__desc">{publisher}</p> : undefined}
          actions={actions.length > 0 ? (
            <div className="skill-detail__actions" role="group" aria-label={t('Skill actions')}>
              {actions.map(({ key, Icon, tip, execute }) => (
                <Button key={key} variant="ghost" size="sm" iconOnly aria-label={tip} title={tip}
                  data-tone={key === 'trash' ? 'danger' : undefined} disabled={working} onClick={() => void run(execute)}>
                  <Icon size={15} aria-hidden="true" />
                </Button>
              ))}
            </div>
          ) : open ? action : undefined}
        >
          {sourceUrl && (
            <p className="skill-source">
              <span>{t('Source')}</span>
              <a href={sourceUrl} title={sourceUrl} onClick={(event) => {
                event.preventDefault();
                void window.skillsFather.openPreviewLink(sourceUrl).catch(() => {});
              }}>
                <span>{sourceUrl.replace(/^https?:\/\//, '')}</span>
                <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            </p>
          )}
          {error && <p role="alert" className="notice u-mt-8" data-tone="error">{localizeNotice(error, language)}</p>}
        </DialogHeader>

        <DialogBody>
          <div className="skill-detail">
            {open && (loadContent ? (
              <Suspense fallback={(
                <div className="preview preview--center">
                  <span className="status-line"><Spinner />{t('Loading SKILL.md…')}</span>
                </div>
              )}>
                <SkillDocument load={loadContent} listingUrl={listingUrl} />
              </Suspense>
            ) : (
              <div className="empty">
                <FileText size={18} aria-hidden="true" />
                <p>{unavailableMessage ?? t('No SKILL.md available to preview.')}</p>
              </div>
            ))}
          </div>
        </DialogBody>
      </Dialog>
      {editingNote && note && <NoteEditor name={name} note={note} close={() => setEditingNote(false)} />}
    </li>
  );
}
