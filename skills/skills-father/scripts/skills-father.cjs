#!/usr/bin/env node
const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');

const help = `Skills Father · local desktop client

  list | agents | presets | check
  usage <skill>
  organize
  inspect <owner/repo or GitHub URL>
  compare <scan-token> <first-id> <second-id>

Preview a change
  create <preset-name>
  move <preset> <skill>...
  enable <agent-id> <preset>
  disable <agent-id> <preset>
  import <scan-token> <preset> <entry-id>... [--enable]

Apply a reviewed change
  apply <plan>

Use exact names or IDs. Plans expire in five minutes. --enable activates
the entire preset on the original agents of selected local installations.`;

function profile() {
  if (process.env.SKILLS_FATHER_USER_DATA) return process.env.SKILLS_FATHER_USER_DATA;
  const home = os.homedir();
  const base = process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : process.platform === 'win32' ? process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
      : process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, 'Skills Father');
}

async function request(args) {
  const { endpoint, nonce } = JSON.parse(await fs.readFile(path.join(profile(), 'cli.json'), 'utf8'));
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(endpoint);
    let data = '';
    socket.setTimeout(120000, () => socket.destroy(new Error('Command timed out. Verify the library before retrying.')));
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(JSON.stringify({ args, nonce }) + '\n'));
    socket.on('data', (chunk) => { data += chunk; });
    socket.on('error', reject);
    socket.on('end', () => {
      try {
        const message = JSON.parse(data);
        if (message.error) reject(new Error(message.error));
        else resolve(message.result);
      } catch { reject(new Error('The desktop app did not return a response.')); }
    });
  });
}

const args = process.argv.slice(2);
if (!args.length || ['--help', '-h', 'help'].includes(args[0])) console.log(help);
else request(args).then(
  (result) => console.log(JSON.stringify(result, null, 2)),
  (error) => {
    const offline = ['ENOENT', 'ECONNREFUSED', 'EPIPE', 'ECONNRESET'].includes(error.code);
    console.error(JSON.stringify({ error: offline ? 'Open Skills Father and retry the command.' : error.message }));
    process.exitCode = 1;
  },
);
