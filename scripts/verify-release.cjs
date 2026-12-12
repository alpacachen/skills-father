const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const { blake2b } = require('@noble/hashes/blake2.js');
const { parse } = require('yaml');
const { version } = require('../package.json');

function checksumLine(hash, name) {
  return `${hash.digest('hex')}  ${name}\n`;
}

// electron-builder v26 emits a single v2 file map. Each block has an 18-byte
// BLAKE2b digest. Check actual bytes, even when two builds have the same size.
async function verifyAsset(directory, { url, size, sha512 }) {
  const file = path.join(directory, url);
  const stat = await fs.lstat(file);
  assert(stat.isFile() && stat.size > 0 && stat.size === size, `Unexpected file or size for ${url}.`);
  const mapFile = file + '.blockmap';
  assert((await fs.lstat(mapFile)).isFile(), `Invalid block map for ${url}.`);
  const mapBytes = await fs.readFile(mapFile);
  const map = JSON.parse(gunzipSync(mapBytes, { maxOutputLength: 32 * 1024 * 1024 }));
  assert.equal(map.version, '2');
  assert.equal(map.files.length, 1);
  const [{ offset, sizes, checksums }] = map.files;
  assert(offset === 0 && sizes.length === checksums.length && sizes.every((n) => Number.isSafeInteger(n) && n > 0)
    && sizes.reduce((sum, n) => sum + n, 0) === size, `Invalid block map for ${url}.`);

  const hash = createHash('sha512');
  const downloadHash = createHash('sha256');
  let index = 0;
  let remaining = sizes[index];
  let block;
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
    downloadHash.update(chunk);
    let start = 0;
    while (start < chunk.length) {
      assert(index < sizes.length, `Unexpected extra bytes in ${url}.`);
      block ??= blake2b.create({ dkLen: 18 });
      const length = Math.min(remaining, chunk.length - start);
      block.update(chunk.subarray(start, start + length));
      remaining -= length;
      start += length;
      if (!remaining) {
        assert.equal(Buffer.from(block.digest()).toString('base64'), checksums[index],
          `Mismatched block ${index} for ${url}.`);
        block = null;
        remaining = sizes[++index];
      }
    }
  }
  assert.equal(index, sizes.length);
  assert.equal(hash.digest('base64'), sha512, `Unexpected checksum for ${url}.`);
  return {
    installer: checksumLine(downloadHash, url),
    blockmap: checksumLine(createHash('sha256').update(mapBytes), url + '.blockmap'),
  };
}

async function verify(directory, platform) {
  assert(['mac', 'win'].includes(platform), 'Specify mac or win.');
  const mac = platform === 'mac';
  const manifest = mac ? 'latest-mac.yml' : 'latest.yml';
  const manifestBytes = await fs.readFile(path.join(directory, manifest));
  const metadata = parse(manifestBytes.toString('utf8'), { maxAliasCount: 0 });
  assert.equal(metadata.version, version);

  // The first file is the fallback for clients without an architecture match.
  const targets = mac ? ['mac-universal.dmg'] : ['win.exe', 'win-x64.exe', 'win-arm64.exe'];
  const expected = targets.map((suffix) => `Skills-Father-${version}-${suffix}`);
  const names = metadata.files.map(({ url }) => url);
  assert.deepEqual([...names].sort(), [...expected].sort(), `Unexpected assets in ${manifest}.`);
  assert.equal(names[0], expected[0], 'The universal download must be first.');
  assert.equal(metadata.path, expected[0], 'Unexpected default update path.');
  assert.equal(metadata.sha512, metadata.files[0].sha512, 'Default update checksum does not match.');
  // The Mac manifest and block map are build-time checks only. Mac users update via the DMG.
  let sums = mac ? '' : checksumLine(createHash('sha256').update(manifestBytes), manifest);
  for (const entry of metadata.files) {
    const { installer, blockmap } = await verifyAsset(directory, entry);
    sums += installer;
    if (!mac) sums += blockmap;
  }
  await fs.writeFile(path.join(directory, `SHA256SUMS.${platform}`), sums);
  console.log(`Verified ${manifest}, release assets and block maps for v${version}.`);
}

if (require.main === module) {
  verify(process.argv[2], process.argv[3]).catch((error) => { console.error(error); process.exitCode = 1; });
}

module.exports = { verify };
