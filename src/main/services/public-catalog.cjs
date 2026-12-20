const yaml = require('yaml');
const { sourceKey, validRef, safePath, canonical, websiteFromKey } = require('./skill-download.cjs');

const repository = 'skills-father-public';
const maxCatalogBytes = 1024 * 1024;
const login = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const presetId = /^[a-z0-9][a-z0-9-]{0,63}$/;
const safeName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function validOwner(value) {
  return typeof value === 'string' && login.test(value) && !value.includes('--');
}

function ownerFromInput(input) {
  const text = typeof input === 'string' ? input.trim() : '';
  const match = /^(?:@?([a-z0-9-]+)|https:\/\/github\.com\/([a-z0-9-]+)(?:\/skills-father-public(?:\.git)?)?\/?)$/i.exec(text);
  const owner = (match?.[1] || match?.[2])?.toLowerCase();
  if (!validOwner(owner)) throw new Error('Enter a GitHub username or a Skills Father public repository URL.');
  return owner;
}

function invalid() {
  throw new Error('Invalid Skills Father public catalog.');
}

function fields(item, keys) {
  if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some((key) => !keys.includes(key))) invalid();
}

function validFolder(folder) {
  return typeof folder === 'string' && folder.length <= 1024 && (!folder ||
    safePath(folder) && !folder.split('/').some((part) => /^(?:\.git|git~1)$/i.test(part)));
}

// Convert only supported provider keys. A catalog can never supply a download URL,
// credentials, a local path, an arbitrary ref for a bundle, or a destination.
function sourceFor(entry, owner, revision) {
  const { source, name, ref, folder } = entry;
  if (typeof source !== 'string') invalid();
  const github = /^github:([^/]+\/[^/]+)\/([^/]+)$/.exec(source);
  if (github) {
    const result = { provider: 'skills-sh', repo: github[1], skill: github[2] };
    if (sourceKey(result) !== source || !validOwner(github[1].split('/')[0])) invalid();
    if (ref !== undefined) {
      if (!validRef(ref)) invalid();
      result.ref = ref;
    }
    if (folder !== undefined) {
      if (!validFolder(folder)) invalid();
      result.folder = folder;
    }
    return result;
  }
  if (ref !== undefined || folder !== undefined) invalid();
  if (source === 'bundled') {
    return { provider: 'skills-sh', repo: owner + '/' + repository, skill: name, folder: 'skills/' + name, revision };
  }
  if (source.startsWith('skillhub:') && canonical.test(source.slice(9)) && source === source.toLowerCase()) {
    return { provider: 'skillhub', name: source.slice(9) };
  }
  const website = websiteFromKey(source);
  if (website && sourceKey(website) === source) return website;
  invalid();
}

function parseCatalog(bytes, owner) {
  try {
    if (!bytes.length || bytes.length > maxCatalogBytes) invalid();
    const data = yaml.parse(bytes.toString('utf8'), { maxAliasCount: 0, logLevel: 'silent' });
    fields(data, ['version', 'owner', 'presets']);
    if (data.version !== 1 || data.owner !== owner || !Array.isArray(data.presets) || data.presets.length > 250) invalid();
    const ids = new Set();
    const labels = new Set();
    const names = new Set();
    const sources = new Set();
    for (const preset of data.presets) {
      fields(preset, ['id', 'name', 'skills']);
      if (typeof preset.id !== 'string' || !presetId.test(preset.id) || ids.has(preset.id)
        || typeof preset.name !== 'string' || preset.name.length > 32 || !preset.name.trim() || /[\x00-\x1f]/.test(preset.name)
        || !Array.isArray(preset.skills)) invalid();
      const label = preset.name.normalize('NFKC').toLowerCase();
      if (labels.has(label)) invalid();
      ids.add(preset.id);
      labels.add(label);
      for (const entry of preset.skills) {
        fields(entry, ['name', 'source', 'folder', 'ref']);
        const { name } = entry;
        if (typeof name !== 'string' || !safeName.test(name) || name.length > 64 || !safePath(name)
          || names.has(name) || names.size >= 250) invalid();
        const source = sourceFor(entry, owner);
        const key = source.provider === 'skillhub' ? entry.source : sourceKey(source);
        if (sources.has(key)) invalid();
        names.add(name);
        sources.add(key);
      }
    }
    return data;
  } catch {
    // Never pass YAML context or untrusted source strings through IPC.
    invalid();
  }
}

module.exports = { maxCatalogBytes, ownerFromInput, parseCatalog, presetId, repository, sourceFor, validOwner };
