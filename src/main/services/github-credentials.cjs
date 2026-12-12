const { GitHubAuthorizationError } = require('./github-client.cjs');

function issueCredentials(safeStorage, clientId, result) {
  if (typeof result.access_token !== 'string' || !result.access_token) throw new GitHubAuthorizationError();
  const encrypted = safeStorage.encryptString(JSON.stringify({
    access: result.access_token,
    refresh: typeof result.refresh_token === 'string' ? result.refresh_token : null,
  })).toString('base64');
  const expiresAt = Number.isFinite(result.expires_in) ? Date.now() + result.expires_in * 1000 : null;
  return { encrypted, credentialVersion: 1, clientId, expiresAt };
}

function readCredentials(safeStorage, connection) {
  try {
    const plaintext = safeStorage.decryptString(Buffer.from(connection.encrypted, 'base64'));
    const credentials = connection.credentialVersion === 1 ? JSON.parse(plaintext) : { access: plaintext, refresh: null };
    if (typeof credentials.access !== 'string' || !credentials.access) throw new Error('Missing access token');
    return credentials;
  } catch {
    throw new GitHubAuthorizationError('Couldn’t read the saved GitHub credentials. Reconnect your account.');
  }
}

module.exports = { issueCredentials, readCredentials };
