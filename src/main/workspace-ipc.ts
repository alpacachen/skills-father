import { app, BrowserWindow, dialog, shell, type IpcMainInvokeEvent, type WebContents } from 'electron';
import path from 'node:path';
import { repositoryFolders } from './services/market.cjs';
import type { createLibrary } from './services/library.cjs';
import type { createGitHubBackup } from './services/github-backup.cjs';
import type { Requests } from '../shared/ipc';
import type { DeploymentChange } from '../shared/types';
import dialogCopy from './locales/native-dialogs.json';

export type Register = <K extends keyof Requests>(
  method: K,
  handler: (event: IpcMainInvokeEvent, ...args: Parameters<Requests[K]>) => Awaited<ReturnType<Requests[K]>> | ReturnType<Requests[K]>,
) => void;

export function workspaceHandlers(handle: Register, deps: {
  library: ReturnType<typeof createLibrary>;
  backup: ReturnType<typeof createGitHubBackup>;
  detected(): { id: string; executable: string | null }[];
  invalidate(): void;
  preview(token: string, id: string): ReturnType<Requests['readImport']>;
  confirmTrash(sender: WebContents, name: string, detail: string, language: 'en' | 'zh-CN'): Promise<boolean>;
}) {
  const { library, backup, detected } = deps;
  const agents = () => detected().map(({ id }) => id);

  async function change<T>(operation: Promise<T>) {
    const result = await operation;
    deps.invalidate();
    return result;
  }

  function checkAgent(action: DeploymentChange) {
    if (action?.kind === 'preset' && !agents().includes(action.agent)) throw new Error('Scan for local agents first.');
    return action;
  }

  handle('usage', (_, id) => library.usage(detected(), id));
  handle('previewChange', (_, action) => library.previewChange(checkAgent(action), agents()));
  handle('commitChange', (_, action, stamp) => change(library.commitChange(checkAgent(action), agents(), stamp)));
  handle('organize', () => library.scanLocal(agents()));
  handle('inspectRepository', (_, input) => library.inspectRepository(input));
  handle('inspectFile', async ({ sender }, kind) => {
    if (kind === 'official') return library.inspectLocal(path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'skills', 'skills-father'));
    const owner = BrowserWindow.fromWebContents(sender);
    if (!owner) return null;
    const selected = await dialog.showOpenDialog(owner, kind === 'folder'
      ? { properties: ['openDirectory'] }
      : { properties: ['openFile'], filters: [{ name: 'ZIP', extensions: ['zip', 'skill'] }] });
    return selected.canceled ? null : library.inspectLocal(selected.filePaths[0]);
  });
  handle('dropImport', (_, file) => library.inspectLocal(file));
  handle('readImport', (_, token, id) => deps.preview(token, id));
  handle('compareImports', (_, token, id, other) => library.compareImports(token, id, other));
  handle('closeImport', (_, token) => { library.closeImport(token); });
  handle('previewImport', (_, input) => library.previewImport(input, agents()));
  handle('applyImport', (_, input, stamp) => change(library.applyImport(input, agents(), stamp)));
  handle('cleanBroken', ({ sender }, token, id, language) => change(library.cleanBroken(token, id, (file: string) =>
    deps.confirmTrash(sender, path.basename(file), file + '\n\n' + dialogCopy[language].linkEffect, language))));
  handle('sourceHints', (_, id) => library.sourceHints(id));
  handle('previewSource', (_, id, token, entry) => library.previewSource(id, token, entry));
  handle('attachSource', (_, id, token) => change(library.attachSource(id, token)));
  handle('versions', (_, id) => library.versions(id));
  handle('previewRestore', (_, id, token) => library.previewRestore(id, token));
  handle('versionChanges', (_, id, token) => library.versionChanges(id, token));
  handle('applyUpdates', (_, items) => change(library.applyUpdates(items)));
  handle('setUpdatePolicy', (_, id, preference) => change(library.setUpdatePolicy(id, preference)));
  handle('repositoryFolders', (_, input) => repositoryFolders(input));

  handle('syncReview', (_, token) => backup.review(token));
  handle('compareSync', (_, token, name) => backup.compare(token, name));
  handle('approveSync', (_, token, choices, includeSensitive) => backup.approve(token, choices, includeSensitive));
  handle('exportSyncCopy', async ({ sender }, token, name, side) => {
    const owner = BrowserWindow.fromWebContents(sender);
    if (!owner) return false;
    const chosen = await dialog.showOpenDialog(owner, { properties: ['openDirectory', 'createDirectory'] });
    if (chosen.canceled) return false;
    shell.showItemInFolder(await backup.exportCopy(token, name, side, chosen.filePaths[0]));
    return true;
  });
  handle('openSyncCopies', async (_, id) => {
    const error = await shell.openPath(await backup.copies(id));
    if (error) throw new Error(error);
  });
  handle('syncAttention', async () => {
    const state = await backup.status();
    return !!(state.review || state.reauthorizationRequired || state.pendingAgents.length || state.notice?.kind === 'error' ||
      state.history[0]?.kind === 'error' || state.history[0]?.kind === 'review');
  });
}
