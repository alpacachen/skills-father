import { ArrowUpRight, Monitor, Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import appIcon from '../../build/icon.png';
import { UpdateAction, UpdateDescription } from './AppUpdate';
import { languageNames, useLanguage } from './i18n';
import { useTheme } from './theme';
import { Button, Dialog, DialogBody, DialogHeader, RadioGroup, RadioTile } from './ui';
import type { MarketSource, UpdateStatus } from '../shared/types';

export const providers: Record<MarketSource, string> = { skillhub: 'SkillHub', 'skills-sh': 'skills.sh' };

export function Settings({ open, onOpenChange, source, update, onSourceChange, agent }: {
  open: boolean; onOpenChange(value: boolean): void; source: MarketSource;
  update: UpdateStatus | null;
  agent?: string;
  onSourceChange(source: MarketSource): void;
}) {
  const { t, language, setLanguage } = useLanguage();
  const { theme, setTheme } = useTheme();
  const [feedbackFailed, setFeedbackFailed] = useState(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="lg" className="preferences">
      <DialogHeader title={t('Settings')} />
      <DialogBody>
        <div className="settings-stack">
          <section className="setting-section">
            <RadioGroup legend={t('Theme')} columns={3}>
              {([
                ['light', 'Light', Sun],
                ['dark', 'Dark', Moon],
                ['system', 'System', Monitor],
              ] as const).map(([value, label, Icon]) => (
                <label className="radio-tile" key={value}>
                  <input type="radio" name="theme" checked={theme === value} onChange={() => setTheme(value)} />
                  <Icon size={14} aria-hidden="true" />
                  {t(label)}
                </label>
              ))}
            </RadioGroup>
            <RadioGroup legend={t('Language')} columns={2}>
              {(['zh-CN', 'en'] as const).map((value) => (
                <RadioTile key={value} name="language" checked={language === value} onChange={() => setLanguage(value)}>
                  <span lang={value}>{languageNames[value]}</span>
                </RadioTile>
              ))}
            </RadioGroup>
            <RadioGroup legend={t('Marketplace source')} columns={2}>
              {(Object.keys(providers) as MarketSource[]).map((value) => (
                <RadioTile key={value} name="market-source" checked={source === value} onChange={() => onSourceChange(value)}>
                  {providers[value]}
                </RadioTile>
              ))}
            </RadioGroup>
          </section>

          <section className="setting-section">
            <div className="setting-row app-version">
              <img src={appIcon} alt="" width={42} height={42} draggable={false} />
              <div className="setting-row__text">
                <h3 className="setting-title">{t('App updates')}{update?.current && <span className="mono-tag">v{update.current}</span>}</h3>
                {update && <p className="setting-help" role="status"><UpdateDescription update={update} /></p>}
              </div>
              <UpdateAction update={update} />
            </div>
            <div className="setting-row feedback">
              <span className="setting-help" role="status">
                {t(feedbackFailed ? 'Couldn’t open GitHub. Try again.' : 'Review your report on GitHub before submitting.')}
              </span>
              <Button size="sm" onClick={async () => {
                setFeedbackFailed(false);
                try { await window.skillsFather.openFeedback(agent); }
                catch { setFeedbackFailed(true); }
              }}>{t('Report an issue')}<ArrowUpRight size={14} aria-hidden="true" /></Button>
            </div>
          </section>
        </div>
      </DialogBody>
    </Dialog>
  );
}
