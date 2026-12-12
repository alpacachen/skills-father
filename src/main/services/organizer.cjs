const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { deploymentRoot, diskRoots, allowsFlatSkills } = require('./agents.cjs');
const { localSkillTrashTarget } = require('./inventory.cjs');
const { readSkillFiles } = require('./skill-updates.cjs');
const { copyLocalSkill, localSkillLocation, localManifest, readLocalSkill, ignored } = require('./skill-package.cjs');
const { getStat, includesPath, physicalRoot, resolveRoots, sharesRoot } = require('./deployment.cjs');
const { sourceRecords } = require('./source-records.cjs');

const changed = 'The skill files changed. Scan again before importing.';

async function describeLocal(file, flat = false) {
  const { root, entry, bundle } = await localSkillLocation(file, flat);
  const metadata = await localManifest(path.join(root, entry));
  const { digest } = await readSkillFiles(root, { local: true, flat: bundle ? undefined : entry });
  return {
    ...metadata, root, digest,
    read: () => readLocalSkill(file, flat),
    load: (directory) => copyLocalSkill(file, flat, directory),
  };
}

async function verifyOriginal(source, context, libraryRoot) {
  const { agent, file, original, dev, ino, isLink, digest } = source;
  const current = await localSkillTrashTarget(agent, file, libraryRoot, context).catch(() => null);
  if (!current || current.dev !== dev || current.ino !== ino || current.isLink !== isLink) throw new Error(changed);
  const parent = await fs.realpath(path.dirname(current.target));
  if (path.relative(path.join(parent, path.basename(current.target)), original)) throw new Error(changed);
  const entry = await describeLocal(file, allowsFlatSkills(agent));
  if (entry.digest !== digest) throw new Error(changed);
}

// Descend through real grouping folders. A directory with its own manifest is
// a single bundle, including any children (examples, scripts or nested skills).
async function findBundles(root, { flat = false, follow = false, issue = () => {} } = {}) {
  const found = [];
  let visited = 0;
  async function walk(dir, level, linked = false) {
    const entry = path.join(dir, 'SKILL.md');
    const stat = await getStat(entry);
    if (stat) {
      if (stat.isFile()) found.push(entry);
      else issue('invalid', entry);
      return;
    }
    if (linked || level >= 7) return;
    const children = await fs.readdir(dir, { withFileTypes: true });
    for (const item of children) {
      if (++visited > 25000) throw new Error('The skill folder contains too many files to preview.');
      if (ignored.has(item.name) || item.name.startsWith('.') && (follow || !['.agents', '.claude', '.codex'].includes(item.name))) continue;
      const file = path.join(dir, item.name);
      const link = item.isSymbolicLink();
      if (link && !follow) continue;
      const target = link ? await fs.stat(file).catch((e) => e.code === 'ENOENT' ? null : false) : item;
      if (!target) {
        if (level === 0) issue(target === null ? 'broken' : 'unreadable', file);
        continue;
      }
      if (target.isDirectory()) {
        const start = found.length;
        try {
          await walk(file, level + 1, link);
          if (follow && level === 0 && start === found.length) issue('missing', file);
        } catch (e) {
          if (visited > 25000) throw e;
          issue('unreadable', file);
        }
      } else if (flat && !level && target.isFile() && !link && /\.md$/i.test(file)) found.push(file);
    }
  }
  await walk(root, 0);
  return found;
}

