import type { SourceHint, SyncChoice, SyncEvent, SyncReview, SyncReviewDetails, FileDiff, VersionPreview, WorkspaceApi } from './features';
export type * from './features';
import type { LibrarySubscription, SharingApi, SharingSettings, PublicationStatus } from './sharing';
export type * from './sharing';

export type MarketSource = 'skillhub' | 'skills-sh';
export type MarketSort = 'default' | 'downloads' | 'installs' | 'stars' | 'updated_at' | 'score' | 'trending' | 'hot';
export type MarketCursor = { page?: number; skip?: number };
export type MarketOptions = { category: string; sort: MarketSort; cursor?: MarketCursor };
export type MarketPage = { skills: MarketSkill[]; next: MarketCursor | null };
export type MarketCategory = { id: string; name: string; nameEn: string };

export type Agent = { id: string; name: string; location: string | null; supportsPresets: boolean };

export type SkillPresentation = { publisher?: string; githubAuthor?: string; iconUrl?: string; sourceUrl?: string };

export type Skill = SkillPresentation & {
  name: string;
  description: string;
  path: string;
  inherited?: { owner: string; agentName: string; skill: string };
  canTrash?: boolean;
  canImport?: boolean;
  trashLink?: boolean;
  enabled?: boolean;
  manual?: boolean;
};

export type AppliedSkill = Skill & { id: string; presets: Tag[]; original?: boolean };

export type Catalog = {
  skills: Skill[];
  presetSkills: AppliedSkill[];
  source: 'agent' | 'files';
  problem?: 'query-failed' | 'agent-empty' | null;
  errors?: number;
};

export type MarketSkill = SkillPresentation & {
  name: string;
  description: string;
  descriptionZh?: string;
  publisher: string;
  popularity: number | null;
  installs?: number;
  stars?: number;
  updatedAt?: number;
  change?: number;
  install: InstallSource | null;
  unavailable?: 'publisher' | 'source';
};

export type InstallSource =
  | { provider: 'skillhub'; name: string; version: string; upstreamUrl?: string; iconUrl?: string }
  | { provider: 'skills-sh'; repo: string; skill: string }
  | { provider: 'well-known'; host: string; skill: string };

export type Tag = { id: string; name: string };
export type LibrarySkill = SkillPresentation & {
  id: string;
  key: string;
  updateSource: string | null;
  name: string;
  description: string;
  tags: [string];
  origin?: { version?: string; revision?: string; folder?: string; tree?: string; digest?: string; ref?: string; explicit?: boolean };
  sourceHint?: SourceHint;
  locked?: boolean;
  ignored?: string;
  localSource?: { file: string; allowFlat: boolean };
};
export type Library = {
  subscriptions?: LibrarySubscription[];
  sharing?: SharingSettings;
  tags: Tag[];
  skills: LibrarySkill[];
  presets: Record<string, Record<string, string[]>>;
  configuredAgents: Pick<Agent, 'id' | 'name'>[];
  deployed: Record<string, string[]>;
};
export type SkillUpdate = {
  id: string;
  status: 'available' | 'current' | 'unavailable' | 'locked' | 'ignored';
  current?: string;
  latest?: string;
  error?: string;
  presentation?: SkillPresentation;
};
export type SkillUpdatePreview =
  | { status: 'current'; latest?: string }
  | ({ status: 'available' } & VersionPreview);

export type SkillFile =
  | { kind: 'text'; text: string }
  | { kind: 'market-preview'; text: string }
  | { kind: 'image'; url: string }
  | { kind: 'large' | 'binary' };

export type SkillPreview = { token: string; entry: string; files: string[]; document: SkillFile };
export type ReleaseStatus = { current: string } & (
  | { status: 'unconfigured' | 'no-release' | 'current' }
  | { status: 'available'; version: string; url: string }
);
export type UpdateStatus = { current: string; issue?: 'download' | 'install' | 'manual' } & (
  | { status: 'no-release' | 'current' | 'checking' | 'failed' }
  | { status: 'available'; version: string; action: 'download' | 'release' }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'ready' | 'installing'; version: string }
);
export type BackupStatus = {
  publication?: PublicationStatus;
  configured: boolean;
  reauthorizationRequired: boolean;
  needsFirstSync: boolean;
  login: string | null;
  repository: string;
  lastSync: string | null;
  retryAt?: number | null;
  pendingAgents: string[];
  history: SyncEvent[];
  review: SyncReview | null;
  device: { code: string; expires: number } | null;
  working: 'authorizing' | 'connecting' | 'syncing' | 'disconnecting' | null;
  notice: { kind: 'success' | 'error'; text: string } | null;
};

export interface DesktopApi extends WorkspaceApi, SharingApi {
  detect(): Promise<Agent[]>;
  skills(id: string): Promise<Catalog>;
  readAgentSkill(id: string, file: string): Promise<SkillPreview>;
  revealAgentSkill(id: string, file: string): Promise<void>;
  trashAgentSkill(id: string, file: string, language: 'zh-CN' | 'en'): Promise<boolean>;
  onAgentChanged(handler: (id: string) => void): () => void;
  marketCategories(source: MarketSource): Promise<MarketCategory[]>;
  searchMarket(source: MarketSource, query: string, options: MarketOptions): Promise<MarketPage>;
  readMarketSkill(source: InstallSource): Promise<SkillPreview>;
  library(): Promise<Library>;
  readLibrarySkill(id: string): Promise<SkillPreview>;
  revealLibrarySkill(id: string): Promise<void>;
  trashLibrarySkill(id: string, language: 'zh-CN' | 'en'): Promise<Library | null>;
  readPreviewFile(token: string, file: string): Promise<SkillFile>;
  closeSkillPreview(token: string): Promise<void>;
  openPreviewLink(href: string): Promise<void>;
  checkSkillUpdates(mode?: 'background'): Promise<SkillUpdate[]>;
  previewSkillUpdate(id: string): Promise<SkillUpdatePreview>;
  readUpdateDiff(token: string, file: string): Promise<FileDiff>;
  discardSkillUpdate(token: string): Promise<void>;
  applySkillUpdate(id: string, token: string): Promise<Library>;
  install(source: InstallSource, tag: string): Promise<Library>;
  editTag(id: string | null, name: string): Promise<Library>;
  removeTag(id: string): Promise<Library>;
  onLibraryRestored(handler: () => void): () => void;
  updateStatus(): Promise<UpdateStatus>;
  onUpdateChanged(handler: (status: UpdateStatus) => void): () => void;
  checkUpdates(): Promise<void>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  openRelease(): Promise<void>;
  openFeedback(agent?: string): Promise<void>;
  backupStatus(): Promise<BackupStatus>;
  beginBackupLogin(): Promise<BackupStatus>;
  cancelBackupLogin(): Promise<BackupStatus>;
  disconnectBackup(): Promise<BackupStatus>;
  syncLibrary(): Promise<BackupStatus>;
  syncReview(token: string): Promise<SyncReviewDetails>;
  compareSync(token: string, path: string): Promise<FileDiff>;
  approveSync(token: string, choices: SyncChoice[], includeSensitive: boolean): Promise<BackupStatus>;
  exportSyncCopy(token: string, path: string, side: SyncChoice['side']): Promise<boolean>;
  openSyncCopies(id: string): Promise<void>;
  onSyncStatusChanged(handler: () => void): () => void;
  openLibraryFolder(): Promise<void>;
  openDeviceLogin(): Promise<void>;
  openBackupRepository(): Promise<void>;
}
