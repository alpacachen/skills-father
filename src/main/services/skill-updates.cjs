const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const path = require('node:path');
const semver = require('semver');
const { gitSha, installSource, maxPackageBytes, preferredGitHubSkillFolder, safePath, sourceKey } = require('./skill-package.cjs');

function createUpstreamLookup(request = fetch) {
  const requests = new Map();
  function json(url) {
    if (!requests.has(url)) {
      requests.set(url, (async () => {
        const response = await request(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'Skills-Father' },
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) throw new Error(`上游查询失败（HTTP ${response.status}）。`);
        return response.json();
      })());
    }
    return requests.get(url);
  }

  async function tree(repo, revision) {
    const data = await json(`https://api.github.com/repos/${repo}/git/trees/${revision}?recursive=1`);
    if (!gitSha.test(data.sha || '') || data.truncated || !Array.isArray(data.tree)) throw new Error('无法读取完整的 GitHub 技能目录。');
    return data;
  }

  function skillFolder(data, skill, source) {
    const manifests = data.tree.filter((entry) => entry.type === 'blob' && /^100(644|755)$/.test(entry.mode)
      && typeof entry.path === 'string' && safePath(entry.path) && path.posix.basename(entry.path) === 'SKILL.md');
    const folders = manifests.map(({ path: file }) => path.posix.dirname(file)).map((dir) => dir === '.' ? '' : dir);
    if (folders.includes(skill.origin?.folder)) return skill.origin.folder;
    const matching = folders.filter((dir) => [source, skill.name].includes(path.posix.basename(dir).toLowerCase()));
    if (matching.length === 1) return matching[0];
    const preferred = preferredGitHubSkillFolder(matching, source);
    if (preferred) return preferred;
    if (!matching.length && folders.length === 1) return folders[0];
    throw new Error('无法唯一匹配上游技能目录。');
  }

  function treeHash(data, folder) {
    const hash = folder ? data.tree.find((entry) => entry.type === 'tree' && entry.path === folder)?.sha : data.sha;
    if (!gitSha.test(hash || '')) throw new Error('无法读取完整的 GitHub 技能目录。');
    return hash;
  }

  return async function lookup(skill) {
    if (skill.key.startsWith('skillhub:')) {
      const name = skill.key.slice('skillhub:'.length);
      const search = new URLSearchParams({ slug: name.split('/')[1] || '', pageSize: '100' });
      const { data } = await json(`https://api.skillhub.cn/api/skills?${search}`);
      const rows = Array.isArray(data?.skills) ? data.skills : [];
      const source = rows.map((row) => installSource('skillhub', row))
        .find((item) => item && sourceKey(item) === skill.key);
      if (!source) throw new Error('未找到同一发布者的 SkillHub 版本。');
      const current = skill.origin?.version;
      const latest = source.version;
      const status = current === latest || (semver.valid(current) && semver.valid(latest) && semver.lte(latest, current))
        ? 'current' : current && semver.valid(current) && semver.valid(latest) ? 'available' : 'compare';
      return { status, current, latest, source, origin: { version: latest } };
    }

    const parsed = /^github:([^/]+\/[^/]+)\/([^/]+)$/.exec(skill.key);
    if (!parsed) throw new Error('该 Skill 暂无可用的安装来源。');
    const [, repo, name] = parsed;
    sourceKey({ provider: 'skills-sh', repo, skill: name });
    const data = await tree(repo, 'HEAD');
    const folder = skillFolder(data, skill, name);
    const latestTree = treeHash(data, folder);
    const currentRevision = gitSha.test(skill.origin?.revision || '') ? skill.origin.revision : '';
    let oldTree = gitSha.test(skill.origin?.tree || '') ? skill.origin.tree : '';
    if (!oldTree && currentRevision) {
      if (currentRevision === data.sha) oldTree = latestTree;
      else {
        try {
          const previous = await tree(repo, currentRevision);
          oldTree = treeHash(previous, skillFolder(previous, skill, name));
        } catch {
          // A rewritten or truncated repository needs a file comparison instead.
        }
      }
    }
    return {
      status: oldTree === latestTree ? 'current' : oldTree ? 'available' : 'compare',
      current: currentRevision ? currentRevision.slice(0, 7) : undefined,
      latest: data.sha.slice(0, 7),
      source: { provider: 'skills-sh', repo, skill: name, revision: data.sha, folder },
      origin: { revision: data.sha, folder, tree: latestTree },
    };
  };
}

async function readSkillFiles(root) {
  const files = new Map();
  let size = 0;
  async function walk(dir, prefix = '') {
    for (const name of (await fs.readdir(dir)).sort()) {
      const relative = prefix + name;
      const file = path.join(dir, name);
      const stat = await fs.lstat(file);
      if (!safePath(relative)) throw new Error('Skill 包包含不支持的文件路径或链接。');
      if (stat.isDirectory()) await walk(file, relative + '/');
      else {
        if (!stat.isFile()) throw new Error('Skill 包包含不支持的文件路径或链接。');
        if (files.size >= 2000 || size + stat.size > maxPackageBytes) throw new Error('Skill 内容超过大小限制。');
        const content = await fs.readFile(file);
        size += content.length;
        if (size > maxPackageBytes) throw new Error('Skill 内容超过大小限制。');
        files.set(relative, createHash('sha256').update(content).update(stat.mode & 0o100 ? 'x' : '-').digest('hex'));
      }
    }
  }
  if (!(await fs.lstat(root)).isDirectory()) throw new Error('Skill 包包含不支持的文件路径或链接。');
  await walk(root);
  const digest = createHash('sha256').update(JSON.stringify([...files])).digest('hex');
  return { files, digest };
}

/** @returns {{ path: string, status: 'added' | 'changed' | 'removed' }[]} */
function compareSkillFiles(before, after) {
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort();
  return paths.filter((file) => before.get(file) !== after.get(file)).map((file) => ({
    path: file,
    status: before.has(file) ? after.has(file) ? 'changed' : 'removed' : 'added',
  }));
}

module.exports = { createUpstreamLookup, readSkillFiles, compareSkillFiles };
