import { useEffect, useEffectEvent, useState } from 'react';
import { useLanguage } from './i18n';
import { errorMessage, localizeNotice } from './notices';
import { Spinner, Status } from './ui';

// Every request owns its result, even if it finishes after the dialog closes.
// The key captures the inputs. Never show a previous selection during a new read.
export function useReview<T>(key: string, load: () => Promise<T>, release?: (value: T) => Promise<void>) {
  const [result, setResult] = useState<{ key: string; value?: T; error?: string }>();
  const start = useEffectEvent(load);
  const clean = useEffectEvent((value: T) => release?.(value).catch(() => {}));
  useEffect(() => {
    if (!key) { setResult(undefined); return; }
    let live = true;
    let resource: T | undefined;
    setResult(undefined);
    queueMicrotask(async () => {
      if (!live) return;
      try {
        const value = await start();
        if (live) {
          resource = value;
          setResult({ key, value });
        } else void clean(value);
      } catch (issue) {
        if (live) setResult({ key, error: errorMessage(issue) });
      }
    });
    return () => {
      live = false;
      if (resource !== undefined) void clean(resource);
    };
  }, [key]);

  const current = key && result?.key === key ? result : null;
  return { value: current?.value, error: current?.error, loading: !!key && !current };
}

export function Problem({ message }: { message?: string }) {
  const { language } = useLanguage();
  return message ? <Status tone="error">{localizeNotice(message, language)}</Status> : null;
}

export function Reading({ loading, error }: { loading: boolean; error?: string }) {
  const { t } = useLanguage();
  return loading ? <Status><Spinner />{t('Loading…')}</Status> : <Problem message={error} />;
}

export const releaseVersion = ({ token }: { token: string }) => window.skillsFather.discardSkillUpdate(token);
export const releaseImport = ({ token }: { token: string }) => window.skillsFather.closeImport(token);
