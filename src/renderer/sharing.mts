import type { BackupStatus, Library, PublicationReview, SubscriptionCheck, SubscriptionReview, Tag } from '../shared/types';

export function sharingAccess(status: BackupStatus | null) {
  if (!status?.login || status.reauthorizationRequired) return 'connect';
  return status.needsFirstSync || status.review ? 'sync' : 'ready';
}

export function publicationScope(draft: PublicationReview) {
  const skills = draft.presets.flatMap((preset) => preset.skills);
  const bundles = skills.filter((skill) => skill.source === 'bundled').length;
  return { references: skills.length - bundles, bundles, files: draft.files.length, stopping: !draft.presets.length };
}

export function pendingSubscriptions(state: Library | null, checks: SubscriptionCheck[]) {
  const pending = new Set(checks.filter(({ status }) => status === 'changed').map(({ owner }) => owner));
  return state?.subscriptions?.filter(({ owner }) => pending.has(owner)).length ?? 0;
}

export function subscriptionRemovals({ removed, uninstall, modified }: SubscriptionReview) {
  const retiring = new Set(uninstall);
  return { uninstall, retained: removed.filter((name) => !retiring.has(name)), modified };
}

// External groups are filters and deployable presets, never writable choices.
export function deployableTags(state: Library): Tag[] {
  return [...state.tags, ...(state.subscriptions ?? []).flatMap(({ owner, groups }) => groups.map(({ id, name }) =>
    ({ id, name: '@' + owner + ' / ' + name })))];
}

export function presetMembers(state: Library, id: string) {
  const group = state.subscriptions?.flatMap((sub) => sub.groups).find((group) => group.id === id);
  return group?.members ?? state.skills.filter((skill) => skill.tags[0] === id).map((skill) => skill.id);
}

export function subscribed(state: Library, id: string) {
  return !!state.subscriptions?.some((sub) => sub.groups.some((group) => group.members.includes(id)));
}
