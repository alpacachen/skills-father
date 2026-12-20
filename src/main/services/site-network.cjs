const dns = require('node:dns');
const https = require('node:https');
const ipaddr = require('ipaddr.js');
const { readBytes, siteHost, websiteSource } = require('./skill-download.cjs');

const blocked = 'The skill website returned an unsafe address.';
const noPublicAddress = 'No public address was found for the skill website. Check your DNS or proxy settings.';
const unavailable = 'Couldn’t reach the skill website. Check your network and try again.';
const timedOut = 'The skill website timed out. Check your network and try again.';
const agent = new https.Agent({ keepAlive: true, maxSockets: 4, maxTotalSockets: 16, maxFreeSockets: 2 });
const globalV6 = ipaddr.parse('2000::');
const proxyRange = ipaddr.parse('198.18.0.0');

// Only availability failures can be replaced by a read-only market excerpt.
class WebsiteUnavailableError extends Error {}

function isPublic({ address }) {
  const ip = ipaddr.process(address);
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || ip.match(globalV6, 3));
}

// Some tunnel clients substitute a synthetic address for every system lookup.
// Try the configured DNS servers as well, without connecting to the synthetic IP.
async function resolvePublic(hostname, family) {
  const results = await Promise.allSettled([
    family === 6 ? [] : dns.promises.resolve4(hostname),
    family === 4 ? [] : dns.promises.resolve6(hostname),
  ]);
  return results.flatMap((result, index) => result.status === 'fulfilled'
    ? result.value.map((address) => ({ address, family: index ? 6 : 4 })).filter(isPublic) : []);
}

// Filter the addresses actually passed to the socket. A separate DNS preflight can race a second lookup.
function publicLookup(hostname, options, callback) {
  function finish(allowed) {
    if (!allowed.length) return callback(new WebsiteUnavailableError(noPublicAddress));
    if (options.all) return callback(null, allowed);
    callback(null, allowed[0].address, allowed[0].family);
  }
  dns.lookup(hostname, { ...options, all: true }, (error, answers) => {
    if (error) return callback(error);
    const allowed = answers.filter(isPublic);
    if (!allowed.length && answers.some(({ address }) => {
      const ip = ipaddr.process(address);
      return ip.kind() === 'ipv4' && ip.match(proxyRange, 15);
    })) {
      void resolvePublic(hostname, options.family).then(finish, callback);
    } else finish(allowed);
  });
}

// A redirect or a checksummed artifact may use a separate public HTTPS host.
function publicUrl(base, path) {
  const url = typeof path === 'string' && path.trim() && URL.parse(path, base);
  if (!url || url.protocol !== 'https:' || url.port || !siteHost(url.hostname)
    || url.username || url.password) throw new WebsiteUnavailableError(blocked);
  url.hash = '';
  return url;
}

function siteUrl(origin, path) {
  const url = publicUrl(origin, path);
  if (url.origin !== origin) throw new WebsiteUnavailableError(blocked);
  return url;
}

// The same trusted marketplace as search. No URL from the page is fetched here.
async function readListing(host, name, signal) {
  if (!websiteSource(host, name)) throw new Error(blocked);
  const page = await fetch(`https://www.skills.sh/site/${host}/${name}`, {
    signal, redirect: 'error', credentials: 'omit', headers: { Accept: 'text/html' },
  });
  if (!page.ok || !page.body) {
    await page.body?.cancel();
    throw new Error(unavailable);
  }
  return readBytes(page.body, 2 * 1024 * 1024);
}

function responseFor(url, signal) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { agent, signal, timeout: 40_000, lookup: publicLookup,
      headers: { 'User-Agent': 'Skills-Father' } }, resolve);
    request.on('timeout', () => request.destroy(Object.assign(new Error(timedOut), { code: 'ETIMEDOUT' })));
    request.on('error', reject);
  });
}

// Metadata is bounded in memory. Payload consumers stream directly to disk.
async function read(origin, path, receive, signal = AbortSignal.timeout(15000)) {
  const url = siteUrl(origin, path);
  try {
    let target = url;
    for (let hop = 0; ; hop++) {
      const response = await responseFor(target, signal);
      const status = response.statusCode;
      if (status !== 200) {
        response.destroy();
        if (hop < 3 && [301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          target = publicUrl(target, response.headers.location);
          continue;
        }
        throw Object.assign(new WebsiteUnavailableError('Couldn’t download this skill file.'), { status });
      }
      return await (typeof receive === 'function' ? receive(response, target) : readBytes(response, receive));
    }
  } catch (error) {
    if (signal.aborted || error.code === 'ETIMEDOUT') throw new WebsiteUnavailableError(timedOut);
    if (error.code && !error.path) throw new WebsiteUnavailableError(unavailable);
    throw error;
  }
}

module.exports = { read, readListing, publicLookup, siteUrl, publicUrl, WebsiteUnavailableError };
