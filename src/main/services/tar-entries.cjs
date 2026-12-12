const { Readable } = require('node:stream');
const { promisify } = require('node:util');
const { gunzip } = require('node:zlib');
const { Header, entriesSync } = require('tar');
const { maxPackageBytes, safePath } = require('./skill-download.cjs');

class PackageError extends Error {}

// Keep extraction in the common reader. A preview and an install can each reopen a file.
async function tarEntries(blob) {
  const files = [];
  try {
    // Bound decompression independently of the sizes declared by the tar headers.
    const data = await promisify(gunzip)(blob, { maxOutputLength: maxPackageBytes + 4 * 1024 * 1024 });
    if (data.length < 512 || !new Header(data).cksumValid) throw new Error('Invalid tar header.');

    let count = 0;
    let size = 0;
    for (const entry of entriesSync(data, { strict: true, maxMetaEntrySize: 128 * 1024, platform: 'posix' })) {
      if (++count > 25000) throw new PackageError('The source archive contains too many files.');
      if (entry.type === 'Directory') continue;

      const filename = entry.path.replace(/^(?:\.\/)+/, '');
      if (!['File', 'OldFile'].includes(entry.type) || !safePath(filename)) {
        throw new PackageError('The skill package contains an unsupported file path or link.');
      }
      size += entry.size;
      if (size > maxPackageBytes) throw new PackageError('The skill content exceeds the size limit.');

      // An entry's body expires at the next iteration. Retain views into the bounded buffer.
      const chunks = [...entry.body];
      files.push({
        filename, uncompressedSize: entry.size, externalFileAttributes: (0o100000 | (entry.mode & 0o777)) << 16,
        openReadStream: () => Readable.from(chunks),
      });
    }
  } catch (error) {
    if (error instanceof PackageError) throw error;
    throw new Error('The website returned an invalid skill archive.', { cause: error });
  }
  return { [Symbol.iterator]: () => files.values(), close: async () => { files.length = 0; } };
}

module.exports = { tarEntries };
