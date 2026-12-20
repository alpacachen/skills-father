import type { LibrarySkill, SkillUpdate } from '../shared/types';

export type LibraryUpdates = ReturnType<typeof libraryUpdates>;

// Restoring a version or changing an upstream can leave the installation ID intact.
export function trackingKey({ id, key, updateSource, origin, locked, ignored }: LibrarySkill) {
  return JSON.stringify([id, key, updateSource, origin, locked, ignored]);
}

// Reconcile results with the current library before counting, filtering or
// selecting updates. A sync or a lock can land while a check is in flight.
export function libraryUpdates(skills: LibrarySkill[], results: SkillUpdate[]) {
  const tracked = skills.filter((skill) => skill.updateSource);
  const latest = new Map(results.map((row) => [row.id, row]));
  const byId = new Map<string, SkillUpdate>();
  const available: LibrarySkill[] = [];
  let failed = 0;
  let pending = 0;
  for (const skill of tracked) {
    const row = latest.get(skill.id);
    if (skill.locked) continue;
    if (!row || row.status === 'locked') {
      pending++;
      continue;
    }
    byId.set(skill.id, row);
    if (row.status === 'available') available.push(skill);
    if (row.status === 'unavailable') failed++;
  }
  return { tracked, available, byId, failed, pending };
}
