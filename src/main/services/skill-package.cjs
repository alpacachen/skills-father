const fs = require('node:fs/promises');
const { constants, createReadStream, createWriteStream } = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { parse } = require('yaml');
const { fromBuffer } = require('yauzl-promise');

const part = '[A-Za-z0-9][A-Za-z0-9._-]{0,127}';
const repository = new RegExp(`^${part}/${part}$`);
const canonical = new RegExp(`^@${part}/${part}$`);
const slug = new RegExp(`^${part}$`);
const gitSha = /^[a-f0-9]{40}$/i;
const maxPackageBytes = 64 * 1024 * 1024;
const maxDocumentBytes = 1024 * 1024;
const maxManifestBytes = 128 * 1024;
const maxImageBytes = 4 * 1024 * 1024;
const ignored = new Set(['.git', 'node_modules', '__MACOSX']);
const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const skillHubIconOrigins = new Set([
  'https://skillhub-1388575217.cos.accelerate.myqcloud.com',
  'https://cloudcache.tencent-cloud.com',
  'https://raw.githubusercontent.com',
  'https://avatars.githubusercontent.com',
]);

function installSource(provider, row) {
  if (provider === 'skillhub' && canonical.test(row.namespace?.canonicalName || '') && slug.test(row.version || '')) {
    const upstreamUrl = normalizeUpstreamUrl(row.upstream_url);
    const iconUrl = normalizeSkillHubIcon(row.iconUrl);
    return { provider, name: row.namespace.canonicalName, version: row.version,
      ...(upstreamUrl && { upstreamUrl }), ...(iconUrl && { iconUrl }) };
  }
  if (provider === 'skills-sh' && repository.test(row.source || '') && slug.test(row.skillId || '')) {
    return { provider, repo: row.source, skill: row.skillId };
  }
  return null;
}

function normalizeSkillHubIcon(value) {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  const url = URL.parse(value);
  return url && skillHubIconOrigins.has(url.origin) && !url.username && !url.password ? url.href : undefined;
}

function sourceKey(source) {
  if (source?.provider === 'skillhub' && typeof source.name === 'string' && canonical.test(source.name)
      && typeof source.version === 'string' && slug.test(source.version)) return `skillhub:${source.name.toLowerCase()}`;
  if (source?.provider === 'skills-sh' && typeof source.repo === 'string' && repository.test(source.repo)
      && typeof source.skill === 'string' && slug.test(source.skill)) return `github:${source.repo.toLowerCase()}/${source.skill.toLowerCase()}`;
  throw new Error('该 Skill 暂无可用的安装来源。');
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
  const publisher = canonical.test(name) ? name : github?.slice(1).join('/');
  const iconUrl = name ? normalizeSkillHubIcon(storedIcon) : undefined;
  return { ...(sourceUrl && { sourceUrl }), ...(publisher && { publisher }),
    ...(github && { githubAuthor: github[1] }), ...(iconUrl && { iconUrl }) };
}

async function download(source) {
  const options = { signal: AbortSignal.timeout(40000), redirect: 'manual' };
  let response;
  if (source.provider === 'skillhub') {
    const url = new URL('https://api.skillhub.cn/api/v1/download');
    url.searchParams.set('slug', source.name);
    url.searchParams.set('version', source.version);
    response = await fetch(url, options);
    if (response.status >= 300 && response.status < 400) {
      const target = new URL(response.headers.get('location'), url);
      if (target.origin !== 'https://skillhub-1388575217.cos.accelerate.myqcloud.com') {
        throw new Error('SkillHub 返回了未知的下载地址。');
      }
      await response.body?.cancel();
      response = await fetch(target, options);
    }
  } else {
    response = await fetch(`https://codeload.github.com/${source.repo}/zip/${source.revision || 'HEAD'}`, options);
  }
  if (!response.ok || !response.body) throw new Error('暂时无法下载该 Skill。');
  return readBytes(response.body, maxPackageBytes);
}

async function readBytes(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error('Skill 包或文件超过大小限制。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function readManifest(entry, limit) {
  if (entry.uncompressedSize > limit) return null;
  const text = (await readBytes(await entry.openReadStream(), limit)).toString('utf8');
  return parseManifest(text);
}

function parseManifest(text) {
  const yaml = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1];
  if (!yaml || Buffer.byteLength(yaml) > maxManifestBytes) return null;
  try {
    const value = parse(yaml, { maxAliasCount: 0 });
    if (typeof value?.name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.name) && value.name.length <= 64) {
      return {
        metadata: { name: value.name, description: typeof value.description === 'string' ? value.description : '' },
      };
    }
  } catch {
    // An invalid SKILL.md elsewhere in the source repository is not a candidate.
  }
  return null;
}

