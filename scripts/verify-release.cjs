const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { parse } = require('yaml');
const { version } = require('../package.json');

async function verify(directory, platform) {
  assert(['mac', 'win'].includes(platform), 'Specify mac or win.');
  const mac = platform === 'mac';
  const manifest = mac ? 'latest-mac.yml' : 'latest.yml';
  const metadata = parse(await fs.readFile(path.join(directory, manifest), 'utf8'), { maxAliasCount: 0 });
  assert.equal(metadata.version, version);
  const extensions = new Set(metadata.files.map(({ url }) => path.extname(url)));
  for (const extension of mac ? ['.dmg', '.zip'] : ['.exe']) {
    assert(extensions.has(extension), `${manifest} is missing its ${extension} asset.`);
  }
  for (const entry of metadata.files) {
    const name = decodeURIComponent(entry.url);
    assert.equal(name, path.basename(name), 'The asset must be local to the release.');
    const file = path.join(directory, name);
    const stat = await fs.stat(file);
    assert.equal(stat.size, entry.size, `Unexpected size for ${name}.`);
    const hash = createHash('sha512');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    assert.equal(hash.digest('base64'), entry.sha512, `Unexpected checksum for ${name}.`);
  }
  console.log(`Verified ${manifest} and its release assets for v${version}.`);
}

if (require.main === module) {
  verify(process.argv[2], process.argv[3]).catch((error) => { console.error(error); process.exitCode = 1; });
}
