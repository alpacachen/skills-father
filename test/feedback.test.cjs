const assert = require('node:assert/strict');
const test = require('node:test');
const { feedbackUrl, releaseRepository } = require('../src/main/services/app-config.cjs');
const { version } = require('../package.json');

test('feedback drafts only include the app version, platform and a known agent name', () => {
  const draft = new URL(feedbackUrl('codex'));
  assert.equal(draft.origin, 'https://github.com');
  assert.equal(draft.pathname, '/' + releaseRepository + '/issues/new');
  assert.deepEqual([...draft.searchParams.keys()], ['body']);
  const body = draft.searchParams.get('body');
  assert.ok(body.includes(version));
  assert.ok(body.includes(process.arch));
  assert.match(body, /Agent Codex/);
  assert.equal(feedbackUrl('untrusted/path?title=private'), feedbackUrl());
  assert.equal(feedbackUrl({ name: 'private' }), feedbackUrl());
});