function entryType(entry) {
  return (entry.externalFileAttributes >>> 16) & 0o170000;
}

function safePath(relative) {
  const parts = relative.split('/');
  return parts.every((name) => name && name !== '.' && name !== '..' && !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(name)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name));
}

function preferredGitHubSkillFolder(folders, name) {
  return [`skills/${name}`, `.agents/skills/${name}`].find((folder) => folders.includes(folder));
}

async function inspectPackage(source, blob, limit) {
  const zip = await fromBuffer(blob, { strictFilenames: true, supportMacArchive: false });
  try {
    const files = [];
    let count = 0;
    for await (const entry of zip) {
      if (++count > 25000) throw new Error('源压缩包包含太多文件。');
      if (entry.filename.endsWith('/')) continue;
      const filename = source.provider === 'skills-sh' ? entry.filename.slice(entry.filename.indexOf('/') + 1) : entry.filename;
      if (!filename || filename.split('/').some((name) => ignored.has(name))) continue;
      files.push({ filename, entry });
    }
    const manifests = files.filter(({ filename, entry }) => path.posix.basename(filename) === 'SKILL.md' && entryType(entry) !== 0o120000);
    const expected = source.provider === 'skills-sh' ? source.skill : source.name.split('/')[1];
    let candidates = manifests.filter(({ filename }) => path.posix.basename(path.posix.dirname(filename)) === expected);
    if (source.provider === 'skills-sh' && typeof source.folder === 'string') {
      candidates = manifests.filter(({ filename }) => filename === (source.folder ? `${source.folder}/SKILL.md` : 'SKILL.md'));
      if (!candidates.length) throw new Error('在安装包中无法唯一定位此 Skill。');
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
        const manifest = await readManifest(candidate.entry, limit);
        if (manifest) matched.push({ ...candidate, ...manifest });
      }
    }
    if (!matched.length) {
      for (const candidate of candidates.length ? candidates : manifests.slice(0, 250)) {
        const manifest = await readManifest(candidate.entry, limit);
        if (!manifest || (!candidates.length && manifest.metadata.name !== expected)) continue;
        matched.push({ ...candidate, ...manifest });
        if (matched.length > 1) break;
      }
    }
    if (matched.length !== 1) throw new Error('在安装包中无法唯一定位此 Skill。');
    const selected = matched[0];
    const folder = path.posix.dirname(selected.filename);
    const prefix = folder === '.' ? '' : `${folder}/`;
    return { zip, selected, prefix, files };
  } catch (error) {
    await zip.close();
    throw error;
  }
}

async function extractSkill(source, blob, destination) {
  const { zip, selected, prefix, files } = await inspectPackage(source, blob, maxManifestBytes);
  try {
    let total = 0;
    let written = 0;
    const paths = new Set();
    for (const { filename, entry } of files) {
      if (!filename.startsWith(prefix)) continue;
      const relative = filename.slice(prefix.length);
      if (!safePath(relative) || (entryType(entry) && entryType(entry) !== 0o100000)) throw new Error('Skill 包包含不支持的文件路径或链接。');
      if (paths.has(relative.toLowerCase())) throw new Error('Skill 包包含重复路径。');
      paths.add(relative.toLowerCase());
      if (++written > 2000 || total + entry.uncompressedSize > maxPackageBytes) throw new Error('Skill 内容超过大小限制。');
      const file = path.join(destination, ...relative.split('/'));
      await fs.mkdir(path.dirname(file), { recursive: true });
      const input = await entry.openReadStream();
      input.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxPackageBytes) input.destroy(new Error('Skill 内容超过大小限制。'));
      });
      await pipeline(input, createWriteStream(file, { flags: 'wx', mode: (entry.externalFileAttributes >>> 16) & 0o100 ? 0o755 : 0o644 }));
    }
    const origin = source.provider === 'skillhub'
      ? { version: source.version }
      : { folder: prefix.slice(0, -1), ...(gitSha.test(zip.comment || '') ? { revision: zip.comment } : {}) };
    return { ...selected.metadata, origin };
  } finally {
    await zip.close();
  }
}

