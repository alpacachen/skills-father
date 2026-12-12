# Release playbook

## CI and release triggers

| Trigger | Result |
| --- | --- |
| Pull request or push to `main` | Build and test on Ubuntu, macOS and Windows with Node.js 24. |
| Owner dispatch of **Release desktop app** from `main` | Build and check installers. Leave **sign** off for an ad-hoc rehearsal, or enable it to test production signing. Neither option publishes a release. |
| Push a matching stable `vX.Y.Z` tag | Build both desktop platforms and publish a GitHub Release after both artifact checks pass. |

`package.json` defines the canonical release repository for packaged, local and development builds. Settings can check the release feed without taking a user-supplied URL. Desktop builds install in-app updates only when packaged with the expected GitHub feed. Development builds can open the official release page.

If the anonymous GitHub API reaches its request limit, the manual check reads the first redirect from the configured project's `/releases/latest` page. Only a stable SemVer tag under the same repository can produce an update link. The redirect never supplies an installer URL.

## Release configuration

| GitHub Actions setting | Purpose |
| --- | --- |
| Repository variable `SKILLS_FATHER_GITHUB_CLIENT_ID` | [Public Device Flow client identifier](github-backup.md#set-up-the-public-oauth-client) for sync |
| `macos-signing` environment secrets `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | Base64-encoded, encrypted Developer ID Application P12 and its password |
| `macos-signing` environment secrets `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | Apple notarization |
| Optional secrets `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | Windows Authenticode signing |

A tag always requires the OAuth Client ID, macOS signing identity and notarization credentials. Windows signing is optional. If either Windows secret is configured for a signed run, provide both. Never add secrets to a checkout or a release artifact.

### Release permissions

- Keep Apple credentials in the protected `macos-signing` environment. Never duplicate them as repository or organization secrets. Only the signed macOS job requests this environment. Keep the shared `desktop-build` environment free of Apple credentials.
- Allow the `main` branch and `v*.*.*` tags in that environment. Require the repository owner to review deployments and disable administrator bypass. The sole owner must be allowed to approve their own run.
- Limit changes to `main` and creation of `v*` tags to the owner. Block deletion and force-pushes on `main` and prevent version tag changes or deletion. The workflow also verifies that the commit belongs to the history of `main`.
- Keep the default workflow token read-only, require approval for external contributors, restrict third-party actions and pin actions to full commit hashes. Only the tag publication job needs `contents: write`.

Before approving a deployment, open the run and confirm its event, commit and workflow diff. Check the lockfile and packaging scripts at that commit. Choose **Review deployments → macos-signing → Approve and deploy** only for the intended run. Both the initiating actor and the actor requesting a rerun must be the repository owner.

For local verification, store an app-specific password in the login keychain with `xcrun notarytool store-credentials skills-father-notary --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID"` and enter the password at the protected prompt. Check the profile with `xcrun notarytool history --keychain-profile skills-father-notary`. Set `APPLE_KEYCHAIN_PROFILE=skills-father-notary` for a local signed electron-builder run. Keep the credential value out of command arguments, shell history and environment files.

## Rehearse before tagging

1. On the default branch, open **Actions → Release desktop app → Run workflow**. Leave **sign** unchecked. This builds an ad-hoc Mac app and unsigned Windows installers. The build steps receive no signing secrets.
2. Download the workflow artifacts and check fresh installs in isolated profiles. Exercise [the core flows](core-flow-testing.md). Test the universal DMG on Apple silicon and Intel, and test Windows installs on both architectures.
3. After provisioning the production credentials, repeat with **sign** checked. Review the protected environment as described above. This uses the same checks for the Developer ID, signing team, hardened runtime and notarization as a tag push. Run the downloaded installers on clean machines. A manual run never creates or publishes a GitHub Release.
4. Review the commit and the results of both builds. An ad-hoc Mac build alone cannot establish release readiness.

Each job validates the expected architecture-specific downloads, fallback order and SHA-512 digests. It also checks every block of the generated v2 update maps against the installer using BLAKE2b. Run `node scripts/verify-release.cjs dist mac` or `node scripts/verify-release.cjs dist win` to recheck a complete set of files. The verifier also writes `SHA256SUMS.mac` or `SHA256SUMS.win`. Before opening a draft, the publish job recomputes the checksums for all twelve files and compares them with both builds. It publishes one combined `SHA256SUMS` file. The local `package:mac` and `package:win` scripts only produce developer ZIPs.

The build tools currently use overrides for the tar reader, node-gyp and minimatch. Recheck these pins against upstream requirements when upgrading electron-builder. Use Node.js 24.15 or newer in the 24.x series. Run `npm ci`, `npm audit --omit=dev` and both packaging jobs after changing the lockfile.

See [electron-builder update and signing requirements](https://www.electron.build/v26/docs/features/auto-update/).

## Publish

1. Confirm the intended stable version in `package.json` and the lockfile. To change it, run `npm version <version> --no-git-tag-version` and review both files.
2. Merge the version change into `main` after CI passes. Use the manual packaging workflow for the first release or a packaging change.
3. Tag the merged commit with `vX.Y.Z` and push that tag. The workflow verifies its format and version match.
4. Open GitHub Releases once both build jobs pass. Check the macOS universal DMG and ZIP, Windows combined and per-architecture NSIS installers, block maps, `latest.yml`, and `latest-mac.yml`. The workflow checks file sizes and SHA-512 digests before publishing.
5. Install a previous official release and check that the available update downloads and opens the expected new version after restart. Repeat for Windows and macOS when the signing or updater configuration changes.

The workflow uploads into a draft first and publishes once both platforms are present. Reruns may complete an unfinished draft. If a published release needs a correction, ship a higher version so desktop clients can upgrade without a downgrade.

## First public release

### macOS

1. Check for an existing [Apple Developer Program membership](https://developer.apple.com/programs/enroll/) before enrolling. Membership costs USD 99 per year or the local equivalent. Use the team that should appear as the publisher.
2. Have the Account Holder create a [Developer ID Application certificate](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/). Developer ID Installer is for signed installer packages such as PKGs. The current build distributes a DMG and an update ZIP.
3. Export the certificate **with its private key** as a password-protected P12 from Keychain Access. Store its Base64 content in the macOS certificate secret and its password separately. Use the Apple account email, an app-specific password and the matching team ID for [notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). Never commit the P12 or paste it into logs.
4. An unsigned rehearsal skips notarization. Before inviting users, verify a signed rehearsal on a clean Mac. Run the following against the app copied from the downloaded DMG. Check the app inside the update ZIP as well.

```sh
codesign --verify --deep --strict --verbose=2 "Skills Father.app"
codesign --display --verbose=4 "Skills Father.app"
spctl --assess --type execute --verbose=4 "Skills Father.app"
xcrun stapler validate "Skills Father.app"
```

Check the expected Developer ID and team, Gatekeeper acceptance and the notarization ticket. Test a real version upgrade. Manifest verification alone checks size and integrity.

### Windows

The workflow permits unsigned NSIS builds. [SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) can warn on new signed builds too. An EV certificate does not guarantee immediate reputation. For public distribution, sign the installed executable and installer, timestamp them and keep a consistent publisher.

- The existing Windows secrets cover a signing identity usable through electron-builder's certificate file configuration. Confirm key storage and CI compatibility with the provider before buying. Cloud and hardware-backed keys can require a different signing integration.
- [Microsoft Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) restricts public trust by location. Currently individuals must be in the US or Canada. Check the separate list for organizations.
- [SignPath Foundation](https://signpath.org/terms) is an option for qualifying open source projects. Its published conditions include an OSI-approved license, an existing release, documented functionality, a signing policy and human approval for each release. The Foundation appears as publisher when using its certificate. Confirm eligibility before relying on it.
- For an external signer, finalize signed artifacts before generating update hashes and block maps. Verify the publisher used by the updater. Test the downloaded setup file and the installed executable with `Get-AuthenticodeSignature` in PowerShell. Check for a valid status, expected signer and timestamp.

### Examples

[Joplin](https://github.com/laurent22/joplin/blob/dev/.github/workflows/build-macos-m1.yml) loads the Apple certificate and account secrets in its macOS job. [Mattermost Desktop](https://github.com/mattermost/desktop/blob/master/.github/workflows/release.yaml) separates Windows Azure credentials from the Apple API key and certificate in its Mac job. [SignPath's project directory](https://signpath.org/projects) includes ImHex and GitHub Store.
