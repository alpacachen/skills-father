import { ArrowDownToLine, ArrowUpRight, CloudUpload, GitFork, KeyRound, Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { UpdateAction, UpdateDescription } from './AppUpdate';
import { useLanguage } from './i18n';
import { errorMessage, localizeNotice } from './notices';
import { useTheme } from './theme';
import { Button, Dialog, DialogBody, DialogFooter, DialogHeader, RadioGroup, RadioTile, Spinner } from './ui';
import type { BackupStatus, IntegrationConfig, Library, MarketSource, UpdateStatus } from '../shared/types';

export const providers: Record<MarketSource, string> = { skillhub: 'SkillHub', 'skills-sh': 'skills.sh' };

export function Settings({ library, agents, open, onOpenChange, source, config, update, onSave }: {
  library: Library | null; agents: { id: string; name: string }[];
  open: boolean; onOpenChange(value: boolean): void; source: MarketSource; config: IntegrationConfig;
  update: UpdateStatus | null;
  onSave(source: MarketSource, config: IntegrationConfig): Promise<void>;
}) {
  const { t, language, setLanguage } = useLanguage();
  const { theme, setTheme } = useTheme();
  const [languageDraft, setLanguageDraft] = useState(language);
  const [draft, setDraft] = useState(config);
  const [market, setMarket] = useState(source);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const clientIdInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) { setDraft(config); setMarket(source); setLanguageDraft(language); setError(''); }
  }, [open, config, source, language]);

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!working) onOpenChange(value); }} size="lg">
      <DialogHeader title={t('设置')} />
      <DialogBody>
        <div className="settings-stack">
          <section className="setting-section">
            <h3 className="setting-title">{t('外观')}</h3>
            <RadioGroup legend={t('主题')} columns={3}>
              {([
                ['light', '浅色', Sun],
                ['dark', '深色', Moon],
                ['system', '跟随系统', Monitor],
              ] as const).map(([value, label, Icon]) => (
                <label className="radio-tile radio-tile--center" key={value}>
                  <input type="radio" name="theme" checked={theme === value} onChange={() => setTheme(value)} />
                  <Icon size={14} aria-hidden="true" />
                  {t(label)}
                </label>
              ))}
            </RadioGroup>
            <RadioGroup legend={t('界面语言')} columns={2}>
              {(['zh-CN', 'en'] as const).map((value) => (
                <RadioTile key={value} name="language" checked={languageDraft === value} onChange={() => setLanguageDraft(value)}>
                  <span lang={value}>{value === 'zh-CN' ? '简体中文' : 'English'}</span>
                </RadioTile>
              ))}
            </RadioGroup>
          </section>

          <section className="setting-section">
            <RadioGroup legend={t('市场来源')} columns={2}>
              {(Object.keys(providers) as MarketSource[]).map((value) => (
                <RadioTile key={value} name="market-source" checked={market === value} onChange={() => setMarket(value)}>
                  {providers[value]}
                </RadioTile>
              ))}
            </RadioGroup>
          </section>

          <section className="setting-section">
            <h3 className="setting-title">{t('GitHub 备份')}</h3>
            {open && <BackupPanel library={library} agents={agents} configured={!!config.githubClientId} onConfigure={() => clientIdInput.current?.focus()} />}
            <label>
              <span className="field-label">GitHub OAuth Client ID</span>
              <input
                ref={clientIdInput}
                className="input"
                placeholder={t('启用了 Device Flow 的公开 Client ID')}
                value={draft.githubClientId}
                onChange={(event) => setDraft({ ...draft, githubClientId: event.target.value })}
              />
            </label>
          </section>

          <section className="setting-section">
            <div className="setting-row">
              <div className="setting-row__text">
                <h3 className="setting-title">{t('应用更新')}{update?.current && <span className="mono-tag">v{update.current}</span>}</h3>
                {update && <p className="setting-help" role="status"><UpdateDescription update={update} /></p>}
              </div>
              <UpdateAction update={update} disabled={working} />
            </div>
            {!update?.officialRepository && <label>
              <span className="field-label">{t('GitHub 发行仓库')}</span>
              <input className="input" placeholder="owner/repo" value={draft.releaseRepository} onChange={(event) => setDraft({ ...draft, releaseRepository: event.target.value })} />
            </label>}
          </section>

          {error && <p role="alert" className="notice" data-tone="error">{localizeNotice(error, language)}</p>}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" disabled={!!working} onClick={() => onOpenChange(false)}>{t('取消')}</Button>
        <Button variant="primary" disabled={working} onClick={async () => {
          setWorking(true);
          setError('');
          try { await onSave(market, draft); setLanguage(languageDraft); }
          catch (issue) { setError(errorMessage(issue)); }
          finally { setWorking(false); }
        }}>{t('保存设置')}</Button>
      </DialogFooter>
    </Dialog>
  );
}

const backupActions = {
  authorizing: '正在请求验证码…',
  connecting: '正在连接 GitHub…',
  'backing-up': '正在备份技能库…',
  restoring: '正在恢复技能库…',
  disconnecting: '正在解除绑定…',
} as const;

