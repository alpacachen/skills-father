import { ArrowUpRight, CircleAlert, Network } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark } from './AgentMark';
import { useLanguage } from './i18n';
import { localizeNotice } from './notices';
import { Reading, useReview } from './review';
import { Button, Dialog, DialogBody, DialogHeader } from './ui';
import type { Agent, Impact, Library, LibrarySkill, Placement } from '../shared/types';

const actions = {
  add: 'Add link', remove: 'Remove link', keep: 'Keep link', blocked: 'Blocked', linked: 'Linked',
  pending: 'Pending', unavailable: 'Not detected on this device', missing: 'Link missing or changed', previous: 'Previous folder',
  unmanaged: 'Keep external file', original: 'Local copy',
} as const;

export function useUsage(state: Library, agents: Agent[]) {
  const [rows, setRows] = useState<Placement[]>([]);
  useEffect(() => {
    let current = 0;
    let timer = 0;
    const read = () => {
      const request = ++current;
      void window.skillsFather.usage().then((value) => {
        if (current === request) setRows(value);
      }, () => { if (current === request) setRows([]); });
    };
    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 300);
    };
    read();
    const off = window.skillsFather.onAgentChanged(refresh);
    window.addEventListener('focus', refresh);
    return () => {
      current++;
      off();
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [state, agents]);
  const bySkill = new Map<string, Placement[]>();
  for (const row of rows) {
    if (!bySkill.has(row.id)) bySkill.set(row.id, []);
    bySkill.get(row.id)!.push(row);
  }
  return bySkill;
}

export function UsageButton({ skill, rows, open }: { skill: LibrarySkill; rows: Placement[]; open(): void }) {
  const { t } = useLanguage();
  const agents = [...new Map(rows.filter((row) => row.action === 'linked' || row.action === 'original')
    .map((row) => [row.agent, row])).values()];
  const label = t('Where {name} is used', { name: skill.name });
  return (
    <button className="agent-stack" type="button" aria-label={label} onClick={open}
      title={[label, ...agents.map((row) => row.agentName)].join('\n')}>
      {agents.slice(0, 3).map((row) => <AgentMark key={row.agent} id={row.agent} />)}
      {agents.length > 3 && <span>+{agents.length - 3}</span>}
      {rows.some((row) => ['missing', 'pending', 'previous'].includes(row.action)) ? <CircleAlert size={14} /> :
        !agents.length && <Network size={14} />}
    </button>
  );
}

function Placements({ rows, agents, onAgent }: { rows: Placement[]; agents?: Agent[]; onAgent?(agent: string): void }) {
  const { t, language } = useLanguage();
  const multiple = new Set(rows.map(({ id }) => id)).size > 1;
  return (
    <ul className="review-list">
      {rows.map((row, index) => (
        <li className="review-row placement" key={index}>
          <AgentMark id={row.agent} />
          <div className="review-main">
            <div className="review-line">
              <strong>{row.agentName}</strong>
              {multiple && <span>{row.skill}</span>}
              {row.via && <span>{t('May read through {name}', { name: row.ownerName || row.via })}</span>}
            </div>
            {!!row.path && <p className="review-path" title={row.path}>{row.path}</p>}
            {row.reason && <p className="review-danger">{localizeNotice(row.reason, language)}</p>}
          </div>
          <div className="placement-state" data-action={row.action}>
            <span>{t(actions[row.action])}</span>
            {row.discovery && <small data-discovery={row.discovery}>
              {t(row.discovery === 'found' ? 'Discovered by agent' : row.discovery === 'disabled' ? 'Disabled by agent' : 'Discovery unconfirmed')}
            </small>}
          </div>
          {onAgent && agents?.some(({ id }) => id === row.agent) && (
            <Button variant="ghost" size="sm" iconOnly aria-label={t('Open {name}', { name: row.agentName })} onClick={() => onAgent(row.agent)}>
              <ArrowUpRight size={14} />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function ImpactList({ impact }: { impact: Impact }) {
  const { t } = useLanguage();
  return (
    <div className="review-section">
      <h3 className="field-label">{t('Affected agents')}</h3>
      {impact.changes.length ? <Placements rows={impact.changes} /> :
        <p className="review-caption">{t('No agent links will change.')}</p>}
    </div>
  );
}

export function UsageDialog({ skill, agents, rows, close, onAgent }: {
  skill: LibrarySkill; agents: Agent[]; rows: Placement[]; close(): void; onAgent(agent: string): void;
}) {
  const { t } = useLanguage();
  const key = JSON.stringify([skill.id, agents.map(({ id }) => id), rows]);
  const usage = useReview(key, () => window.skillsFather.usage(skill.id));
  const placements = usage.value ?? rows;
  return (
    <Dialog open onOpenChange={close} size="lg">
      <DialogHeader title={t('Where {name} is used', { name: skill.name })} />
      <DialogBody className="review-body">
        {!!placements.length && <Placements rows={placements} agents={agents} onAgent={onAgent} />}
        {usage.value?.length === 0 && <p className="review-caption">{t('No agent is using this preset.')}</p>}
        <Reading {...usage} />
      </DialogBody>
    </Dialog>
  );
}
