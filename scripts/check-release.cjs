const assert = require('node:assert/strict');
const semver = require('semver');
const { version } = require('../package.json');
const { clientPattern, releaseRepository } = require('../src/main/services/app-config.cjs');

const { GITHUB_REPOSITORY, GITHUB_EVENT_NAME, GITHUB_REF_NAME, SIGN_RELEASE, SKILLS_FATHER_GITHUB_CLIENT_ID } = process.env;
assert.equal(GITHUB_REPOSITORY?.toLowerCase(), releaseRepository.toLowerCase(), 'Use the release repository declared in package.json.');
assert(semver.valid(version) === version && !semver.prerelease(version) && !semver.parse(version).build.length,
  'package.json must specify a stable major.minor.patch version.');
if (GITHUB_EVENT_NAME === 'push') {
  assert.equal(GITHUB_REF_NAME, `v${version}`, 'The release tag must match package.json.');
}
if (GITHUB_EVENT_NAME === 'push' || SIGN_RELEASE === 'true') {
  assert(clientPattern.test(SKILLS_FATHER_GITHUB_CLIENT_ID || ''), 'Set the SKILLS_FATHER_GITHUB_CLIENT_ID repository variable before publishing.');
}
