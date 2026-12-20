const test = require('node:test');
const assert = require('node:assert/strict');
const dns = require('node:dns');
const https = require('node:https');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const { publicLookup, read, readListing, siteUrl } = require('../src/main/services/site-network.cjs');
const { readBytes } = require('../src/main/services/skill-download.cjs');

const origin = 'https://tools.example.org';

test('an initial website request must stay on the selected public HTTPS origin without credentials', () => {
  for (const path of ['http://tools.example.org/skill', '//other.example.org/skill', 'https://me@tools.example.org/',
    'https://tools.example.org:3000/skill', 'data:text/plain,content', 'file:///tmp/example', 'https://127.0.0.1/file']) {
    assert.throws(() => siteUrl(origin, path), /unsafe address/);
  }
  assert.equal(siteUrl(origin, '/folder/notes.md').href, origin + '/folder/notes.md');
});

test('the connection lookup filters local IPv4, mapped IPv4 and private IPv6 addresses', async (t) => {
  let answers = ['127.0.0.1', '10.1.1.1', '169.254.1.1', '172.16.0.2', '192.168.0.1', '100.64.0.1',
    '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:192.168.0.1', '2001:db8::1'];
  t.mock.method(dns, 'lookup', (_host, options, callback) => {
    assert.equal(options.all, true);
    callback(null, answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));
  });
  const lookup = (all) => new Promise((resolve, reject) => publicLookup('tools.example.org', { all },
    (error, value) => error ? reject(error) : resolve(value)));
  await assert.rejects(lookup(true), /public address/);
  answers = [...answers, '1.1.1.1'];
  assert.deepEqual(await lookup(true), [{ address: '1.1.1.1', family: 4 }]);
  assert.equal(await lookup(false), '1.1.1.1');
});

test('website requests follow public HTTPS redirects, apply timeouts and never attach an account', async (t) => {
  let target = 'next';
  const requests = [];
  t.mock.method(https, 'get', (url, options, callback) => {
    assert.equal(options.lookup, publicLookup);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers.Cookie, undefined);
    requests.push(url.href);
    const req = new EventEmitter();
    const response = Readable.from([Buffer.from('text')]);
    response.statusCode = url.pathname === '/start' ? 302 : 200;
    response.headers = { location: target };
    queueMicrotask(() => {
      if (options.signal.aborted) req.emit('error', new Error('aborted'));
      else callback(response);
    });
    return req;
  });
  assert.equal((await read(origin, '/start', 4)).toString(), 'text');
  assert.deepEqual(requests, [origin + '/start', origin + '/next']);
  target = 'https://cdn.example.org/files/document.md?version=1';
  assert.equal((await read(origin, '/start', 4)).toString(), 'text');
  assert.equal(requests.at(-1), target);
  for (target of ['http://cdn.example.org/file', 'https://127.0.0.1/', 'https://[::1]/', 'https://host.local/',
    'https://other.example.org:8000/file', 'https://user:pass@other.example.org/', 'file:///tmp/file', 'https://[']) {
    const before = requests.length;
    await assert.rejects(read(origin, '/start', 4), /unsafe address/);
    assert.equal(requests.length, before + 1);
  }
  await assert.rejects(read(origin, '/next', 3), /size limit/);
  await assert.rejects(read(origin, '/next', 4, AbortSignal.abort()), /website timed out/);
});

test('a redirected index reports its final address and validates relative hops against the previous response', async (t) => {
  const targets = ['https://www.tools.example.org/catalog/begin', '../skills/index.json'];
  const seen = [];
  t.mock.method(https, 'get', (url, options, callback) => {
    assert.equal(options.lookup, publicLookup);
    seen.push(url.href);
    const res = Readable.from([Buffer.from('{}')]);
    res.statusCode = targets.length ? 308 : 200;
    res.headers = { location: targets.shift() };
    queueMicrotask(() => callback(res));
    return new EventEmitter();
  });
  const final = await read(origin, '/start', (_stream, url) => url.href);
  assert.deepEqual(seen, [origin + '/start', 'https://www.tools.example.org/catalog/begin', 'https://www.tools.example.org/skills/index.json']);
  assert.equal(final, seen.at(-1));
});

test('Given a redirect loop When opening a listing Then stop after three redirects', async (t) => {
  let requests = 0;
  t.mock.method(https, 'get', (_url, _options, callback) => {
    requests++;
    const response = Readable.from([]);
    response.statusCode = 302;
    response.headers = { location: 'https://cdn.example.org/again' };
    queueMicrotask(() => callback(response));
    return new EventEmitter();
  });
  await assert.rejects(read(origin, '/start', 100), { status: 302 });
  assert.equal(requests, 4);
});

test('Given a publisher failure When fetching a preview Then only request the exact skills.sh listing without redirects or credentials', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://www.skills.sh/site/tools.example.org/notes');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Authorization, undefined);
    return new Response('<p>Listing</p>');
  });
  assert.equal((await readListing('tools.example.org', 'notes')).toString(), '<p>Listing</p>');
  await assert.rejects(readListing('tools.example.org/other', 'notes'), /unsafe address/);
  await assert.rejects(readListing('tools.example.org', '../wrong'), /unsafe address/);
  assert.equal(request.mock.callCount(), 1);
});

test('a synthetic proxy address can use a public DNS answer but is never passed directly to the socket', async (t) => {
  t.mock.method(dns, 'lookup', (_host, _options, callback) => callback(null, [{ address: '198.18.0.12', family: 4 }]));
  const answers = ['192.168.1.1', '1.1.1.1'];
  t.mock.method(dns.promises, 'resolve4', async () => answers);
  t.mock.method(dns.promises, 'resolve6', async () => ['::1']);
  const lookup = () => new Promise((resolve, reject) => publicLookup('tools.example.org', { all: true },
    (error, value) => error ? reject(error) : resolve(value)));
  assert.deepEqual(await lookup(), [{ address: '1.1.1.1', family: 4 }]);
  answers.pop();
  await assert.rejects(lookup(), /public address/i);
});

test('a growing file skips preview while incomplete source metadata is rejected', async () => {
  const chunks = [Buffer.from('ab'), Buffer.from('cd')];
  assert.equal((await readBytes(chunks, 4, { preview: true })).toString(), 'abcd');
  assert.equal(await readBytes(chunks, 3, { preview: true }), null);
  await assert.rejects(readBytes(chunks, 3), /source metadata exceeds/);
  async function* interrupted() {
    yield chunks[0];
    throw new Error('Interrupted');
  }
  await assert.rejects(readBytes(interrupted(), 4, { preview: true }), /Interrupted/);
});
