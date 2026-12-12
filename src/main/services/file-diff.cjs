const fs = require('node:fs/promises');
const path = require('node:path');
const { diffLines } = require('diff');
const { suspect } = require('./sensitive.cjs');
const { compareSkillFiles, readSkillFiles } = require('./skill-updates.cjs');

const maxDiffBytes = 384 * 1024;
const maxLines = 2000;
const context = 3;

// Display data is bounded independently of the hashes used to approve writes.
// Missing, binary and oversized files still participate in every comparison.
function lineDiff(left, right) {
  if (left.length + right.length > maxDiffBytes) return { kind: 'large' };
  if (left.includes(0) || right.includes(0)) return { kind: 'binary' };
  if (left.equals(right)) return { kind: 'mode' };
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let chunks;
  try {
    chunks = diffLines(decoder.decode(left), decoder.decode(right), { timeout: 80, maxEditLength: 2500 });
  } catch { return { kind: 'binary' }; }
  if (!chunks) return { kind: 'large' };
  let a = 1;
  let b = 1;
  const lines = [];
  for (const [index, chunk] of chunks.entries()) {
    const parts = chunk.value.split('\n');
    if (parts.at(-1) === '') parts.pop();
    const kind = chunk.added ? 'add' : chunk.removed ? 'remove' : 'context';
    for (const [i, text] of parts.entries()) {
      const before = chunk.added ? null : a++;
      const after = chunk.removed ? null : b++;
      if (kind === 'context' && (!index || i >= context) && (index === chunks.length - 1 || i < parts.length - context)) {
        if (lines.at(-1)?.kind !== 'gap') lines.push({ kind: 'gap' });
        continue;
      }
      if (lines.length >= maxLines) return { kind: 'text', lines, truncated: true };
      const noNewline = i === parts.length - 1 && !chunk.value.endsWith('\n');
      lines.push({ kind, before, after, text: text.replace(/\r$/, ''), ...(noNewline && { noNewline }) });
    }
  }
  return { kind: 'text', lines };
}

async function readRelative(directory, file) {
  const absolute = path.join(directory, ...file.split('/'));
  const real = await fs.realpath(absolute);
  if (path.relative(await fs.realpath(directory), real) !== file.split('/').join(path.sep)) {
    throw new Error('The skill package contains an unsupported file path or link.');
  }
  const stat = await fs.lstat(real);
  if (!stat.isFile() || stat.size > maxDiffBytes) return null;
  return fs.readFile(real);
}

async function compareDirectories(left, right, current, candidate) {
  current ??= await readSkillFiles(left);
  candidate ??= await readSkillFiles(right);
  const changes = compareSkillFiles(current.files, candidate.files);
  const diffs = [];
  let budget = maxDiffBytes * 3;
  let linesLeft = maxLines * 2;
  for (const change of changes) {
    if (budget <= 0 || linesLeft <= 0 || diffs.length >= 120) break;
    const [before, after] = await Promise.all([
      change.status === 'added' ? Buffer.alloc(0) : readRelative(left, change.path),
      change.status === 'removed' ? Buffer.alloc(0) : readRelative(right, change.path),
    ]);
    const diff = !before || !after ? { kind: 'large' }
      : suspect(change.path, before) || suspect(change.path, after) ? { kind: 'sensitive' }
        : lineDiff(before, after);
    budget -= (before?.length || 0) + (after?.length || 0);
    linesLeft -= diff.lines?.length || 0;
    diffs.push({ ...change, ...diff });
  }
  return { changes, diffs };
}

module.exports = { compareDirectories, lineDiff, maxDiffBytes };
