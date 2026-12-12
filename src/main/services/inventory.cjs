const { constants, createReadStream, watch } = require('node:fs');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { parseHeader, readHeader } = require('./skill-manifest.cjs');
const { agents, allowsFlatSkills, deploymentRoot, diskRoots } = require('./agents.cjs');

const runFile = promisify(execFile);

function machineContext() {
  return { home: os.homedir(), env: process.env, platform: process.platform };
}

function under(root, ...parts) {
  return root ? path.join(root, ...parts) : null;
}

async function firstFile(candidates, windows) {
  for (const file of new Set(candidates.filter(Boolean))) {
    try {
      if (!(await fs.stat(file)).isFile()) continue;
      if (!windows) await fs.access(file, constants.X_OK);
      return file;
    } catch {
      // Paths from a previous installation can still be on PATH.
    }
  }
  return null;
}

async function binDirectories({ home, env, platform }) {
  const windows = platform === 'win32';
  const dirs = [
    ...(env.PATH || env.Path || '').split(windows ? ';' : ':'),
    env.PNPM_HOME,
    env.NVM_SYMLINK,
    under(home, '.local', 'bin'),
    under(home, '.volta', 'bin'),
    under(home, '.cargo', 'bin'),
    under(home, '.opencode', 'bin'),
    under(home, '.copilot', 'bin'),
    under(home, '.minimax-code', 'bin'),
    under(home, '.factory', 'bin'),
    under(home, '.kiro', 'bin'),
    under(home, '.kilo', 'bin'),
    under(home, '.hermes', 'hermes-agent', 'venv', windows ? 'Scripts' : 'bin'),
  ];

  if (windows) {
    dirs.push(
      under(env.APPDATA, 'npm'),
      under(env.LOCALAPPDATA, 'pnpm'),
      under(env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin'),
      under(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'),
      under(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps'),
      under(home, 'scoop', 'shims'),
      under(env.ProgramFiles, 'nodejs'),
    );
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', under(home, 'Library', 'pnpm'));
    const versions = under(env.NVM_DIR || under(home, '.nvm'), 'versions', 'node');
    const nodeInstalls = await fs.readdir(versions).catch(() => []);
    nodeInstalls.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    dirs.push(...nodeInstalls.map((version) => path.join(versions, version, 'bin')));
  }

  return [...new Set(dirs.filter((dir) => dir && path.isAbsolute(dir)))];
}

async function windowsStoreCodex({ env, platform }) {
  if (platform !== 'win32' || !env.SystemRoot) return null;
  const powershell = path.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    const { stdout } = await runFile(powershell, [
      '-NoProfile', '-NonInteractive', '-Command',
      '(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation',
    ], { timeout: 4500, windowsHide: true });
    const location = stdout.trim();
    return path.isAbsolute(location) ? location : null;
  } catch {
    return null;
  }
}

async function findAgent(agent, directories, storeCodex, extensions, { home, env, platform }) {
  const windows = platform === 'win32';
  const suffixes = windows ? ['.exe', '.cmd', '.bat'] : [''];
  const cliPaths = directories.flatMap((dir) => (agent.cli || []).flatMap((name) =>
    suffixes.map((suffix) => path.join(dir, name + suffix))));
  const names = agent.apps || [];
  let appPath = null;

  if (names.length && platform === 'darwin') {
    const bundles = ['/Applications', under(home, 'Applications')].flatMap((dir) => names.map((name) => path.join(dir, `${name}.app`)));
    for (const bundle of bundles) {
      if (!(await fs.stat(path.join(bundle, 'Contents', 'Info.plist')).catch(() => null))?.isFile()) continue;
      appPath = bundle;
      if (agent.id === 'codex') cliPaths.push(path.join(bundle, 'Contents', 'Resources', 'codex'));
      break;
    }
  }

  if (windows && (names.length || agent.windows)) {
    const programs = [under(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']];
    const variants = [...names.map((name) => path.join(name, `${name}.exe`)), ...(agent.windows || [])];
    const appPaths = programs.flatMap((dir) => variants.map((variant) => under(dir, variant)));
    appPath = await firstFile(appPaths, true);
    if (agent.id === 'codex' && storeCodex) {
      appPath ||= storeCodex;
      cliPaths.push(path.join(storeCodex, 'app', 'resources', 'codex.exe'));
    }
  }

  const executable = await firstFile(cliPaths, windows);
  if (!executable && !appPath) appPath = (agent.extensions || []).map((id) => extensions.get(id)).find(Boolean) || null;
  if (!executable && !appPath) return null;
  return { id: agent.id, name: agent.name, executable, appPath };
}

async function installedExtensions({ home }) {
  const expected = new Set(agents.flatMap(({ extensions }) => extensions || []));
  const found = new Map();
  for (const host of ['.vscode', '.vscode-insiders', '.cursor', '.windsurf', '.vscode-oss', '.vscodium']) {
    const root = path.join(home, host, 'extensions');
    const entries = await fs.readdir(root).catch(() => []);
    if (!entries.length) continue;
    const obsolete = await fs.readFile(path.join(root, '.obsolete'), 'utf8').then(JSON.parse).catch(() => ({}));
    for (const entry of entries) {
      const key = entry.toLowerCase();
      if (obsolete?.[entry] || ![...expected].some((id) => key.startsWith(`${id}-`))) continue;
      const folder = path.join(root, entry);
      const manifest = await fs.readFile(path.join(folder, 'package.json'), 'utf8').then(JSON.parse).catch(() => null);
      const id = `${manifest?.publisher}.${manifest?.name}`.toLowerCase();
      if (expected.has(id) && key.startsWith(`${id}-`) && !found.has(id)) found.set(id, folder);
    }
  }
  return found;
}

async function detectAgents(context = machineContext()) {
  const [directories, storeCodex, extensions] = await Promise.all([binDirectories(context), windowsStoreCodex(context), installedExtensions(context)]);
  const found = await Promise.all(agents.map((agent) => findAgent(agent, directories, storeCodex, extensions, context)));
  return found.filter((agent) => agent !== null);
}

function isWithin(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function localSkillRoot(id, file, context = machineContext()) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return undefined;
  const roots = diskRoots(id, context).map((root) => path.resolve(root));
  const matches = (root) => root && isWithin(root, file)
    && !path.relative(root, file).split(path.sep).some((segment) => segment.startsWith('.') || segment === 'node_modules');
  return roots.find(matches) ?? (await Promise.all(roots.map((root) => fs.realpath(root).catch(() => null)))).find(matches);
}

async function localSkillTrashTarget(id, location, protectedRoot, context = machineContext()) {
  const root = await localSkillRoot(id, location, context);
  if (!root) throw new Error('Only local skills inside the agent’s skill folders can be removed.');
  const file = path.resolve(location);
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) throw new Error('This skill could not be found.');
  const manifest = stat.isDirectory() ? path.join(file, 'SKILL.md') : file;
  const entry = await fs.lstat(manifest).catch(() => null);
  if (!entry?.isFile() && !entry?.isSymbolicLink()) throw new Error('This skill could not be found.');
  const directory = path.dirname(manifest);
  const skillFolder = path.basename(manifest).toLowerCase() === 'skill.md' && directory !== root;
  const target = skillFolder && !entry.isSymbolicLink() ? directory : manifest;
  if (target === manifest && !/\.md$/i.test(manifest)) throw new Error('This skill could not be found.');
  const [resolvedRoot, parent, protectedPath] = await Promise.all([
    fs.realpath(root), fs.realpath(path.dirname(target)), fs.realpath(protectedRoot).catch(() => path.resolve(protectedRoot)),
  ]);
  if (!isWithin(resolvedRoot, parent) || isWithin(protectedPath, parent)) throw new Error('Only local skills inside the agent’s skill folders can be removed.');
  const targetStat = await fs.lstat(target);
  // Some agents scan other agents' folders as well. Inherited links into
  // the library belong to a preset and must not become local delete actions.
  if (targetStat.isSymbolicLink()) {
    const ownRoot = deploymentRoot(id, context);
    if ((!ownRoot || path.relative(ownRoot, root)) && isWithin(path.join(protectedPath, 'skills'), await fs.realpath(target))) {
      throw new Error('Only local skills inside the agent’s skill folders can be removed.');
    }
  }
  return { target, dev: targetStat.dev, ino: targetStat.ino, isLink: targetStat.isSymbolicLink() };
}

/**
 * Match runtime paths to independent local links and skills bundled inside a visible installation.
 * @returns {Promise<Map<string, { file: string, target: Awaited<ReturnType<typeof localSkillTrashTarget>> } | { nested: true }>>}
 */
async function findLocalSkillLinks(id, locations, protectedRoot, context = machineContext()) {
  if (!locations.length) return new Map();
  const key = (file) => context.platform === 'win32' ? file.toLowerCase() : file;
  const sources = await Promise.all(locations.map(async (location) => {
    const stat = await fs.stat(location).catch(() => null);
    const file = stat?.isDirectory() ? path.join(location, 'SKILL.md') : location;
    const resolved = await fs.realpath(file).catch(() => null);
    return [location, resolved && key(resolved)];
  }));
  const files = new Map(sources.filter(([, resolved]) => resolved).map(([, resolved]) => [resolved, []]));
  if (!files.size) return new Map();

  const { skills } = await scanSkills(id, context);
  const candidates = await Promise.all(skills.map(async ({ path: file }) => {
    const resolved = await fs.realpath(file).catch(() => null);
    return { file, resolved: resolved && key(resolved) };
  }));
  for (const { file, resolved } of candidates) files.get(resolved)?.push(file);

  const installations = [...files].filter(([, matches]) => matches.length).map(([resolved]) => path.dirname(resolved));

  const links = await Promise.all(sources.map(async ([location, resolved]) => {
    if (!resolved) return null;
    const matches = files.get(resolved);
    if (!matches.length) {
      const directory = path.dirname(resolved);
      const bundled = installations.some((root) => root !== directory && isWithin(root, directory));
      return bundled ? [location, { nested: true }] : null;
    }
    if (matches.length !== 1) return null;
    const [file] = matches;
    const target = await localSkillTrashTarget(id, file, protectedRoot, context).catch(() => null);
    if (!target?.isLink) return null;
    const current = await fs.realpath(file).catch(() => null);
    return current && key(current) === resolved ? [location, { file, target }] : null;
  }));
  return new Map(links.filter((link) => link !== null));
}

function watchSkillFolders(id, onChange, context = machineContext()) {
  let watchers = [];
  let timer;
  const roots = diskRoots(id, context).map((root) => path.resolve(root));
  const unwatch = () => { for (const watcher of watchers) watcher.close(); watchers = []; };
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      subscribe();
      onChange();
    }, 300);
  };
  function add(directory, recursive, listener) {
    try {
      const watcher = watch(directory, { persistent: false, recursive }, listener);
      watcher.on('error', () => watcher.close());
      watchers.push(watcher);
    } catch {
      // A skill directory can be absent or unreadable.
    }
  }
  function subscribe() {
    unwatch();
    for (const root of roots) {
      add(root, true, changed);
      add(path.dirname(root), false, (_, name) => {
        if (name === null || name === path.basename(root)) changed();
      });
    }
  }
  subscribe();
  return () => { clearTimeout(timer); unwatch(); };
}

