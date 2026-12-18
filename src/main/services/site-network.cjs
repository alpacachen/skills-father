const dns = require('node:dns');
const https = require('node:https');
const ipaddr = require('ipaddr.js');
const { readBytes, siteHost } = require('./skill-download.cjs');

const blocked = 'The skill website returned an unsafe address.';
const unavailable = 'Couldn’t reach the skill website. Check your network and try again.';
const timedOut = 'The skill website timed out. Check your network and try again.';
const agent = new https.Agent({ keepAlive: true, maxSockets: 4, maxTotalSockets: 16, maxFreeSockets: 2 });

// Filter the addresses actually passed to the socket. A separate DNS preflight can race a second lookup.
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, answers) => {
    if (error) return callback(error);
    const allowed = answers.filter(({ address }) => {
      const ip = ipaddr.process(address);
      return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || ip.match(ipaddr.parse('2000::'), 3));
    });
    if (!allowed.length) return callback(new Error(blocked));
    if (options.all) return callback(null, allowed);
    callback(null, allowed[0].address, allowed[0].family);
  });
}

function siteUrl(origin, path) {
  const url = typeof path === 'string' && path.length <= 2048 && URL.parse(path, origin);
  if (!url || url.protocol !== 'https:' || url.origin !== origin || !siteHost(url.hostname)
    || url.username || url.password || url.hash) throw new Error(blocked);
  return url;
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
          target = siteUrl(origin, new URL(response.headers.location, target).href);
          continue;
        }
        throw Object.assign(new Error('Couldn’t download this skill file.'), { status });
      }
      return await (typeof receive === 'function' ? receive(response) : readBytes(response, receive));
    }
  } catch (error) {
    if (signal.aborted || error.code === 'ETIMEDOUT') throw new Error(timedOut);
    if (error.code && !error.path) throw new Error(unavailable);
    throw error;
  }
}

module.exports = { read, publicLookup, siteUrl };
