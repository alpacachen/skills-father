import type { SkillPresentation } from '../shared/types';

// Keep personal notes separate from skill metadata, which can travel via GitHub or the CLI.
const preference = 'skill-notes-v1';
type Notes = ReadonlyMap<string, string>;

export function readNotes(storage: Pick<Storage, 'getItem'>): Notes {
  const entries = JSON.parse(storage.getItem(preference) ?? '[]');
  const notes = new Map<string, string>();
  if (Array.isArray(entries)) {
    for (const pair of entries) {
      if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string' && pair[1].trim()) {
        notes.set(pair[0], pair[1]);
      }
    }
  }
  return notes;
}

export function saveNotes(storage: Pick<Storage, 'setItem' | 'removeItem'>, notes: Notes) {
  if (notes.size) storage.setItem(preference, JSON.stringify([...notes]));
  else storage.removeItem(preference);
}

export function updateNote(notes: Notes, id: string, draft: string): Notes {
  const next = new Map(notes);
  const text = draft.trim();
  if (text) next.set(id, text);
  else next.delete(id);
  return next;
}

export function matchesSkill(skill: SkillPresentation & { name: string; description?: string }, query: string, note?: string) {
  if (!query.trim()) return true;
  const text = [skill.name, skill.description, skill.publisher, skill.githubAuthor, note].join(' ').toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every((term) => text.includes(term));
}
