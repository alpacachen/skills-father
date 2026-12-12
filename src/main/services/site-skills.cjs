const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const site = require('./site-network.cjs');
const { ignored, maxPackageBytes, safePath, websiteSource } = require('./skill-download.cjs');
const { headerWindow, parseManifest } = require('./skill-manifest.cjs');

const invalidIndex = 'The website did not publish a valid skill index.';
const invalidPath = 'The skill package contains an unsupported file path or link.';
const wrongSkill = 'The website returned a different skill. Check the source and try again.';
const oversized = 'The skill content exceeds the size limit.';
const changed = 'The upstream files changed. Check for skill updates again.';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function listingPath(origin, name, signal) {
  // The leaderboard only reports a host. The original install URL can include a project path.
  const host = new URL(origin).hostname;
  const page = await site.read('https://www.skills.sh', `/site/${host}/${name}`, 2 * 1024 * 1024, signal);
  const href = page.toString('utf8').match(/npx skills add (https:\/\/[^<\s"']+)<\/code>/)?.[1];
  if (!href) return '';
  const url = site.siteUrl(origin, href);
  const path = url.pathname.replace(/\/+$/, '');
  return !url.search && /^\/[\w./-]+$/.test(path) && safePath(path.slice(1)) ? path : '';
}

async function discover(origin, name, base = '', signal = AbortSignal.timeout(15000)) {
  // Some legacy hosts respond with an HTML landing page at the newer path.
  let listed = false;
  for (const directory of ['agent-skills', 'skills']) {
    const root = `${base}/.well-known/${directory}/`;
    let index;
    try {
      const data = await site.read(origin, root + 'index.json', 2 * 1024 * 1024, signal);
      index = JSON.parse(data.toString('utf8'));
    } catch (error) {
      if (error instanceof SyntaxError || [404, 410].includes(error.status)) continue;
      throw error;
    }
    if (!Array.isArray(index?.skills)) continue;
    listed = true;
    const matches = index.skills.filter((item) => item?.name === name);
    if (matches.length > 1) throw new Error(invalidIndex);
    if (matches.length) return { root, entry: matches[0] };
  }
  if (!base) {
    const prefix = await listingPath(origin, name, signal).catch(() => '');
    if (prefix) return discover(origin, name, prefix, signal);
  }
  throw new Error(listed ? 'The website no longer lists this skill.' : invalidIndex);
}

function listedFiles(files) {
  if (!Array.isArray(files) || !files.includes('SKILL.md')) throw new Error(invalidIndex);
  if (files.length > 2000) throw new Error(oversized);
  const keys = new Set();
  for (const file of files) {
    if (typeof file !== 'string' || file.length > 1024 || !safePath(file)
      || file.split('/').some((segment) => ignored.has(segment))) throw new Error(invalidPath);
    const key = file.normalize('NFC').toLowerCase();
    if (keys.has(key)) throw new Error('The skill package contains duplicate paths.');
    keys.add(key);
  }
  return [...files].sort();
}

function manifest(bytes, name) {
  const parsed = parseManifest(bytes.toString('utf8', 0, headerWindow));
  if (!parsed) throw new Error('Check the Markdown header and skill name. The YAML header must fit within 128 KiB.');
  if (parsed.metadata.name !== name) throw new Error(wrongSkill);
  return parsed.metadata;
}

function verifyVersion(expected, actual) {
  if (expected !== undefined && expected !== actual) throw new Error(changed);
}

async function websitePackage(source, mode) {
  const selected = websiteSource(source.host, source.skill);
  if (!selected) throw new Error('This skill has no usable installation source.');
  const origin = `https://${selected.host}`;
  const { root, entry } = await discover(origin, selected.skill);
  if (entry.type !== undefined || entry.url !== undefined || entry.digest !== undefined) {
    if (!['archive', 'skill-md'].includes(entry.type) || typeof entry.url !== 'string'
      || !entry.url || typeof entry.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(entry.digest)) throw new Error(invalidIndex);
    const location = URL.parse(entry.url, origin + root);
    const url = site.siteUrl(origin, location?.href);
    const version = entry.digest.slice(7);
    verifyVersion(source.version, version);
    if (mode === 'check') return { version };
    const blob = await site.read(origin, url.href, maxPackageBytes, AbortSignal.timeout(40000));
    if (digest(blob) !== version) throw new Error('The downloaded skill does not match the website’s checksum.');
    if (entry.type === 'archive') return { blob, version };
    const metadata = manifest(blob, selected.skill);
    return { files: ['SKILL.md'], metadata, version, read: async () => blob };
  }

  const files = listedFiles(entry.files);
  const controller = new AbortController();
  const pending = new Map();
  const deadline = mode === 'preview' ? undefined : AbortSignal.timeout(60000);
  const budget = { remaining: maxPackageBytes };
  async function fetchFile(file) {
    const pathname = root + selected.skill + '/' + file.split('/').map(encodeURIComponent).join('/');
    const signal = AbortSignal.any([controller.signal, deadline || AbortSignal.timeout(15000)]);
    return site.read(origin, pathname, maxPackageBytes, signal, budget);
  }
  function read(file) {
    if (!files.includes(file)) throw new Error('Couldn’t find this skill file.');
    if (!pending.has(file)) {
      pending.set(file, fetchFile(file).catch((error) => { pending.delete(file); throw error; }));
    }
    return pending.get(file);
  }
  const metadata = manifest(await read('SKILL.md'), selected.skill);
  if (mode === 'preview') return { files, read, close: async () => controller.abort() };

  // Legacy indexes lack a package hash. Include attachments in the version, even if SKILL.md is unchanged.
  let cursor = 0;
  async function worker() {
    while (cursor < files.length && !controller.signal.aborted) await read(files[cursor++]);
  }
  try {
    await Promise.all(Array.from({ length: Math.min(4, files.length) }, worker));
    const hashes = await Promise.all(files.map(async (file) => [file, digest(await read(file))]));
    const version = digest(JSON.stringify(hashes));
    verifyVersion(source.version, version);
    return mode === 'check' ? { version } : { metadata, files, read, version };
  } catch (error) {
    controller.abort();
    throw error;
  }
}

async function writeWebsiteFiles(bundle, directory) {
  for (const file of bundle.files) {
    const destination = path.join(directory, ...file.split('/'));
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, await bundle.read(file), { flag: 'wx' });
  }
  return bundle.metadata;
}

module.exports = { websitePackage, writeWebsiteFiles };
