const fs = require('node:fs/promises');
const { constants, createReadStream, createWriteStream } = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { headerWindow, maxManifestBytes, parseManifest, readHeader } = require('./skill-manifest.cjs');
const { fromBuffer } = require('yauzl-promise');
const { hubManifest } = require('./skillhub.cjs');
const { tarEntries } = require('./tar-entries.cjs');
const { websitePackage, writeWebsiteFiles } = require('./site-skills.cjs');
const {
  canonical, download, gitSha, ignored, maxPackageBytes, preferredGitHubSkillFolder, readBytes,
  repository, safePath, skillArchive, slug, sourceKey, validRef, websiteFromKey, websiteSource,
} = require('./skill-download.cjs');

const maxDocumentBytes = 1024 * 1024;
const maxImageBytes = 4 * 1024 * 1024;
const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const skillHubIconOrigins = new Set([
  'https://skillhub-1388575217.cos.accelerate.myqcloud.com',
  'https://cloudcache.tencent-cloud.com',
  'https://raw.githubusercontent.com',
  'https://avatars.githubusercontent.com',
]);

function installSource(provider, row) {
  if (provider === 'skillhub' && typeof row?.namespace?.canonicalName === 'string' && canonical.test(row.namespace.canonicalName)
      && typeof row.version === 'string' && slug.test(row.version)) {
    const upstreamUrl = normalizeUpstreamUrl(row.upstream_url);
    const iconUrl = normalizeSkillHubIcon(row.iconUrl);
    return { provider, name: row.namespace.canonicalName, version: row.version,
      ...(upstreamUrl && { upstreamUrl }), ...(iconUrl && { iconUrl }) };
  }
  if (provider === 'skills-sh' && typeof row?.source === 'string' && repository.test(row.source)
      && typeof row.skillId === 'string' && slug.test(row.skillId)) {
    return { provider, repo: row.source, skill: row.skillId };
  }
  if (provider === 'skills-sh') return websiteSource(row?.source, row?.skillId);
  return null;
}

function normalizeSkillHubIcon(value) {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  const url = URL.parse(value);
  return url && skillHubIconOrigins.has(url.origin) && !url.username && !url.password ? url.href : undefined;
}

function normalizeUpstreamUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  const url = URL.parse(value);
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return undefined;
  if (url.hostname === 'github.com' && !url.port) {
    const repo = url.pathname.split('/').slice(1, 3).join('/');
    if (repository.test(repo)) return `https://github.com/${repo.replace(/\.git$/i, '')}`;
  }
  return url.href;
}

function skillSourceUrl(key, upstreamUrl) {
  if (typeof key !== 'string') return undefined;
  const website = websiteFromKey(key);
  if (website) return `https://${website.host}`;
  if (key.startsWith('skillhub:')) {
    const name = key.slice('skillhub:'.length);
    return normalizeUpstreamUrl(upstreamUrl) ?? (canonical.test(name) ? `https://skillhub.cn/skills/${name}` : undefined);
  }
  if (key.startsWith('github:')) {
    const source = key.slice('github:'.length);
    const repo = source.slice(0, source.lastIndexOf('/'));
    if (repository.test(repo)) return `https://github.com/${repo}`;
  }
}

function skillPresentation(key, upstreamUrl, storedIcon) {
  const sourceUrl = skillSourceUrl(key, upstreamUrl);
  const name = typeof key === 'string' && key.startsWith('skillhub:') ? key.slice('skillhub:'.length) : '';
  const github = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/.exec(sourceUrl || '');
  const publisher = canonical.test(name) ? name : github?.slice(1).join('/') ?? websiteFromKey(key)?.host;
  const iconUrl = name ? normalizeSkillHubIcon(storedIcon) : undefined;
  return { ...(sourceUrl && { sourceUrl }), ...(publisher && { publisher }),
    ...(github && { githubAuthor: github[1] }), ...(iconUrl && { iconUrl }) };
}

async function readManifest(entry, hubSlug) {
  if (entry.uncompressedSize > maxPackageBytes) return null;
  const header = await readHeader(await entry.openReadStream());
  return parseManifest(header) ?? (hubSlug ? hubManifest(header, hubSlug) : null);
}

async function localManifest(file) {
  const stream = createReadStream(file, { flags: constants.O_RDONLY | (constants.O_NOFOLLOW || 0) });
  const parsed = parseManifest(await readHeader(stream));
  if (!parsed || !safePath(parsed.metadata.name)) {
    throw Object.assign(new Error('Check the Markdown header and skill name. The YAML header must fit within 128 KiB.'), {
      code: 'INVALID_SKILL_MANIFEST',
    });
  }
  return parsed.metadata;
}

