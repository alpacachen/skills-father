const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('yaml');
const { version, build: packaging } = require('../package.json');
const { releaseRepository } = require('../src/main/services/app-config.cjs');

const workflow = parse(fs.readFileSync(path.join(__dirname, '../.github/workflows/release.yml'), 'utf8'));

function preflight(overrides) {
  const env = {
    ...process.env,
    GITHUB_REPOSITORY: releaseRepository,
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REF_NAME: 'main',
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

test('a manual rehearsal needs no inputs or release credentials', () => {
  assert.equal(workflow.on.workflow_dispatch, null);
  assert.equal(preflight({}).status, 0);
});

test('only a successful tag build can publish, with a token scoped to the upload step', () => {
  const { build, publish } = workflow.jobs;
  assert.deepEqual(workflow.on.push, { tags: ['v*'] });
  assert.equal(workflow.permissions.contents, 'read');
  assert.equal(build.permissions?.contents ?? workflow.permissions.contents, 'read');
  assert.deepEqual(publish.needs, ['build', 'sparkle']);
  assert.equal(publish.if, "github.event_name == 'push'");
  assert.equal(publish.permissions.contents, 'write');
  const upload = publish.steps.find((step) => step.run?.includes('gh release upload'));
  assert.equal(upload.env.GH_TOKEN, '${{ secrets.GITHUB_TOKEN }}');
});

test('both release paths use the same owner-only build without signing credentials', () => {
  const { build, publish } = workflow.jobs;
  assert.match(build.if, /github\.actor == github\.repository_owner/);
  assert.match(build.if, /github\.triggering_actor == github\.repository_owner/);
  assert.match(build.if, /github\.ref == 'refs\/heads\/main'/);
  assert.ok(build.steps.some((step) => step.run?.includes('git merge-base --is-ancestor HEAD refs/remotes/origin/main')));
  assert.equal(build.environment, undefined);
  assert.equal(publish.environment, undefined);
  assert.doesNotMatch(JSON.stringify([workflow.env, build]), /secrets\b|macos-signing|SIGN_RELEASE/);
  assert.equal(build.env.CSC_IDENTITY_AUTO_DISCOVERY, 'false');
  assert.equal(packaging.mac.identity, '-');
  assert.equal(packaging.mac.notarize, false);
  const mac = build.steps.find((step) => step.if === "matrix.platform == 'mac'");
  assert.match(mac.run, /--mac dmg --universal --publish never/);
  assert.match(mac.run, /Signature=adhoc/);
  assert.match(mac.run, /codesign --verify --deep --strict --all-architectures/);
  assert.match(mac.run, /hdiutil verify/);
  const win = build.steps.find((step) => step.if === "matrix.platform == 'win'");
  assert.match(win.run, /--win nsis --x64 --arm64 --publish never/);
});

test('only the isolated tag signing step receives a Sparkle credential', () => {
  const { sparkle, publish } = workflow.jobs;
  assert.equal(sparkle.needs, 'build');
  assert.equal(sparkle.permissions?.contents ?? workflow.permissions.contents, 'read');
  assert.equal(sparkle.environment, "${{ github.event_name == 'push' && 'sparkle-updates' || 'desktop-build' }}");
  assert.doesNotMatch(JSON.stringify(sparkle.steps), /npm (ci|install|run)/);
  const secrets = sparkle.steps.filter(step => JSON.stringify(step).includes('secrets.'));
  assert.equal(secrets.length, 1);
  assert.equal(secrets[0].if, "github.event_name == 'push'");
  assert.equal(secrets[0].env.SPARKLE_PRIVATE_KEY, '${{ secrets.SPARKLE_PRIVATE_KEY }}');
  assert.match(secrets[0].run, /appcast\.cjs/);
  assert.ok(sparkle.steps.some(step => step.if === "github.event_name == 'workflow_dispatch'" && step.run?.includes('--rehearse')));
  const upload = sparkle.steps.find(step => step.with?.name === 'release-sparkle');
  assert.equal(upload.if, "github.event_name == 'push'");
  assert.deepEqual(upload.with.path.trim().split('\n'), ['assets/appcast.xml', 'assets/SHA256SUMS.sparkle']);
  assert.doesNotMatch(JSON.stringify(publish), /SPARKLE_PRIVATE_KEY/);
});

test('the release includes the signed feed and both universal downloads', () => {
  const { build, publish } = workflow.jobs;
  const paths = build.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@')).with.path;
  assert.deepEqual(paths.trim().split('\n'), [
    'dist/*.dmg', 'dist/*.exe', 'dist/*.exe.blockmap', 'dist/latest.yml', 'dist/SHA256SUMS.${{ matrix.platform }}',
  ]);
  const script = publish.steps.find((step) => step.run?.includes('gh release create')).run;
  assert.match(script, /releases\/download\/\$tag\/Skills-Father-\$\{tag#v\}/);
  assert.match(script, /\$base-mac-universal\.dmg/);
  assert.match(script, /\$base-win\.exe/);
  assert.match(script, /files=\(appcast\.xml latest\.yml/);
  assert.match(script, /SHA256SUMS\.sparkle/);
  assert.doesNotMatch(script, /latest-mac\.yml|\.zip/);
});
