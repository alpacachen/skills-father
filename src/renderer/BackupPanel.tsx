import { ArrowUpRight, FolderOpen, GitFork, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Agent, BackupStatus, Library } from '../shared/types';
import { pendingAgents } from './agentList.mjs';
import { useLanguage } from './i18n';
import { errorMessage, localizeNotice } from './notices';
import { SyncApproval, SyncHistory } from './SyncReview';
import { Button, Spinner, Status } from './ui';

const backupActions = {
  authorizing: 'Requesting device code…',
  connecting: 'Connecting to GitHub…',
  syncing: 'Syncing library…',
  disconnecting: 'Disconnecting…',
} as const;

type Action = 'authorizing' | 'syncing' | 'busy';

function syncSchedule(status: BackupStatus) {
  if (status.reauthorizationRequired) return 'Reconnect to resume';
  if (status.review) return 'Paused for review';
  return status.needsFirstSync ? 'After first sync' : 'Every 5 hours while open';
}

export function BackupPanel({ library, agents }: {
  library: Library | null; agents: Agent[];
}) {
  const { t, language, skillCount } = useLanguage();
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const revision = useRef(0);
  const [error, setError] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const current = revision.current;
      try {
        const result = await window.skillsFather.backupStatus();
        if (active && current === revision.current) setStatus(result);
      } catch (issue) {
        if (active && current === revision.current) setError(errorMessage(issue));
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  async function run(operation: () => Promise<BackupStatus | void>, action: Action = 'busy') {
    // Cancel can finish before the original request returns through IPC.
    const current = ++revision.current;
    setError('');
    setBusy(action);
    try {
      const result = await operation();
      if (result && current === revision.current) {
        setStatus(result);
        if (!result.review) setReviewing(false);
      }
    } catch (issue) {
      if (current === revision.current) setError(errorMessage(issue));
    } finally {
      if (current === revision.current) {
        revision.current++;
        setBusy(null);
      }
    }
  }

  const working = busy && busy !== 'busy' ? busy : status?.working;
  const blocked = !!busy || !!working;
  const canConnect = !!status?.configured && (!status.login || status.reauthorizationRequired) && !status.device;
  const notice = error || status?.notice?.text;
  const noticeTone = error || status?.notice?.kind === 'error' ? 'error' : 'success';
  const pending = pendingAgents(status, agents, library);

  return (
    <section className="backup-page" aria-labelledby="sync-title">
      <header className="page-head">
        <h1 className="page-title" id="sync-title">{t('GitHub sync')}</h1>
      </header>
      {!status && !error && <Status><Spinner />{t('Loading sync status…')}</Status>}
      {status && <div className="backup-panel">
        <div className="backup-head">
          <div className="backup-mark"><GitFork size={20} aria-hidden="true" /></div>
          <div className="backup-id">
            <strong>{status.login ? `@${status.login}` : t('GitHub account')}</strong>
            <span>{status.login ? `${status.login}/${status.repository}` : t('Sync your skills and presets across devices')}</span>
          </div>
          {working === 'authorizing' ? (
            <Button disabled={busy === 'busy'} onClick={() => run(window.skillsFather.cancelBackupLogin)}>{t('Cancel sign-in')}</Button>
          ) : canConnect && (
            <Button variant="primary" disabled={blocked}
              onClick={() => { setCopied(false); void run(window.skillsFather.beginBackupLogin, 'authorizing'); }}>
              {t(status.login ? 'Reconnect GitHub' : 'Connect GitHub')}
            </Button>
          )}
          {status.login && !status.device && !status.reauthorizationRequired && (
            <Button variant="primary" disabled={blocked || !library} onClick={() => run(window.skillsFather.syncLibrary, 'syncing')}>
              <RefreshCw size={14} aria-hidden="true" className={working === 'syncing' ? 'spin' : undefined} />
              {t(status.review ? 'Rescan files' : 'Sync now')}
            </Button>
          )}
        </div>

        {canConnect && (
          <p className="sync-permissions">
            {t('Sync is optional. GitHub’s repo permission can include your other private repositories. Your token is stored in plain text on this device, outside the synced library.')}
          </p>
        )}
        {status.device ? (
          <div className="device-box">
            <h2>{t('Enter your device code')}</h2>
            <p>{t('Enter the code on GitHub. Your GitHub token is saved in plain text on this device.')}</p>
            <div className="notice-row">
              <code className="device-code">{status.device.code}</code>
              <Button size="sm" onClick={() => run(async () => {
                await navigator.clipboard.writeText(status.device!.code);
                setCopied(true);
              })}>{t(copied ? 'Copied' : 'Copy device code')}</Button>
            </div>
            <div className="notice-row">
              <Button size="sm" variant="primary" disabled={blocked} onClick={() => run(window.skillsFather.openDeviceLogin)}>{t('Authorize on GitHub')}<ArrowUpRight size={13} /></Button>
              <Button size="sm" variant="ghost" disabled={blocked} onClick={() => run(window.skillsFather.cancelBackupLogin)}>{t('Cancel sign-in')}</Button>
            </div>
          </div>
        ) : status.login ? (
          <>
            <dl className="backup-facts">
              <div><dt>{t('Last synced')}</dt><dd>{status.lastSync ? new Date(status.lastSync).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) : t('Never')}</dd></div>
              <div><dt>{t('Skills on this device')}</dt><dd>{library ? skillCount(library.skills.length) : '—'}</dd></div>
              <div><dt>{t('Auto sync')}</dt><dd>{status.retryAt && !status.reauthorizationRequired && !status.review
                ? t('Retry at {time}', { time: new Date(status.retryAt).toLocaleTimeString(language, { timeStyle: 'short' }) })
                : t(syncSchedule(status))}</dd></div>
            </dl>
            {status.review && !status.reauthorizationRequired && (
              <div className="sync-attention">
                <div className="review-main">
                  <strong>{t(status.review.conflicts ? 'Resolve sync conflicts' : status.review.migration ? 'Upgrade private sync' : 'Review upload')}</strong>
                  <p className="review-line">
                    {t('Changes to GitHub ({count})', { count: status.review.total })}
                    {!!status.review.conflicts && <span>{t('Conflicts ({count})', { count: status.review.conflicts })}</span>}
                    {!!status.review.flagged && <span>{t('Possible credentials ({count})', { count: status.review.flagged })}</span>}
                  </p>
                </div>
                <Button variant="primary" disabled={blocked} onClick={() => setReviewing(true)}>{t('Review changes')}</Button>
              </div>
            )}
            <div className="backup-foot">
              <Button variant="ghost" disabled={blocked} onClick={() => run(window.skillsFather.openLibraryFolder)}><FolderOpen size={15} />{t('Open skills folder')}</Button>
              <Button variant="ghost" disabled={blocked} onClick={() => run(window.skillsFather.openBackupRepository)}>{t('View repository')}<ArrowUpRight size={14} /></Button>
              <Button variant="ghost" className="u-push" disabled={blocked} onClick={() => run(window.skillsFather.disconnectBackup)}>{t('Disconnect')}</Button>
            </div>
          </>
        ) : null}
      </div>}

      {working ? <p role="status" className="backup-note"><Spinner />{t(backupActions[working])}</p> : notice && (
        <p role={noticeTone === 'error' ? 'alert' : 'status'} className={noticeTone === 'error' ? 'notice u-mt-8' : 'backup-note'} data-tone={noticeTone}>
          {localizeNotice(notice, language)}
        </p>
      )}
      {!blocked && !!pending.length && (
        <p className="backup-note" data-tone="warn">
          {t('Presets are pending for {agents}. Review them on the agent pages.', {
            agents: new Intl.ListFormat(language).format(pending.map(({ name }) => name)),
          })}
        </p>
      )}
      {status && !status.configured && !status.login && <p className="backup-note">{t('GitHub sync is unavailable in this build.')}</p>}
      {status?.login && <SyncHistory history={status.history} open={(id) => void run(() => window.skillsFather.openSyncCopies(id))} />}
      {reviewing && status?.review && <SyncApproval key={status.review.token} review={status.review} busy={blocked}
        close={() => setReviewing(false)} error={noticeTone === 'error' ? notice : undefined}
        approve={(choices, includeSensitive) =>
          void run(() => window.skillsFather.approveSync(status.review!.token, choices, includeSensitive), 'syncing')} />}
    </section>
  );
}
