import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { autoUpdater } from 'electron-updater';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { allowsFlatSkills } from './services/agents.cjs';
import { detectAgents, findLocalSkillLinks, localSkillRoot, localSkillTrashTarget, watchSkillFolders } from './services/inventory.cjs';
import { groupSkills, readCatalog, withGlobalSkillSources } from './services/catalog.cjs';
import { marketCategories, searchMarket } from './services/market.cjs';
import { readLocalSkill, readMarketSkill } from './services/skill-package.cjs';
import { createLibrary } from './services/library.cjs';
import { createGitHubAvatarLookup, createIntegrations } from './services/integrations.cjs';
import { createAppUpdates, publishedRepository } from './services/app-updates.cjs';
import { createGitHubBackup } from './services/github-backup.cjs';
import { channels, notifications, type Requests } from '../shared/ipc';
import type { Catalog, Skill, SkillFile } from '../shared/types';

interface SkillViewer {
  entry: string;
  files: string[];
  read(file: string): Promise<SkillFile>;
  close?(): Promise<void>;
}

type SkillTrashTarget = Awaited<ReturnType<typeof localSkillTrashTarget>>;

export function registerIpc(isTrusted: (event: IpcMainInvokeEvent) => boolean) {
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
  const library = createLibrary(libraryRoot, { trashItem: (file) => shell.trashItem(file) });
  const officialRepository = publishedRepository(app.isPackaged, process.platform, process.resourcesPath);
  const integrations = createIntegrations(userData, officialRepository);
  const updates = createAppUpdates({
    current: app.getVersion(), officialRepository, updater: officialRepository ? autoUpdater : undefined,
    openExternal: (url) => shell.openExternal(url),
    onChange: (status) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.webContents.isDestroyed()) window.webContents.send(notifications.updateChanged, status);
      }
    },
  });
  const githubAvatar = createGitHubAvatarLookup();

  let detected = new Map<string, NonNullable<Awaited<ReturnType<typeof detectAgents>>[number]>>();
  const pending = new Map<string, Promise<Catalog>>();
  const catalogs = new Map<string, Map<string, SkillTrashTarget | null>>();
  let watchedAgent: { id: string; stop(): void } | null = null;
  let preview: { token: string; viewer: SkillViewer } | null = null;
  let previewRequest = 0;
  const backup = createGitHubBackup({
    directory: userData, library, safeStorage,
    installedAgents: async () => (await detectAgents()).map(({ id }) => id),
    onRestore: () => {
      pending.clear();
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(notifications.libraryRestored);
    },
  });

  handle('integrations', () => integrations.read());
  handle('saveIntegrations', async (_, input) => {
    const prior = await integrations.read();
    const next = await integrations.save(input);
    if (prior.releaseRepository !== next.releaseRepository) void updates.check(next.releaseRepository);
    return next;
  });
  const checkUpdates = async () => updates.check((await integrations.read()).releaseRepository);
  handle('updateStatus', () => updates.status());
  handle('checkUpdates', checkUpdates);
  handle('downloadUpdate', () => updates.download());
  handle('installUpdate', () => updates.install());
  handle('openRelease', async () => updates.openRelease((await integrations.read()).releaseRepository));
  const checkInBackground = () => { void checkUpdates().catch((error) => console.warn('App update check failed', error)); };
  checkInBackground();
  setInterval(checkInBackground, 6 * 60 * 60 * 1000).unref();
  handle('backupStatus', () => backup.status());
  handle('beginBackupLogin', async () => backup.begin((await integrations.read()).githubClientId));
  handle('cancelBackupLogin', () => backup.cancel());
  handle('disconnectBackup', () => backup.disconnect());
  handle('runBackup', () => backup.backup());
  handle('restoreBackup', () => backup.restore());
  handle('openDeviceLogin', () => shell.openExternal('https://github.com/login/device'));
  handle('openBackupRepository', async () => {
    const { login, repository } = await backup.status();
    if (login) await shell.openExternal(`https://github.com/${encodeURIComponent(login)}/${repository}`);
  });

  handle('marketCategories', (_, source) => marketCategories(source));
  handle('githubAvatar', (_, author) => githubAvatar(author));
  handle('searchMarket', (_, source, query, options) => searchMarket(source, query, options));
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
      if (request !== previewRequest) throw new Error('技能预览已关闭。');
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
    if (!(await fs.lstat(file).catch(() => null))) throw new Error('找不到该 Skill。');
    shell.showItemInFolder(file);
  });
  handle('trashLibrarySkill', async ({ sender }, id, language) => {
    const state = await library.list();
    const skill = state.skills.find((entry) => entry.id === id);
    if (!skill) throw new Error('找不到该 Skill。');
    const affected = new Set(skill.tags);
    for (const groups of Object.values(state.presets)) {
      for (const [tag, members] of Object.entries(groups)) if (members.includes(id)) affected.add(tag);
    }
    const names = state.tags.filter(({ id }) => affected.has(id)).map(({ name }) => name).join(' / ');
    const detail = language === 'en'
      ? `This removes the skill from its presets (${names}) and removes the links created for it by Skills Father.`
      : `这个技能会从「${names}」预设中移除，Skills Father 为它创建的 Agent 链接也会一并移除。`;
    if (!(await confirmTrash(sender, skill.name, detail, language))) return null;

    const next = await library.removeSkill(id);
    pending.clear();
    return next;
  });
  handle('readPreviewFile', (_, token, file) => {
    if (!preview || token !== preview.token) throw new Error('技能预览已关闭。');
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
  handle('checkSkillUpdates', () => library.checkUpdates());
  handle('previewSkillUpdate', (_, id) => library.previewUpdate(id));
  handle('discardSkillUpdate', (_, token) => library.discardUpdate(token));
  handle('applySkillUpdate', async (_, id, token) => {
    const state = await library.applyUpdate(id, token);
    pending.clear();
    return state;
  });
  handle('install', (_, source, tag) => changeLibrary(library.install(source, tag)));
  handle('editTag', (_, id, name) => changeLibrary(library.editTag(id, name)));
  handle('removeTag', (_, id) => changeLibrary(library.removeTag(id)));
  handle('editSkillTag', (_, id, tag) => changeLibrary(library.editSkillTag(id, tag)));

  async function changeLibrary<T>(operation: Promise<T>) {
    const state = await operation;
    pending.clear();
    return state;
  }
  handle('applyPreset', async (_, id, tag, enabled) => {
    if (!detected.has(id)) throw new Error('请先检测本机 Agent。');
    const state = await library.applyPreset(id, tag, enabled);
    pending.delete(id);
    return state;
  });

  handle('detect', async () => {
    const agents = await detectAgents();
    detected = new Map(agents.map((agent) => [agent.id, agent]));
    pending.clear();
    catalogs.clear();
    watchedAgent?.stop();
    watchedAgent = null;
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
        const skills: Skill[] = await withGlobalSkillSources(catalog.skills);
        const local = await Promise.all(skills.map(async (skill) => {
          if (!(await localSkillRoot(id, skill.path))) return { skill, target: null };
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
          if (!target && resolved) {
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
    if (!catalogs.get(id)?.has(file)) throw new Error('找不到该 Skill。');
    return openPreview(() => readLocalSkill(file, allowsFlatSkills(id)));
  });

  handle('revealAgentSkill', async (_, id, file) => {
    if (!catalogs.get(id)?.has(file) || !path.isAbsolute(file) || !(await fs.lstat(file).catch(() => null))) {
      throw new Error('找不到该 Skill。');
    }
    shell.showItemInFolder(path.resolve(file));
  });

  handle('importAgentSkill', (_, id, file, tag) => {
    const selected = catalogs.get(id)?.get(file);
    if (!selected) throw new Error('只能接管 Agent 技能目录里的本机技能。');
    return changeLibrary(library.importLocal(id, file, tag, selected, [...detected.keys()]));
  });

  async function confirmTrash(sender: WebContents, name: string, detail: string, language: 'en' | 'zh-CN') {
    const owner = BrowserWindow.fromWebContents(sender);
    if (!owner) return false;
    const en = language === 'en';
    const trash = process.platform === 'win32' ? (en ? 'Move to Recycle Bin' : '移到回收站') : (en ? 'Move to Trash' : '移到废纸篓');
    const { response } = await dialog.showMessageBox(owner, {
      type: 'warning', buttons: [en ? 'Cancel' : '取消', trash], defaultId: 0, cancelId: 0,
      message: en ? `${trash} “${name}”?` : `将「${name}」${trash}？`,
      detail,
    });
    return response === 1;
  }

  handle('trashAgentSkill', async ({ sender }, id, file, language) => {
    const selected = catalogs.get(id)?.get(file);
    if (!selected) throw new Error('只能移除 Agent 技能目录里的本机技能。');
    const checkTarget = async () => {
      const current = await localSkillTrashTarget(id, file, libraryRoot).catch(() => null);
      if (!current || current.target !== selected.target || current.dev !== selected.dev || current.ino !== selected.ino || current.isLink !== selected.isLink) {
        throw new Error('技能文件已变化，请重新打开详情。');
      }
      return current;
    };
    await checkTarget();
    const impact = language === 'en' ? 'Other agents that use this path may also be affected.' : '使用同一路径的其他 Agent 也可能受到影响。';
    const effect = selected.isLink
      ? language === 'en' ? 'This removes the link. The source files stay available.' : '移除的是本机链接，源技能文件仍可使用。'
      : '';
    const detail = [selected.target, effect, impact].filter(Boolean).join('\n\n');
    if (!(await confirmTrash(sender, path.basename(selected.target), detail, language))) return false;
    const current = await checkTarget();
    await shell.trashItem(current.target).catch(() => { throw new Error('无法将该技能移到系统废纸篓。'); });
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
