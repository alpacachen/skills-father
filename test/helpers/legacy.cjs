const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { syncLibrary } = require('../../src/main/services/library-sync.cjs');
const { gitServer } = require('./git.cjs');

async function legacyArchive(library) {
  const index = path.join(library.directory, '..', 'library.json');
  const { tags, skills, presets } = JSON.parse(await fs.readFile(index, 'utf8'));
  const files = [];
  for (const skill of skills) {
    const root = path.join(library.directory, skill.name);
    for (const entry of await fs.readdir(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      files.push({ skill: skill.id, path: path.relative(root, file).split(path.sep).join('/'),
        executable: !!((await fs.stat(file)).mode & 0o100), data: await fs.readFile(file, 'base64') });
    }
  }
  return gzipSync(JSON.stringify({ format: 'skills-father:1', state: { tags, skills, presets }, files }));
}

async function importLegacy(t, library, bytes, agents) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-legacy-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const server = await gitServer(dir);
  await server.seed({ 'skills-father.snapshot.json.gz': bytes });
  return syncLibrary({ library, installedAgents: async () => agents, login: 'sample', repository: 'skills-father-backup',
    branch: 'main', token: 'fake-token', request: server.request, beforePush: async () => {} });
}

module.exports = { legacyArchive, importLegacy };
