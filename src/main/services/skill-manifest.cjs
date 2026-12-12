const { parse } = require('yaml');

// The YAML header is bounded independently of the Markdown instructions.
// Allow space for the BOM, separators and line endings around the header.
const maxManifestBytes = 128 * 1024;
const headerWindow = maxManifestBytes + 1024;
const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function parseHeader(text) {
  const yaml = frontmatter.exec(text)?.[1];
  if (!yaml || Buffer.byteLength(yaml) > maxManifestBytes) return null;
  try {
    return parse(yaml, { maxAliasCount: 0 });
  } catch {
    return null;
  }
}

async function readHeader(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    const bytes = chunk.subarray(0, headerWindow - size);
    chunks.push(bytes);
    size += bytes.length;
    if (size === headerWindow) break;
  }
  const text = Buffer.concat(chunks, size).toString('utf8');
  // A partial line at the end of the window cannot be a closing delimiter.
  return size === headerWindow ? text.slice(0, text.lastIndexOf('\n') + 1) : text;
}

function parseManifest(text) {
  const value = parseHeader(text);
  if (typeof value?.name !== 'string' || value.name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.name)) return null;
  return { metadata: { name: value.name, description: typeof value.description === 'string' ? value.description : '' } };
}

module.exports = { headerWindow, maxManifestBytes, parseHeader, parseManifest, readHeader };
