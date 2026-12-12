const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('yaml');
const { version } = require('../package.json');
const { releaseRepository } = require('../src/main/services/app-config.cjs');

const workflow = parse(fs.readFileSync(path.join(__dirname, '../.github/workflows/release.yml'), 'utf8'));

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

test('only owner-initiated signed macOS builds can request the protected Apple environment', () => {
  const { build, publish } = workflow.jobs;
  assert.match(build.if, /github\.actor == github\.repository_owner/);
  assert.match(build.if, /github\.triggering_actor == github\.repository_owner/);
  assert.match(build.if, /github\.ref == 'refs\/heads\/main'/);
  assert.equal(build.environment,
    "${{ matrix.platform == 'mac' && (github.event_name == 'push' || inputs.sign) && 'macos-signing' || 'desktop-build' }}");
  assert.equal(publish.environment, undefined);
  const signing = build.steps.filter((step) => /secrets\.(MAC_CSC_|APPLE_)/.test(JSON.stringify(step)));
  assert.equal(signing.length, 1);
  assert.equal(signing[0].if, "matrix.platform == 'mac'");
  assert.ok(Object.values(signing[0].env).every((value) => value.includes("env.SIGN_RELEASE == 'true' && secrets.")));
  assert.match(signing[0].run, /TeamIdentifier=\$APPLE_TEAM_ID/);
  assert.match(signing[0].run, /xcrun stapler validate/);
  assert.doesNotMatch(JSON.stringify([workflow.env, build.env, publish]), /secrets\.(MAC_CSC_|APPLE_)/);
});
