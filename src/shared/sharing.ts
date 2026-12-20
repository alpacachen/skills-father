import type { Impact } from './features';
import type { BackupStatus, Library, Tag } from './types';

export type LibrarySubscription = {
  owner: string;
  ownerId: number;
  repoId: number;
  revision: string;
  digest: string | null;
  groups: (Tag & { remoteId: string; members: string[] })[];
};
export type SharingSettings = { owner: string; privateId: number; publicId: number; tags: string[] };
export type SharedEntry = { name: string; source: string; folder?: string; ref?: string };
export type PublicPreset = Tag & { skills: SharedEntry[] };
export type PublicationStatus = { state: 'idle' | 'published' | 'review' | 'error'; url?: string; error?: string };
export type PublicationReview = {
  token: string;
  url: string;
  creating: boolean;
  presets: PublicPreset[];
  files: string[];
  tags: string[];
};
export type SubscriptionReview = {
  token: string;
  owner: string;
  existing: boolean;
  current: boolean;
  groupChanges: { previous?: string; current?: string; added: string[]; removed: string[] }[];
  remove: boolean;
  presets: PublicPreset[];
  added: string[];
  removed: string[];
  /** Departures that also lose their final library reference. */
  uninstall: string[];
  modified: string[];
  impact: Impact;
};
export type SubscriptionCheck = { owner: string; status: 'changed' | 'current' | 'unavailable' };

export interface SharingApi {
  previewPublication(tags: string[]): Promise<PublicationReview>;
  publish(token: string): Promise<BackupStatus>;
  previewSubscription(input: string, remove?: boolean): Promise<SubscriptionReview>;
  confirmSubscription(token: string): Promise<Library>;
  checkSubscriptions(): Promise<SubscriptionCheck[]>;
}
