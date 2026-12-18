const fs = require('node:fs/promises');
const { createWriteStream, rmSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const active = new Set();
// An import may still be open when the app quits.
process.once('exit', () => {
  for (const directory of active) {
    try { rmSync(directory, { recursive: true, force: true }); } catch {}
  }
});

async function temporaryFolder() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'skills-father-'));
  active.add(directory);
  async function close() {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 });
    active.delete(directory);
  }
  return { directory, close };
}

async function writeStream(stream, file, { onChunk, signal } = {}) {
  const output = createWriteStream(file, { flags: 'wx', mode: 0o600 });
  await pipeline(stream, async function* (input) {
    for await (const chunk of input) {
      if (chunk.length) onChunk?.(chunk);
      yield chunk;
    }
  }, output, { signal });
}

// ZIP readers need random access. Keep one private copy on disk while the
// preview, installation or import session that owns it is still open.
async function temporaryFile(stream, options) {
  const { directory, close } = await temporaryFolder();
  const file = path.join(directory, 'payload');
  try {
    await writeStream(stream, file, options);
    return { file, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { temporaryFile, temporaryFolder, writeStream };
