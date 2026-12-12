const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');
const { promisify } = require('node:util');
const { version } = require('../../../package.json');
const { binDirectories, machineContext, scanSkills } = require('./inventory.cjs');
const { skillPresentation } = require('./skill-package.cjs');

const runFile = promisify(execFile);
const timeout = 8000;

function command(executable, args, context, directories) {
  const env = { ...context.env };
  const windows = context.platform === 'win32';
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = [path.dirname(executable), ...directories].join(windows ? ';' : ':');
  const options = { cwd: context.home, env, windowsHide: true };

  if (windows && /\.(cmd|bat)$/i.test(executable)) {
    env.SKILLS_FATHER_AGENT_EXECUTABLE = executable;
    const argumentsInEnv = args.map((arg, index) => {
      const name = `SKILLS_FATHER_AGENT_ARG_${index}`;
      env[name] = arg;
      return `"%${name}%"`;
    });
    const invocation = `""%SKILLS_FATHER_AGENT_EXECUTABLE%" ${argumentsInEnv.join(' ')}"`;
    return {
      file: path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'),
      args: ['/d', '/s', '/v:off', '/c', invocation],
      options: { ...options, windowsVerbatimArguments: true },
    };
  }

  return { file: executable, args, options };
}

function codexSkills(spec, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(spec.file, spec.args, { ...spec.options, stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = readline.createInterface({ input: child.stdout });
    const timer = setTimeout(() => finish(new Error('Codex skill list timed out')), timeout);
    let finished = false;

    function finish(error, result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      if (child.exitCode === null) child.kill();
      if (error) reject(error);
      else resolve(result);
    }

    function send(message) {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    }

    child.once('error', finish);
    child.once('close', () => finish(new Error('Codex closed before returning skills')));
    child.stdin.on('error', finish);
    lines.on('line', (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (message?.id === 1 && message.result) {
        send({ method: 'initialized' });
        send({ id: 2, method: 'skills/list', params: { cwds: [cwd], forceReload: true } });
      } else if (message?.id === 2) {
        const catalog = message.result?.data?.[0];
        if (!Array.isArray(catalog?.skills)) finish(new Error('Invalid Codex skill list'));
        else finish(null, { rows: catalog.skills, errors: catalog.errors?.length || 0 });
      } else if (message?.id === 1 && message.error) {
        finish(new Error('Codex app server initialization failed'));
      }
    });

    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'skills_father', version } } });
  });
}

async function jsonCommand(spec) {
  const { stdout } = await runFile(spec.file, spec.args, {
    ...spec.options, timeout, maxBuffer: 4 * 1024 * 1024,
  });
  return JSON.parse(stdout.replace(/^\uFEFF/, ''));
}

function normalizeRows(id, rows) {
  if (!Array.isArray(rows)) throw new Error('Invalid skill catalog');
  const skills = [];
  for (const row of rows) {
    if (typeof row?.name !== 'string' || !row.name.trim()) continue;
    if (row.scope === 'system' || row.source === 'builtin' || row.pluginId) continue;
    const file = typeof row.path === 'string' ? row.path : typeof row.location === 'string' ? row.location : '';
    if (id === 'opencode' && (file.startsWith('/builtin/') || /^skill:\/\/[^/:]+\/SKILL\.md$/.test(file))) continue;
    skills.push({
      name: row.name,
      description: typeof row.description === 'string' ? row.description : '',
      path: file,
      enabled: typeof row.enabled === 'boolean' ? row.enabled : undefined,
      manual: row.autoinvoke === false,
    });
  }
  return skills;
}

async function readNative(agent, context) {
  if (!agent.executable || !['codex', 'opencode', 'copilot'].includes(agent.id)) return null;
  const directories = await binDirectories(context);
  const cli = (args) => command(agent.executable, args, context, directories);

  if (agent.id === 'codex') {
    return codexSkills(cli(['app-server']), context.home);
  }
  if (agent.id === 'copilot') {
    return { rows: await jsonCommand(cli(['skill', 'list', '--json'])) };
  }

  try {
    // A fresh OpenCode process can return an empty catalog before discovery finishes.
    const status = cli(['service', 'status']);
    const running = await runFile(status.file, status.args, { ...status.options, timeout: 1800 })
      .then(({ stdout }) => /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\b/.test(stdout), () => false);
    const args = ['api', 'skill.list', '--param', `location[directory]=${context.home}`];
    if (!running) args.push('--standalone');
    const response = await jsonCommand(cli(args));
    if (!Array.isArray(response?.data)) throw new Error('Invalid OpenCode skill list');
    return { rows: response.data };
  } catch {
    return { rows: await jsonCommand(cli(['debug', 'skill'])) };
  }
}

