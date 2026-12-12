// Read-only compatibility for repositories created before directory sync.
const { gunzip } = require('node:zlib');
const { promisify } = require('node:util');
const { safePath } = require('./skill-package.cjs');
const { portableState } = require('./library-metadata.cjs');

const decompress = promisify(gunzip);
const maxBackupBytes = 96 * 1024 * 1024;
const maxBundleBytes = 192 * 1024 * 1024;
const manifest = 'skills-father:1';

async function decodeSnapshot(buffer) {
  if (buffer.length > maxBackupBytes) throw new Error('The backup file exceeds the size limit.');
  let data;
  try { data = JSON.parse(await decompress(buffer, { maxOutputLength: maxBundleBytes })); }
  catch { throw new Error('Couldn’t decompress the backup or recognize its format.'); }
  const fail = () => { throw new Error('The backup is corrupted or uses a format this version can’t read.'); };
  if (data?.format !== manifest || !Array.isArray(data.files)) fail();
  const state = portableState(data.state, fail);
  const skillIds = new Set(state.skills.map(({ id }) => id));
  const paths = new Set();
  const withManifest = new Set();
  let total = 0;
  const files = data.files.map((entry) => {
    if (!skillIds.has(entry?.skill) || typeof entry.path !== 'string' || !safePath(entry.path) || typeof entry.executable !== 'boolean'
      || typeof entry.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(entry.data) || entry.data.length % 4 !== 0) fail();
    const key = `${entry.skill}/${entry.path.normalize('NFC').toLowerCase()}`;
    if (paths.has(key)) fail();
    paths.add(key);
    if (entry.path === 'SKILL.md') withManifest.add(entry.skill);
    const content = Buffer.from(entry.data, 'base64');
    total += content.length;
    if (total > maxBackupBytes) fail();
    return { skill: entry.skill, path: entry.path, executable: entry.executable, content };
  });
  if (withManifest.size !== skillIds.size) fail();
  return { state, files };
}

module.exports = { decodeSnapshot };
