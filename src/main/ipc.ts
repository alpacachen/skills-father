import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { autoUpdater } from 'electron-updater';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { allowsFlatSkills } from './services/agents.cjs';
import { detectAgents, findLocalSkillLinks, localSkillRoot, localSkillTrashTarget, watchSkillFolders } from './services/inventory.cjs';
import { groupSkills, identifyInherited, readCatalog, withGlobalSkillSources } from './services/catalog.cjs';
import { marketCategories, searchPage } from './services/market.cjs';
import { readLocalSkill, readMarketSkill } from './services/skill-package.cjs';
import { workspaceHandlers } from './workspace-ipc';
import { createCommands } from './services/commands.cjs';
import { startCli } from './services/cli-server.cjs';
import { createLibrary } from './services/library.cjs';
import { feedbackUrl, githubClientId, releaseRepository } from './services/app-config.cjs';
import { createAppUpdates, nativeUpdateRepository } from './services/app-updates.cjs';
import { SparkleUpdater } from './services/sparkle.cjs';
import { createGitHubBackup } from './services/github-backup.cjs';
import { latestRelease } from './services/integrations.cjs';
import { createGitHubNetwork } from './github-network';
import { channels, notifications, type Requests } from '../shared/ipc';
import type { Catalog, Placement, Skill, SkillFile } from '../shared/types';
import dialogCopy from './locales/native-dialogs.json';

interface SkillViewer {
  entry: string;
  files: string[];
  read(file: string): Promise<SkillFile>;
  close?(): Promise<void>;
}

type SkillTrashTarget = Awaited<ReturnType<typeof localSkillTrashTarget>>;

