import { ArrowUpRight, Download, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../shared/types';
import { useLanguage } from './i18n';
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
  if (update.issue === 'download') return t('下载失败，请重试。');
  if (update.issue === 'install') return t('安装失败，可从发行页手动下载。');
  switch (update.status) {
    case 'available': return t('发现版本 v{version}', { version: update.version });
    case 'downloading': return t('正在下载… {percent}%', { percent: update.percent });
    case 'ready': return t('下载完成，可以重启安装。');
    case 'installing': return t('正在安装更新…');
    case 'checking': return t('检查中…');
    case 'current': return t('已是最新稳定版。');
    case 'no-release': return t('发行仓库目前没有可用的稳定版。');
    case 'unconfigured': return t('保存发行仓库后可检查更新。');
    case 'failed': return t('无法检查更新，请重试。');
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
      ? { label: '下载更新', icon: Download, run: api.downloadUpdate } as const
      : { label: '查看更新', icon: ArrowUpRight, run: api.openRelease } as const
    : update.status === 'ready'
      ? { label: '重启并安装', icon: RefreshCw, run: api.installUpdate } as const
      : { label: '检查更新', icon: RefreshCw, run: api.checkUpdates } as const;
  return (
    <Button size="sm" disabled={disabled || busy || update.status === 'checking' || update.status === 'unconfigured'}
      onClick={async () => {
        setBusy(true);
        setError(false);
        try { await action.run(); }
        catch { setError(true); }
        finally { setBusy(false); }
      }}>
      {busy || update.status === 'checking' ? <Spinner /> : <action.icon size={13} aria-hidden="true" />}
      {t(error ? '重试' : action.label)}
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
        <strong>{t('Skills Father v{version} 已发布', { version: update.version })}</strong>
        {(update.status !== 'available' || update.issue) && <span className="update-banner__sub"><UpdateDescription update={update} /></span>}
      </p>
      <UpdateAction update={update} />
      {(update.status === 'available' || update.status === 'ready') &&
        <Button size="sm" variant="ghost" onClick={() => setDismissed(key)}>{t('稍后')}</Button>}
    </div>
  );
}
