import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { channels, notifications, type Requests } from '../shared/ipc';
import type { DesktopApi, UpdateStatus } from '../shared/types';

function invoke<K extends keyof Requests>(method: K, ...args: Parameters<Requests[K]>): ReturnType<Requests[K]> {
  return ipcRenderer.invoke(channels[method], ...args) as ReturnType<Requests[K]>;
}

const api: DesktopApi = {
  detect: () => invoke('detect'),
  skills: (id) => invoke('skills', id),
  readAgentSkill: (id, file) => invoke('readAgentSkill', id, file),
  revealAgentSkill: (id, file) => invoke('revealAgentSkill', id, file),
  trashAgentSkill: (id, file, language) => invoke('trashAgentSkill', id, file, language),
  importAgentSkill: (id, file, tag) => invoke('importAgentSkill', id, file, tag),
  onAgentChanged: (handler) => {
    const listener = (_: IpcRendererEvent, id: string) => handler(id);
    ipcRenderer.on(notifications.agentChanged, listener);
    return () => ipcRenderer.removeListener(notifications.agentChanged, listener);
  },
  marketCategories: (source) => invoke('marketCategories', source),
  searchMarket: (source, query, options) => invoke('searchMarket', source, query, options),
  githubAvatar: (author) => invoke('githubAvatar', author),
  readMarketSkill: (source) => invoke('readMarketSkill', source),
  library: () => invoke('library'),
  readLibrarySkill: (id) => invoke('readLibrarySkill', id),
  revealLibrarySkill: (id) => invoke('revealLibrarySkill', id),
  trashLibrarySkill: (id, language) => invoke('trashLibrarySkill', id, language),
  readPreviewFile: (token, file) => invoke('readPreviewFile', token, file),
  closeSkillPreview: (token) => invoke('closeSkillPreview', token),
  openPreviewLink: (href) => invoke('openPreviewLink', href),
  checkSkillUpdates: () => invoke('checkSkillUpdates'),
  previewSkillUpdate: (id) => invoke('previewSkillUpdate', id),
  discardSkillUpdate: (token) => invoke('discardSkillUpdate', token),
  applySkillUpdate: (id, token) => invoke('applySkillUpdate', id, token),
  install: (source, tag) => invoke('install', source, tag),
  editTag: (id, name) => invoke('editTag', id, name),
  removeTag: (id) => invoke('removeTag', id),
  editSkillTag: (id, tag) => invoke('editSkillTag', id, tag),
  applyPreset: (agent, tag, enabled) => invoke('applyPreset', agent, tag, enabled),
  onLibraryRestored: (handler) => {
    const listener = () => handler();
    ipcRenderer.on(notifications.libraryRestored, listener);
    return () => ipcRenderer.removeListener(notifications.libraryRestored, listener);
  },
  integrations: () => invoke('integrations'),
  saveIntegrations: (config) => invoke('saveIntegrations', config),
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
  backupStatus: () => invoke('backupStatus'),
  beginBackupLogin: () => invoke('beginBackupLogin'),
  cancelBackupLogin: () => invoke('cancelBackupLogin'),
  disconnectBackup: () => invoke('disconnectBackup'),
  runBackup: () => invoke('runBackup'),
  restoreBackup: () => invoke('restoreBackup'),
  openDeviceLogin: () => invoke('openDeviceLogin'),
  openBackupRepository: () => invoke('openBackupRepository'),
};

contextBridge.exposeInMainWorld('skillsFather', api);
