# Engineering review

## Addressed findings

| Priority | Finding | Change |
| --- | --- | --- |
| High | Every backup trusted the mutable repository name and the current visibility lookup. An identically named replacement could be treated as the old destination. | The [backup coordinator](../src/main/services/github-backup.cjs) now pins the repository ID and refuses a public or replaced repository before fetching the Git branch. |
| High | The backup assumed indefinite OAuth access. Reauthorizing reset the last known remote revision. | The [credential module](../src/main/services/github-credentials.cjs) supports Device Flow refresh tokens and legacy access tokens. Same-account reauthorization preserves the synchronization baseline. |
| Medium | Runtime settings accepted an editable release repository and a user-entered OAuth Client ID. Development and distribution presented different update settings. | [App configuration](../src/main/services/app-config.cjs) sets the release source. Release builds inject the public OAuth identifier. Both renderer settings inputs and the configuration IPC were removed. |
| Medium | Release automation lacked a PR validation workflow and an artifact-only rehearsal. | [CI](../.github/workflows/ci.yml) checks all three runner platforms. [Release](../.github/workflows/release.yml) supports manual packaging and verifies the artifact checksums before publishing. |
| Medium | The application shell mixed agent inventory and marketplace state, and the settings dialog owned the backup interaction. | The renderer now separates [AgentPanel](../src/renderer/AgentPanel.tsx), [MarketPanel](../src/renderer/MarketPanel.tsx), [Settings](../src/renderer/Settings.tsx) and [BackupPanel](../src/renderer/BackupPanel.tsx). The [localization gate](../scripts/check-source-language.cjs) keeps Chinese copy out of implementation files. |
| High | Hidden files and ignored files could be committed without an upload review. | [Sync review](../src/main/services/sync-review.cjs) includes pending history, flags potential credentials, and binds decisions to the reviewed snapshots. Users must still keep credentials outside the library. |
| Medium | Competing edits to the same path required manual recovery. | The [conflict dialog](../src/renderer/SyncReview.tsx) compares both revisions, supports export and collects a per-file decision. |
| High | The website package reader used an outdated archive parser. | [The bounded tar reader](../src/main/services/tar-entries.cjs) retains strict path, type, file-count and size limits while using the v8 API. |
| Medium | Missing architecture-specific installers or stale block maps could pass an asset check. | The [release verifier](../scripts/verify-release.cjs) requires complete manifests and verifies each map against its matching installer. |

## Remaining review areas

- **Medium · Library commands share one transaction owner.** [library.cjs](../src/main/services/library.cjs) coordinates deploy, adopt, update, remove and restore. Keep serialization at that boundary. When extracting more logic, separate pure deployment planning from filesystem execution first, then protect recovery and failure behavior with the existing fixture tests.
- **Release verification.** Tests exercise sync against a temporary Git remote and simulated GitHub responses. Real GitHub authorization, a Mac app replacement and an in-app Windows upgrade from a previous release remain separate acceptance checks.
