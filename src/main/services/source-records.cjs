const fs = require('node:fs/promises');
const path = require('node:path');
const { safePath, sourceKey, validRef } = require('./skill-package.cjs');

function parseRepository(input) {
  const invalid = () => { throw new Error('Enter a GitHub repository URL or owner/repo.'); };
  if (typeof input !== 'string' || !input.trim() || input.length > 1024) return invalid();
  const raw = input.trim().replace(/^(?:git@github\.com:|(?:https?:\/\/)?(?:www\.)?github\.com\/)/i, 'https://github.com/');
  const url = URL.parse(raw.startsWith('https://') ? raw : 'https://github.com/' + raw);
  if (!url || url.origin !== 'https://github.com' || url.username || url.password || /\\|(?:^|\/)\.{1,2}(?:\/|$)|%2e/i.test(raw)) return invalid();
  let parts;
  try { parts = url.pathname.replace(/\/+$/, '').slice(1).split('/').map(decodeURIComponent); }
  catch { return invalid(); }
  const [owner, repository, kind, ref, ...nested] = parts;
  if (!owner || !repository) return invalid();
  const repo = (owner + '/' + repository.replace(/\.git$/i, '')).toLowerCase();
  try { sourceKey({ provider: 'skills-sh', repo, skill: 'check' }); } catch { return invalid(); }
  if (!kind) return { repo };
  if (!['tree', 'blob'].includes(kind) || !validRef(ref)) return invalid();
  if (kind === 'blob' && nested.pop() !== 'SKILL.md') return invalid();
  const folder = nested.join('/');
  if (folder && !safePath(folder)) return invalid();
  return { repo, ref, folder };
}

function suggestion(url, file, branch) {
  try {
    const match = parseRepository(url);
    if (typeof file === 'string') {
      const folder = file.replaceAll('\\', '/').replace(/(^|\/)SKILL\.md$/i, '').replace(/^\.\/|\/$/g, '');
      if (!folder || safePath(folder)) match.folder = folder;
    }
    if (validRef(branch)) match.ref = branch;
    return match;
  } catch { return null; }
}

// Read only the columns needed to suggest an upstream. Skills Manager is
// optional. Never run another tool or modify its database to resolve a source.
async function managerRecords(home) {
  const file = path.join(home, '.skills-manager', 'skills-manager.db');
  if (!(await fs.lstat(file).catch(() => null))?.isFile()) return [];
  let db;
  try {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    db = new DatabaseSync(file, { readOnly: true, allowExtension: false });
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    return db.prepare('SELECT name, central_path, source_ref_resolved, source_ref, source_subpath, source_branch FROM skills LIMIT 10000')
      .all().flatMap((record) => {
        const hint = suggestion(record.source_ref_resolved, record.source_subpath, record.source_branch)
          || suggestion(record.source_ref, record.source_subpath, record.source_branch);
        return hint && typeof record.central_path === 'string' && path.isAbsolute(record.central_path)
          ? [{ hint, dir: record.central_path, name: record.name }] : [];
      });
  } catch { return []; }
  finally { db?.close(); }
}

async function fromGit(directory) {
  for (let root = directory, depth = 0; depth <= 4; root = path.dirname(root), depth++) {
    const config = path.join(root, '.git', 'config');
    const stat = await fs.lstat(config).catch(() => null);
    if (!stat?.isFile() || stat.size > 128 * 1024) continue;
    const data = await fs.readFile(config, 'utf8').catch(() => '');
    const origin = /^\s*\[remote\s+"origin"\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/m.exec(data)?.[1];
    const remote = /^\s*url\s*=\s*([^\s]+)\s*$/m.exec(origin || '')?.[1];
    return suggestion(remote, path.relative(root, directory));
  }
  return null;
}

async function sourceRecords({ home }) {
  const lock = path.join(home, '.agents', '.skill-lock.json');
  const stat = await fs.lstat(lock).catch(() => null);
  const data = stat?.isFile() && stat.size <= 4 * 1024 * 1024
    ? await fs.readFile(lock, 'utf8').then(JSON.parse).catch(() => null) : null;
  const entries = await managerRecords(home);
  for (const [name, entry] of Object.entries(data?.skills || {})) {
    if (!safePath(name) || name.includes('/') || entry?.sourceType !== 'github') continue;
    const hint = suggestion(entry.source, entry.skillPath);
    if (hint) entries.push({ name, dir: path.join(home, '.agents', 'skills', name), hint });
  }
  const byPath = new Map();
  const byName = new Map();
  for (const entry of entries) {
    byPath.set(path.resolve(entry.dir), entry.hint);
    if (!byName.has(entry.name)) byName.set(entry.name, new Map());
    byName.get(entry.name).set(JSON.stringify(entry.hint), entry.hint);
  }
  return {
    async match(directory, name) {
      const resolved = await fs.realpath(directory).catch(() => directory);
      let exact = byPath.get(path.resolve(directory)) || byPath.get(resolved);
      if (!exact) {
        const candidates = entries.filter((entry) => entry.name === name);
        for (const entry of candidates) {
          if (await fs.realpath(entry.dir).catch(() => null) === resolved) { exact = entry.hint; break; }
        }
      }
      return exact || await fromGit(resolved);
    },
    // Name-only matches are suggestions for previously imported copies. They
    // are not evidence of installation, and never establish a binding.
    hints(name) { return [...(byName.get(name)?.values() || [])]; },
  };
}

module.exports = { parseRepository, sourceRecords };
