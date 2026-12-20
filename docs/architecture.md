# Architecture

```mermaid
flowchart LR
    UI[React renderer] --> Bridge[Typed preload API]
    Bridge --> IPC[Trusted main-process handlers]
    IPC --> Catalog[Agent inventory and catalog]
    IPC --> Library[Serialized skill library]
    CLI[Local desktop client] --> Commands[Preview and apply commands]
    Commands --> Library
    IPC --> Market[Market and package readers]
    IPC --> Updates[Desktop updater]
    IPC --> Backup[GitHub sync coordinator]
    Backup --> Library
    Library --> Disk[Canonical files and agent links]
```

## Process boundaries

| Module | Owns |
| --- | --- |
| `main/index.ts` | Window lifecycle, renderer origin and background sync ticks |
| `main/ipc.ts` | Sender validation, catalog selection checks, IPC wiring and OS dialogs |
| `services/inventory.cjs` and `catalog.cjs` | Installed-agent detection, manifests, skill origins and grouping |
| `main/workspace-ipc.ts` | Reviews, import sessions, updates, restore and conflict dialogs |
| `services/deployment.cjs` | Shared impact planning, indirect readers, owned link checks and native discovery evidence |
| `services/organizer.cjs` and `source-records.cjs` | Local groups, broken links, source hints and public GitHub URL parsing |
| `services/import-sessions.cjs` and `transfers.cjs` | Scoped import entries and a recovery journal for adoption, installation and subscription removals |
| `services/update-catalog.cjs` and `versions.cjs` | Offer lookup, source attachment, batch replacement and local history |
| `services/sync-review.cjs`, `sensitive.cjs` and `file-diff.cjs` | Upload review, sensitive content checks, conflict copies and bounded text comparisons |
| `services/cli-server.cjs` and `commands.cjs` | Local socket, short-lived plans and calls into the desktop library |
| `services/library.cjs` | Persisted library state and the serialized filesystem transitions |
| `services/skill-download.cjs` | Validated market sources, GitHub folder resolution and shared downloads |
| `services/temporary-files.cjs` | Private temporary files, streaming writes and cleanup |
| `services/github-public.cjs` and `github-directory.cjs` | Anonymous REST cooldowns and the optional Git directory fallback |
| `services/site-network.cjs`, `site-skills.cjs` and `site-listing.cjs` | Public HTTPS requests, website discovery, verified files and market excerpts |
| `services/skillhub.cjs` | Publisher verification for incomplete listings and compatibility with slug-only headers |
| `services/skill-package.cjs` and `tar-entries.cjs` | Manifest selection, archive extraction and preview file safety |
| `services/app-updates.cjs` | Desktop update states, Windows feed validation and manual recovery |
| `services/sparkle.cjs` and `scripts/sparkle/Bridge.m` | Packaged Mac updates via Sparkle's native user driver |
| `services/github-backup.cjs` | Account and repository selection, synchronization policy and status |
| `services/github-publication.cjs`, `public-projection.cjs` and `public-repository.cjs` | [Publication](sharing.md) consent, committed public files and non-forced GitHub writes |
| `services/public-catalog.cjs`, `github-subscriptions.cjs` and `library-subscriptions.cjs` | Strict catalog parsing, read-only checks, subscription review and staged membership changes |
| `services/shared-presets.cjs` | Private subscription metadata, read-only preset groups and source ownership checks |
| `services/library-sync.cjs` | Three-way file merge, transactional restore and local commit |
| `services/private-catalog.cjs` and `sync-projection.cjs` | [Private catalog](github-backup.md#what-goes-into-git), pinned sources and file classification across both sync formats |
| `services/sync-restore.cjs`, `snapshot.cjs` and `sync-excludes.cjs` | Verified downloads, recovery from older commits and local Git exclusions |
| `services/git-files.cjs` and `git-remote.cjs` | Filesystem operations, Git objects and authenticated transport |
| `services/github-client.cjs` and `github-credentials.cjs` | GitHub transport and the local [credential file](github-backup.md#state-and-permissions) |
| `shared/` and `preload/` | Typed request names and the renderer's allowed capabilities |

The renderer has no direct filesystem or secret access. It sends typed operations through preload. Main resolves local paths, checks ownership before destructive actions, and emits status changes for the renderer.

## Desktop updates

The main process selects Sparkle on packaged Macs and electron-updater on packaged Windows with a matching GitHub feed. The renderer sees only the shared status and existing actions. It cannot specify an update URL, path or executable. Development builds and failed native checks use the release page.

The [Sparkle bridge](../scripts/sparkle/Bridge.m) holds one native session and waits for the user's download decision. The adapter polls the bridge on the main thread only during an active operation. A new check dismisses any previous offer. A failed download can retry the same version once before offering the manual release page. Once staged, Sparkle installs on restart or normal quit. See [releasing](releasing.md) for the keys, appcast and end-to-end test.

## Market previews and downloads

Preview and installation share one archive resolver. For a GitHub skill, it looks up the explicit folder or `skills/<slug>` first. For other layouts, a complete tree can identify a unique matching directory or the preferred shared variant. The download uses the directory’s tree SHA, so the ZIP contains only that directory. Read `SKILL.md` at the ZIP root and keep the original repository path and tree SHA for update checks. Store a tree SHA separately from a commit ID.

Load GitHub avatars from the image CDN. Preview, installation, marketplace repository watches, update checks and the release lookup share the anonymous API budget. After GitHub reports an exhausted budget, honor its reset time or retry interval. Account sync, publication and subscribed preset catalogs use separate authenticated requests. Package downloads use the original provider without account credentials.

Automatic update checks reuse a verified result for five minutes while the skill ID, name, source, version and update policy stay the same. A new live website download or Git folder download already supplied a content hash. A manual check bypasses this cache. A changed skill, a failed lookup or an expired entry is eligible for another check.

During a rate limit an interactive request can use an existing Git executable for a shallow, bare, blobless clone of the public repository. Read only Git object IDs and directory entries, in a temporary home with no user configuration, credential helpers or hooks. Discard the temporary directory after every attempt. A pinned revision must match the commit or root tree that Git returned. Never substitute a moving branch for a pinned revision. Background update lookups must not launch Git for every installed repository during a rate limit.

If the tree API cannot resolve a folder or the archive host cannot serve a tree, the repository ZIP goes through the existing manifest selector. Whole-repository imports still inspect all skills. SkillHub uses its versioned package. Concurrent requests share the transfer, while each preview owns its own ZIP reader.

GitHub and SkillHub ZIP transfers stream to a private temporary file. The 40-second idle timer resets as bytes arrive. The final reader releases the file. Repository and local ZIP scans retain an immutable copy until the session closes, expires or is evicted. Check the selected folder for unsafe paths, links and duplicates before writing files into staging.

Update previews stream every supported file into its hash. The directory digests determine equality. A changed skill over a [preview threshold](workflows.md#track-the-right-source) returns `previewTooLarge` with empty change and diff lists and a usable staging token. Keep the same local edit, digest and rollback checks for these updates.

For other comparisons, send a bounded set of line diffs first. On a later file request, the main process checks the active preview token, restricts the path to files with different recorded hashes and verifies the bytes against those hashes. Both reads apply the same size and sensitive-content checks.

### Website listings on skills.sh

A publisher can be a domain or a GitHub repository. A website skill keeps its own `well-known:<host>/<skill>` key throughout bookmarks, deployment, updates and sync. Never infer identity from a display name. A topic URL containing `/site/<host>/<skill>` identifies a website too.

1. Look up `/.well-known/agent-skills/index.json`, then the legacy `/.well-known/skills/index.json`. A publisher may use a project subdirectory. Read the path from the [skills.sh install URL](https://github.com/vercel-labs/skills/blob/main/docs/commands.md) only when the domain matches. Treat page content as text and never execute a command.
2. The [discovery format](https://github.com/cloudflare/agent-skills-discovery-rfc) uses a single document or archive with a SHA-256 digest. A publisher can point to a separate download host. Resolve relative URLs against the final index URL after redirects and verify the bytes before parsing. Read ZIP files from disk. Stream gzip tar bodies to generated filenames so entries can be reopened safely.
3. Legacy file lists load `SKILL.md` first. The viewer can request only listed files. Installation waits for every entry. Updates hash the ordered paths and file contents, including attachments. If the upstream version changes between checking and staging, require a new check.
4. Allow up to three HTTPS redirects on port 443. Each hop checks the destination and filters the DNS addresses passed to the socket. If a tunnel supplies synthetic addresses in `198.18.0.0/15`, retry with the configured DNS servers and apply the same filter. Never send account credentials. Keep discovery metadata bounded and stream attachments to disk.
5. When the source is unavailable, the viewer can show a read-only excerpt from the matching canonical skills.sh listing. Parse the page without executing scripts, extract only the SKILL.md section and render it through the Markdown viewer. A preview never supplies files for installation, update, sync or sharing. Integrity and identity errors must remain visible.

#### Retired publishers

[Smithery retired its API](https://www.smithery.ai/future). Its [frontend-design listing](https://www.skills.sh/site/smithery.ai/frontend-design) still names the original publisher. The [author's repository](https://github.com/DennisLiuCk/claude-plugin-marketplace/tree/main/plugins/frontend-design/skills/frontend-design) contains the complete skill.

Keep reviewed replacements in [site-repositories.json](../src/shared/site-repositories.json). Each entry must identify a specific listing, publisher path, repository and skill folder. Never search for a replacement by name. Verify the canonical market URL and exact install path before opening or installing a replacement. Require a matching manifest in that folder. The app shows the repository before installation and records the GitHub key and explicit directory for later updates and sync. Old bookmarks keep their marketplace identity. Existing installations keep their original source.

### SkillHub

Some community listings omit the namespace or have an outdated version. Match the publisher and slug on the publisher-specific SkillHub page before accepting its release. A bare slug can belong to another publisher. If an archive declares only a matching `slug`, insert `name` in the staged copy and validate the resulting header. Keep the original fields and body. An existing invalid name or a mismatched slug still fails validation.

## Library and presets

The library lives under Electron's `userData/library`. `library.json` records skill identity, tags, enabled presets and owned links. The canonical directory is `skills/<name>/`. On first access, `library-layout.cjs` moves older UUID-wrapped folders and rewires owned links with a resumable journal. A link in an agent's independent directory points to that directory. Windows uses junctions.

The storage schema uses `tags` for personal preset definitions, `subscriptions` for read-only groups and `presets` for enabled memberships per agent. Each skill has one primary preset and may appear in multiple subscribed groups. Each agent uses the union of its enabled presets. A preset can exist without being enabled on any agent. Shared discovery directories and collisions are checked before deployment.

Adoption copies a valid skill into the library, stages the original beside its old location, applies preset links and commits the index. Recovery rolls back links and restores the original when the index wasn't committed. A committed adoption discards the staged original through the OS trash, or unlinks the staged external link. Updates preserve the managed directory path and keep a local previous version. Manual removal has a separate recovery journal. A [subscription change](sharing.md#subscribers) batches installs, removals and link changes in one transfer journal.

## Review and testing

Changes to deployment should cover an existing library and an active preset, with collisions and retries where the behavior changes. Keep synchronized metadata independent of physical agent paths. A GitHub sync resolves deployments anew for detected agents.

English is the source language in React and services. The renderer's `locales/` directory contains Chinese translations. Native dialog copy lives in `main/locales/`. Preserve external user text, including Markdown and author-provided descriptions, without applying interface translation to it.

See [workflows and CLI](workflows.md) for user-facing behavior and the [preset acceptance tests](core-flow-testing.md) for the desktop checklist and native agent cache behavior.
