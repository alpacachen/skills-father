const { repository } = require('../../../package.json');

const releaseRepository = new URL(repository).pathname.slice(1).replace(/\.git$/, '');
const clientPattern = /^[A-Za-z0-9_]{10,60}$/;
const clientId = process.env.SKILLS_FATHER_GITHUB_CLIENT_ID || '';
const githubClientId = clientPattern.test(clientId) ? clientId : '';

module.exports = { releaseRepository, clientPattern, githubClientId };
