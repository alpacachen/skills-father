const { canonical, readBytes, safePath, slug } = require('./skill-download.cjs');
const { parseHeader, parseManifest } = require('./skill-manifest.cjs');

function ownerKey(row) {
  if (row?.namespace != null || row?.source !== 'community'
      || typeof row?.ownerName !== 'string' || typeof row?.slug !== 'string'
      || !slug.test(row.ownerName) || !slug.test(row.slug)) return null;
  return `@${row.ownerName}/${row.slug}`;
}

// Some community rows omit the namespace and carry an obsolete version. Never use the slug
// alone. A different publisher can have a package with that exact slug and version.
async function resolveHubRow(row, request = fetch) {
  const name = ownerKey(row);
  if (!name || !canonical.test(name)) return row;
  const pageUrl = `https://skillhub.cn/skills/${name}`;
  try {
    const response = await request(pageUrl, { redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return { ...row, pageUrl };
    }
    const html = (await readBytes(response.body, 2 * 1024 * 1024)).toString('utf8');
    const data = html.match(/<script\b[^>]*>\s*window\.__SSG_DATA__\s*=\s*([\s\S]*?)\s*;?\s*<\/script>/i)?.[1];
    const detail = data && JSON.parse(data)?.skillDetail;
    const version = detail?.latestVersion?.version;
    if (detail?.namespace?.canonicalName === name && detail.skill?.slug === row.slug
        && typeof version === 'string' && slug.test(version)) {
      return { ...row, pageUrl, namespace: { canonicalName: name }, version };
    }
  } catch {
    // Keep the listing available with its exact publisher page when verification fails.
  }
  return { ...row, pageUrl };
}

// Some packages declare only the verified listing slug. Add a standard name in the staged
// copy without serializing the publisher's YAML again or changing any existing field.
function hubManifest(text, expected) {
  const header = parseHeader(text);
  if (!header || Object.hasOwn(header, 'name') || header.slug !== expected || !safePath(expected)) return null;
  const first = text.match(/^\uFEFF?---[ \t]*(\r?\n)/);
  const line = `name: ${JSON.stringify(expected)}${first[1]}`;
  const normalized = parseManifest(first[0] + line + text.slice(first[0].length));
  if (!normalized) return null;
  return { ...normalized, insertion: { offset: Buffer.byteLength(first[0]), bytes: Buffer.from(line) } };
}

module.exports = { hubManifest, ownerKey, resolveHubRow };
