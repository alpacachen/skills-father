# Release Skills Father

Both paths use the same [workflow](../.github/workflows/release.yml). No Apple certificate, notarization service or interactive approval is needed. Only the tag signing job receives the project’s Sparkle key.

| Action | Result |
| --- | --- |
| Push to `main` or open a pull request | Run [Validate](../.github/workflows/ci.yml) on Ubuntu, macOS and Windows. |
| Run **Release desktop app** on `main` | Build and verify both platforms. Save Actions artifacts without creating a tag or release. |
| Push a stable `vX.Y.Z` tag matching `package.json` | Build and verify both platforms, then publish a GitHub Release. |

## Rehearse

From [Actions](https://github.com/alpacachen/skills-father/actions/workflows/release.yml), select **Run workflow → main → Run workflow**. There are no inputs. Download `release-mac` and `release-win` from the completed run. Check the included `SHA256SUMS.mac` and `SHA256SUMS.win` against the extracted files. The Sparkle job signs and verifies a temporary feed using a disposable key and discards it.

Follow the [installation guide](../README.md#install) on clean devices and exercise the [core flows](core-flow-testing.md). A successful CI build cannot confirm the prompts on a user's computer.

## Publish

1. Check the stable version in `package.json` and the lockfile. If it changes, run `npm version <version> --no-git-tag-version` and commit both files. Wait for Validate on the intended `main` commit.
2. Confirm the checkout matches that commit. Push only its version tag. **This publishes the installers automatically.**

   ```sh
   tag="v$(node -p 'require("./package.json").version')"
   git tag "$tag"
   git push origin "refs/tags/$tag"
   ```

3. Check the [latest appcast](https://github.com/alpacachen/skills-father/releases/latest/download/appcast.xml) and both download links at the top of the [release](https://github.com/alpacachen/skills-father/releases). Compare the downloaded hashes with `SHA256SUMS`. Test an upgrade from the previous version when one exists.

A failed upload can leave a draft. Rerun the failed job on the same tag to finish it. Fix a published release by increasing the version. The workflow refuses to replace an existing public release.

## Build and update behavior

- **macOS** ships one DMG for Apple silicon and Intel. The builder uses an [ad-hoc signature](https://developer.apple.com/documentation/security/seccodesignatureflags/adhoc) and skips notarization. CI verifies both executable slices, the nested signatures and the disk image. The builder hook embeds the pinned Sparkle framework and universal Node-API bridge, then reseals the app before creating the DMG. The Electron Mac manifest and block map are temporary verification inputs. From v0.1.3 on, Sparkle updates from a signed appcast and the same universal DMG. Older Mac builds need one manual upgrade.
- **Windows** ships an unsigned combined NSIS installer and smaller x64 and ARM64 installers. Windows builds enable in-app downloads only with the configured public GitHub feed. The updater uses `latest.yml` and the three EXE block maps. Test download, restart, version change and library retention on each architecture. [SmartScreen and device policy](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) can affect installation.
- **Validation** runs with Node.js 24, `npm ci` and `npm run check`. Before artifact upload, `node scripts/verify-release.cjs dist mac` or `node scripts/verify-release.cjs dist win` checks filenames, sizes, SHA-512 digests and every BLAKE2b block. The publication job recomputes SHA-256 for all nine public files, including `appcast.xml`, and compares them with the build and signing jobs before creating a draft. Checksum files help detect corruption. They do not authenticate a publisher.
- **Repository settings** keep `SKILLS_FATHER_GITHUB_CLIENT_ID` as a public [Device Flow variable](github-backup.md#set-up-the-public-oauth-client) for GitHub sync. Tag builds check it before packaging. Keep the production update key out of repository-wide secrets and build jobs. Keep the default workflow token read-only and pin actions to full commits. Only the tag publication job needs `contents: write`.
- **Permissions** restrict `main` updates and version tag creation to the owner. Block force pushes and deletion on `main`, keep version tags immutable and require approval for external fork workflows. The release workflow checks the initiating and rerunning actors and requires the commit to belong to the history of `main`.

The local `package:mac` and `package:win` scripts produce developer ZIPs. Use the manual workflow to verify the actual installers. After changing the lockfile, recheck the build tool overrides and run `npm audit --omit=dev` and both packaging jobs.

## Sparkle trust and recovery

- The app embeds `SUPublicEDKey` and the stable GitHub release asset URL from `build.mac.extendInfo`. It requires a [signed feed](https://sparkle-project.org/documentation/customization/) without an expiry exception and verifies each DMG before extraction. The enclosure uses the exact version tag. Existing clients keep using their embedded key.
- Restrict the `sparkle-updates` GitHub environment to **tags** matching `v*`. Its only required secret is `SPARKLE_PRIVATE_KEY`, a base64-encoded 32-byte Ed25519 seed. Store a recovery copy in a secure keychain. Never print the key, put it in arguments, commit it or upload it as an artifact. Restore the same seed if the secret is lost. Changing the embedded public key alone would break updates for existing installations.
- An isolated macOS job verifies the pinned [Sparkle release](https://github.com/sparkle-project/Sparkle/releases), checks the artifact checksum and runs [sign_update](https://sparkle-project.org/documentation/publishing/) with the seed via stdin. It verifies the DMG against the public key, signs and verifies the XML and outputs only the appcast and its checksum. No package installation runs in that job. Publish requires both verified installers and the matching signed feed.
- The application bundle uses the semantic release version for both version fields. When changing Electron, check the macOS deployment target in `embed.cjs`, `verify.cjs` and `appcast.cjs`. For a Sparkle upgrade, update the version and SHA-256 together in `sdk.cjs` and repeat the trial.

## Local Sparkle trial on macOS

Run `npm run trial:sparkle` from a graphical macOS session with Xcode command line tools, Node.js 24 headers and dependencies installed via `npm ci`. On Apple silicon with Rosetta installed, add `-- --rosetta` to repeat the test starting the Intel executable. The harness opens and closes its own windows. Allow several minutes for two universal builds.

The [trial](../scripts/sparkle/trial.cjs) verifies a pinned Sparkle download and builds two ad-hoc signed copies of Skills Father under `output/`. The trial uses the same updater and builder hook as the release. A separate Vite configuration adds the UI test driver. The app uses a unique bundle ID, a temporary home and a synthetic skill library on both launches. Release builds exclude the UI driver and local test server.

The runner signs a local feed and DMG with a disposable Ed25519 key. It changes one byte of the first download and requires a signature failure. It then clicks retry and restart, verifies the replacement bundle on disk and checks the skill, tag and renderer preferences in the relaunched app. Both version numbers are test fixtures. No tag, GitHub upload, Apple Developer credentials or notarization are involved.

This test covers a writable application directory and a loopback server. Test a browser download, [Gatekeeper](https://support.apple.com/en-us/102445), installation permissions and both physical Mac architectures separately.
