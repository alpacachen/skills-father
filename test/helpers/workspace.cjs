const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createLibrary } = require('../../src/main/services/library.cjs');
const { deploymentRoot } = require('../../src/main/services/agents.cjs');

function source(skill) {
  return { provider: 'skills-sh', repo: 'owner/example', skill };
}

async function writeSkill(dir, name, content = 'Original') {
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'SKILL.md');
  await fs.writeFile(file, `---\nname: ${name}\ndescription: Example\n---\n${content}\n`);
  return file;
}

async function workspace(t, options = {}) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-workspace-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'library');
  const home = path.join(tmp, 'home');
  const context = { home, env: {}, platform: process.platform };
  const trashed = [];
  const library = createLibrary(root, {
    context,
    trashItem: async (file) => {
      const saved = path.join(tmp, 'trash-' + trashed.length);
      await fs.rename(file, saved);
      trashed.push(saved);
    },
    fetchSkill: async ({ skill, version = '1.0' }, dir) => {
      await writeSkill(dir, skill);
      return { name: skill, description: 'Example', origin: { version } };
    },
    ...options,
  });
  const place = (id, ...parts) => path.join(deploymentRoot(id, context), ...parts);
  const install = (name, tag) => library.install(source(name), tag);
  return { tmp, root, home, library, context, trashed, place, install };
}

module.exports = { workspace, writeSkill, source };
