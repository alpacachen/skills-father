const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { githubProxy } = require('./github-public.cjs');
const { repoPattern } = require('./integrations.cjs');

const run = promisify(execFile);
const pending = new Map();
const hash = /^[a-f0-9]{40}$/i;

async function gitExecutable() {
  if (process.platform !== 'darwin') return 'git';
  // The macOS stub in /usr/bin can prompt to install developer tools.
  for (const file of ['/opt/homebrew/bin/git', '/usr/local/bin/git',
    '/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git']) {
    try {
      await fs.access(file, fs.constants.X_OK);
      return file;
    } catch { /* Try the next location. */ }
  }
  throw new Error('Git is unavailable.');
}

function environment(directory) {
  const proxy = githubProxy(process.env.SKILLS_FATHER_GITHUB_PROXY || process.env.https_proxy || process.env.HTTPS_PROXY);
  return {
    PATH: process.env.PATH, HOME: directory, USERPROFILE: directory,
    ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot, TEMP: directory, TMP: directory }),
    ...(proxy && { https_proxy: proxy }),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(directory, 'empty-config'),
    GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https', GIT_NO_LAZY_FETCH: '1',
  };
}

// A bare, shallow, blobless clone reads public directory metadata only. Never check out upstream files.
async function readDirectory(repo, ref, git, execute = run) {
  if (!repoPattern.test(repo) || !/^[a-z\d][a-z\d._/-]{0,199}$/i.test(ref) || ref.includes('..')) {
    throw new Error('The upstream skill revision is invalid.');
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-tree-'));
  try {
    const options = {
      cwd: directory, env: environment(directory), windowsHide: true,
      maxBuffer: 8 * 1024 * 1024, signal: AbortSignal.timeout(12_000),
    };
    const pinned = hash.test(ref);
    const branch = pinned || ref === 'HEAD' ? [] : [`--branch=${ref}`];
    await execute(git, [
      '-c', 'init.templateDir=', '-c', 'credential.helper=', '-c', 'core.hooksPath=disabled-hooks',
      '-c', 'http.followRedirects=false', 'clone', '--quiet', '--single-branch', '--no-tags',
      '--bare', '--depth=1', '--filter=blob:none', ...branch, `https://github.com/${repo}.git`, 'repo.git',
    ], options);
    const read = async (...args) => (await execute(git, ['--git-dir=repo.git', ...args], options)).stdout;
    const [commit, sha] = (await read('rev-parse', 'HEAD', 'HEAD^{tree}')).trim().split(/\s+/);
    if (!hash.test(sha) || !hash.test(commit) || (pinned && ![sha, commit].includes(ref.toLowerCase()))) {
      throw new Error('The upstream skill revision is invalid.');
    }
    const tree = [];
    for (const item of (await read('ls-tree', '-r', '-t', '-z', 'HEAD')).split('\0')) {
      if (!item) continue;
      const entry = /^(\d{6}) (blob|tree|commit) ([a-f0-9]{40})\t([\s\S]+)$/.exec(item);
      if (!entry) throw new Error('Couldn’t read the complete GitHub skill directory.');
      const [, mode, type, oid, file] = entry;
      if (type === 'tree' || /(^|\/)SKILL\.md$/.test(file)) tree.push({ mode, type, sha: oid, path: file });
    }
    return { sha, tree };
  } finally {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function gitDirectory(repo, ref) {
  const key = `${repo}:${ref}`;
  if (!pending.has(key)) {
    if (pending.size >= 3) throw new Error('Git is busy.');
    pending.set(key, gitExecutable().then((git) => readDirectory(repo, ref, git)).finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

module.exports = { gitDirectory, readDirectory };
