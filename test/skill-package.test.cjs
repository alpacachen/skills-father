const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { crc32 } = require('node:zlib');
const { extractSkill, readMarketSkill } = require('../src/main/services/skill-package.cjs');

function zipFiles(entries) {
  const files = [];
  const directory = [];
  let offset = 0;
  for (const [filename, text] of Object.entries(entries)) {
    const name = Buffer.from(`repo-HEAD/${filename}`);
    const data = Buffer.from(text);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    files.push(header, name, data);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    header.copy(record, 6, 4, 28);
    record.writeUInt32LE(offset, 42);
    directory.push(record, name);
    offset += header.length + name.length + data.length;
  }

  const centralDirectory = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  const count = Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, centralDirectory, end]);
}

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
  await assert.rejects(extractSkill(source, ambiguous, directory), /无法唯一定位/);
});
