# Working on Skills Father

## Verify a change

Use Node.js 24 and `npm ci`. Run `npm run check` before handing off a change. For a single service regression, use `node --test test/<suite>.test.cjs`. Use `npm run dev` for desktop smoke tests with an isolated profile when changing files or credentials.

## Find the code

- Electron lifecycle, scheduling and IPC live in `src/main/`.
- Filesystem, package extraction, update and backup logic live in `src/main/services/`.
- For deployment previews, local adoption, version history and CLI plans, read [workflows](docs/workflows.md). The bundled agent skill lives in `skills/skills-father/`.
- The context bridge is in `src/preload/index.ts`. Update `src/shared/types.ts` and `src/shared/ipc.ts` together when changing a desktop request.
- React screens, locale lookup and presentation live in `src/renderer/`. Keep network credentials and filesystem operations in the main process.
- Read [architecture](docs/architecture.md), [backup](docs/github-backup.md) or [releasing](docs/releasing.md) before editing those contracts.

## Preserve behavior

- The library owns one canonical copy. Deploy and remove only links the app owns, and retain rollback and collision checks.
- Keep user skills and paths out of test fixtures. Build fixtures in temporary directories and stub network requests.
- Keep code, tests and technical docs in English. Add localized text to the locale resources and preserve user-authored skill names and translations.
- Put public build settings in configuration. Keep signing credentials, OAuth tokens and backup contents out of logs, source and CI artifacts.
- A release tag publishes installers and update manifests. Use the manual workflow to rehearse packaging before pushing a release tag.
