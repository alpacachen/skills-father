import { Check, CircleAlert, Copy, LoaderCircle, X } from 'lucide-react';
import {
  createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type ComponentPropsWithRef, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from './i18n';

/* ------------------------------------------------------------------ Button */

type ButtonProps = ComponentPropsWithRef<'button'> & {
  variant?: 'secondary' | 'primary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  iconOnly?: boolean;
};

export function Button({ variant = 'secondary', size = 'md', iconOnly, className, ...props }: ButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className={className ? `btn ${className}` : 'btn'}
      data-variant={variant}
      data-size={size}
      data-icon-only={iconOnly || undefined}
    />
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <LoaderCircle size={size} className="spin" aria-hidden="true" />;
}

/* ------------------------------------------------------------------ Dialog */

const CloseContext = createContext<() => void>(() => {});
const TitleIdContext = createContext<string | undefined>(undefined);

export function Dialog({ open, onOpenChange, size = 'md', className, children }: {
  open: boolean;
  onOpenChange(open: boolean): void;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [mounted, setMounted] = useState(open);
  const titleId = useId();

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (open) {
      setMounted(true);
      if (!element.open) element.showModal();
      delete element.dataset.state;
    } else if (element.open) {
      element.dataset.state = 'closing';
      const timer = window.setTimeout(() => {
        delete element.dataset.state;
        element.close();
        setMounted(false);
      }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150);
      return () => window.clearTimeout(timer);
    }
  }, [open]);

  const close = useCallback(() => onOpenChange(false), [onOpenChange]);

  // Keep nested pickers out of the parent dialog's layout and skip closed
  // dialog trees for off-screen cards in a long marketplace result.
  if (!open && !mounted) return null;
  return createPortal(
    <CloseContext.Provider value={close}>
      <TitleIdContext.Provider value={titleId}>
        <dialog
          ref={ref}
          className="dialog"
          data-size={size}
          aria-labelledby={titleId}
          onCancel={(event) => {
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            onOpenChange(false);
          }}
          onClose={(event) => { if (event.target === event.currentTarget && open) onOpenChange(false); }}
          onClick={(event) => { if (event.target === ref.current) onOpenChange(false); }}
        >
          <div className={className ? `dialog__panel ${className}` : 'dialog__panel'}>{children}</div>
        </dialog>
      </TitleIdContext.Provider>
    </CloseContext.Provider>,
    document.body,
  );
}

export function DialogHeader({ title, description, actions, children }: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const close = useContext(CloseContext);
  const titleId = useContext(TitleIdContext);
  const { t } = useLanguage();
  return (
    <header className="dialog__head">
      <div className="dialog__heading">
        <h2 className="dialog__title" id={titleId}>{title}</h2>
        {description}
        {children}
      </div>
      {actions && <div className="dialog__head-actions">{actions}</div>}
      <button type="button" className="dialog-close" aria-label={t('Close')} onClick={close}>
        <X size={16} aria-hidden="true" />
      </button>
    </header>
  );
}

export function DialogBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={className ? `dialog__body ${className}` : 'dialog__body'}>{children}</div>;
}

export function DialogFooter({ children, align }: { children: ReactNode; align?: 'between' }) {
  return <footer className="dialog__foot" data-align={align}>{children}</footer>;
}

/* ---------------------------------------------------------------- Copy text */

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1400);
    } catch { /* clipboard unavailable */ }
  }, [value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button type="button" className="copy-btn" data-copied={copied || undefined} onClick={() => void copy()}
      aria-label={label ?? t('Copy path')} title={copied ? t('Copied') : (label ?? t('Copy path'))}>
      {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
    </button>
  );
}

/* ------------------------------------------------------------------- Radios */
export function RadioGroup({ legend, children, columns = 2 }: { legend: string; children: ReactNode; columns?: 1 | 2 | 3 }) {
  return (
    <fieldset>
      <legend className="field-label">{legend}</legend>
      <div className={`radio-grid radio-grid--${columns}`}>{children}</div>
    </fieldset>
  );
}

export function RadioTile({ name, checked, onChange, children }: {
  name: string; checked: boolean; onChange(): void; children: ReactNode;
}) {
  return (
    <label className="radio-tile">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      {children}
    </label>
  );
}

export function Status({ children, tone }: { children: ReactNode; tone?: 'error' }) {
  if (tone === 'error') {
    return (
      <div role="alert" className="notice" data-tone="error">
        <CircleAlert size={14} aria-hidden="true" />
        <div>{children}</div>
      </div>
    );
  }
  return <p role="status" className="status-line">{children}</p>;
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty" role="status">
      {icon}
      <p><strong>{title}</strong></p>
      {children && <p>{children}</p>}
    </div>
  );
}