function BackupPanel({ library, agents, configured, onConfigure }: {
  library: Library | null; agents: { id: string; name: string }[]; configured: boolean; onConfigure(): void;
}) {
  const { t, language, skillCount } = useLanguage();
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    const refresh = () => window.skillsFather.backupStatus().then(
      (result) => { if (active) setStatus(result); },
      (issue) => { if (active) setError(errorMessage(issue)); },
    );
    void refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  async function run(operation: () => Promise<BackupStatus | void>) {
    setError('');
    setBusy(true);
    try {
      const result = await operation();
      if (result) setStatus(result);
    } catch (issue) {
      setError(errorMessage(issue));
    } finally {
      setBusy(false);
    }
  }

  const blocked = busy || !!status?.working;
  const notice = error || status?.notice?.text;
  const noticeTone = error || status?.notice?.kind === 'error' ? 'error' : 'success';
  const pending = status?.pendingAgents.filter((agent) => Object.values(library?.presets[agent] || {})
    .some((members) => members.some((id) => !library?.deployed[agent]?.includes(id)))) ?? [];

  return (
    <div>
      <div className="panel">
        <div className="backup-head">
          <div className="backup-mark"><GitFork size={17} /></div>
          <div className="backup-id">
            <strong>{status?.login ? `@${status.login}` : t('GitHub 账号')}</strong>
            <span>{status?.login ? `${status.login}/${status.repository}` : t('备份技能库与 Agent 预设')}</span>
          </div>
          {!status?.login && !status?.device && (configured
            ? <Button size="sm" variant="primary" disabled={!status || blocked} onClick={() => { setCopied(false); void run(window.skillsFather.beginBackupLogin); }}>{t('绑定 GitHub')}</Button>
            : <Button size="sm" disabled={!status || blocked} onClick={onConfigure}><KeyRound size={13} />{t('配置 GitHub 登录')}</Button>)}
        </div>

        {status?.device ? (
          <div className="device-box">
            <h4 className="setting-title">{t('输入设备验证码')}</h4>
            <p className="setting-help">{t('在 GitHub 输入验证码。仓库权限用于创建并写入私有备份。')}</p>
            <div className="notice-row">
              <code className="device-code">{status.device.code}</code>
              <Button size="sm" onClick={() => run(async () => {
                await navigator.clipboard.writeText(status.device!.code);
                setCopied(true);
              })}>{t(copied ? '已复制' : '复制验证码')}</Button>
            </div>
            <div className="notice-row">
              <Button size="sm" variant="primary" disabled={blocked} onClick={() => run(window.skillsFather.openDeviceLogin)}>{t('前往 GitHub 授权')}<ArrowUpRight size={13} /></Button>
              <Button size="sm" variant="ghost" disabled={blocked} onClick={() => run(window.skillsFather.cancelBackupLogin)}>{t('取消登录')}</Button>
            </div>
          </div>
        ) : status?.login ? (
          <>
            <dl className="backup-facts">
              <div><dt>{t('最近同步')}</dt><dd>{status.lastSync ? new Date(status.lastSync).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) : t('暂无')}</dd></div>
              <div><dt>{t('本机技能')}</dt><dd>{library ? skillCount(library.skills.length) : '—'}</dd></div>
              <div><dt>{t('自动备份')}</dt><dd>{t('应用运行时每 24 小时')}</dd></div>
            </dl>
            <div className="backup-foot">
              <Button size="sm" variant="primary" disabled={blocked || !library} onClick={() => run(window.skillsFather.runBackup)}><CloudUpload size={13} />{t('立即备份')}</Button>
              <Button size="sm" disabled={blocked || !library || library.skills.length > 0} onClick={() => run(window.skillsFather.restoreBackup)}><ArrowDownToLine size={13} />{t('恢复备份')}</Button>
              <Button size="sm" variant="ghost" onClick={() => run(window.skillsFather.openBackupRepository)}>{t('查看仓库')}<ArrowUpRight size={13} /></Button>
              <Button size="sm" variant="ghost" className="u-push" disabled={blocked} onClick={() => run(window.skillsFather.disconnectBackup)}>{t('解除绑定')}</Button>
            </div>
          </>
        ) : null}
      </div>

      {status?.working ? <p role="status" className="backup-note"><Spinner />{t(backupActions[status.working] || '处理中…')}</p> : notice && (
        <p role={noticeTone === 'error' ? 'alert' : 'status'} className={noticeTone === 'error' ? 'notice u-mt-8' : 'backup-note'} data-tone={noticeTone}>
          {localizeNotice(notice, language)}
        </p>
      )}
      {!blocked && !!pending.length && (
        <p className="backup-note" data-tone="warn">
          {t('{agents} 有待应用的预设，请到 Agent 页面处理。', {
            agents: new Intl.ListFormat(language).format(pending.map((id) => agents.find((entry) => entry.id === id)?.name || ({ codex: 'Codex', opencode: 'OpenCode' })[id] || id)),
          })}
        </p>
      )}
      {configured && library && !library.skills.length && status && !status.login && !status.device && !blocked && (
        <p className="backup-note">{t('空技能库绑定后自动恢复。')}</p>
      )}
    </div>
  );
}
