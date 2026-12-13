const { repository, version } = require('../../../package.json');
const { agents } = require('./agents.cjs');

const releaseRepository = new URL(repository).pathname.slice(1).replace(/\.git$/, '');
const clientPattern = /^[A-Za-z0-9_]{10,60}$/;
const clientId = process.env.SKILLS_FATHER_GITHUB_CLIENT_ID || '';
const githubClientId = clientPattern.test(clientId) ? clientId : '';

// Only include public build information and a known adapter name in the editable draft.
function feedbackUrl(agentId) {
  const agent = agents.find(({ id }) => id === agentId);
  const os = { darwin: 'macOS', win32: 'Windows' }[process.platform] ?? process.platform;
  const url = new URL(`https://github.com/${releaseRepository}/issues/new`);
  url.searchParams.set('body', [
    '### What happened?', '', '', '### Steps to reproduce', '', '', '### Environment',
    `- Skills Father ${version}`, `- ${os} (${process.arch})`,
    ...(agent ? [`- Agent ${agent.name}`] : []),
    '', '<!-- Remove private paths, tokens and skill contents before submitting. -->',
  ].join('\n'));
  return url.href;
}

module.exports = { releaseRepository, clientPattern, githubClientId, feedbackUrl };