export function registerIpc(isTrusted: (event: IpcMainInvokeEvent) => boolean, scheduleSync: (delay: number) => void) {
  function handle<K extends keyof Requests>(
    method: K,
    handler: (event: IpcMainInvokeEvent, ...args: Parameters<Requests[K]>) => Awaited<ReturnType<Requests[K]>> | ReturnType<Requests[K]>,
  ) {
    ipcMain.handle(channels[method], (event, ...args: Parameters<Requests[K]>) => {
      if (!isTrusted(event)) throw new Error('Invalid IPC sender');
      return handler(event, ...args);
    });
  }

  const userData = app.getPath('userData');
  const libraryRoot = path.join(userData, 'library');
  let detected = new Map<string, NonNullable<Awaited<ReturnType<typeof detectAgents>>[number]>>();
  const library = createLibrary(libraryRoot, {
    detectedAgents: () => [...detected.keys()],
    trashItem: (file) => shell.trashItem(file),
  });
  const updater = app.isPackaged && process.platform === 'darwin'
    ? new SparkleUpdater()
    : nativeUpdateRepository(app.isPackaged, process.platform, process.resourcesPath) === releaseRepository
      ? autoUpdater : undefined;
  const github = createGitHubNetwork();
  const updates = createAppUpdates({
    findRelease: (repo, current) => latestRelease(repo, current, fetch, github.firstRedirect),
    current: app.getVersion(), repository: releaseRepository, updater,
    openExternal: (url) => shell.openExternal(url),
    onChange: (status) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.webContents.isDestroyed()) window.webContents.send(notifications.updateChanged, status);
      }
    },
  });

  const pending = new Map<string, Promise<Catalog>>();
  const catalogs = new Map<string, Map<string, SkillTrashTarget | null>>();
  let watchedAgent: { id: string; stop(): void } | null = null;
  let preview: { token: string; viewer: SkillViewer } | null = null;
  let previewRequest = 0;
  function libraryChanged() {
    pending.clear();
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.webContents.isDestroyed()) window.webContents.send(notifications.libraryRestored);
    }
  }

  const run = createCommands({ library, listAgents: detectAgents, changed: libraryChanged });
  void startCli(userData, run).then((stop) => {
    app.once('before-quit', () => { void stop().catch(() => {}); });
  }, () => console.warn('The local Skills Father CLI is unavailable.'));

  const backup = createGitHubBackup({
    directory: userData, library, clientId: githubClientId, request: github.request,
    installedAgents: async () => (await detectAgents()).map(({ id }) => id),
    onRestore: libraryChanged,
    onRetry: scheduleSync,
    onStatusChanged: () => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.webContents.isDestroyed()) window.webContents.send(notifications.syncStatusChanged);
      }
    },
  });

  workspaceHandlers(handle, {
    library, backup, detected: () => [...detected.values()], invalidate: () => pending.clear(),
    preview: (token, id) => openPreview(() => library.readImport(token, id)), confirmTrash,
  });

  handle('updateStatus', () => updates.status());
  handle('checkUpdates', () => updates.check());
  handle('downloadUpdate', () => updates.download());
  handle('installUpdate', () => updates.install());
  handle('openRelease', () => updates.openRelease());
  handle('openFeedback', (_, agent) => shell.openExternal(feedbackUrl(agent)));
  const checkInBackground = () => { void updates.check(); };
  checkInBackground();
  setInterval(checkInBackground, 6 * 60 * 60 * 1000).unref();
  handle('backupStatus', () => backup.status());
  handle('beginBackupLogin', () => backup.begin());
  handle('cancelBackupLogin', () => backup.cancel());
  handle('disconnectBackup', () => backup.disconnect());
  handle('syncLibrary', () => backup.sync());
  handle('openLibraryFolder', async () => {
    await library.list();
    await fs.mkdir(library.directory, { recursive: true });
    const error = await shell.openPath(library.directory);
    if (error) throw new Error(error);
  });
  handle('openDeviceLogin', () => shell.openExternal('https://github.com/login/device'));
  handle('openBackupRepository', async () => {
    const { login, repository } = await backup.status();
    if (login) await shell.openExternal(`https://github.com/${encodeURIComponent(login)}/${repository}`);
  });

  handle('marketCategories', (_, source) => marketCategories(source));
  handle('searchMarket', (_, source, query, options) => searchPage(source, query, options));
  async function closePreview() {
    const previous = preview;
    preview = null;
    await previous?.viewer.close?.();
  }

  async function openPreview(openViewer: () => Promise<SkillViewer>) {
    const request = ++previewRequest;
    await closePreview();
    const viewer = await openViewer();
    try {
      const document = await viewer.read(viewer.entry);
      if (request !== previewRequest) throw new Error('The skill preview is closed.');
      const token = randomUUID();
      preview = { token, viewer };
      return { token, entry: viewer.entry, files: viewer.files, document };
    } catch (error) {
      await viewer.close?.();
      throw error;
    }
  }

  handle('readMarketSkill', (_, source) => openPreview(() => readMarketSkill(source)));
  handle('library', () => library.list());
  handle('readLibrarySkill', (_, id) => openPreview(() => library.readSkill(id)));
  handle('revealLibrarySkill', async (_, id) => {
    const file = await library.skillLocation(id);
    if (!(await fs.lstat(file).catch(() => null))) throw new Error('This skill could not be found.');
    shell.showItemInFolder(file);
  });
  handle('trashLibrarySkill', async ({ sender }, id, language) => {
    const { skill, tags, rows, stamp } = await library.previewRemoval(id, [...detected.keys()]);
    const names = tags.map(({ name }: { name: string }) => name).join(' / ');
    const affectedNames = [...new Set((rows as Placement[]).filter((row) => ['linked', 'previous'].includes(row.action))
      .map((row) => row.via ? row.agentName + ' ← ' + row.ownerName : row.agentName))];
    const detail = [dialogCopy[language].removeFromPresets.replace('{names}', () => names), affectedNames.join(', ')].filter(Boolean).join('\n\n');
    if (!(await confirmTrash(sender, skill.name, detail, language))) return null;

    const next = await library.removeSkill(id, [...detected.keys()], stamp);
    pending.clear();
    return next;
  });
  handle('readPreviewFile', (_, token, file) => {
    if (!preview || token !== preview.token) throw new Error('The skill preview is closed.');
    return preview.viewer.read(file);
  });
  handle('closeSkillPreview', (_, token) => {
    if (preview && token === preview.token) return closePreview();
  });
  handle('openPreviewLink', (_, href) => {
    if (typeof href !== 'string') return;
    const url = URL.parse(href);
    if (url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return shell.openExternal(url.href);
  });
  handle('checkSkillUpdates', (_, mode) => library.checkUpdates(mode));
  handle('previewSkillUpdate', (_, id) => library.previewUpdate(id));
  handle('readUpdateDiff', (_, token, file) => library.readUpdateDiff(token, file));
  handle('discardSkillUpdate', (_, token) => library.discardUpdate(token));
  handle('applySkillUpdate', async (_, id, token) => {
    const state = await library.applyUpdate(id, token);
    pending.clear();
    return state;
  });
  handle('install', (_, source, tag) => changeLibrary(library.install(source, tag)));
  handle('editTag', (_, id, name) => changeLibrary(library.editTag(id, name)));
  handle('removeTag', (_, id) => changeLibrary(library.removeTag(id)));

  async function changeLibrary<T>(operation: Promise<T>) {
    const state = await operation;
    pending.clear();
    return state;
  }
  handle('detect', async ({ sender }) => {
    const agents = await detectAgents();
    const previous = detected;
    detected = new Map(agents.map((agent) => [agent.id, agent]));
    // A focus scan must leave active skill reads and folder watchers intact.
    for (const [id, before] of previous) {
      const current = detected.get(id);
      if (current && current.executable === before.executable && current.appPath === before.appPath) continue;
      pending.delete(id);
      catalogs.delete(id);
      if (watchedAgent?.id !== id) continue;
      watchedAgent.stop();
      watchedAgent = null;
      if (current && !sender.isDestroyed()) sender.send(notifications.agentChanged, id);
    }
    return agents.map(({ id, name, executable, appPath }) => ({
      id, name, location: appPath || executable, supportsPresets: library.supportsAgent(id),
    }));
  });

  handle('skills', async ({ sender }, id) => {
    const agent = detected.get(id);
    if (!agent) throw new Error('Agent has not been detected');
    if (watchedAgent?.id !== id) {
      watchedAgent?.stop();
      watchedAgent = {
        id, stop: watchSkillFolders(id, () => {
          pending.delete(id);
          if (!sender.isDestroyed()) sender.send(notifications.agentChanged, id);
        }),
      };
    }

    const existing = pending.get(id);
    if (existing) return existing;
    const request = Promise.all([
      readCatalog(agent).catch(() => ({ source: 'files', problem: 'query-failed', skills: [] })),
      library.appliedSkills(id),
    ]).then(([catalog, applied]) => groupSkills(catalog, applied))
      .then(async (catalog): Promise<Catalog> => {
        const [sources, placements] = await Promise.all([
          withGlobalSkillSources(catalog.skills),
          catalog.skills.length ? library.usage([agent]) : [],
        ]);
        const skills: Skill[] = await identifyInherited(sources, placements);
        const local = await Promise.all(skills.map(async (skill) => {
          if (skill.inherited || !(await localSkillRoot(id, skill.path))) return { skill, target: null };
          if (!(await fs.stat(skill.path).catch(() => null))) return null;
          const target = await localSkillTrashTarget(id, skill.path, libraryRoot).catch(() => null);
          return { skill: { ...skill, canTrash: !!target, trashLink: target?.isLink }, target };
        }));
        const present = local.filter((entry) => entry !== null);
        const paths = [...present.map(({ skill }) => skill.path), ...catalog.presetSkills.map((skill: Skill) => skill.path)]
          .filter((file) => path.isAbsolute(file));
        const originals = (catalog.presetSkills as Catalog['presetSkills']).filter((skill) => skill.original);
        const links = await findLocalSkillLinks(id, catalog.source === 'agent' ? paths : originals.map(({ path }) => path), libraryRoot);
        const visible = present.flatMap<{ skill: Skill; target: SkillTrashTarget | null }>(({ skill, target }) => {
          const resolved = links.get(skill.path);
          if (resolved && 'nested' in resolved) return [];
          if (!skill.inherited && !target && resolved) {
            return [{ skill: { ...skill, path: resolved.file, canTrash: true, trashLink: true }, target: resolved.target }];
          }
          return [{ skill, target }];
        });
        const entries = new Map(visible.map(({ skill, target }) => [skill.path, target]));
        const supportsPresets = library.supportsAgent(id);
        const presetSkills = await Promise.all((catalog.presetSkills as Catalog['presetSkills']).map(async (skill) => {
          if (!skill.original) return skill;
          const resolved = links.get(skill.path);
          const placement = resolved && 'target' in resolved ? resolved : {
            file: skill.path, target: await localSkillTrashTarget(id, skill.path, libraryRoot).catch(() => null),
          };
          entries.set(placement.file, placement.target);
          return { ...skill, path: placement.file, canImport: supportsPresets && !!placement.target };
        }));
        if (pending.get(id) === request) catalogs.set(id, entries);
        return { ...catalog, presetSkills, skills: visible.map(({ skill, target }) => ({ ...skill, canImport: supportsPresets && !!target })) };
      }).finally(() => { if (pending.get(id) === request) pending.delete(id); });
    pending.set(id, request);
    return request;
  });

  handle('readAgentSkill', (_, id, file) => {
    if (!catalogs.get(id)?.has(file)) throw new Error('This skill could not be found.');
    return openPreview(() => readLocalSkill(file, allowsFlatSkills(id)));
  });

  handle('revealAgentSkill', async (_, id, file) => {
    if (!catalogs.get(id)?.has(file) || !path.isAbsolute(file) || !(await fs.lstat(file).catch(() => null))) {
      throw new Error('This skill could not be found.');
    }
    shell.showItemInFolder(path.resolve(file));
  });

  async function confirmTrash(sender: WebContents, name: string, detail: string, language: 'en' | 'zh-CN') {
    const owner = BrowserWindow.fromWebContents(sender);
    if (!owner) return false;
    const copy = dialogCopy[language];
    const trash = process.platform === 'win32' ? copy.recycleBin : copy.trash;
    const { response } = await dialog.showMessageBox(owner, {
      type: 'warning', buttons: [copy.cancel, trash], defaultId: 0, cancelId: 0,
      message: copy.confirm.replace(/\{(action|name)\}/g, (_, key) => key === 'action' ? trash : name),
      detail,
    });
    return response === 1;
  }

  handle('trashAgentSkill', async ({ sender }, id, file, language) => {
    const selected = catalogs.get(id)?.get(file);
    if (!selected) throw new Error('Only local skills inside the agent’s skill folders can be removed.');
    const checkTarget = async () => {
      const current = await localSkillTrashTarget(id, file, libraryRoot).catch(() => null);
      if (!current || current.target !== selected.target || current.dev !== selected.dev || current.ino !== selected.ino || current.isLink !== selected.isLink) {
        throw new Error('The skill files changed. Reopen the details and try again.');
      }
      return current;
    };
    await checkTarget();
    const copy = dialogCopy[language];
    const detail = [selected.target, selected.isLink ? copy.linkEffect : '', copy.sharingImpact].filter(Boolean).join('\n\n');
    if (!(await confirmTrash(sender, path.basename(selected.target), detail, language))) return false;
    const current = await checkTarget();
    await shell.trashItem(current.target).catch(() => { throw new Error('Couldn’t move this skill to the system trash.'); });
    pending.clear();
    return true;
  });

  return {
    tickBackup: backup.tick,
    closeWindow() {
      watchedAgent?.stop();
      watchedAgent = null;
      previewRequest++;
      void closePreview().catch(() => {});
    },
  };
}
