const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { constants, createReadStream } = require('node:fs');
const path = require('node:path');
const site = require('./site-network.cjs');
const { websiteListing } = require('./site-listing.cjs');
const { ignored, readBytes, safePath, websiteSource } = require('./skill-download.cjs');
const { temporaryFolder, writeStream } = require('./temporary-files.cjs');
const { readHeader, parseManifest } = require('./skill-manifest.cjs');

const invalidIndex = 'The website did not publish a valid skill index.';
const invalidPath = 'The skill package contains an unsupported file path or link.';
const wrongSkill = 'The website returned a different skill. Check the source and try again.';
const changed = 'The upstream files changed. Check for skill updates again.';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function discover(origin, name, listing, base = '', signal = AbortSignal.timeout(15000)) {
  // Some legacy hosts respond with an HTML landing page at the newer path.
  let listed = false;
  for (const directory of ['agent-skills', 'skills']) {
    const root = `${base}/.well-known/${directory}/`;
    let result;
    try {
      result = await site.read(origin, root + 'index.json', async (stream, indexUrl) => ({
        indexUrl,
        index: JSON.parse((await readBytes(stream, 2 * 1024 * 1024)).toString('utf8')),
      }), signal);
    } catch (error) {
      if (error instanceof SyntaxError || [404, 410].includes(error.status)) continue;
      throw error;
    }
    const { index, indexUrl } = result;
    if (!Array.isArray(index?.skills)) continue;
    listed = true;
    const matches = index.skills.filter((item) => item?.name === name);
    if (matches.length > 1) throw new Error(invalidIndex);
    if (matches.length) return { indexUrl, entry: matches[0] };
  }
  if (!base) {
    const prefix = await listing.installPath({ signal }).catch(() => '');
    if (prefix) return discover(origin, name, listing, prefix, signal);
  }
  if (listed) throw new Error('The website no longer lists this skill.');
  throw new site.WebsiteUnavailableError(invalidIndex);
}

function listedFiles(files) {
  if (!Array.isArray(files) || !files.includes('SKILL.md')) throw new Error(invalidIndex);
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

async function manifest(file, name) {
  const parsed = parseManifest(await readHeader(createReadStream(file)));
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
  const listing = websiteListing(selected.host, selected.skill);
  try {
    const location = await discover(`https://${selected.host}`, selected.skill, listing);
    return await loadPackage(source, location, mode);
  } catch (error) {
    // A marketplace excerpt is never an install source or an update candidate.
    if (mode !== 'preview' || !(error instanceof site.WebsiteUnavailableError)) throw error;
    const marketPreview = await listing.preview().catch(() => '');
    if (!marketPreview) throw error;
    return { marketPreview };
  }
}

async function loadPackage(source, { indexUrl, entry }, mode) {
  const root = new URL('.', indexUrl);
  let endpoint;
  let version;
  if (entry.type !== undefined || entry.url !== undefined || entry.digest !== undefined) {
    if (!['archive', 'skill-md'].includes(entry.type) || typeof entry.url !== 'string'
      || !entry.url || typeof entry.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(entry.digest)) throw new Error(invalidIndex);
    endpoint = site.publicUrl(indexUrl, entry.url);
    version = entry.digest.slice(7);
    verifyVersion(source.version, version);
    if (mode === 'check') return { version };
  }

  const files = endpoint ? ['SKILL.md'] : listedFiles(entry.files);
  const controller = new AbortController();
  const pending = new Map();
  const storage = await temporaryFolder();
  async function close() {
    controller.abort();
    await Promise.allSettled(pending.values());
    await storage.close();
  }

  // Never use an unverified remote path as a temporary filename.
  let serial = 0;
  function read(file) {
    if (!files.includes(file)) throw new Error('Couldn’t find this skill file.');
    if (!pending.has(file)) {
      const url = endpoint?.href ?? root.pathname + source.skill + '/' + file.split('/').map(encodeURIComponent).join('/');
      const target = path.join(storage.directory, String(serial++));
      const signal = controller.signal;
      pending.set(file, site.read((endpoint ?? root).origin, url, async (stream) => {
        const hash = createHash('sha256');
        await writeStream(stream, target, { signal, onChunk: (chunk) => hash.update(chunk) });
        return { file: target, digest: hash.digest('hex') };
      }, signal).catch(async (error) => {
        await fs.rm(target, { force: true }).catch(() => {});
        pending.delete(file);
        throw error;
      }));
    }
    return pending.get(file);
  }

  try {
    const first = await read('SKILL.md');
    if (endpoint && first.digest !== version) throw new Error('The downloaded skill does not match the website’s checksum.');
    if (entry.type === 'archive') return { archive: { file: first.file, close }, version };
    const metadata = await manifest(first.file, source.skill);
    if (mode === 'preview' || endpoint) return { files, read, close, metadata, version };

    // Legacy indexes lack a package hash. Include attachments in the version, even if SKILL.md is unchanged.
    let cursor = 0;
    const hashes = new Array(files.length);
    async function worker() {
      while (cursor < files.length && !controller.signal.aborted) {
        const index = cursor++;
        hashes[index] = [files[index], (await read(files[index])).digest];
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, files.length) }, worker));
    version = digest(JSON.stringify(hashes));
    verifyVersion(source.version, version);
    if (mode === 'check') {
      await close();
      return { version };
    }
    return { metadata, files, read, close, version };
  } catch (error) {
    await close();
    throw error;
  }
}

async function writeWebsiteFiles(bundle, directory) {
  for (const file of bundle.files) {
    const destination = path.join(directory, ...file.split('/'));
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile((await bundle.read(file)).file, destination, constants.COPYFILE_EXCL);
  }
  return bundle.metadata;
}

module.exports = { websitePackage, writeWebsiteFiles };
