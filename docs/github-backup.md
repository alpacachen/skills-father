# GitHub library sync

## Set up the public OAuth client

The official builds use the Skills Father OAuth App. For an independent distribution, [register an OAuth App](https://github.com/settings/applications/new) under your own account. Enable Device Flow and keep expiring access tokens enabled. GitHub requires a redirect URI even though this flow does not redirect to the desktop app. The official registration uses the project repository URL for both the homepage and the exact redirect URI, with wildcard matching disabled.

Set the public Client ID as the repository Actions variable `SKILLS_FATHER_GITHUB_CLIENT_ID`. The release workflow injects it into the main process at build time. For local development, put `SKILLS_FATHER_GITHUB_CLIENT_ID=<client-id>` in the ignored `.env.local` file and restart `npm run dev`. A shell environment variable takes precedence. End users connect from **GitHub sync** in the sidebar.

Device Flow authenticates through GitHub's website. The client requests the `repo` scope to create and sync the authenticated user's private `skills-father-backup` repository. GitHub grants this scope more broadly than the application uses it. Optional [sharing and subscriptions](sharing.md) use the same connection to publish selected presets to the owner's separate `skills-father-public` repository, verify source visibility and read public catalogs. The application has no hosted authentication server, OAuth Client Secret, or embedded GitHub token. [GitHub Device Flow and token refresh](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow) · [Create a repository for the authenticated user](https://docs.github.com/en/rest/repos/repos#create-a-repository-for-the-authenticated-user)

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
    .skills-father.yml         portable tags, skills, presets, sharing selection and subscriptions
    example-tool/              local installation, stored by reference in Git
      SKILL.md
      scripts/run.sh
    custom-tool/               full files in Git
      SKILL.md
    notes.txt                  any other user file
```

### What goes into Git

Every device keeps a complete installation under the same local path. The private catalog in `.skills-father.yml` records the presets, accepted subscriptions and source of each managed installation. Sync compares every file path, file digest and executable bit with the installation receipt.

New skills.sh installations keep the listing URL in `upstreamUrl`, which v0.2.0 also preserves for references and complete folders. Update center shows skills.sh only when the URL matches the installed source. The provider key and pinned version still control downloads. Older records need no migration.

| Installation | Private repository | Restore on another device |
| --- | --- | --- |
| Unmodified GitHub, SkillHub or website package with a verified version | Source, version, integrity digest and installation settings | Fetch that version and verify the complete folder |
| Self-authored, customized or missing a verifiable version | Complete folder and metadata | Read the files directly from the private commit |
| Ordinary file under the library root | File as stored on disk | Restore without registering a skill |
| Skill only in an agent directory | Nothing | Stays on that device |

A provider update normally changes only the catalog. Python bytecode in `__pycache__/*.pyc` and Finder or Explorer metadata stay local when excluding them reproduces the installation digest. The scanner checks the complete folder first, including any such files shipped by the provider. It still sees the local folder even when a rule in `.git/info/exclude` keeps it out of ordinary Git operations.

Adding, editing or removing a source file or attachment switches the installation to full files. Restoring the original package switches it back to a reference, even if Python has regenerated its cache.

Format 2 uses an `installations` array with `storage: reference` or `storage: files`. Each reference retains the source key and an exact GitHub commit or tree, SkillHub version or website checksum. It includes executable paths where needed for Windows interoperability. The app reconstructs the description from the downloaded manifest. A reference and a tracked directory with the same name are invalid. Local source paths, credentials and agent link ownership stay outside the catalog.

Full-file sync includes hidden files, binary assets and files matched by `.gitignore`. Keep credentials outside this directory. Agent deployments still require a tagged library entry and an enabled preset. Git does not preserve empty directories. Unsafe paths, external links, nested Git metadata and unsupported entries stop synchronization.

## First sync and migration

For a new connection, the app fetches the private repository and prepares a merge. Before the first outbound changes, review the proposed references and files. A download with no local changes to publish can finish without an upload prompt.

For an existing `skills-father-backup` repository, update Skills Father on **all devices** before upgrading. Earlier clients expect the old `skills` array and cannot read format 2.

1. Choose **GitHub sync → Sync now → Review changes**. A scheduled sync can prepare this review but cannot approve the migration.
2. Check which installations will be stored by reference. Close the dialog to leave the repository unchanged. A change to either side requires a fresh preview.
3. Choose **Upgrade and sync** on one device. A normal commit replaces verified third-party directories at the branch tip with catalog entries. Local folders, agent links, unrelated files and prior commits remain in place. Old blobs remain in Git history, so the repository size may not drop immediately.
4. Sync the other devices. Each reuses verified local folders and keeps independent edits subject to the usual conflict rules.

For the earlier compressed archive, one manual sync verifies the saved blob ID or reads the snapshot on a new device. The same review and integrity checks apply before replacing the archive. No separate repository or history rewrite is required.

## Review before upload

First upload and upgrade reviews list skills by storage type. The file list covers outgoing additions, edits and deletions, including generated metadata, dotfiles and ignored files. Filename and content heuristics flag potential credentials. These checks can miss secrets. Move credentials outside the worktree and rescan. A later change that triggers the same checks also pauses automatic sync. Closing the dialog leaves the review pending.

Git pushes local commits as well as the final file tree. The review also inspects unpublished commits for suspicious file versions, including files that have since been removed. A flagged **Local commit** requires explicit approval even if another version wins the merge. Deleting the current copy alone cannot remove a secret from history.

The main process ties approval to the repository identity, both Git tips and manifests of the disk, local merge input and upstream files. Any mismatch invalidates the choices and returns a new review. Pending approvals are in memory only. Use **Sync now** to regenerate a review after restarting.

## Normal sync

After the first successful sync the application checks for changes every five hours while running. Startup and wake use the time remaining since the last successful sync. An overdue check runs once. **Sync now** bypasses the interval and resets it on success. A pending review or expired authorization pauses automatic sync. The app bundles its Git client. The integration tests use command-line Git to emulate a local remote.

After a transport timeout, connection failure, HTTP 408 or 5xx response on an established library, retry a fresh sync after 1, 5 and 15 minutes, then wait five hours. The retry deadline is in memory. Waking early preserves the deadline. A successful manual sync cancels backoff. Never retry an initial upload, authorization, review approval or local validation error on this schedule.

1. Fetch outside the library mutation queue. Check the configured origin, the branch and the Git index.
2. Under the library lock, project the common ancestor, worktree and upstream into comparable file trees. Compare Git object IDs and modes. Merge independent paths and collect conflicts for review.
3. Reuse exact local or legacy folders. Stage missing versions outside the worktree in batches of three while the library lock is free. A failed download or checksum mismatch triggers a search of existing Git history, including old snapshots. Only an exact match can be restored. If unavailable, sync stops without changing the installed versions or links. A newer upstream release is never substituted.
4. Recheck the library state, Git index and local files. Apply the expanded files and reconcile preset links. Only the compact tree goes into the Git index. A conflicting unmanaged file on a newly detected agent leaves that deployment pending.
5. Notify the UI of committed local changes, including a deployment that succeeded on retry with no Git changes. A failed upload does not undo this local restore.
6. Push only when required. A changed remote tip aborts the push. A failed upload leaves the local commit available for retry.

### Devices with different agents

The sidebar combines local detection with each agent that has at least one enabled preset. An enabled preset can be empty. An agent with no enabled presets appears only on machines that detect it. The desktop can edit existing selections for an undetected agent. Its page reads library members only. Local agent directories stay outside the Git worktree.

Only detected agents receive new links. For previously deployed agents, the local index remembers suspended deployments and retains link ownership until the agent returns. Deleting a library skill still retires its owned links. A later sync reconciles returning agents even if the Git commit is unchanged. Only failed local deployments need attention. The sidebar and sync page recheck any warnings saved by older versions against current detection and membership.

## Conflicts and recovery

The local link index can be lost while agent links survive. When restoring or reapplying an enabled preset, Skills Father can register an existing link in place. The agent must have a private skill directory. The link at the expected name must point directly to the absolute library folder, which must contain a regular `SKILL.md`. A first-time local selection cannot claim an existing link. If the user disables a preset before reapplying it, the same checks protect unrelated files and links. The preview shows which links will be removed.

A conflicting edit to the same file, including the metadata file, pauses before the worktree changes. When one device changes a reference or removes a skill while another edits the folder, the review groups the affected files with the catalog. The catalog decision selects one complete installation. Compare each conflict, export a copy outside the worktree if needed, then select **Keep local** or **Use remote** for every file. A deleted side means accepting deletion. Sensitive content is hidden from line comparisons. When resolving conflicts the app saves both available versions under `library/conflict-copies/<id>/`. The history entry links to that directory. Keep it private even after disconnecting.

When two devices independently customize a reference, the common commit contains no base files. Review each difference, including missing attachments. Customizations based on different releases must be resolved as complete folders. A remote switch from a reference to full files without a manifest stops sync and preserves the installed copy.

**Recent syncs** shows up to 30 local events for the current repository, including reviews, commits and sanitized failure messages. Local snapshots of supported changes to existing skills are also available through [version history](workflows.md). The client stops on staged changes or unrelated Git histories. It never force-pushes.

Run `node --test test/hybrid-*.test.cjs test/library-sync.test.cjs test/sync-review.test.cjs test/integrations.test.cjs test/versions.test.cjs` for local Git, review, migration and recovery coverage.