function entryType(entry) {
  return (entry.externalFileAttributes >>> 16) & 0o170000;
}

async function openArchive(source, blob) {
  if (blob.length > maxPackageBytes) throw new Error('The skill package or file exceeds the size limit.');
  const compressedTar = source.provider === 'well-known' && blob[0] === 0x1f && blob[1] === 0x8b;
  const zip = compressedTar ? await tarEntries(blob) : await fromBuffer(blob, {
    strictFilenames: true, supportMacArchive: false,
  }).catch((error) => {
    if (source.provider === 'well-known') throw new Error('The website returned an invalid skill archive.');
    throw error;
  });
  try {
    const files = [];
    let count = 0;
    for await (const entry of zip) {
      if (++count > 25000) throw new Error('The source archive contains too many files.');
      if (entry.filename.endsWith('/')) continue;
      const filename = source.provider === 'skills-sh' ? entry.filename.slice(entry.filename.indexOf('/') + 1) : entry.filename;
      if (!filename || filename.split('/').some((name) => ignored.has(name))) continue;
      files.push({ filename, entry });
    }
    const manifests = files.filter(({ filename, entry }) => path.posix.basename(filename) === 'SKILL.md' && entryType(entry) !== 0o120000);
    return { zip, files, manifests };
  } catch (error) {
    await zip.close();
    throw error;
  }
}

async function listArchive(source, blob) {
  const { zip, manifests } = await openArchive(source, blob);
  try {
    const entries = [];
    let total = 0;
    for (const { filename, entry } of manifests) {
      if (!safePath(filename) || entry.uncompressedSize > maxPackageBytes) continue;
      total += Math.min(entry.uncompressedSize, headerWindow);
      if (total > maxPackageBytes || entries.length >= 2000) throw new Error('The source archive contains too many files.');
      const item = await readManifest(entry);
      if (!item || !safePath(item.metadata.name)) continue;
      const folder = path.posix.dirname(filename);
      entries.push({ ...item.metadata, folder: folder === '.' ? '' : folder });
    }
    return entries;
  } finally { await zip.close(); }
}

async function inspectPackage(source, blob) {
  const { zip, files, manifests } = await openArchive(source, blob);
  try {
    const expected = source.provider !== 'skillhub' ? source.skill : source.name.split('/')[1];
    let candidates = manifests.filter(({ filename }) => path.posix.basename(path.posix.dirname(filename)) === expected);
    if (source.provider !== 'skillhub' && typeof source.folder === 'string') {
      candidates = manifests.filter(({ filename }) => filename === (source.folder ? `${source.folder}/SKILL.md` : 'SKILL.md'));
      if (!candidates.length) throw new Error('Couldn’t identify a single matching skill in the package.');
    } else if (source.provider === 'skillhub') {
      const rootManifest = manifests.find(({ filename }) => filename === 'SKILL.md');
      if (rootManifest) candidates = [rootManifest];
      else if (manifests.length === 1) candidates = manifests;
    }
    const matched = [];
    if (source.provider === 'skills-sh' && source.folder === undefined && candidates.length > 1) {
      const folder = preferredGitHubSkillFolder(candidates.map(({ filename }) => path.posix.dirname(filename)), expected);
      const preferred = candidates.filter(({ filename }) => folder && filename === `${folder}/SKILL.md`);
      if (preferred.length === 1) {
        const [candidate] = preferred;
        const manifest = await readManifest(candidate.entry);
        if (manifest) matched.push({ ...candidate, ...manifest });
      }
    }
    if (!matched.length) {
      for (const candidate of candidates.length ? candidates : manifests.slice(0, 250)) {
        const manifest = await readManifest(candidate.entry, source.provider === 'skillhub' ? expected : undefined);
        if (!manifest && candidates.length === 1) {
          throw new Error('Check the Markdown header and skill name. The YAML header must fit within 128 KiB.');
        }
        if (!manifest || (!candidates.length && manifest.metadata.name !== expected)) continue;
        matched.push({ ...candidate, ...manifest });
        if (matched.length > 1) break;
      }
    }
    if (matched.length !== 1) throw new Error('Couldn’t identify a single matching skill in the package.');
    const selected = matched[0];
    if (source.provider === 'well-known' && selected.metadata.name !== expected) {
      throw new Error('The website returned a different skill. Check the source and try again.');
    }
    const folder = path.posix.dirname(selected.filename);
    const prefix = folder === '.' ? '' : `${folder}/`;
    return { zip, selected, prefix, files };
  } catch (error) {
    await zip.close();
    throw error;
  }
}

