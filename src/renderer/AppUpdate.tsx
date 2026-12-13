import { ArrowUpRight, Download, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../shared/types';
import { useLanguage } from './i18n';
import { platform } from './platform';
import { Button, Spinner } from './ui';

export function useAppUpdate() {
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  useEffect(() => {
    let current = true;
    let received = false;
    const unsubscribe = window.skillsFather.onUpdateChanged((status) => {
      received = true;
      setUpdate(status);
    });
    void window.skillsFather.updateStatus().then((status) => {
      if (current && !received) setUpdate(status);
    }, () => {});
    return () => { current = false; unsubscribe(); };
  }, []);
  return update;
}

export function UpdateDescription({ update }: { update: UpdateStatus }) {
  const { t } = useLanguage();
  if (update.issue === 'download') return t('Download failed. Try again.');
  if (update.issue === 'manual') return t('Download failed. Open the release page to update.');
  if (update.issue === 'install') return t('Installation failed. Download from the release page.');
  switch (update.status) {
    case 'available': return t('Version v{version} is available', { version: update.version });
    case 'downloading': return t('Downloading… {percent}%', { percent: update.percent });
    case 'ready': return platform === 'darwin'
      ? t('Restart now or install when you quit.')
      : t('Download complete. Restart to install.');
    case 'installing': return t('Installing update…');
    case 'checking': return t('Checking…');
    case 'current': return t('You’re on the latest stable version.');
    case 'no-release': return t('There are no stable releases in this repository yet.');
    case 'failed': return t('Couldn’t check for updates. Try again.');
  }
}

export function UpdateAction({ update, disabled }: { update: UpdateStatus | null; disabled?: boolean }) {
  const { t } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!update || update.status === 'downloading' || update.status === 'installing') return null;
  const api = window.skillsFather;
  const action = update.status === 'available'
    ? update.action === 'download'
      ? { label: 'Download update', icon: Download, run: api.downloadUpdate } as const
      : { label: 'View update', icon: ArrowUpRight, run: api.openRelease } as const
    : update.status === 'ready'
      ? { label: 'Restart and install', icon: RefreshCw, run: api.installUpdate } as const
      : { label: 'Check for updates', icon: RefreshCw, run: api.checkUpdates } as const;
  return (
    <Button size="sm" disabled={disabled || busy || update.status === 'checking'}
      onClick={async () => {
        setBusy(true);
        setError(false);
        try { await action.run(); }
        catch { setError(true); }
        finally { setBusy(false); }
      }}>
      {busy || update.status === 'checking' ? <Spinner /> : <action.icon size={13} aria-hidden="true" />}
      {t(error ? 'Retry' : action.label)}
    </Button>
  );
}

export function UpdateBanner({ update }: { update: UpdateStatus | null }) {
  const { t } = useLanguage();
  const [dismissed, setDismissed] = useState('');
  if (!update || !('version' in update)) return null;
  const key = `${update.version}:${update.status}`;
  if (key === dismissed) return null;
  return (
    <div className="update-banner">
      <Download size={17} aria-hidden="true" />
      <p className="update-banner__text" role="status">
        <strong>{t('Skills Father v{version} is available', { version: update.version })}</strong>
        {(update.status !== 'available' || update.issue) && <span className="update-banner__sub"><UpdateDescription update={update} /></span>}
      </p>
      <UpdateAction update={update} />
      {(update.status === 'available' || update.status === 'ready') &&
        <Button size="sm" variant="ghost" onClick={() => setDismissed(key)}>{t('Later')}</Button>}
    </div>
  );
}
