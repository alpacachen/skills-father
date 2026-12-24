# Share and subscribe

Skills Father has one editable library per user. A preset is private until the author explicitly includes it in a publication. Sharing and subscribing use the GitHub account already connected for [private sync](github-backup.md).

## What travels

| Data | Private sync | Public repository |
| --- | --- | --- |
| Accepted installations, including subscriptions | All registered skills, by reference or as complete folders | Only skills in selected personal presets |
| Unchanged provider skill | Verified source, exact installed version and update settings | Name, original key and any required GitHub folder and ref |
| Local or customized skill | Complete folder including attachments | Reviewed files under `skills/<name>/` |
| Agent selections, subscription settings, version locks and skipped versions | Yes | Never |
| Personal notes, local source paths, credentials, publication approvals and version history | Device only | Never |
| Skills in an agent directory outside the library | Device only | Never |

A subscription preview makes no changes. Confirmation adds the reviewed installations to the subscriber's library. [Private sync](github-backup.md#what-goes-into-git) pins each verified installation to the subscriber's accepted version. The public catalog still points to the original provider. When an exact package is unavailable from both its provider and existing private history, restore stops without changing the library. Update all devices before syncing subscriptions. Older clients cannot read the new private catalog or external preset IDs.

## Publisher

1. Select personal presets in **Library → Share**. The main process builds a local preview. Compare the current directory digest against the installed origin using the same [cache and metadata checks as private sync](github-backup.md#what-goes-into-git). A missing or differing baseline requires file review. A GitHub reference must resolve to a public repository.
2. Bind the preview to the owner, private repository, current public head, selected presets and projected files. Approvals expire after 15 minutes and are consumed once. Never accept a destination URL, path or file content from the renderer.
3. On first publication, complete a private sync before [creating a separate repository](https://docs.github.com/en/rest/repos/repos#create-a-repository-for-the-authenticated-user). Record the returned repository ID before reading its first branch tip. Both creation and recovery require a root commit with only the initial README. A same-name repository has no implicit authority.
4. Store the selection and repository IDs in private metadata. Device consent, reviewed bundle digests, the last public head and the latest publication status stay outside the worktree. A second device must explicitly authorize its first publication.
5. After private sync succeeds, read the immutable private commit and generate a fresh public tree. Regular public references and removals can update automatically. Changes to included files pause publication pending another review. A failed private merge or push prevents publication. A failed public write leaves private success intact.
6. Create [Git blobs and a complete tree](https://docs.github.com/en/rest/git/trees#create-a-tree) with one public parent. Check identity and head before sending files and before the [non-forced ref update](https://docs.github.com/en/rest/git/refs#update-a-reference). If a response is lost, compare the entire remote tree by path, mode and blob ID. Reject unrelated edits and truncated trees. Never publish the private parent or copy its history.

Deselect all presets to put an empty catalog at the current public tip. Private sync stops contacting the public repository once this succeeds. Disconnecting GitHub revokes local publication consent. It leaves the last public version online. Prior commits and downloaded copies may remain accessible.

Keep secrets out of skill folders and inspect every path. Filename and content heuristics cannot detect every secret. Only share files you have permission to redistribute. The public view omits Finder and Explorer metadata such as `.DS_Store`, `Thumbs.db` and `desktop.ini`.

## Public contract

Send the URL `https://github.com/<owner>/skills-father-public` or the GitHub username. The repository contains a generated `README.md`, a versioned `skills-father.yml` and optional skill directories. A minimal example follows.

```yaml
version: 1
owner: example
presets:
  - id: 134ae8e0ab239c04b45d963c
    name: Frontend
    skills:
      - name: layout
        source: github:author/tools/layout
        folder: skills/layout
      - name: house-style
        source: bundled
```

Read the [manifest at a pinned revision](https://docs.github.com/en/rest/repos/contents#get-repository-content). Catalog v1 accepts a maximum of 1 MiB, 250 presets and 250 unique skills per catalog. It rejects YAML aliases, duplicate names or sources, unsafe paths and unknown fields. Preset IDs are stable across renames. The catalog never selects a local installation path or executes an installation command.

## Subscribers

| Entry | Installed source | Update owner |
| --- | --- | --- |
| `github:owner/repo/slug` | Public repository, optional folder and ref | Original developer |
| `skillhub:@owner/slug` | Current version from the matching SkillHub publisher | Original developer |
| `well-known:host/slug` | Existing website discovery client | Original developer |
| `bundled` | Curator commit, explicitly scoped to `skills/<name>` | Curator |

A membership check compares normalized preset definitions. The app checks after loading the connected library, on successful private sync and on request. A changed public commit with identical definitions does not create a membership alert. The ordinary update center separately follows each installed source and retains its version policy, update previews and history.

Each external group gets a local UUID and a stable remote ID. A skill keeps its existing personal preset or takes the first external group as its primary preset. Other groups hold references to its library ID. The deployment planner takes the union of enabled memberships. The renderer and CLI offer external groups for deployment and keep write destinations personal.

The publisher controls preset names and membership. Subscribers can enable or disable a preset per agent. They can choose **Save to personal preset** to keep a skill independently. This adds a personal reference to the same installation and leaves the published preset intact. Direct removal and source reassignment require removing all subscription references.

Background checks only report changes. **Apply changes** accepts the reviewed selection. Confirming **Unsubscribe** removes all presets from that publisher. Canceling either review leaves the last accepted selection in place. The preview distinguishes files to remove, local modifications and skills retained by other presets.

| After acceptance | Library | Agent links |
| --- | --- | --- |
| A publisher drops a member or an entire preset, but a personal or subscribed preset still references the skill | Keep the installation even if all remaining presets are disabled | Keep a link only where a remaining preset is enabled |
| The last reference disappears | Remove the installation and send the folder to the system trash | Remove every owned link, leaving independent files alone |
| A new skill joins an enabled preset | Reuse a matching installation or download it once | Deploy it to the agents using that preset |

Account, repository identity, revision, membership, file identity and deployment impact are rechecked on acceptance. A stale review requires a new preview. The transfer journal stages downloads and moves departing folders outside the private worktree. It verifies the moved contents before committing the index. Failures before commit restore the original directories and links. If the system trash is unavailable after commit, recovery retries with the staged directory. The next private sync propagates accepted changes to the other devices. Removing a skill leaves existing Git history intact.

A failed check never implies an empty catalog. Unsubscribe works with a connected account even when the public repository is gone. A same-name skill from a different source or selector blocks the operation and preserves the local version.

If a Git client removes a tracked skill folder outside the app, private sync removes its memberships and managed links on all devices. Affected subscriptions have a null catalog digest until the user reviews the selection again. Checks can offer to reinstall the missing skill and never download it automatically.

## Verification

Run `npm run check` for the standard suite. Run `node --test test/sharing-*.test.cjs` for the service, round-trip and UI model cases. Run `npm run test:sharing:desktop` in a graphical session to exercise compiled Electron, the preload bridge, the main process, a temporary Git remote and real filesystem links. The tests use synthetic data and a simulated GitHub API. The desktop smoke test requires Git for its local fixture and never requests a GitHub login.
