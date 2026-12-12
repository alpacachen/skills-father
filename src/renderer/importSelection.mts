import type { ImportEntry, ImportSession, Library } from '../shared/types';

export const batchLimit = 250;

// The catalog may point at the folder or at its manifest. Never substitute
// another agent's same-named copy if the requested installation failed to scan.
export function focusImport(session: ImportSession, file: string, windows: boolean) {
  function location(path: string) {
    const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '').replace(/\/SKILL\.md$/i, '');
    return windows ? normalized.toLowerCase() : normalized;
  }
  const target = location(file);
  const initial = session.entries.find((item) => item.placements?.some(({ file }) => location(file) === target));
  const entries = initial ? session.entries.filter((item) => item.name === initial.name) : [];
  const issues = session.issues.filter((issue) => location(issue.file) === target);
  return { initial, entries, issues };
}

export function importOptions(entries: ImportEntry[], state: Library) {
  const installed = new Set(state.skills.map(({ key }) => key));
  const names = new Set(state.skills.map(({ name }) => name));
  const variants = new Map<string, ImportEntry[]>();
  for (const entry of entries) {
    const group = variants.get(entry.name);
    if (group) group.push(entry);
    else variants.set(entry.name, [entry]);
  }

  function canSelect(entry: ImportEntry) {
    if (entry.inLibrary === 'same' && entry.placements?.some(({ replace }) => replace)) return true;
    return !names.has(entry.name) && (!entry.key || !installed.has(entry.key));
  }

  return { variants, canSelect };
}

// Preserve explicit choices, even when the list is filtered. Ambiguous groups
// always require a manual choice. Never let the shortcut create an invalid batch.
export function bulkSelection(current: string[], unique: string[]) {
  const included = new Set(current);
  const remaining = unique.filter((id) => !included.has(id));
  const all = unique.length > 0 && remaining.length === 0;
  const room = Math.max(0, batchLimit - included.size);
  const remove = new Set(unique);
  return {
    all,
    limited: remaining.length > room,
    ids: all ? current.filter((id) => !remove.has(id)) : [...current, ...remaining.slice(0, room)],
  };
}
