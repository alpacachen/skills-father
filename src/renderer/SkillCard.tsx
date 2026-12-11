import { ArrowUpRight, BookPlus, Ellipsis, FileText, FolderOpen, Trash2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useLanguage } from './i18n';
import { errorMessage, localizeNotice } from './notices';
import type { SkillPresentation, SkillPreview } from '../shared/types';
import { Button, Dialog, DialogBody, DialogHeader, Spinner } from './ui';

const SkillDocument = lazy(() => import('./SkillDocument'));

const platform = new URLSearchParams(location.search).get('platform');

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

export function SkillCard({ name, description, presentation, loadContent, reveal, trash, trashLink, manage, children }: {
  name: string;
  description?: string;
  presentation: SkillPresentation;
  loadContent?: () => Promise<SkillPreview>;
  reveal?: () => Promise<void>;
  trash?: () => Promise<void>;
  trashLink?: boolean;
  manage?: () => void;
  children?: ReactNode;
}) {
  const { t, language } = useLanguage();
  const [open, setOpen] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [failedIcon, setFailedIcon] = useState<string>();
  const [failedAvatar, setFailedAvatar] = useState<string>();
  const [loadedAvatar, setLoadedAvatar] = useState<string>();
  const [githubAvatar, setGitHubAvatar] = useState<{ author: string; url?: string }>();
  const menuId = useId();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const { publisher, githubAuthor, iconUrl, sourceUrl } = presentation;
  const officialIcon = iconUrl && failedIcon !== iconUrl ? iconUrl : undefined;
  const avatar = officialIcon ?? (githubAvatar?.author === githubAuthor && githubAvatar?.url !== failedAvatar ? githubAvatar?.url : undefined);
  const initials = (publisher || name).replace(/^@/, '').slice(0, 2).toUpperCase();
  const trashLabel = t(trashLink ? '移除本机链接' : platform === 'win32' ? '移到回收站' : '移到废纸篓');
  const folderLabel = t('在文件夹中显示');
  const manageLabel = t('通过 Skills Father 管理');
  const actions = [
    ...(manage ? [{ key: 'manage', Icon: BookPlus, label: manageLabel, tip: manageLabel, execute: () => {
      setOpen(false);
      manage();
    } }] : []),
    ...(reveal ? [{ key: 'folder', Icon: FolderOpen, label: folderLabel, tip: folderLabel, execute: reveal }] : []),
    ...(trash ? [{ key: 'trash', Icon: Trash2, label: t('删除'), tip: trashLabel, execute: trash }] : []),
  ];

  useEffect(() => {
    if (officialIcon || !githubAuthor || !/^[a-z\d][a-z\d-]{0,38}$/i.test(githubAuthor)) return;
    let active = true;
    const setAvatar = (url?: string) => {
      if (active) setGitHubAvatar({ author: githubAuthor, url: url ?? `https://github.com/${githubAuthor}.png?size=64` });
    };
    window.skillsFather.githubAvatar(githubAuthor).then(setAvatar, () => setAvatar());
    return () => { active = false; };
  }, [officialIcon, githubAuthor]);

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
          aria-label={t('查看 {name} 的详情', { name })}
          onClick={() => setOpen(true)}
        />
        <div className="skill-card__main">
          <div className="skill-card__top">
            <span className="skill-avatar" aria-hidden="true">
              {(!avatar || loadedAvatar !== avatar) && (publisher || officialIcon || githubAuthor
                ? <span>{initials}</span>
                : <FileText size={16} />)}
              {avatar && (
                <img src={avatar} alt="" referrerPolicy="no-referrer" draggable={false} onLoad={() => setLoadedAvatar(avatar)}
                  onError={() => { if (avatar === officialIcon) setFailedIcon(avatar); else setFailedAvatar(avatar); }} />
              )}
            </span>
            <span className="skill-card__id">
              <span className="skill-name" title={name}>{name}</span>
              {publisher && <span className="skill-byline" title={publisher}>{publisher}</span>}
            </span>
            {actions.length > 0 && (
              <>
                <Button ref={menuTrigger} size="sm" variant="ghost" iconOnly className="skill-card__more" disabled={working}
                  aria-haspopup="menu" aria-label={t('{name} 的更多操作', { name })} title={t('更多')}
                  popoverTarget={menuId}>
                  <Ellipsis size={17} aria-hidden="true" />
                </Button>
                <div id={menuId} ref={menu} popover="auto" className="skill-action-menu" role="menu"
                  aria-label={t('{name} 的更多操作', { name })}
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
          {description && <p className="skill-desc" title={description}>{description}</p>}
        </div>
        {children && <div className="skill-card__foot">{children}</div>}
      </article>

      <Dialog open={open} onOpenChange={(value) => { setOpen(value); if (!value) setError(''); }} size="xl">
        <DialogHeader
          title={name}
          description={!sourceUrl && publisher ? <p className="dialog__desc">{publisher}</p> : undefined}
          actions={actions.length > 0 ? (
            <div className="skill-detail__actions" role="group" aria-label={t('技能操作')}>
              {actions.map(({ key, Icon, tip, execute }) => (
                <Button key={key} variant="ghost" size="sm" iconOnly aria-label={tip} title={tip}
                  data-tone={key === 'trash' ? 'danger' : undefined} disabled={working} onClick={() => void run(execute)}>
                  <Icon size={15} aria-hidden="true" />
                </Button>
              ))}
            </div>
          ) : undefined}
        >
          {sourceUrl && (
            <p className="skill-source">
              <span>{t('来源')}</span>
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
                  <span className="status-line"><Spinner />{t('正在读取 SKILL.md…')}</span>
                </div>
              )}>
                <SkillDocument load={loadContent} />
              </Suspense>
            ) : (
              <div className="empty">
                <FileText size={18} aria-hidden="true" />
                <p>{t('暂无可预览的 SKILL.md。')}</p>
              </div>
            ))}
          </div>
        </DialogBody>
      </Dialog>
    </li>
  );
}
