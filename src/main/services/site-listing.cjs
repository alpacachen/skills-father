const site = require('./site-network.cjs');
const { safePath, sourceKey } = require('./skill-download.cjs');
const repositories = new Map(Object.entries(require('../../shared/site-repositories.json')));

// Only the fixed skills.sh listing can supply an install path or a preview.
// Parse it as data. Never run a command, load a subresource or render remote HTML.
function websiteListing(host, name) {
  const origin = `https://${host}`;
  const canonical = `https://www.skills.sh/site/${host}/${name}`;
  let page;

  function load(signal = AbortSignal.timeout(8000)) {
    page ??= site.readListing(host, name, signal).then((bytes) => {
      const document = require('@mixmark-io/domino').createDocument(bytes.toString('utf8'));
      const href = document.querySelector('link[rel="canonical"]')?.getAttribute('href');
      return { document, href };
    }).catch(() => null);
    return page;
  }

  async function installPath({ signal, requireCanonical = false } = {}) {
    const result = await load(signal);
    if (!result || ((requireCanonical || result.href) && result.href !== canonical)) return '';
    // Never treat a command in the author's Markdown as marketplace metadata.
    const code = result.document.querySelector(requireCanonical ? 'button code' : 'code');
    if (!code || code.closest('.prose, pre')) return '';
    const command = code.textContent.trim();
    const href = command?.match(/^(?:\$\s+)?npx skills add (https:\/\/\S+)$/)?.[1];
    if (!href) return '';
    const url = site.siteUrl(origin, href);
    const path = url.pathname.replace(/\/+$/, '');
    return !url.search && /^\/[\w.@/-]+$/.test(path) && safePath(path.slice(1)) ? path : '';
  }

  async function preview() {
    const result = await load();
    if (result?.href !== canonical) return;
    const content = result.document.querySelector('div.prose');
    if (content?.parentElement?.previousElementSibling?.textContent.trim() !== 'SKILL.md') return;
    const Turndown = require('turndown');
    const markdown = new Turndown({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
    markdown.addRule('omit', {
      filter: ['script', 'style', 'svg', 'iframe', 'object', 'form', 'img', 'video', 'audio'],
      replacement: () => '',
    });
    markdown.addRule('linkText', { filter: 'a', replacement: (text) => text });
    return markdown.turndown(content).trim();
  }

  return { installPath, preview };
}

// A retired directory may still have an active upstream. Only reviewed records
// supply a repository. A changed listing or publisher must never select a repo.
function reviewedRepository(source) {
  if (source?.provider !== 'well-known') return;
  const record = repositories.get(sourceKey(source));
  if (!record) return;
  const listing = websiteListing(source.host.toLowerCase(), source.skill);
  const target = { provider: 'skills-sh', repo: record.repo, folder: record.folder, skill: source.skill };
  return {
    target, preview: listing.preview,
    async verify() {
      if (await listing.installPath({ requireCanonical: true }) !== record.installPath) {
        throw new Error('Couldn’t confirm the publisher of this skills.sh listing. Check the original source and try again.');
      }
    },
  };
}

module.exports = { websiteListing, reviewedRepository };
