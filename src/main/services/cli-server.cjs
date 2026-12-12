const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { writeJson, readJson } = require('./json-store.cjs');

async function startCli(directory, execute) {
  const descriptor = path.join(directory, 'cli.json');
  const nonce = randomBytes(32).toString('hex');
  const name = 'sf-' + randomBytes(10).toString('hex');
  const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\' + name : path.join(os.tmpdir(), name + '.sock');
  const server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    socket.setTimeout(15000, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    let input = '';
    let started = false;
    socket.on('data', async (chunk) => {
      if (started) return;
      input += chunk;
      if (input.length > 65536) return socket.destroy();
      if (!input.includes('\n')) return;
      started = true;
      let message;
      try { message = JSON.parse(input); } catch { return socket.destroy(); }
      if (message?.nonce !== nonce) return socket.destroy();
      socket.setTimeout(0);
      try {
        const result = await execute(message.args);
        socket.end(JSON.stringify({ result }));
      } catch (error) {
        socket.end(JSON.stringify({ error: error.message || 'Command failed.' }));
      }
    });
  });
  server.listen(endpoint);
  await once(server, 'listening');
  try {
    if (process.platform !== 'win32') await fs.chmod(endpoint, 0o600);
    await writeJson(descriptor, { endpoint, nonce });
  } catch (error) {
    server.close();
    throw error;
  }
  server.unref();
  return async () => {
    server.close();
    const current = await readJson(descriptor);
    if (current?.nonce === nonce) await fs.rm(descriptor, { force: true });
  };
}

module.exports = { startCli };
