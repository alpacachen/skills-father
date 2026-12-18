const fs = require('node:fs/promises');
const { constants, createReadStream } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { describeLocal, findBundles } = require('./organizer.cjs');
const { parseRepository, sourceRecords } = require('./source-records.cjs');
const { download, listArchive, extractSkill, readArchiveSkill, sourceKey } = require('./skill-package.cjs');
const { temporaryFile } = require('./temporary-files.cjs');
const { includesPath, physicalRoot } = require('./deployment.cjs');
const { readSkillFiles } = require('./skill-updates.cjs');
const { compareDirectories } = require('./file-diff.cjs');

const expired = 'This import preview expired. Open the source again.';
const lifetime = 30 * 60_000;

async function archiveEntries(archive, repository) {
  const source = repository ? { provider: 'skills-sh', repo: repository.repo, ref: repository.ref } : { provider: 'archive' };
  const entries = await listArchive(source, archive);
  return entries.flatMap(({ name, description, folder }) => {
    if (repository?.folder && folder !== repository.folder && !folder.startsWith(repository.folder + '/')) return [];
    const selected = { ...source, skill: name, folder };
    return [{
      id: randomUUID(), name, description, folder,
      ...(repository && { source: selected, key: sourceKey(selected) }),
      read: () => readArchiveSkill(selected, archive),
      load: async (dir) => {
        const meta = await extractSkill(selected, archive, dir);
        if (!repository) return { name, description };
        return { ...meta, origin: { ...meta.origin, explicit: true } };
      },
    }];
  });
}

async function localEntries(input, root, context) {
  if (typeof input !== 'string' || !path.isAbsolute(input)) throw new Error('Choose a skill folder or a ZIP file.');
  const stat = await fs.lstat(input);
  const resolved = await fs.realpath(input);
  if (includesPath(await physicalRoot(root), resolved) || includesPath(resolved, await physicalRoot(root))) {
    throw new Error('The library folder cannot be imported into itself.');
  }
  if (stat.isFile() && /\.(zip|skill)$/i.test(input)) {
    // Import the same bytes the user inspected, even if the source changes.
    return { archive: await temporaryFile(() => createReadStream(input, {
      flags: constants.O_RDONLY | (constants.O_NOFOLLOW || 0),
    })) };
  }
  if (!stat.isDirectory()) throw new Error('Choose a skill folder or a ZIP file.');
  const records = await sourceRecords(context);
  const result = [];
  for (const file of await findBundles(resolved)) {
    const local = await describeLocal(file);
    const hint = await records.match(local.root, local.name);
    result.push({ ...local, id: randomUUID(), hint, folder: path.relative(resolved, local.root).split(path.sep).join('/') });
  }
  return { entries: result };
}

// Only main knows filesystem paths and holds archives. The renderer gets
// short-lived entry IDs and cannot use the preview API to read arbitrary paths.
function createImportSessions({ root, context, request = fetch }) {
  const sessions = new Map();

  async function close(token) {
    const current = sessions.get(token);
    if (!current) return;
    sessions.delete(token);
    clearTimeout(current.timer);
    await current.release?.().catch(() => {});
  }

  function open(kind, entries, { issues = [], repository, detected, release } = {}) {
    if (kind !== 'organize' && !entries.length) throw new Error('No valid skills were found in this source.');
    const token = randomUUID();
    const timer = setTimeout(() => void close(token), lifetime).unref();
    const session = { token, kind, entries, issues, repository, detected, release, timer, expires: Date.now() + lifetime };
    sessions.set(token, session);
    if (sessions.size > 4) void close(sessions.keys().next().value);
    return {
      token, kind, repository,
      entries: entries.map(({ id, name, description, folder, key, placements, variants, copies, hint, inLibrary, libraryId }) =>
        ({ id, name, description, folder, key, placements, variants, copies, hint, inLibrary, libraryId })),
      issues: issues.map(({ cleanup, ...issue }) => ({ ...issue, canClean: !!cleanup })),
    };
  }

  async function openArchive(archive, repository) {
    try {
      const entries = await archiveEntries(archive.file, repository);
      return open(repository ? 'github' : 'file', entries, { repository, release: archive.close });
    } catch (error) {
      await archive.close();
      throw error;
    }
  }

  function session(token) {
    const current = sessions.get(token);
    if (!current || current.expires < Date.now()) {
      void close(token);
      throw new Error(expired);
    }
    return current;
  }

  function select(token, id) {
    const entry = session(token).entries.find((entry) => entry.id === id);
    if (!entry) throw new Error(expired);
    return entry;
  }

  async function compare(token, left, right, libraryDir) {
    const a = select(token, left);
    const b = right ? select(token, right) : null;
    if (b && a.name !== b.name) throw new Error('Only versions of the same skill can be compared.');
    await fs.mkdir(root, { recursive: true });
    const stage = await fs.mkdtemp(path.join(root, '.diff-'));
    async function unpack(entry, name) {
      const dest = path.join(stage, name);
      await fs.mkdir(dest);
      await entry.load(dest);
      if (entry.digest && (await readSkillFiles(dest)).digest !== entry.digest) throw new Error('The skill files changed. Scan again before importing.');
      return dest;
    }
    try {
      const first = b ? await unpack(a, 'before') : libraryDir;
      return await compareDirectories(first, await unpack(b || a, 'after'));
    } finally {
      await fs.rm(stage, { recursive: true, force: true });
    }
  }

  return {
    open, session, select, compare,
    close,
    clear: () => Promise.all([...sessions.keys()].map(close)),
    async github(input) {
      const repository = parseRepository(input);
      return openArchive(await download({ provider: 'skills-sh', ...repository }, request), repository);
    },
    async local(file) {
      const { archive, entries } = await localEntries(file, root, context);
      return archive ? openArchive(archive) : open('file', entries);
    },
  };
}

module.exports = { createImportSessions, archiveEntries };
