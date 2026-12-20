const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { getStat } = require('./deployment.cjs');

const start = '# BEGIN Skills Father reference folders';
const end = '# END Skills Father reference folders';
const unsafe = 'Cannot update the Git exclude file safely.';

// Keep Git status clean and prevent "git add ." from accidentally including
// the materialized folders. The sync scanner still inspects every local file.
async function updateExcludes(dir, references) {
  const info = path.join(dir, '.git', 'info');
  const file = path.join(info, 'exclude');
  const folder = await getStat(info);
  if (!folder && !references.size) return;
  if (!folder) await fs.mkdir(info);
  else if (!folder.isDirectory()) throw new Error(unsafe);
  const stat = await getStat(file);
  if (stat && !stat.isFile()) throw new Error(unsafe);
  const before = stat ? await fs.readFile(file, 'utf8') : '';
  const rows = before.split(/\r?\n/);
  const first = rows.indexOf(start);
  const last = rows.indexOf(end);
  if (first !== -1 || last !== -1) {
    if (first === -1 || last < first || first !== rows.lastIndexOf(start) || last !== rows.lastIndexOf(end)) throw new Error(unsafe);
    rows.splice(first, last - first + 1);
  }
  if (references.size) {
    if (rows.at(-1) !== '') rows.push('');
    const rules = [...references.keys()].sort().map((name) => '/' + name + '/');
    rows.splice(rows.length - 1, 0, start, ...rules, end);
  }
  const after = rows.join(before.includes('\r\n') ? '\r\n' : '\n');
  if (before === after) return;
  const temp = path.join(info, '.exclude-' + randomUUID());
  try {
    await fs.writeFile(temp, after, { flag: 'wx', mode: stat?.mode ?? 0o600 });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

module.exports = { updateExcludes };
