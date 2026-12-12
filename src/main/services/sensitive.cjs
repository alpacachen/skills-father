const secretName = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)|(?:service[-_]account|credentials?|secrets?|tokens?|auth)(?:[.-].*)?|[^/]+\.(?:key|p12|pfx|pem|jks|kdbx))$/i;
const privateKey = /-----BEGIN (?:[A-Z\d]+ )*PRIVATE KEY-----/;
const providerToken = /\b(?:(?:github_pat_|gh[opusr]_|sk-(?:proj-)?)[\w-]{20,}|AKIA[A-Z0-9]{16}\b)/;
const assignment = /(?:^|[\n,{])[ \t]*(?:export[ \t]+)?["']?[\w-]{0,80}(?:api[_-]?key|token|password|secret|private[_-]?key)["']?[ \t]*[:=][ \t]*['"]?[^\s'"`$<>{}]{10,}/i;

function suspect(name, bytes) {
  if (secretName.test(name)) return true;
  if (bytes.subarray(0, 4096).includes(0)) return false;
  const text = bytes.toString('utf8');
  return privateKey.test(text) || providerToken.test(text) || assignment.test(text);
}

function safeSyncMessage(error) {
  const message = error instanceof Error ? error.message : '';
  // Parser diagnostics can contain excerpts of the user's files.
  if (!message || message.length > 512 || /[\r\n]|\b(?:Basic|Bearer)\s+\S+|https?:\/\/[^\s/]+@/i.test(message)
    || suspect('', Buffer.from(message))) return 'GitHub sync failed.';
  return message;
}

module.exports = { suspect, safeSyncMessage };
