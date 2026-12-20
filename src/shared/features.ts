import type { Library, SkillPreview } from './types';

export type DeploymentChange =
  | { kind: 'move'; ids: string[]; tag: string }
  | { kind: 'preset'; agent: string; tag: string; enabled: boolean };

export type Placement = {
  id: string;
  agent: string;
  agentName: string;
  via?: string;
  ownerName?: string;
  skill: string;
  path: string;
  action: 'add' | 'remove' | 'keep' | 'blocked' | 'pending' | 'unavailable' | 'missing' | 'previous' | 'unmanaged' | 'linked' | 'original';
  reason?: string;
  discovery?: 'unknown' | 'disabled' | 'found';
  presets?: string[];
};
export type Impact = {
  stamp: string;
  blocked: boolean;
  changes: Placement[];
  sources?: { agent?: string; readers: string[]; path: string; skill: string; active: boolean; replace: boolean; link: boolean }[];
};

export type SourceHint = { repo: string; folder?: string; ref?: string };
export type ImportEntry = {
  id: string;
  name: string;
  description: string;
  folder?: string;
  key?: string;
  placements?: { file: string; readers: string[]; owner?: string; replace: boolean; link: boolean }[];
  variants?: number;
  copies?: number;
  hint?: SourceHint;
  inLibrary?: 'same' | 'different';
  libraryId?: string;
};
export type ImportIssue = { id: string; kind: 'broken' | 'invalid' | 'unreadable' | 'missing'; file: string; readers: string[]; canClean: boolean; reason?: string };
export type ImportSession = {
  token: string;
  kind: 'github' | 'organize' | 'file';
  repository?: SourceHint;
  entries: ImportEntry[];
  issues: ImportIssue[];
};
export type ImportSelection = { token: string; ids: string[]; tag: string; enable: boolean };

export type DiffLine = {
  kind: 'add' | 'remove' | 'context' | 'gap';
  before?: number | null;
  after?: number | null;
  text?: string;
  noNewline?: boolean;
};
export type FileDiff = { kind: 'binary' | 'large' | 'mode' | 'sensitive' | 'text'; lines?: DiffLine[]; truncated?: boolean };
export type FileChange = { path: string; status: 'added' | 'changed' | 'removed' };
export type Comparison = {
  changes: FileChange[];
  diffs: (FileDiff & FileChange)[];
  previewTooLarge?: boolean;
  modified?: boolean;
};
export type VersionPreview = Comparison & { token: string; current?: string; latest?: string; localChanges: boolean };
export type VersionItem = { token: string; savedAt: string; version?: string; reason: 'update' | 'restore' | 'sync' };
export type UpdatePreference = 'ignore' | 'unignore' | 'lock' | 'unlock';

export type SyncReview = { token: string; first: boolean; migration?: boolean; total: number; flagged: number; conflicts: number; stale: boolean };
export type SyncFile = { path: string; action: 'add' | 'change' | 'remove' | 'history'; commit?: string; choice?: string; sensitive: boolean };
type SyncInventory = { references: string[]; fullSkills: string[] };
export type SyncReviewDetails = SyncInventory & {
  files: SyncFile[];
  grouped: string[];
  remoteInventory?: SyncInventory;
  conflicts: (SyncFile & { local: boolean; remote: boolean })[];
};
export type SyncChoice = { path: string; side: 'local' | 'remote' };
export type SyncEvent = {
  time: string;
  kind: 'success' | 'error' | 'review';
  error?: string;
  count?: number;
  references?: number;
  commit?: string;
  copies?: string;
  conflicts?: number;
  flagged?: number;
};

export interface WorkspaceApi {
  usage(id?: string): Promise<Placement[]>;
  previewChange(change: DeploymentChange): Promise<Impact>;
  commitChange(change: DeploymentChange, stamp: string): Promise<Library>;
  organize(): Promise<ImportSession>;
  inspectRepository(input: string): Promise<ImportSession>;
  inspectFile(kind: 'zip' | 'folder' | 'official'): Promise<ImportSession | null>;
  dropImport(file: File): Promise<ImportSession>;
  previewImport(selection: ImportSelection): Promise<Impact>;
  applyImport(selection: ImportSelection, stamp: string): Promise<Library>;
  closeImport(token: string): Promise<void>;
  readImport(token: string, id: string): Promise<SkillPreview>;
  compareImports(token: string, id: string, other?: string): Promise<Comparison>;
  cleanBroken(token: string, id: string, language: 'en' | 'zh-CN'): Promise<boolean>;
  sourceHints(id: string): Promise<SourceHint[]>;
  previewSource(id: string, token: string, entry: string): Promise<VersionPreview>;
  attachSource(id: string, token: string): Promise<Library>;
  versions(id: string): Promise<VersionItem[]>;
  previewRestore(id: string, token: string): Promise<VersionPreview>;
  versionChanges(id: string, token: string): Promise<Comparison>;
  applyUpdates(items: { id: string; token: string }[]): Promise<Library>;
  setUpdatePolicy(id: string, action: UpdatePreference): Promise<Library>;
  repositoryFolders(input: string): Promise<{ repo: string; folders: string[] }>;
}
