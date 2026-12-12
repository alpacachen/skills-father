const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('yaml');
const { version } = require('../package.json');
const { releaseRepository } = require('../src/main/services/app-config.cjs');

function preflight(overrides) {
  const env = {
    ...process.env,
    GITHUB_REPOSITORY: releaseRepository,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF_NAME: 'main',
    SIGN_RELEASE: 'false',
    SKILLS_FATHER_GITHUB_CLIENT_ID: '',
    ...overrides,
  };
  return spawnSync(process.execPath, [require.resolve('../scripts/check-release.cjs')], { env, encoding: 'utf8' });
}

test('a release tag must match the configured repository, version and OAuth requirements', () => {
  const tag = { GITHUB_EVENT_NAME: 'push', GITHUB_REF_NAME: `v${version}` };
  const valid = { ...tag, SKILLS_FATHER_GITHUB_CLIENT_ID: 'example_client_id' };
  assert.equal(preflight(valid).status, 0);
  assert.match(preflight(tag).stderr, /SKILLS_FATHER_GITHUB_CLIENT_ID/);
  assert.match(preflight({ ...valid, GITHUB_REF_NAME: `v${version}-rc.1` }).stderr, /tag must match/);
  assert.match(preflight({ ...valid, GITHUB_REPOSITORY: 'example/fork' }).stderr, /release repository/);
});

test('only unsigned rehearsals can run without a public OAuth client ID', () => {
  assert.equal(preflight({}).status, 0);
  assert.match(preflight({ SIGN_RELEASE: 'true' }).stderr, /SKILLS_FATHER_GITHUB_CLIENT_ID/);
  assert.equal(preflight({ SIGN_RELEASE: 'true', SKILLS_FATHER_GITHUB_CLIENT_ID: 'example_client_id' }).status, 0);
});

test('only a successful tag build can publish, with a token scoped to the upload step', () => {
  const file = path.join(__dirname, '../.github/workflows/release.yml');
  const workflow = parse(fs.readFileSync(file, 'utf8'));
  const { build, publish } = workflow.jobs;
  assert.deepEqual(workflow.on.push, { tags: ['v*'] });
  assert.equal(workflow.on.workflow_dispatch.inputs.sign.default, false);
  assert.equal(workflow.permissions.contents, 'read');
  assert.equal(build.permissions?.contents ?? workflow.permissions.contents, 'read');
  assert.equal(publish.needs, 'build');
  assert.equal(publish.if, "github.event_name == 'push'");
  assert.equal(publish.permissions.contents, 'write');
  const upload = publish.steps.find((step) => step.run?.includes('gh release upload'));
  assert.equal(upload.env.GH_TOKEN, '${{ secrets.GITHUB_TOKEN }}');
});