async function extractSkill(source, blob, destination) {
  const { zip, selected, prefix, files } = await inspectPackage(source, blob);
  try {
    let total = 0;
    let written = 0;
    const paths = new Set();
    for (const { filename, entry } of files) {
      if (!filename.startsWith(prefix)) continue;
      const relative = filename.slice(prefix.length);
      if (!safePath(relative) || (entryType(entry) && entryType(entry) !== 0o100000)) throw new Error('The skill package contains an unsupported file path or link.');
      if (paths.has(relative.normalize('NFC').toLowerCase())) throw new Error('The skill package contains duplicate paths.');
      paths.add(relative.normalize('NFC').toLowerCase());
      if (++written > 2000 || total + entry.uncompressedSize > maxPackageBytes) throw new Error('The skill content exceeds the size limit.');
      const file = path.join(destination, ...relative.split('/'));
      await fs.mkdir(path.dirname(file), { recursive: true });
      const input = await entry.openReadStream();
      if (selected.insertion && entry === selected.entry) {
        const { offset, bytes } = selected.insertion;
        const body = await readBytes(input, maxPackageBytes - total - bytes.length);
        total += body.length + bytes.length;
        await fs.writeFile(file, Buffer.concat([body.subarray(0, offset), bytes, body.subarray(offset)]), { flag: 'wx' });
        continue;
      }
      input.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxPackageBytes) input.destroy(new Error('The skill content exceeds the size limit.'));
      });
      await pipeline(input, createWriteStream(file, { flags: 'wx', mode: (entry.externalFileAttributes >>> 16) & 0o100 ? 0o755 : 0o644 }));
    }
    const origin = source.provider === 'skillhub'
      ? { version: source.version }
      : { folder: prefix.slice(0, -1), ...(source.ref && { ref: source.ref }), ...(gitSha.test(zip.comment || '') ? { revision: zip.comment } : {}) };
    return { ...selected.metadata, origin };
  } finally {
    await zip.close();
  }
}

async function downloadSkill(source, directory) {
  if (source?.provider === 'well-known') {
    const bundle = await websitePackage(source, 'install');
    const metadata = bundle.blob ? await extractSkill(source, bundle.blob, directory) : await writeWebsiteFiles(bundle, directory);
    return { ...metadata, origin: { version: bundle.version } };
  }
  const { selection, blob, scope } = await skillArchive(source);
  const metadata = await extractSkill(selection, blob, directory);
  if (scope) {
    metadata.origin = { ...scope, ...(source.ref && { ref: source.ref }), ...(source.revision && { revision: source.revision }) };
  }
  return metadata;
}

/** @returns {Promise<import('../../shared/types').SkillFile>} */
async function previewFile(file, size, openStream) {
  const imageType = imageTypes[path.extname(file).toLowerCase()];
  const limit = imageType ? maxImageBytes : maxDocumentBytes;
  if (size > limit) return { kind: 'large' };
  const bytes = await readBytes(await openStream(), limit);
  if (imageType) return { kind: 'image', url: `data:${imageType};base64,${bytes.toString('base64')}` };
  if (bytes.includes(0)) return { kind: 'binary' };
  try {
    return { kind: 'text', text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
  } catch {
    return { kind: 'binary' };
  }
}

async function readMarketSkill(source) {
  if (source?.provider === 'well-known') {
    const bundle = await websitePackage(source, 'preview');
    if (bundle.blob) return readArchiveSkill(source, bundle.blob);
    if (!bundle.files || !bundle.read) throw new Error('Couldn’t find this skill file.');
    return {
      entry: 'SKILL.md', files: bundle.files, close: bundle.close,
      async read(file) {
        if (!bundle.files.includes(file)) throw new Error('Couldn’t find this skill file.');
        const bytes = await bundle.read(file);
        return previewFile(file, bytes.length, () => [bytes]);
      },
    };
  }
  const { selection, blob } = await skillArchive(source);
  return readArchiveSkill(selection, blob);
}

async function readArchiveSkill(selection, blob) {
  const { zip, selected, prefix, files } = await inspectPackage(selection, blob);
  const entries = new Map();
  try {
    for (const { filename, entry } of files) {
      if (!filename.startsWith(prefix) || (entryType(entry) && entryType(entry) !== 0o100000)) continue;
      const relative = filename.slice(prefix.length);
      if (!safePath(relative)) continue;
      if (entries.has(relative)) throw new Error('The skill package contains duplicate paths.');
      entries.set(relative, entry);
    }
    const entry = selected.filename.slice(prefix.length);
    return {
      entry,
      files: [...entries.keys()].sort(),
      async read(file) {
        const item = entries.get(file);
        if (!item) throw new Error('Couldn’t find this skill file.');
        return previewFile(file, item.uncompressedSize, () => item.openReadStream());
      },
      close: () => zip.close(),
    };
  } catch (error) {
    await zip.close();
    throw error;
  }
}

async function localSkillLocation(location, allowFlat = false) {
  if (typeof location !== 'string' || !path.isAbsolute(location)) throw new Error('Couldn’t find the local SKILL.md.');
  const stat = await fs.stat(location).catch(() => null);
  const file = stat?.isDirectory() ? path.join(location, 'SKILL.md') : location;
  const entry = path.basename(file);
  const bundle = entry.toLowerCase() === 'skill.md';
  if ((!bundle && !(allowFlat && /\.md$/i.test(entry))) || !(await fs.lstat(file).catch(() => null))?.isFile()) {
    throw new Error('Couldn’t find the local SKILL.md.');
  }
  return { root: await fs.realpath(path.dirname(file)), entry, bundle };
}

async function readLocalSkill(location, allowFlat = false) {
  const { root, entry, bundle } = await localSkillLocation(location, allowFlat);
  const files = new Set();
  let count = 0;

  async function walk(dir, prefix = '') {
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      if (++count > 25000) throw new Error('The skill folder contains too many files to preview.');
      const relative = prefix + item.name;
      if (ignored.has(item.name) || !safePath(relative)) continue;
      if (item.isDirectory()) await walk(path.join(dir, item.name), relative + '/');
      else if (item.isFile()) files.add(relative);
    }
  }
  if (bundle) await walk(root);
  else files.add(entry);
  return {
    entry,
    files: [...files].sort(),
    async read(relative) {
      if (!files.has(relative)) throw new Error('Couldn’t find this skill file.');
      const target = await fs.realpath(path.join(root, ...relative.split('/')));
      const inside = path.relative(root, target);
      if (!safePath(inside.split(path.sep).join('/'))) throw new Error('Couldn’t find this skill file.');
      const stat = await fs.lstat(target);
      if (!stat.isFile()) throw new Error('Couldn’t find this skill file.');
      return previewFile(relative, stat.size, () => createReadStream(target));
    },
  };
}

