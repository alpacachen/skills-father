const yaml = require('yaml');
const { portableState } = require('./library-metadata.cjs');
const { blob, contents, validGitPath } = require('./git-files.cjs');
const { gitSha, sourceKey, websiteFromKey } = require('./skill-download.cjs');
const { normalizeSkillHubIcon, normalizeUpstreamUrl } = require('./skill-package.cjs');

const metadata = '.skills-father.yml';
const invalid = 'Invalid Skills Father library metadata.';

function fail() { throw new Error(invalid); }

// The private lock always has a full directory digest. A GitHub tree ZIP
// starts at the skill root, whereas a commit ZIP keeps its repository path.
function pinnedSource({ key, origin }) {
  if (!origin?.digest) return null;
  let source;
  const github = /^github:([^/]+\/[^/]+)\/([^/]+)$/.exec(key);
  if (github) {
    source = { provider: 'skills-sh', repo: github[1], skill: github[2] };
    if (origin.revision) source.revision = origin.revision;
    if (origin.folder !== undefined) source.folder = origin.folder;
    if (origin.ref) source.ref = origin.ref;
    if (origin.tree && !origin.revision) {
      source.revision = origin.tree;
      source.folder = '';
    }
    // A branch name and a local digest cannot recover an older commit.
    if (!source.revision && gitSha.test(origin.ref || '')) source.revision = origin.ref;
    if (!source.revision) return null;
  } else if (key.startsWith('skillhub:') && origin.version) {
    source = { provider: 'skillhub', name: key.slice(9), version: origin.version };
  } else {
    const website = websiteFromKey(key);
    if (!website || !origin.version) return null;
    source = { ...website, version: origin.version };
  }
  try { return sourceKey(source) === key ? source : null; }
  catch { return null; }
}

function lock(skill, executables) {
  const { id, name, key, marketplace, tags, locked, ignored } = skill;
  const { folder, ref, explicit, revision, tree, version, digest } = skill.origin;
  const origin = { folder, ref, explicit, revision, tree, version, digest };
  const iconUrl = normalizeSkillHubIcon(skill.iconUrl);
  const upstreamUrl = normalizeUpstreamUrl(skill.upstreamUrl);
  return { storage: 'reference', id, name, key, marketplace, origin, tags, locked, ignored,
    ...(iconUrl && { iconUrl }), ...(upstreamUrl && { upstreamUrl }),
    ...(executables.length && { executables }) };
}

function encodeCatalog(state, references = new Map(), hybrid = false) {
  const data = portableState(state);
  if (hybrid || references.size) {
    // Version 1 readers require an array named "skills". Changing the field
    // makes them stop before interpreting absent payloads as deleted skills.
    const { tags, skills, ...rest } = data;
    const installations = skills.map((skill) => references.has(skill.name)
      ? lock(skill, references.get(skill.name)) : { storage: 'files', ...skill });
    return encode({ format: 2, tags, installations, ...rest });
  }
  return encode(data);
}

function encode(data) {
  return blob(Buffer.from(yaml.stringify(data, { lineWidth: 0 })));
}

function decodeCatalog(bytes) {
  const references = new Map();
  try {
    const data = yaml.parse(bytes.toString('utf8'), { maxAliasCount: 0, logLevel: 'silent' });
    if (data?.format === undefined) return { state: portableState(data), references, hybrid: false };
    if (data.format !== 2 || !Array.isArray(data.installations) || Object.hasOwn(data, 'skills')) fail();
    const skills = data.installations.map(({ storage, executables = [], ...entry }) => {
      if (storage === 'files') return entry;
      if (storage !== 'reference' || !Array.isArray(executables) || new Set(executables).size !== executables.length
          || !executables.every(validGitPath)) fail();
      references.set(entry.name, executables);
      return { ...entry, description: '' };
    });
    const state = portableState({ ...data, skills });
    for (const skill of state.skills) {
      if (references.has(skill.name) && !pinnedSource(skill)) fail();
    }
    return { state, references, hybrid: true };
  } catch { fail(); }
}

async function readCatalog(repo, files) {
  const entry = files.get(metadata);
  if (!entry) return null;
  if (entry.mode !== '100644') fail();
  return decodeCatalog(await contents(repo, entry));
}

module.exports = { metadata, encodeCatalog, decodeCatalog, readCatalog, pinnedSource };
