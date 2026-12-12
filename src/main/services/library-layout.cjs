const fs = require('node:fs/promises');
const path = require('node:path');
const { readJson, writeJson } = require('./json-store.cjs');
const { safePath } = require('./skill-package.cjs');

function namedPath(directory, { name }) {
  if (!safePath(name) || name.includes('/') || name.toLowerCase() === '.git') throw new Error('Invalid library folder name.');
  return path.join(directory, name);
}

function legacyPath(directory, skill) {
  if (!/^[a-f0-9-]{36}$/i.test(skill.id)) throw new Error('Invalid legacy skill ID.');
  return namedPath(path.join(directory, skill.id), skill);
}

// Persist the exact links we verified before moving anything. An interrupted
// migration can then resume even between unlink and symlink on Windows.
async function migrateLayout({ root, directory, state, getStat, ownsLink, changeLink }) {
  const journal = path.join(root, '.pending-library-layout.json');
  let plan = await readJson(journal);
  if (!plan) {
    plan = [];
    for (const skill of state.skills) {
      const previous = legacyPath(directory, skill);
      const target = namedPath(directory, skill);
      const old = await getStat(previous);
      if (!old) continue;
      if (!old.isDirectory() || !(await getStat(path.dirname(previous)))?.isDirectory() || await getStat(target)) {
        throw new Error(`Cannot move the skill into its own folder: ${skill.name}`);
      }
      const links = [];
      for (const group of Object.values(state.links)) {
        const file = group[skill.id];
        if (file && await ownsLink(file, previous, await getStat(file))) links.push(file);
      }
      plan.push({ previous, target, links });
    }
    if (!plan.length) return;
    await writeJson(journal, plan);
  }

  async function move({ previous, target, links }) {
    if (await getStat(previous)) {
      if (await getStat(target)) throw new Error('A library folder already exists at the migration destination.');
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rename(previous, target);
    }
    if (!(await getStat(target))?.isDirectory()) throw new Error('A library folder is missing during migration.');
    for (const file of links) {
      const stat = await getStat(file);
      if (await ownsLink(file, target, stat)) continue;
      if (stat) await changeLink({ file, target: previous, create: false });
      await changeLink({ file, target, create: true });
    }
  }

  try {
    for (const item of plan) await move(item);
  } catch (error) {
    for (const { previous, target, links } of plan.reverse()) await move({ previous: target, target: previous, links });
    await fs.rm(journal);
    throw error;
  }
  for (const { previous } of plan) {
    await fs.rmdir(path.dirname(previous)).catch((error) => {
      if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error;
    });
  }
  await fs.rm(journal);
}

module.exports = { namedPath, legacyPath, migrateLayout };
