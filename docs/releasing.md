# Release Skills Father

Both paths use the same [workflow](../.github/workflows/release.yml). No certificate, Apple account, notarization service or deployment approval is required.

| Action | Result |
| --- | --- |
| Push to `main` or open a pull request | Run [Validate](../.github/workflows/ci.yml) on Ubuntu, macOS and Windows. |
| Run **Release desktop app** on `main` | Build and verify both platforms. Save Actions artifacts without creating a tag or release. |
| Push a stable `vX.Y.Z` tag matching `package.json` | Build and verify both platforms, then publish a GitHub Release. |

## Rehearse

From [Actions](https://github.com/alpacachen/skills-father/actions/workflows/release.yml), select **Run workflow → main → Run workflow**. There are no inputs. Download `release-mac` and `release-win` from the completed run. Check the included `SHA256SUMS.mac` and `SHA256SUMS.win` against the extracted files.

Follow the [installation guide](../README.md#install) on clean devices and exercise the [core flows](core-flow-testing.md). A successful CI build cannot confirm the prompts on a user's computer.

## Publish

1. Check the stable version in `package.json` and the lockfile. If it changes, run `npm version <version> --no-git-tag-version` and commit both files. Wait for Validate on the intended `main` commit.
2. Confirm the checkout matches that commit. Push only its version tag. **This publishes the installers automatically.**

   ```sh
   tag="v$(node -p 'require("./package.json").version')"
   git tag "$tag"
   git push origin "refs/tags/$tag"
   ```

3. Check both download links at the top of the [release](https://github.com/alpacachen/skills-father/releases). Compare the downloaded hashes with `SHA256SUMS`. Test an upgrade from the previous version when one exists.

A failed upload can leave a draft. Rerun the failed job on the same tag to finish it. Fix a published release by increasing the version. The workflow refuses to replace an existing public release.

## Build and update behavior

- **macOS** ships one DMG for Apple silicon and Intel. The builder uses an [ad-hoc signature](https://developer.apple.com/documentation/security/seccodesignatureflags/adhoc) and skips notarization. CI verifies both executable slices, the nested signatures and the disk image. The Mac manifest and block map are temporary verification inputs. [Electron's Mac updater](https://www.electronjs.org/docs/latest/api/auto-updater#macos) requires a persistent signing identity across versions. **View update** opens the matching release page so the user can replace the app.
- **Windows** ships an unsigned combined NSIS installer and smaller x64 and ARM64 installers. Only packaged Windows builds with the configured public GitHub feed enable in-app downloads. The updater uses `latest.yml` and the three EXE block maps. Test download, restart, version change and library retention on each architecture. [SmartScreen and device policy](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) can affect installation.
- **Validation** runs with Node.js 24, `npm ci` and `npm run check`. Before artifact upload, `node scripts/verify-release.cjs dist mac` or `node scripts/verify-release.cjs dist win` checks filenames, sizes, SHA-512 digests and every BLAKE2b block. The publication job recomputes SHA-256 for all eight public files and compares the results with both jobs before creating a draft. Checksum files help detect corruption. They do not authenticate a publisher.
- **Repository settings** keep `SKILLS_FATHER_GITHUB_CLIENT_ID` as a public [Device Flow variable](github-backup.md#set-up-the-public-oauth-client) for GitHub sync. Tag builds check it before packaging. Builds use no signing secrets or deployment environments. Keep the default workflow token read-only and pin actions to full commits. Only the tag publication job needs `contents: write`.
- **Permissions** restrict `main` updates and version tag creation to the owner. Block force pushes and deletion on `main`, keep version tags immutable and require approval for external fork workflows. The release workflow checks the initiating and rerunning actors and requires the commit to belong to the history of `main`.

The local `package:mac` and `package:win` scripts produce developer ZIPs. Use the manual workflow to verify the actual installers. After changing the lockfile, recheck the build tool overrides and run `npm audit --omit=dev` and both packaging jobs.
