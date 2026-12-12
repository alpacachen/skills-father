const test = require('node:test');
const assert = require('node:assert/strict');
const { buffer } = require('node:stream/consumers');
const { gzipSync } = require('node:zlib');
const { Header } = require('tar');
const { tarEntries } = require('../src/main/services/tar-entries.cjs');

function item(path, body = '', fields = {}) {
  const data = Buffer.from(body);
  const block = Buffer.alloc(512 + Math.ceil(data.length / 512) * 512);
  new Header({ type: 'File', path, size: data.length, mode: 0o644, ...fields }).encode(block);
  data.copy(block, 512);
  return block;
}

test('tar.gz previews can reopen the manifest and binary attachments without sharing stream state', async (t) => {
  const bytes = Buffer.alloc(3500, 0x83);
  const archive = await tarEntries(gzipSync(Buffer.concat([
    item('bundle/', '', { type: 'Directory' }),
    item('./bundle/SKILL.md', '---\nname: bundle\n---\n# Bundle'),
    item('bundle/tools/run', bytes, { mode: 0o755 }),
    item('bundle/empty'),
    Buffer.alloc(1024),
  ])));
  t.after(() => archive.close());
  const entries = [...archive];
  assert.deepEqual(entries.map(({ filename }) => filename), ['bundle/SKILL.md', 'bundle/tools/run', 'bundle/empty']);
  assert.equal((entries[1].externalFileAttributes >>> 16) & 0o777, 0o755);
  for (const entry of entries.slice().reverse()) {
    const first = await buffer(entry.openReadStream());
    assert.equal(first.length, entry.uncompressedSize);
    assert.deepEqual(await buffer(entry.openReadStream()), first);
  }
  assert.deepEqual(await buffer(entries[1].openReadStream()), bytes);
});

test('corrupt tar data, unsupported paths and links cannot be read as regular files', async () => {
  const end = Buffer.alloc(1024);
  const damaged = item('docs/readme', 'changed');
  damaged[0] ^= 1;
  await assert.rejects(tarEntries(gzipSync(Buffer.concat([item('SKILL.md', '# Test'), damaged, end]))), /invalid skill archive/);
  await assert.rejects(tarEntries(gzipSync(item('SKILL.md', 'short', { size: 4096 }))), /invalid skill archive/);
  for (const entry of [item('../sibling'), item('dir\\file'), item('alias', '', { type: 'Link', linkpath: 'SKILL.md' })]) {
    await assert.rejects(tarEntries(gzipSync(Buffer.concat([entry, end]))), /path or link/);
  }
});
