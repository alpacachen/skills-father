const fs = require('node:fs/promises');
const path = require('node:path');
const { gzip, gunzip } = require('node:zlib');
const { promisify } = require('node:util');
const { gitSha, safePath } = require('./skill-package.cjs');
const { supportsPresetAgent } = require('./agents.cjs');

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const maxBackupBytes = 96 * 1024 * 1024;
const maxBundleBytes = 192 * 1024 * 1024;
const manifest = 'skills-father:1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const defaultTags = new Set(['development', 'review', 'design', 'writing', 'research', 'automation']);

async function encodeSnapshot(state, root) {
  const files = [];
  let size = 0;
  async function collect(skill, dir, prefix = '') {
    for (const name of (await fs.readdir(dir)).sort()) {
      const file = path.join(dir, name);
      const relative = prefix + name;
      if (!safePath(relative)) throw new Error(`技能库文件名不适合跨平台恢复：${relative}`);
      const stat = await fs.lstat(file);
      if (stat.isDirectory()) await collect(skill, file, `${relative}/`);
      else if (stat.isFile()) {
        size += stat.size;
        if (size > maxBackupBytes) throw new Error('技能库超出当前 GitHub 快照的大小限制。');
        const bytes = await fs.readFile(file);
        size += bytes.length - stat.size;
        if (size > maxBackupBytes) throw new Error('技能库超出当前 GitHub 快照的大小限制。');
        files.push({ skill: skill.id, path: relative, executable: Boolean(stat.mode & 0o100), data: bytes.toString('base64') });
      } else throw new Error(`技能库包含无法备份的文件链接：${relative}`);
    }
  }
  for (const skill of state.skills) await collect(skill, path.join(root, skill.id, skill.name));
  const portableState = { ...state, skills: state.skills.map(({ localSource, ...skill }) => skill) };
  const buffer = await compress(JSON.stringify({ format: manifest, state: portableState, files }));
  if (buffer.length > maxBackupBytes) throw new Error('压缩快照超出 GitHub 单文件大小限制。');
  return buffer;
}

async function decodeSnapshot(buffer) {
  if (buffer.length > maxBackupBytes) throw new Error('备份文件超出大小限制。');
  let data;
  try { data = JSON.parse(await decompress(buffer, { maxOutputLength: maxBundleBytes })); }
  catch { throw new Error('备份文件无法解压或格式不正确。'); }
  const fail = () => { throw new Error('备份内容损坏，或使用了当前应用无法识别的格式。'); };
  if (data?.format !== manifest || !Array.isArray(data.files)) fail();
  const { tags, skills, presets } = data.state || {};
  if (!Array.isArray(tags) || !Array.isArray(skills) || !presets || Array.isArray(presets) || typeof presets !== 'object') fail();
  const tagIds = new Set();
  const tagNames = new Set();
  for (const tag of tags) {
    if (typeof tag?.id !== 'string' || (!defaultTags.has(tag.id) && !uuid.test(tag.id))
      || typeof tag.name !== 'string' || !tag.name.trim() || tag.name.length > 32 || tagIds.has(tag.id)) fail();
    const name = tag.name.normalize('NFKC').toLowerCase();
    if (tagNames.has(name)) fail();
    tagIds.add(tag.id);
    tagNames.add(name);
  }
  const skillIds = new Set();
  const skillNames = new Set();
  const sourceKeys = new Set();
  for (const skill of skills) {
    if (typeof skill?.id !== 'string' || !uuid.test(skill.id) || skillIds.has(skill.id)
      || typeof skill.name !== 'string' || !skillName.test(skill.name) || !safePath(skill.name) || skill.name.length > 64 || skillNames.has(skill.name)
      || typeof skill?.key !== 'string' || !skill.key || sourceKeys.has(skill.key) || typeof skill.description !== 'string'
      || !Array.isArray(skill.tags) || !skill.tags.length || skill.tags.some((tag) => !tagIds.has(tag))) fail();
    const origin = skill.origin;
    if (origin !== undefined && (!origin || typeof origin !== 'object' || Array.isArray(origin)
      || origin.version !== undefined && (typeof origin.version !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(origin.version))
      || origin.folder !== undefined && (typeof origin.folder !== 'string' || origin.folder && !safePath(origin.folder))
      || origin.revision !== undefined && (typeof origin.revision !== 'string' || !gitSha.test(origin.revision))
      || origin.tree !== undefined && (typeof origin.tree !== 'string' || !gitSha.test(origin.tree))
      || origin.digest !== undefined && (typeof origin.digest !== 'string' || !/^[a-f0-9]{64}$/.test(origin.digest)))) fail();
    skillIds.add(skill.id);
    skillNames.add(skill.name);
    sourceKeys.add(skill.key);
  }
  for (const [agent, groups] of Object.entries(presets)) {
    if (!supportsPresetAgent(agent) || !groups || Array.isArray(groups) || typeof groups !== 'object') fail();
    for (const [tag, members] of Object.entries(groups)) {
      if (!tagIds.has(tag) || !Array.isArray(members) || members.some((id) => !skillIds.has(id))) fail();
    }
  }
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
  return { state: { tags, skills: skills.map(({ localSource, ...skill }) => skill), presets }, files };
}

module.exports = { encodeSnapshot, decodeSnapshot, maxBackupBytes };
