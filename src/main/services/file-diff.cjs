const fs = require('node:fs/promises');
const path = require('node:path');
const { diffLines } = require('diff');
const { suspect } = require('./sensitive.cjs');
const { compareSkillFiles, readSkillFiles, skillFileHash } = require('./skill-updates.cjs');

const maxDiffBytes = 384 * 1024;
const maxLines = 2000;
const context = 3;
const filesChanged = 'The skill files changed. Reopen the details and try again.';

// These thresholds only affect the comparison sent to the renderer.
function tooLargeToPreview(snapshot) {
  return snapshot.size > 256 * 1024 * 1024 || snapshot.largestFile > 64 * 1024 * 1024 || snapshot.files.size > 10_000;
}

// Display data is bounded independently of the hashes used to approve writes.
// Missing, binary and oversized files still participate in every comparison.
function lineDiff(left, right) {
  const bytes = left.length + right.length;
  if (bytes > maxDiffBytes) return { kind: 'large' };
  if (left.includes(0) || right.includes(0)) return { kind: 'binary' };
  if (left.equals(right)) return { kind: 'mode' };
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let chunks;
  try {
    // Tiny inputs already bound the work. A scheduling pause during a cold
    // start can otherwise exhaust the time budget on a one-line edit.
    const timeout = bytes > 1024 ? 80 : undefined;
    chunks = diffLines(decoder.decode(left), decoder.decode(right), { timeout, maxEditLength: 2500 });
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

async function readRelative(directory, file, expected) {
  if (!expected) return Buffer.alloc(0);
  const relative = file.split('/').join(path.sep);
  try {
    const real = await fs.realpath(path.join(directory, relative));
    if (path.relative(await fs.realpath(directory), real) !== relative) {
      throw new Error('The skill package contains an unsupported file path or link.');
    }
    const stat = await fs.lstat(real);
    if (!stat.isFile()) throw new Error(filesChanged);
    if (stat.size > maxDiffBytes) return null;
    const content = await fs.readFile(real);
    if (await skillFileHash([content], stat.mode) !== expected) throw new Error(filesChanged);
    return content;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP'].includes(error.code)) throw new Error(filesChanged);
    throw error;
  }
}

// Both eager and on-demand reads are restricted to changed paths from the
// original comparison. Never trust a renderer-supplied path or diff status.
async function compareFile(left, right, current, candidate, file) {
  const oldHash = current.files.get(file);
  const newHash = candidate.files.get(file);
  if (oldHash === newHash) throw new Error('Open the update preview again.');
  const [before, after] = await Promise.all([
    readRelative(left, file, oldHash), readRelative(right, file, newHash),
  ]);
  const diff = !before || !after ? { kind: 'large' }
    : suspect(file, before) || suspect(file, after) ? { kind: 'sensitive' }
      : lineDiff(before, after);
  return { diff, bytes: (before?.length || 0) + (after?.length || 0) };
}

async function compareDirectories(left, right, current, candidate) {
  current ??= await readSkillFiles(left);
  candidate ??= await readSkillFiles(right);
  if (current.digest === candidate.digest) return { changes: [], diffs: [] };
  if (tooLargeToPreview(current) || tooLargeToPreview(candidate)) {
    return { previewTooLarge: true, changes: [], diffs: [] };
  }
  const changes = compareSkillFiles(current.files, candidate.files);
  const diffs = [];
  let budget = maxDiffBytes * 3;
  let linesLeft = maxLines * 2;
  for (const change of changes) {
    if (budget <= 0 || linesLeft <= 0 || diffs.length >= 120) break;
    const { diff, bytes } = await compareFile(left, right, current, candidate, change.path);
    budget -= bytes;
    linesLeft -= diff.lines?.length || 0;
    diffs.push({ ...change, ...diff });
  }
  return { changes, diffs };
}

module.exports = { compareDirectories, compareFile, lineDiff, maxDiffBytes };
