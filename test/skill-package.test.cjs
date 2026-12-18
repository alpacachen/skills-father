const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { zipFiles } = require('./helpers/zip.cjs');
const { extractSkill, readMarketSkill } = require('../src/main/services/skill-package.cjs');
const { compareDirectories } = require('../src/main/services/file-diff.cjs');

test('large file counts, aggregate sizes and individual files only suppress the comparison', async () => {
  const before = { digest: 'before', files: new Map(), size: 0, largestFile: 0 };
  const many = new Map(Array.from({ length: 10_001 }, (_, i) => [String(i), 'hash']));
  for (const stats of [{ size: 256 * 1024 * 1024 + 1 }, { largestFile: 64 * 1024 * 1024 + 1 }, { files: many }]) {
    const after = { ...before, digest: 'after', ...stats };
    const skipped = { changes: [], diffs: [], previewTooLarge: true };
    assert.deepEqual(await compareDirectories(null, null, before, after), skipped);
    assert.deepEqual(await compareDirectories(null, null, after, before), skipped);
    assert.deepEqual(await compareDirectories(null, null, after, after), { changes: [], diffs: [] });
  }
});

test('market preview and extraction prefer the shared skill when several agent variants exist', async (t) => {
  const shared = '---\nname: tool\ndescription: Shared\n---\n# Shared';
  const agent = '---\nname: tool\ndescription: Agent version\n---\n# Agent';
  const archive = zipFiles({
    '.agent/skills/tool/SKILL.md': agent,
    '.claude/skills/tool/SKILL.md': agent,
    '.agents/skills/tool/SKILL.md': shared,
    '.agents/skills/tool/reference.md': 'Included reference',
  });
  const source = { provider: 'skills-sh', repo: 'example/tools', skill: 'tool' };
  t.mock.method(globalThis, 'fetch', async () => new Response(archive));
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-package-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));

  const preview = await readMarketSkill(source);
  t.after(() => preview.close());
  assert.deepEqual(await preview.read(preview.entry), { kind: 'text', text: shared });
  const installed = await extractSkill(source, archive, directory);
  assert.equal(installed.origin.folder, '.agents/skills/tool');
  assert.deepEqual((await fs.readdir(directory)).sort(), ['SKILL.md', 'reference.md']);

  const ambiguous = zipFiles({ '.agent/skills/tool/SKILL.md': agent, '.claude/skills/tool/SKILL.md': agent });
  await assert.rejects(extractSkill(source, ambiguous, directory), /identify a single matching/);
});

test('preview, ZIP listing and extraction agree on a small header with a large body', async (t) => {
  const { listArchive } = require('../src/main/services/skill-package.cjs');
  const content = '\uFEFF---\r\nname: guide\r\ndescription: Example\r\n---\r\n' + 'A longer section.\n'.repeat(29000);
  const archive = zipFiles({ 'guide/SKILL.md': content });
  const source = { provider: 'skills-sh', repo: 'example/tools', skill: 'guide' };
  t.mock.method(globalThis, 'fetch', async () => new Response(archive));
  const preview = await readMarketSkill(source);
  t.after(() => preview.close());
  assert.equal((await preview.read(preview.entry)).text, content.slice(1));
  const entries = await listArchive({ provider: 'archive' }, archive);
  assert.deepEqual(entries.map(({ name }) => name), ['guide']);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-large-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  assert.equal((await extractSkill(source, archive, directory)).name, 'guide');
  assert.equal(await fs.readFile(path.join(directory, 'SKILL.md'), 'utf8'), content);
});

test('only YAML bytes count toward the header limit, including when the body is too large to preview', async (t) => {
  const { listArchive, maxManifestBytes, readArchiveSkill } = require('../src/main/services/skill-package.cjs');
  const prefix = 'name: handbook\ndescription: ';
  const header = prefix.padEnd(maxManifestBytes, 'a');
  const content = '---\n' + header + '\n---\n' + 'b'.repeat(1024 * 1024);
  const archive = zipFiles({
    'handbook/SKILL.md': content,
    'oversized/SKILL.md': '---\n' + header + 'x\n---\nShort body',
  });
  const source = { provider: 'skills-sh', repo: 'example/docs', skill: 'handbook' };
  const results = await listArchive(source, archive);
  assert.deepEqual(results.map((item) => item.folder), ['handbook']);
  const preview = await readArchiveSkill(source, archive);
  t.after(() => preview.close());
  assert.equal((await preview.read(preview.entry)).kind, 'large');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sf-handbook-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await extractSkill(source, archive, directory);
  assert.equal((await fs.stat(path.join(directory, 'SKILL.md'))).size, Buffer.byteLength(content));
});
