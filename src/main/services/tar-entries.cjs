const { createReadStream } = require('node:fs');
const path = require('node:path');
const { entries } = require('tar');
const { safePath } = require('./skill-download.cjs');
const { temporaryFolder, writeStream } = require('./temporary-files.cjs');

class PackageError extends Error {}

// A tar entry's body expires at the next iteration. Spool it under a generated
// name so preview and install can reopen it without retaining the whole tar.
async function tarEntries(blob) {
  const files = [];
  const storage = await temporaryFolder();
  try {
    const input = Buffer.isBuffer(blob) ? blob : createReadStream(blob);
    for await (const entry of entries(input, { strict: true, maxMetaEntrySize: 128 * 1024, platform: 'posix' })) {
      if (entry.type === 'Directory') continue;
      const filename = entry.path.replace(/^(?:\.\/)+/, '');
      if (!['File', 'OldFile'].includes(entry.type) || !safePath(filename)) {
        throw new PackageError('The skill package contains an unsupported file path or link.');
      }
      const file = path.join(storage.directory, String(files.length));
      await writeStream(entry.body, file);
      files.push({
        filename, uncompressedSize: entry.size, externalFileAttributes: (0o100000 | (entry.mode & 0o777)) << 16,
        openReadStream: () => createReadStream(file),
      });
    }
    return { [Symbol.iterator]: () => files.values(), close: storage.close };
  } catch (error) {
    await storage.close();
    if (error instanceof PackageError || error.code === 'ENOSPC') throw error;
    throw new Error('The website returned an invalid skill archive.', { cause: error });
  }
}

module.exports = { tarEntries };