async function readCatalog(agent, context = machineContext()) {
  let native = null;
  let problem = null;
  try {
    const result = await readNative(agent, context);
    if (result) {
      native = { skills: normalizeRows(agent.id, result.rows), errors: result.errors || 0 };
      if (result.rows.length) return { source: 'agent', ...native };
    }
  } catch {
    problem = 'query-failed';
  }

  const disk = await scanSkills(agent.id, context);
  if (native && !disk.skills.length) return { source: 'agent', ...native };
  if (native) problem = native.errors ? 'query-failed' : 'agent-empty';
  return { source: 'files', ...disk, problem };
}

async function groupSkills(catalog, applied) {
  const local = catalog.skills;
  if (!applied.length) return { ...catalog, presetSkills: [] };

  const entries = new Map();
  const normalize = (file) => {
    const absolute = path.resolve(file);
    return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  };
  const realpath = (file) => fs.realpath(file).then(normalize, () => null);
  const presetSkills = await Promise.all(applied.map(async ({ canonicalPath, ...skill }) => {
    entries.set(normalize(canonicalPath), skill);
    entries.set(normalize(skill.path), skill);
    const resolved = await realpath(skill.path);
    if (resolved) entries.set(resolved, skill);
    return skill;
  }));

  const matches = await Promise.all(local.map(async (skill) => {
    if (!path.isAbsolute(skill.path)) return null;
    const file = /\.md$/i.test(skill.path) ? skill.path : path.join(skill.path, 'SKILL.md');
    return entries.get(normalize(file)) ?? entries.get(await realpath(file));
  }));
  const matched = new Set();
  const skills = local.filter(({ description, enabled, manual }, index) => {
    const preset = matches[index];
    if (!preset) return true;
    matched.add(preset);
    if (preset.original && description) preset.description = description;
    preset.enabled ??= enabled;
    preset.manual ??= manual;
    return false;
  });
  return { ...catalog, skills, presetSkills: presetSkills.filter((skill) => !skill.original || matched.has(skill)) };
}

// An inherited placement must resolve to the same manifest. Never infer
// ownership from the name or hide another author's local skill.
async function identifyInherited(skills, placements) {
  const references = placements.filter((row) => row.via && row.action === 'linked');
  if (!references.length) return skills;
  const files = new Map();
  const normalize = (file) => process.platform === 'win32' ? file.toLowerCase() : file;
  await Promise.all(references.map(async (row) => {
    const file = path.join(row.path, 'SKILL.md');
    const real = await fs.realpath(file).catch(() => null);
    if (real) files.set(normalize(file), { real: normalize(real), row });
  }));
  return Promise.all(skills.map(async (skill) => {
    if (!path.isAbsolute(skill.path)) return skill;
    const manifest = /\.md$/i.test(skill.path) ? skill.path : path.join(skill.path, 'SKILL.md');
    const real = await fs.realpath(manifest).catch(() => null);
    if (!real) return skill;
    const location = normalize(real);
    const match = files.get(normalize(manifest)) || (location === normalize(manifest) &&
      [...files.values()].find((item) => item.real === location));
    if (!match || match.real !== location) return skill;
    const { via, ownerName, id } = match.row;
    return { ...skill, inherited: { owner: via, agentName: ownerName || via, skill: id } };
  }));
}

async function withGlobalSkillSources(skills, { home } = machineContext()) {
  if (!skills.length) return skills;
  const directory = path.join(home, '.agents');
  const data = await fs.readFile(path.join(directory, '.skill-lock.json'), 'utf8').then(JSON.parse).catch(() => null);
  if (!data?.skills) return skills;
  const root = await fs.realpath(path.join(directory, 'skills')).catch(() => null);
  if (!root) return skills;
  return Promise.all(skills.map(async (skill) => {
    if (!path.isAbsolute(skill.path)) return skill;
    const manifest = /\.md$/i.test(skill.path) ? skill.path : path.join(skill.path, 'SKILL.md');
    const file = await fs.realpath(manifest).catch(() => null);
    if (!file) return skill;
    const [name, filename, ...nested] = path.relative(root, file).split(path.sep);
    if (!name || name === '..' || path.isAbsolute(name) || filename !== 'SKILL.md' || nested.length) return skill;
    if (!Object.hasOwn(data.skills, name)) return skill;
    const entry = data.skills[name];
    if (entry?.sourceType !== 'github' || typeof entry.source !== 'string') return skill;
    const presentation = skillPresentation(`github:${entry.source}/${name}`);
    return presentation.githubAuthor ? { ...skill, ...presentation } : skill;
  }));
}

module.exports = { groupSkills, identifyInherited, normalizeRows, readCatalog, withGlobalSkillSources };
