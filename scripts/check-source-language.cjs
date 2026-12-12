const fs = require('node:fs');
const path = require('node:path');

const code = /\.(?:cjs|mjs|mts|ts|tsx|css|html|yml|md)$/;
const files = ['README.md', 'AGENTS.md'];
for (const dir of ['src', 'test', 'scripts', 'skills', 'docs', '.github']) {
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && code.test(entry.name)) files.push(path.join(entry.parentPath, entry.name));
  }
}

for (const file of files) {
  if (/\p{Script=Han}/u.test(fs.readFileSync(file, 'utf8'))) {
    console.error(`Move localized copy out of ${file} and into a locale resource.`);
    process.exitCode = 1;
  }
}
