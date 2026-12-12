const test = require('node:test');
const assert = require('node:assert/strict');
const dns = require('node:dns');
const https = require('node:https');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const { publicLookup, read, siteUrl } = require('../src/main/services/site-network.cjs');
const { readBytes } = require('../src/main/services/skill-download.cjs');

const origin = 'https://tools.example.org';

test('website artifact URLs must stay on the public HTTPS origin without credentials', () => {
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
  await assert.rejects(lookup(true), /unsafe address/);
  answers = [...answers, '1.1.1.1'];
  assert.deepEqual(await lookup(true), [{ address: '1.1.1.1', family: 4 }]);
  assert.equal(await lookup(false), '1.1.1.1');
});

test('website requests guard redirects, apply timeouts and never attach an account', async (t) => {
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
  target = 'https://other.example.org/';
  await assert.rejects(read(origin, '/start', 4), /unsafe address/);
  assert.equal(requests.length, 3);
  await assert.rejects(read(origin, '/next', 3), /size limit/);
  await assert.rejects(read(origin, '/next', 4, AbortSignal.abort()), /website timed out/);
});

test('concurrent readers share one size limit and failed transfers release the partial bytes', async () => {
  const budget = { remaining: 7 };
  const stream = () => [Buffer.alloc(2), Buffer.alloc(2)];
  const results = await Promise.allSettled([readBytes(stream(), 7, budget), readBytes(stream(), 7, budget)]);
  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
  assert.match(results.find(({ status }) => status === 'rejected').reason.message, /size limit/);
  assert.equal(budget.remaining, 3);
  assert.equal((await readBytes([Buffer.alloc(3)], 3, budget)).length, 3);
  assert.equal(budget.remaining, 0);
});