async function copyLocalSkill(location, allowFlat, destination) {
  const { root, entry, bundle } = await localSkillLocation(location, allowFlat).catch(() => {
    throw new Error('Couldn’t find the original skill files.');
  });
  const staging = await fs.realpath(destination);
  const relativeStaging = path.relative(root, staging);
  if (bundle && !path.isAbsolute(relativeStaging) && relativeStaging.split(path.sep)[0] !== '..') {
    throw new Error('The library folder cannot be imported into itself.');
  }
  const paths = new Set();
  let total = 0;

  async function copy(file, relative, stat) {
    const key = relative.normalize('NFC').toLowerCase();
    if (!stat.isFile() || !safePath(relative)) throw new Error('The skill package contains an unsupported file path or link.');
    if (paths.has(key)) throw new Error('The skill package contains duplicate paths.');
    paths.add(key);
    if (paths.size > 2000 || total + stat.size > maxPackageBytes) throw new Error('The skill content exceeds the size limit.');
    const target = path.join(staging, ...relative.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const current = await handle.stat();
      if (!current.isFile() || current.dev !== stat.dev || current.ino !== stat.ino) throw new Error('The original skill files changed. Try again.');
      const bytes = await readBytes(handle.createReadStream({ autoClose: false }), maxPackageBytes - total);
      total += bytes.length;
      await fs.writeFile(target, bytes, { flag: 'wx', mode: stat.mode & 0o100 ? 0o755 : 0o644 });
    } finally {
      await handle.close();
    }
  }

  async function walk(directory, prefix = '') {
    if (path.relative(directory, await fs.realpath(directory))) throw new Error('The skill package contains an unsupported file path or link.');
    for (const name of await fs.readdir(directory)) {
      if (ignored.has(name)) continue;
      const relative = prefix + name;
      if (!safePath(relative)) throw new Error('The skill package contains an unsupported file path or link.');
      const file = path.join(directory, name);
      const stat = await fs.lstat(file);
      if (stat.isDirectory()) await walk(file, `${relative}/`);
      else await copy(file, relative, stat);
    }
  }

  const manifest = path.join(staging, 'SKILL.md');
  if (bundle) await walk(root);
  else {
    const file = path.join(root, entry);
    await copy(file, 'SKILL.md', await fs.lstat(file));
  }
  return localManifest(manifest);
}

module.exports = {
  download, listArchive, validRef, localManifest, parseManifest, maxManifestBytes, readArchiveSkill, ignored, copyLocalSkill, downloadSkill, extractSkill, installSource, localSkillLocation, normalizeSkillHubIcon, normalizeUpstreamUrl, readLocalSkill, readMarketSkill,
  skillPresentation, sourceKey, safePath, gitSha, maxPackageBytes, preferredGitHubSkillFolder,
};
