# GitHub library sync

## Set up the public OAuth client

The official builds use the Skills Father OAuth App. For an independent distribution, [register an OAuth App](https://github.com/settings/applications/new) under your own account. Enable Device Flow and keep expiring access tokens enabled. GitHub requires a redirect URI even though this flow does not redirect to the desktop app. The official registration uses the project repository URL for both the homepage and the exact redirect URI, with wildcard matching disabled.

Set the public Client ID as the repository Actions variable `SKILLS_FATHER_GITHUB_CLIENT_ID`. The release workflow injects it into the main process at build time. For local development, put `SKILLS_FATHER_GITHUB_CLIENT_ID=<client-id>` in the ignored `.env.local` file and restart `npm run dev`. A shell environment variable takes precedence. End users connect from **GitHub sync** in the sidebar.

Device Flow authenticates through GitHub's website. The client requests the `repo` scope to create a private repository and read or write its contents. GitHub grants this scope more broadly than the application uses it. Skills Father addresses the authenticated user's `skills-father-backup` repository. The application has no hosted authentication server, OAuth Client Secret, or embedded GitHub token. [GitHub Device Flow and token refresh](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow) · [Create a repository for the authenticated user](https://docs.github.com/en/rest/repos/repos#create-a-repository-for-the-authenticated-user)

## Connectivity and retries

OAuth and Git transport need HTTPS access to `github.com`. Account and repository operations use `api.github.com`. Test both hosts when troubleshooting. The [sync network session](../src/main/github-network.ts) uses Chromium's system proxy settings and shares no renderer cookies. If a local proxy needs explicit configuration, set `SKILLS_FATHER_GITHUB_PROXY` to its HTTP, HTTPS or SOCKS5 URL without credentials. Use `.env.local` for development and restart the dev server. Release builds ignore the developer's proxy and accept a runtime environment override.

The initial request times out after eight seconds. Canceling it or a pending authorization aborts the request and invalidates outstanding responses. While awaiting approval, a temporary network failure retries the token poll with the existing code until it expires. A denial ends the attempt. This retry policy never replays repository creation or Git pushes.

## State and permissions

1. Request a short-lived device code. The renderer receives the user code and expiration only.
2. After approval, resolve the GitHub account, create or find the private repository, and record its repository ID.
3. Save access and refresh tokens in plain text in `userData/github-backup.json`. Before each sync, refresh an expiring token and verify the repository ID and privacy.
4. Fetch the default branch using the isolated network session. Check privacy and identity again before pushing. Credentials stay in the main process and out of the Git configuration.

The main process writes this file atomically outside the worktree with mode `0600` on POSIX. Any process with read access to the file can use its tokens. Keep it out of support bundles and shared backups. The renderer receives account and sync status only. Disconnect deletes the file and leaves the local skills, Git history and remote repository intact.

Clients through v0.1.3 stored encrypted credentials. When the app finds an older record, it pauses sync and offers **Reconnect GitHub** without requesting access to the system keychain. Canceling leaves the record intact. Signing in to the same account preserves the sync baseline after the private repository ID has been verified. The new record uses `credentialVersion: 2` and omits the old ciphertext.

## Working directory

The directory at `userData/library/skills` is the repository root. Each managed skill lives directly under its name. ID-based library entries migrate on first access, after recovery of any pending operations. The migration verifies existing links before moving folders, journals the plan and leaves unowned files in place. A name collision stops the migration.

```text
library/
  library.json                 local index, source paths and link ownership
  previous/                    local per-skill version history
  conflict-copies/             retained local and remote versions
  skills/                      Git worktree
    .git/                      local Git data
    .skills-father.yml         portable tags, skill metadata and presets
    example-tool/
      SKILL.md
      scripts/run.sh
    notes.txt                  any other user file
```

Sync includes hidden files, binary assets and files matched by `.gitignore`. Keep credentials outside this directory. The app enumerates files independently of its catalog. An arbitrary file is never installed into an agent just because it is present in Git. Agent deployments still require a tagged library entry and an enabled preset. Git does not preserve empty directories. Unsafe paths, external links, nested Git metadata and unsupported entries stop synchronization.

## First sync and migration

The repository keeps its original name, `skills-father-backup`. An existing archive connection needs one manual sync to transition. A new connection fetches the remote and prepares a merge. Before the first outbound changes, the app pauses for approval of the file list. A download with no local changes to publish can finish without an upload prompt. For the old archive format, the app checks the saved blob ID or reads the snapshot on a new device. The migration commit replaces the archive with ordinary files, preserving the existing branch history and other repository files. Avoid running an older client against the migrated repository.

## Review before upload

The review lists outgoing additions, edits and deletions. It includes generated metadata, dotfiles and ignored files. Filename and content heuristics flag potential credentials. These checks can miss secrets. Move credentials outside the worktree and rescan. A later change that triggers the same checks also pauses automatic sync. Closing the dialog leaves the review pending.

Git pushes local commits as well as the final file tree. The review also inspects unpublished commits for suspicious file versions, including files that have since been removed. A flagged **Local commit** requires explicit approval even if another version wins the merge. Deleting the current copy alone cannot remove a secret from history.

The main process ties approval to the repository identity, both Git tips and manifests of the disk, local merge input and upstream files. Any mismatch invalidates the choices and returns a new review. Pending approvals are in memory only. Use **Sync now** to regenerate a review after restarting.

## Normal sync

After the first successful sync the application checks for changes every five hours while running. Startup and wake use the time remaining since the last successful sync. An overdue check runs once. **Sync now** bypasses the interval and resets it on success. A pending review or expired authorization pauses automatic sync. The app bundles its Git client. The integration tests use command-line Git to emulate a local remote.

After a transport timeout, connection failure, HTTP 408 or 5xx response on an established library, retry a fresh sync after 1, 5 and 15 minutes, then wait five hours. The retry deadline is in memory. Waking early preserves the deadline. A successful manual sync cancels backoff. Never retry an initial upload, authorization, review approval or local validation error on this schedule.

1. Fetch outside the library mutation queue. Check the configured origin, the branch and the Git index.
2. Under the library lock, compare the worktree and upstream files against their common ancestor by Git object ID and file mode. File additions, changes and deletions on distinct paths merge automatically.
3. Apply incoming files, reconcile preset links, and record a local commit or fast-forward. A conflicting unmanaged file on a newly detected agent leaves that deployment pending.
4. Notify the UI of committed local changes, including a deployment that succeeded on retry with no Git changes. A failed upload does not undo this local restore.
5. Push only when required. A changed remote tip aborts the push. A failed upload leaves the local commit available for retry.

### Devices with different agents

The sidebar combines local detection with each agent that has at least one enabled preset. An enabled preset can be empty. An agent with no enabled presets appears only on machines that detect it. The desktop can edit existing selections for an undetected agent. Its page reads library members only. Local agent directories stay outside the Git worktree.

Only detected agents receive new links. For previously deployed agents, the local index remembers suspended deployments and retains link ownership until the agent returns. Deleting a library skill still retires its owned links. A later sync reconciles returning agents even if the Git commit is unchanged. Only failed local deployments need attention. The sidebar and sync page recheck any warnings saved by older versions against current detection and membership.

## Conflicts and recovery

A conflicting edit to the same file, including the metadata file, pauses before the worktree changes. Compare each conflict, export a copy outside the worktree if needed, then select **Keep local** or **Use remote** for every file. A deleted side means accepting deletion. Sensitive content is hidden from line comparisons. When resolving conflicts the app saves both available versions under `library/conflict-copies/<id>/`. The history entry links to that directory. Keep it private even after disconnecting.

**Recent syncs** shows up to 30 local events for the current repository, including reviews, commits and sanitized failure messages. Local snapshots of supported changes to existing skills are also available through [version history](workflows.md). The client stops on staged changes or unrelated Git histories. It never force-pushes.

Run `node --test test/library-sync.test.cjs test/sync-review.test.cjs test/integrations.test.cjs test/versions.test.cjs` for local Git, review, migration and recovery coverage.
