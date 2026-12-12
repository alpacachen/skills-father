const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');

async function gitServer(dir) {
  const bare = path.join(dir, 'origin.git');
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(dir, 'no-global') };
  const run = (args, input) => execFileSync('git', args, { cwd: dir, env, input, maxBuffer: 150 * 1024 * 1024 });
  run(['init', '-q', '--bare', '-b', 'main', bare]);
  const git = (...args) => run(['--git-dir', bare, ...args]);
  async function seed(files) {
    const checkout = await fs.mkdtemp(path.join(dir, 'seed-'));
    const command = (...args) => run(['-C', checkout, ...args]);
    command('init', '-q', '-b', 'main');
    for (const [name, bytes] of Object.entries(files)) {
      await fs.mkdir(path.dirname(path.join(checkout, name)), { recursive: true });
      await fs.writeFile(path.join(checkout, name), bytes);
    }
    command('add', '.');
    command('-c', 'user.name=Example', '-c', 'user.email=test@example.org', 'commit', '-qm', 'Initial library');
    command('push', '--quiet', bare, 'main');
  }
  async function request(url, options) {
    const { pathname, searchParams } = new URL(url);
    assert.match(pathname, /^\/sample\/skills-father-backup\.git\//);
    const advertise = options.method === 'GET';
    const service = advertise ? searchParams.get('service') : path.basename(pathname);
    assert(['git-upload-pack', 'git-receive-pack'].includes(service));
    const bytes = run([service.slice(4), '--stateless-rpc', ...(advertise ? ['--advertise-refs'] : []), bare], options.body);
    const line = `# service=${service}\n`;
    const prefix = Buffer.from((line.length + 4).toString(16).padStart(4, '0') + line + '0000');
    return new Response(advertise ? Buffer.concat([prefix, bytes]) : bytes, {
      headers: { 'Content-Type': `application/x-${service}-${advertise ? 'advertisement' : 'result'}` },
    });
  }
  return { git, request, seed };
}

module.exports = { gitServer };