async function downloadSkill(source, directory) {
  sourceKey(source);
  if (source.provider === 'skills-sh' &&
      (source.revision !== undefined && !gitSha.test(source.revision) ||
        source.folder !== undefined && (typeof source.folder !== 'string' || source.folder && !safePath(source.folder)))) {
    throw new Error('Skill 的上游版本标识无效。');
  }
  return extractSkill(source, await download(source), directory);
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
  sourceKey(source);
  const selection = source.provider === 'skillhub'
    ? { provider: source.provider, name: source.name, version: source.version }
    : { provider: source.provider, repo: source.repo, skill: source.skill };
  const { zip, selected, prefix, files } = await inspectPackage(selection, await download(selection), maxDocumentBytes);
  const entries = new Map();
  try {
    for (const { filename, entry } of files) {
      if (!filename.startsWith(prefix) || (entryType(entry) && entryType(entry) !== 0o100000)) continue;
      const relative = filename.slice(prefix.length);
      if (!safePath(relative)) continue;
      if (entries.has(relative)) throw new Error('Skill 包包含重复路径。');
      entries.set(relative, entry);
    }
    const entry = selected.filename.slice(prefix.length);
    return {
      entry,
      files: [...entries.keys()].sort(),
      async read(file) {
        const item = entries.get(file);
        if (!item) throw new Error('找不到该技能文件。');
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
  if (typeof location !== 'string' || !path.isAbsolute(location)) throw new Error('找不到本机 SKILL.md。');
  const stat = await fs.stat(location).catch(() => null);
  const file = stat?.isDirectory() ? path.join(location, 'SKILL.md') : location;
  const entry = path.basename(file);
  const bundle = entry.toLowerCase() === 'skill.md';
  if ((!bundle && !(allowFlat && /\.md$/i.test(entry))) || !(await fs.lstat(file).catch(() => null))?.isFile()) {
    throw new Error('找不到本机 SKILL.md。');
  }
  return { root: await fs.realpath(path.dirname(file)), entry, bundle };
}

async function readLocalSkill(location, allowFlat = false) {
  const { root, entry, bundle } = await localSkillLocation(location, allowFlat);
  const files = new Set();
  let count = 0;

  async function walk(dir, prefix = '') {
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      if (++count > 25000) throw new Error('技能目录包含太多文件。');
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
      if (!files.has(relative)) throw new Error('找不到该技能文件。');
      const target = await fs.realpath(path.join(root, ...relative.split('/')));
      const inside = path.relative(root, target);
      if (!safePath(inside.split(path.sep).join('/'))) throw new Error('找不到该技能文件。');
      const stat = await fs.lstat(target);
      if (!stat.isFile()) throw new Error('找不到该技能文件。');
      return previewFile(relative, stat.size, () => createReadStream(target));
    },
  };
}

async function copyLocalSkill(location, allowFlat, destination) {
  const { root, entry, bundle } = await localSkillLocation(location, allowFlat).catch(() => {
    throw new Error('找不到本机技能的原始文件。');
  });
  const staging = await fs.realpath(destination);
  const relativeStaging = path.relative(root, staging);
  if (bundle && !path.isAbsolute(relativeStaging) && relativeStaging.split(path.sep)[0] !== '..') {
    throw new Error('不能将技能库目录导入自身。');
  }
  const paths = new Set();
  let total = 0;

  async function copy(file, relative, stat) {
    const key = relative.normalize('NFC').toLowerCase();
    if (!stat.isFile() || !safePath(relative)) throw new Error('Skill 包包含不支持的文件路径或链接。');
    if (paths.has(key)) throw new Error('Skill 包包含重复路径。');
    paths.add(key);
    if (paths.size > 2000 || total + stat.size > maxPackageBytes) throw new Error('Skill 内容超过大小限制。');
    const target = path.join(staging, ...relative.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const current = await handle.stat();
      if (!current.isFile() || current.dev !== stat.dev || current.ino !== stat.ino) throw new Error('本机技能文件已变化，请重试。');
      const bytes = await readBytes(handle.createReadStream({ autoClose: false }), maxPackageBytes - total);
      total += bytes.length;
      await fs.writeFile(target, bytes, { flag: 'wx', mode: stat.mode & 0o100 ? 0o755 : 0o644 });
    } finally {
      await handle.close();
    }
  }

  async function walk(directory, prefix = '') {
    if (path.relative(directory, await fs.realpath(directory))) throw new Error('Skill 包包含不支持的文件路径或链接。');
    for (const name of await fs.readdir(directory)) {
      if (ignored.has(name)) continue;
      const relative = prefix + name;
      if (!safePath(relative)) throw new Error('Skill 包包含不支持的文件路径或链接。');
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
  const parsed = parseManifest((await readBytes(createReadStream(manifest), maxManifestBytes)).toString('utf8'));
  if (!parsed || !safePath(parsed.metadata.name)) throw new Error('本机技能缺少有效的技能名称。');
  return parsed.metadata;
}

module.exports = {
  copyLocalSkill, downloadSkill, extractSkill, installSource, localSkillLocation, normalizeSkillHubIcon, normalizeUpstreamUrl, readLocalSkill, readMarketSkill,
  skillPresentation, sourceKey, safePath, gitSha, maxPackageBytes, preferredGitHubSkillFolder,
};