async function scanLocal({ detected, context, libraryRoot, managed }) {
  const [records, roots, protectedPath] = await Promise.all([
    sourceRecords(context), resolveRoots(context, path.join(libraryRoot, 'skills')), physicalRoot(libraryRoot),
  ]);
  const folders = new Map();
  const items = new Map();
  const issues = [];
  const seen = new Map();
  const managedLinks = new Set(Object.values(managed.links).flatMap((entries) => Object.values(entries)));
  for (const agent of detected) {
    for (const dir of diskRoots(agent, context)) {
      const real = await fs.realpath(dir).catch(() => null);
      if (!real || includesPath(protectedPath, real)) continue;
      const group = folders.get(real) || { readers: [], dir, real };
      group.readers.push(agent);
      const own = deploymentRoot(agent, context);
      if (own && !path.relative(own, dir) && !sharesRoot(roots, agent, real)) {
        group.owner = agent;
        group.dir = dir;
      }
      folders.set(real, group);
    }
  }

  for (const { readers, dir, real, owner } of folders.values()) {
    const flat = readers.some(allowsFlatSkills);
    const pending = [];
    const issue = (kind, file, reason) => pending.push({ kind, file, reason });
    const files = await findBundles(dir, { flat, follow: true, issue }).catch(() => {
      issue('unreadable', dir);
      return [];
    });
    for (const file of files) {
      const resolved = await fs.realpath(file).catch(() => null);
      if (!resolved || includesPath(protectedPath, resolved)) continue;
      try {
        if (!seen.has(resolved)) seen.set(resolved, await describeLocal(file, flat));
        const local = seen.get(resolved);
        const key = local.name + ':' + local.digest;
        let item = items.get(key);
        if (!item) {
          const hint = await records.match(local.root, local.name);
          item = { ...local, id: randomUUID(), placements: [], originals: [], hint, copies: new Set() };
          items.set(key, item);
        }
        const current = owner && await localSkillTrashTarget(owner, file, libraryRoot, context).catch(() => null);
        const manageable = current && (current.target !== file || path.basename(file) !== 'SKILL.md')
          && !managedLinks.has(current.target) && !path.relative(real, await fs.realpath(dir));
        const placement = { file, readers, owner, replace: !!manageable, link: !!current?.isLink };
        item.placements.push(placement);
        item.copies.add(resolved);
        if (!item.hint) item.hint = await records.match(local.root, local.name);
        if (manageable) {
          const { dev, ino, isLink, target } = current;
          const original = path.join(await fs.realpath(path.dirname(target)), path.basename(target));
          if (includesPath(real, original) && original !== real) {
            item.originals.push({ agent: owner, file, original, dev, ino, isLink, digest: local.digest });
          } else placement.replace = false;
        }
      } catch (error) {
        // Show controlled diagnostics only. YAML and filesystem errors may
        // contain excerpts from private files or unrelated absolute paths.
        if (['INVALID_SKILL_MANIFEST', 'UNSUPPORTED_SKILL_CONTENT'].includes(error.code)) {
          issue('invalid', file, error.message);
        } else issue('unreadable', file);
      }
    }
    for (const { kind, file, reason } of pending) {
      const entry = { id: randomUUID(), kind, file, readers, owner, ...(reason && { reason }) };
      if (kind === 'broken' && owner && !managedLinks.has(file) && path.dirname(file) === dir) {
        const stat = await getStat(file);
        if (stat?.isSymbolicLink()) {
          entry.cleanup = { real, dev: stat.dev, ino: stat.ino, link: await fs.readlink(file) };
        }
      }
      issues.push(entry);
    }
  }

  const entries = [...items.values()];
  const counts = new Map();
  for (const { name } of entries) counts.set(name, (counts.get(name) || 0) + 1);
  const byName = new Map(managed.skills.map((skill) => [skill.name, skill]));
  const digests = new Map();
  for (const item of entries) {
    item.copies = item.copies.size;
    item.variants = counts.get(item.name);
    const already = byName.get(item.name);
    if (already) {
      if (!digests.has(item.name)) {
        const stored = await readSkillFiles(path.join(libraryRoot, 'skills', item.name)).catch(() => null);
        digests.set(item.name, stored?.digest);
      }
      item.libraryId = already.id;
      item.inLibrary = digests.get(item.name) === item.digest ? 'same' : 'different';
    }
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { entries, issues };
}

async function verifyBroken(entry, context, managed) {
  const { cleanup, owner, file } = entry;
  if (!cleanup || !owner || path.dirname(file) !== deploymentRoot(owner, context)
     || Object.values(managed.links).some((entries) => Object.values(entries).includes(file))) throw new Error(changed);
  const stat = await getStat(file);
  if (!stat?.isSymbolicLink() || stat.dev !== cleanup.dev || stat.ino !== cleanup.ino
      || await fs.readlink(file) !== cleanup.link || await fs.realpath(path.dirname(file)) !== cleanup.real) throw new Error(changed);
  try { await fs.stat(file); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  throw new Error(changed);
}

module.exports = { scanLocal, describeLocal, findBundles, verifyOriginal, verifyBroken };
