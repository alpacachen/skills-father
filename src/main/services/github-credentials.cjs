const { GitHubAuthorizationError } = require('./github-client.cjs');
const { readJson } = require('./json-store.cjs');

const credentialVersion = 2;

function validToken(value) {
  return typeof value === 'string' && /^[!-~]+$/.test(value);
}

function issueCredentials(clientId, result) {
  if (!validToken(result.access_token)) throw new GitHubAuthorizationError();
  return {
    credentialVersion, clientId, accessToken: result.access_token,
    refreshToken: validToken(result.refresh_token) ? result.refresh_token : null,
    expiresAt: Number.isFinite(result.expires_in) ? Date.now() + result.expires_in * 1000 : null,
  };
}

// Earlier credentials require Keychain access. Leave them untouched until GitHub confirms a new sign-in.
function hasCredentials(connection) {
  return connection?.credentialVersion === credentialVersion && validToken(connection.accessToken);
}

async function readConnection(file) {
  try { return await readJson(file); }
  catch (error) {
    // JSON parse errors can quote tokens. Offer sign-in without sending excerpts over IPC.
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

module.exports = { issueCredentials, hasCredentials, readConnection };
