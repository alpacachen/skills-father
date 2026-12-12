const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const { gzipSync } = require('node:zlib');
const { blake2b } = require('@noble/hashes/blake2.js');
const { stringify } = require('yaml');
const { verify } = require('../scripts/verify-release.cjs');
const { version } = require('../package.json');

async function build(t, mac) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-release-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const manifest = path.join(dir, mac ? 'latest-mac.yml' : 'latest.yml');
  const files = [];
  const targets = mac ? ['mac-universal.dmg'] : ['win.exe', 'win-x64.exe', 'win-arm64.exe'];
  for (const target of targets) {
    const url = `Skills-Father-${version}-${target}`;
    const chunks = [Buffer.alloc(70000, files.length), Buffer.from(target)];
    const data = Buffer.concat(chunks);
    await fs.writeFile(path.join(dir, url), data);
    const filesMap = [{
      name: 'file', offset: 0, sizes: chunks.map((chunk) => chunk.length),
      checksums: chunks.map((chunk) => Buffer.from(blake2b(chunk, { dkLen: 18 })).toString('base64')),
    }];
    await fs.writeFile(path.join(dir, url + '.blockmap'), gzipSync(JSON.stringify({ version: '2', files: filesMap })));
    files.push({ url, sha512: createHash('sha512').update(data).digest('base64'), size: data.length });
  }
  const write = (changes = {}) => fs.writeFile(manifest,
    stringify({ version, path: files[0].url, sha512: files[0].sha512, files, ...changes }));
  await write();
  return { files, write, dir };
}

test('the Windows feed must include a universal fallback and both CPU-specific installers', async (t) => {
  const { files, write, dir } = await build(t, false);
  const check = () => verify(dir, 'win');
  await check();
  await write({ files: files.slice(0, 2) });
  await assert.rejects(check, /Unexpected assets/);
  await write({ files: [files[1], files[0], files[2]] });
  await assert.rejects(check, /universal download/);
  await write({ path: files[2].url });
  await assert.rejects(check, /default update path/);
  await write({ files: [...files.slice(0, 2), { ...files[2], url: '../unexpected.exe' }] });
  await assert.rejects(check, /Unexpected assets/);
});

test('the macOS feed rejects missing or stale block maps and checks the full digest separately', async (t) => {
  const { files, write, dir } = await build(t, true);
  const check = () => verify(dir, 'mac');
  await check();
  const sha512 = createHash('sha512').update('a different installer').digest('base64');
  await write({ sha512, files: [{ ...files[0], sha512 }] });
  await assert.rejects(check, /Unexpected checksum/);
  await write();
  const asset = path.join(dir, files[0].url);
  await fs.writeFile(asset, Buffer.alloc(files[0].size));
  await assert.rejects(check, /Mismatched block/);
  await fs.unlink(asset + '.blockmap');
  await assert.rejects(check, /blockmap/);
});

test('publication checksums cover the DMG and all Windows update files', async (t) => {
  for (const platform of ['mac', 'win']) {
    const { dir } = await build(t, platform === 'mac');
    const names = platform === 'mac' ? [`Skills-Father-${version}-mac-universal.dmg`] : await fs.readdir(dir);
    await verify(dir, platform);
    const expected = await Promise.all(names.map(async (name) => {
      const digest = createHash('sha256').update(await fs.readFile(path.join(dir, name))).digest('hex');
      return `${digest}  ${name}`;
    }));
    const checksums = await fs.readFile(path.join(dir, `SHA256SUMS.${platform}`), 'utf8');
    assert.deepEqual(checksums.trimEnd().split('\n').sort(), expected.sort());
  }
});
