export type MarketSource = 'skillhub' | 'skills-sh';
export type MarketSort = 'default' | 'downloads' | 'installs' | 'stars' | 'updated_at' | 'score' | 'trending' | 'hot';
export type MarketOptions = { category: string; sort: MarketSort };
export type MarketCategory = { id: string; name: string; nameEn: string };

export type Agent = { id: string; name: string; location: string; supportsPresets: boolean };

export type SkillPresentation = { publisher?: string; githubAuthor?: string; iconUrl?: string; sourceUrl?: string };

export type Skill = SkillPresentation & {
  name: string;
  description: string;
  path: string;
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
};

export type InstallSource =
  | { provider: 'skillhub'; name: string; version: string; upstreamUrl?: string; iconUrl?: string }
  | { provider: 'skills-sh'; repo: string; skill: string };

export type Tag = { id: string; name: string };
export type LibrarySkill = SkillPresentation & {
  id: string;
  key: string;
  name: string;
  description: string;
  tags: [string];
  localSource?: { file: string; allowFlat: boolean };
};
export type Library = {
  tags: Tag[];
  skills: LibrarySkill[];
  presets: Record<string, Record<string, string[]>>;
  deployed: Record<string, string[]>;
};
export type SkillUpdate = {
  id: string;
  status: 'available' | 'current' | 'unavailable';
  current?: string;
  latest?: string;
  error?: string;
  presentation?: SkillPresentation;
};
export type SkillUpdatePreview =
  | { status: 'current'; latest?: string }
  | {
    status: 'available';
    token: string;
    current?: string;
    latest?: string;
    localChanges: boolean;
    changes: { path: string; status: 'added' | 'changed' | 'removed' }[];
  };

export type SkillFile =
  | { kind: 'text'; text: string }
  | { kind: 'image'; url: string }
  | { kind: 'large' | 'binary' };

export type SkillPreview = { token: string; entry: string; files: string[]; document: SkillFile };
export type IntegrationConfig = { releaseRepository: string; githubClientId: string };
export type ReleaseStatus = { current: string } & (
  | { status: 'unconfigured' | 'no-release' | 'current' }
  | { status: 'available'; version: string; url: string }
);
export type UpdateStatus = { current: string; officialRepository: string; issue?: 'download' | 'install' } & (
  | { status: 'unconfigured' | 'no-release' | 'current' | 'checking' | 'failed' }
  | { status: 'available'; version: string; action: 'download' | 'release' }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'ready' | 'installing'; version: string }
);
export type BackupStatus = {
  login: string | null;
  repository: string;
  lastBackup: string | null;
  lastSync: string | null;
  pendingAgents: string[];
  device: { code: string; expires: number } | null;
  working: 'authorizing' | 'connecting' | 'backing-up' | 'restoring' | 'disconnecting' | null;
  notice: { kind: 'success' | 'error'; text: string } | null;
};

export interface DesktopApi {
  detect(): Promise<Agent[]>;
  skills(id: string): Promise<Catalog>;
  readAgentSkill(id: string, file: string): Promise<SkillPreview>;
  revealAgentSkill(id: string, file: string): Promise<void>;
  trashAgentSkill(id: string, file: string, language: 'zh-CN' | 'en'): Promise<boolean>;
  importAgentSkill(id: string, file: string, tag: string): Promise<Library>;
  onAgentChanged(handler: (id: string) => void): () => void;
  marketCategories(source: MarketSource): Promise<MarketCategory[]>;
  searchMarket(source: MarketSource, query: string, options: MarketOptions): Promise<MarketSkill[]>;
  githubAvatar(author: string): Promise<string | undefined>;
  readMarketSkill(source: InstallSource): Promise<SkillPreview>;
  library(): Promise<Library>;
  readLibrarySkill(id: string): Promise<SkillPreview>;
  revealLibrarySkill(id: string): Promise<void>;
  trashLibrarySkill(id: string, language: 'zh-CN' | 'en'): Promise<Library | null>;
  readPreviewFile(token: string, file: string): Promise<SkillFile>;
  closeSkillPreview(token: string): Promise<void>;
  openPreviewLink(href: string): Promise<void>;
  checkSkillUpdates(): Promise<SkillUpdate[]>;
  previewSkillUpdate(id: string): Promise<SkillUpdatePreview>;
  discardSkillUpdate(token: string): Promise<void>;
  applySkillUpdate(id: string, token: string): Promise<Library>;
  install(source: InstallSource, tag: string): Promise<Library>;
  editTag(id: string | null, name: string): Promise<Library>;
  removeTag(id: string): Promise<Library>;
  editSkillTag(id: string, tag: string): Promise<Library>;
  applyPreset(agent: string, tag: string, enabled: boolean): Promise<Library>;
  onLibraryRestored(handler: () => void): () => void;
  integrations(): Promise<IntegrationConfig>;
  saveIntegrations(config: IntegrationConfig): Promise<IntegrationConfig>;
  updateStatus(): Promise<UpdateStatus>;
  onUpdateChanged(handler: (status: UpdateStatus) => void): () => void;
  checkUpdates(): Promise<void>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  openRelease(): Promise<void>;
  backupStatus(): Promise<BackupStatus>;
  beginBackupLogin(): Promise<BackupStatus>;
  cancelBackupLogin(): Promise<BackupStatus>;
  disconnectBackup(): Promise<BackupStatus>;
  runBackup(): Promise<BackupStatus>;
  restoreBackup(): Promise<BackupStatus>;
  openDeviceLogin(): Promise<void>;
  openBackupRepository(): Promise<void>;
}
