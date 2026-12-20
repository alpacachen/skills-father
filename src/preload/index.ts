import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { channels, notifications, type Requests } from '../shared/ipc';
import type { DesktopApi, UpdateStatus } from '../shared/types';

function invoke<K extends keyof Requests>(method: K, ...args: Parameters<Requests[K]>): ReturnType<Requests[K]> {
  return ipcRenderer.invoke(channels[method], ...args) as ReturnType<Requests[K]>;
}

const api: DesktopApi = {
  previewPublication: (...args) => invoke('previewPublication', ...args),
  publish: (...args) => invoke('publish', ...args),
  previewSubscription: (...args) => invoke('previewSubscription', ...args),
  confirmSubscription: (...args) => invoke('confirmSubscription', ...args),
  checkSubscriptions: () => invoke('checkSubscriptions'),
  usage: (...args) => invoke('usage', ...args),
  previewChange: (...args) => invoke('previewChange', ...args),
  commitChange: (...args) => invoke('commitChange', ...args),
  organize: (...args) => invoke('organize', ...args),
  inspectRepository: (...args) => invoke('inspectRepository', ...args),
  inspectFile: (...args) => invoke('inspectFile', ...args),
  previewImport: (...args) => invoke('previewImport', ...args),
  applyImport: (...args) => invoke('applyImport', ...args),
  closeImport: (...args) => invoke('closeImport', ...args),
  readImport: (...args) => invoke('readImport', ...args),
  compareImports: (...args) => invoke('compareImports', ...args),
  cleanBroken: (...args) => invoke('cleanBroken', ...args),
  sourceHints: (...args) => invoke('sourceHints', ...args),
  previewSource: (...args) => invoke('previewSource', ...args),
  attachSource: (...args) => invoke('attachSource', ...args),
  versions: (...args) => invoke('versions', ...args),
  previewRestore: (...args) => invoke('previewRestore', ...args),
  versionChanges: (...args) => invoke('versionChanges', ...args),
  applyUpdates: (...args) => invoke('applyUpdates', ...args),
  setUpdatePolicy: (...args) => invoke('setUpdatePolicy', ...args),
  repositoryFolders: (...args) => invoke('repositoryFolders', ...args),
  syncReview: (...args) => invoke('syncReview', ...args),
  compareSync: (...args) => invoke('compareSync', ...args),
  approveSync: (...args) => invoke('approveSync', ...args),
  exportSyncCopy: (...args) => invoke('exportSyncCopy', ...args),
  openSyncCopies: (...args) => invoke('openSyncCopies', ...args),
  detect: () => invoke('detect'),
  skills: (id) => invoke('skills', id),
  readAgentSkill: (id, file) => invoke('readAgentSkill', id, file),
  revealAgentSkill: (id, file) => invoke('revealAgentSkill', id, file),
  trashAgentSkill: (id, file, language) => invoke('trashAgentSkill', id, file, language),
  onAgentChanged: (handler) => {
    const listener = (_: IpcRendererEvent, id: string) => handler(id);
    ipcRenderer.on(notifications.agentChanged, listener);
    return () => ipcRenderer.removeListener(notifications.agentChanged, listener);
  },
  marketCategories: (source) => invoke('marketCategories', source),
  searchMarket: (source, query, options) => invoke('searchMarket', source, query, options),
  readMarketSkill: (source) => invoke('readMarketSkill', source),
  library: () => invoke('library'),
  readLibrarySkill: (id) => invoke('readLibrarySkill', id),
  revealLibrarySkill: (id) => invoke('revealLibrarySkill', id),
  trashLibrarySkill: (id, language) => invoke('trashLibrarySkill', id, language),
  readPreviewFile: (token, file) => invoke('readPreviewFile', token, file),
  closeSkillPreview: (token) => invoke('closeSkillPreview', token),
  openPreviewLink: (href) => invoke('openPreviewLink', href),
  checkSkillUpdates: (mode) => invoke('checkSkillUpdates', mode),
  previewSkillUpdate: (id) => invoke('previewSkillUpdate', id),
  readUpdateDiff: (token, file) => invoke('readUpdateDiff', token, file),
  discardSkillUpdate: (token) => invoke('discardSkillUpdate', token),
  applySkillUpdate: (id, token) => invoke('applySkillUpdate', id, token),
  install: (source, tag) => invoke('install', source, tag),
  editTag: (id, name) => invoke('editTag', id, name),
  removeTag: (id) => invoke('removeTag', id),
  onLibraryRestored: (handler) => {
    const listener = () => handler();
    ipcRenderer.on(notifications.libraryRestored, listener);
    return () => ipcRenderer.removeListener(notifications.libraryRestored, listener);
  },
  updateStatus: () => invoke('updateStatus'),
  onUpdateChanged: (handler) => {
    const listener = (_: IpcRendererEvent, status: UpdateStatus) => handler(status);
    ipcRenderer.on(notifications.updateChanged, listener);
    return () => ipcRenderer.removeListener(notifications.updateChanged, listener);
  },
  checkUpdates: () => invoke('checkUpdates'),
  downloadUpdate: () => invoke('downloadUpdate'),
  installUpdate: () => invoke('installUpdate'),
  openRelease: () => invoke('openRelease'),
  openFeedback: (agent) => invoke('openFeedback', agent),
  onSyncStatusChanged(handler) {
    const listener = () => handler();
    ipcRenderer.on(notifications.syncStatusChanged, listener);
    return () => ipcRenderer.removeListener(notifications.syncStatusChanged, listener);
  },
  dropImport: (file) => invoke('dropImport', webUtils.getPathForFile(file)),
  backupStatus: () => invoke('backupStatus'),
  beginBackupLogin: () => invoke('beginBackupLogin'),
  cancelBackupLogin: () => invoke('cancelBackupLogin'),
  disconnectBackup: () => invoke('disconnectBackup'),
  syncLibrary: () => invoke('syncLibrary'),
  openLibraryFolder: () => invoke('openLibraryFolder'),
  openDeviceLogin: () => invoke('openDeviceLogin'),
  openBackupRepository: () => invoke('openBackupRepository'),
};

contextBridge.exposeInMainWorld('skillsFather', api);
