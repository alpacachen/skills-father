const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const yaml = require('yaml');
const { shared } = require('./sharing.cjs');
const { portableState } = require('../../src/main/services/library-metadata.cjs');

const catalogName = '.skills-father.yml';
const pin = (v) => v.repeat(40);
const hub = (name, version = '1') => ({ provider: 'skillhub', name: '@vendor/' + name, version });
const github = (skill) => ({ provider: 'skills-sh', repo: 'vendor/tools', skill });
const web = (skill) => ({ provider: 'well-known', host: 'tools.example.org', skill });
const body = (name, version) => '---\nname: ' + name + '\ndescription: Example\n---\nOriginal content ' + version + '\n';

async function provider(source, folder) {
  const name = source.skill || source.name.split('/')[1];
  const version = source.version?.[0] || source.revision?.[0] || '1';
  const origin = source.provider === 'skillhub' ? { version }
    : source.provider === 'well-known' ? { version: version.repeat(64) }
      : name === 'tree-only' ? { tree: pin(version), folder: 'pkg/' + name }
        : { revision: pin(version), folder: 'pkg/' + name };
  await fs.mkdir(path.join(folder, 'assets'), { recursive: true });
  await fs.writeFile(path.join(folder, 'SKILL.md'), body(name, version));
  await fs.writeFile(path.join(folder, 'assets', 'example.bin'), Buffer.from([0, 255, Number(version)]));
  if (name === 'executable') await fs.writeFile(path.join(folder, 'run.sh'), 'echo example', { mode: 0o755 });
  return { name, description: 'Example', origin };
}

async function device(t, other, fetch = provider) {
  const calls = [];
  const base = await shared(t, { remote: other?.remote, gh: other?.gh, library: {
    fetchSkill: async (source, folder) => { calls.push(source); return fetch(source, folder); },
    makeLookup: () => async (skill) => ({
      status: 'available', current: '1', latest: '2', source: hub(skill.name, '2'), origin: { version: '2' },
    }),
  } });
  const { library, remote } = base;
  const local = (...parts) => path.join(library.directory, ...parts);
  const git = (...args) => remote.git(...args).toString().trim();
  const tip = () => git('rev-parse', 'HEAD');
  const files = () => git('ls-tree', '-r', '--name-only', 'HEAD').split('\n');
  const catalog = () => yaml.parse(git('show', 'HEAD:' + catalogName));
  const command = (...args) => execFileSync('git', ['-C', library.directory, ...args], {
    env: { ...process.env, GIT_CONFIG_GLOBAL: path.join(base.tmp, 'no-global'), GIT_CONFIG_NOSYSTEM: '1' },
    encoding: 'utf8',
  }).trim();
  const install = async (source, tag = 'design') => {
    const state = await library.install(source, tag);
    return state.skills.at(-1);
  };
  const update = async (id) => {
    await library.checkUpdates();
    const preview = await library.previewUpdate(id);
    return library.applyUpdate(id, preview.token);
  };
  return { ...base, calls, git, tip, files, catalog, command, local, install, update };
}

// Recreate the original directory-sync checkout, including its baseline, without
// running an older app, invoking the user's Git config or contacting GitHub.
async function seedLegacy(device, { seed = true } = {}) {
  const { root, local, command, remote, git, connection } = device;
  const index = path.join(root, 'library.json');
  const state = JSON.parse(await fs.readFile(index, 'utf8'));
  const bytes = Buffer.from(yaml.stringify(portableState(state), { lineWidth: 0 }));
  await fs.writeFile(local(catalogName), bytes);
  if (seed) {
    const contents = {};
    for (const file of await fs.readdir(local(), { recursive: true })) {
      if ((await fs.lstat(local(file))).isFile()) contents[file.split(path.sep).join('/')] = await fs.readFile(local(file));
    }
    await remote.seed(contents);
  }
  command('init', '-q', '-b', 'main');
  command('remote', 'add', 'origin', 'https://github.com/sample/skills-father-backup.git');
  command('fetch', '-q', git('rev-parse', '--absolute-git-dir'), 'main');
  command('reset', '--mixed', '--quiet', 'FETCH_HEAD');
  const syncedCatalog = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
  await fs.writeFile(index, JSON.stringify({ ...state, syncedCatalog }));
  const settings = JSON.parse(await fs.readFile(connection, 'utf8'));
  await fs.writeFile(connection, JSON.stringify({ ...settings, gitHead: device.tip(), lastSync: new Date(0).toISOString() }));
}

module.exports = { body, device, seedLegacy, provider, hub, github, web, pin, catalogName };
