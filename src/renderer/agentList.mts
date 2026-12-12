import type { Agent, BackupStatus, Library } from '../shared/types';

// Until the first successful scan we don't know which agents are missing.
export function agentList(detected: Agent[] | null, library: Library | null): Agent[] {
  if (!detected) return [];
  const installed = new Set(detected.map(({ id }) => id));
  const configured = library?.configuredAgents ?? [];
  return [...detected, ...configured.filter(({ id }) => !installed.has(id))
    .map((agent) => ({ ...agent, location: null, supportsPresets: true }))];
}

// Older versions also persisted undetected agents as pending. Re-evaluate
// against this machine and the current selections, including after a retry.
export function pendingAgents(status: BackupStatus | null, agents: Agent[], library: Library | null) {
  if (!status || !library) return [];
  return agents.filter(({ id, location }) => location !== null && status.pendingAgents.includes(id)
    && Object.values(library.presets[id] || {}).some((members) =>
      members.some((skill) => !library.deployed[id]?.includes(skill))));
}

export function needsSyncAttention(status: BackupStatus | null, agents: Agent[], library: Library | null) {
  return !!(status && (status.review || status.reauthorizationRequired || status.notice?.kind === 'error'
    || status.history[0]?.kind === 'error' || status.history[0]?.kind === 'review'
    || pendingAgents(status, agents, library).length));
}