async function readMetadata(file, fallbackName) {
  const metadata = parseHeader(await readHeader(createReadStream(file)));
  return {
    name: typeof metadata?.name === 'string' && metadata.name.trim() ? metadata.name.trim() : fallbackName,
    description: typeof metadata?.description === 'string' ? metadata.description.trim() : '',
  };
}

async function scanRoot(root, flatMarkdown) {
  const results = [];

  async function add(file, fallbackName) {
    try {
      results.push({ ...await readMetadata(file, fallbackName), path: file });
    } catch {
      // A dangling link or an unreadable file cannot provide metadata.
    }
  }

  async function scan(dir, depth, ancestors) {
    const real = await fs.realpath(dir).catch(() => null);
    if (!real || ancestors.includes(real)) return;

    const skillFile = path.join(dir, 'SKILL.md');
    if ((await fs.stat(skillFile).catch(() => null))?.isFile()) {
      await add(skillFile, path.basename(dir));
      return;
    }
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const item = path.join(dir, entry.name);
      const stat = entry.isSymbolicLink() ? await fs.stat(item).catch(() => null) : entry;
      if (depth < 6 && stat?.isDirectory()) {
        await scan(item, depth + 1, [...ancestors, real]);
      } else if (depth === 0 && flatMarkdown && stat?.isFile() && item.endsWith('.md')) {
        await add(item, path.basename(item, '.md'));
      }
    }
  }

  await scan(root, 0, []);
  return results;
}

async function scanSkills(id, context = machineContext()) {
  const roots = diskRoots(id, context);
  const found = await Promise.all(roots.map((root) => scanRoot(root, allowsFlatSkills(id))));
  return { skills: found.flat(), roots };
}

module.exports = { binDirectories, detectAgents, findLocalSkillLinks, localSkillRoot, localSkillTrashTarget, machineContext, scanSkills, watchSkillFolders };
