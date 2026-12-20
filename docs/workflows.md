# Workflows and desktop CLI

Skills Father owns one directory for each managed skill. Each skill has one primary preset. Read-only [subscribed presets](sharing.md#subscribers) can reference the same installed copy. Enabling a preset attaches all its members to the agent, including skills added later. A preset can remain enabled when its last member moves out.

## What changed on my machine?

Click the icons on a library card to see the affected paths. The background inventory checks files. Opening the detail view also queries supported native catalogs.

| Evidence | Interpretation |
| --- | --- |
| Linked | The agent path resolves to the expected library skill. |
| Discovered by agent | A native inventory returned a matching path. This says nothing about invocation in a chat. |
| Disabled by agent | The catalog explicitly marked this entry disabled. |
| Discovery unconfirmed | The client has no supported inventory, failed to respond or did not return a matching path. A live session can cache an older list. |
| Via another agent | The agent reads a directory another agent owns. Removing the owner's link can affect both. |

Moving a skill previews the changes across presets. An agent with both presets keeps its link. Small, independent toggles have a brief Undo action. Changes that affect another reader, change at least ten links or hit an obstruction open a review. Preview and commit use the same planner. If a path, membership or other input changes, review again.

## Import or adopt

- For a new copy, drop a folder or ZIP on Marketplace, use **Import**, or submit `owner/repo`, a public GitHub repository URL or a directory URL. Pick the entries and one preset. A regular file import leaves the supplied folder or ZIP in place.
- To transfer existing installations, use **Library → Organize**. Paths that resolve to one skill are grouped. Content-equivalent copies can be adopted together. Review the paths, especially when another agent also reads them. For different versions of the same name, compare them and choose one. The unique selection shortcut skips ambiguous names.
- An eligible original directory goes to the system trash after a successful transfer. For a link, only the link is removed. Shared locations marked **Copy only** stay intact. An active preset creates a managed link. With the preset off, that agent loses the selected installation unless the entire preset is enabled during import.
- A skill can be installed or updated even when it is too large to preview. The 128 KiB limit applies to the YAML header of `SKILL.md`. The Markdown body is copied in full even when it exceeds the 1 MiB text preview limit.
- Invalid or missing manifests are reported separately. Removing a broken link requires a new filesystem check. Never clean a shared reader's path on behalf of its owner.

Each import scan lasts up to 30 minutes. Up to four scans can be held at once. Use batches of at most 250 skills. If the input changed, reopen the scan. The library rejects conflicting existing files.

## Track the right source

Library cards use the same update source as the background checker. **Local** means there is no supported upstream, even if a file originally came from another manager. **Third-party** means the library can check a bound provider. A failed check, a version lock or a local edit leaves that classification intact. Only available updates appear in **Update center**. Open **More → Update preferences** on a third-party card to manage a locked or ignored version.

Skills Father records skills.sh for new installs from that marketplace. Older entries fall back to GitHub or their website host. SkillHub entries retain their publisher identity even when their homepage points to GitHub. Direct GitHub imports and manually connected repositories show GitHub. Neither a suggested URL nor private sync storage determines the label.

**Connect source** opens a public GitHub repository and compares the selected upstream folder with the local skill. Suggestions can come from Git, an installation lockfile or the local Skills Manager database. They need confirmation. The manifest name must match. Connecting updates source metadata and preserves the current files, ID, preset and links. A different upstream version can then be reviewed in **Update center**.

A lock excludes a skill from update checks until unlocked. Ignoring a release suppresses only that release. Review changes to scripts as well as Markdown. For long lists, search by path and expand a file to read its diff. Binary, sensitive, large and truncated comparisons have explicit states.

If either version exceeds 256 MiB, contains a file over 64 MiB or contains more than 10,000 files, the review shows a short notice in place of the diff. You can still confirm the update or restore. A skill with local edits stays unchecked until you select it. The app verifies all selected versions before replacing any files.

**Version history** keeps local snapshots under `library/previous` for updates, restores and supported incoming changes to existing skills. Restoring saves the displaced version. It preserves the current preset and links. Use the Git history for deleted skills, unsupported file layouts or a different device. Bookmarks, followed repositories, conflict copies and local history are device-specific. Repository watches compare the default branch on startup, on request and every six hours while the app is open. Following a repository never installs its additions automatically.

## Run the client

Start the desktop app and use Node.js 24. From the checkout, run the following read commands.

```sh
npm run cli -- help
npm run cli -- agents
npm run cli -- list
npm run cli -- presets
npm run cli -- organize
npm run cli -- check
```

To give an agent the same interface, choose **Marketplace → Import → Official Skills Father skill**. Activate its preset for that agent. The skill includes the client in `scripts/skills-father.cjs`. No global npm install is required.

Use actual IDs or exact names from the JSON output. Preview one change at a time. For example, after identifying an installed agent and a preset, inspect the impact, then use the returned plan ID only if the change matches the request.

```sh
npm run cli -- enable codex Design
npm run cli -- apply PLAN_ID
npm run cli -- usage SKILL_ID
```

Substitute the returned IDs for `PLAN_ID` and `SKILL_ID` before running those commands. `inspect` and `organize` return scan tokens and entry IDs. Use `compare <scan-token> <first-id> <second-id>` to inspect two candidates. Use `import <scan-token> <preset> <entry-id>...` to preview an import. Add `--enable` only when activating the entire preset for the original agents is intended. `create`, `move`, `enable`, `disable` and `import` all require an explicit `apply`. A blocked plan has no ID. Plans expire after five minutes, are single use, and disappear on restart.

The desktop process accepts requests on a local socket or Windows named pipe. The per-launch descriptor in `userData/cli.json` includes a random secret. Keep it private. For tests, set `SKILLS_FATHER_USER_DATA` on the client to the isolated desktop profile. This does not isolate the desktop app or change its agent directories. The CLI has no GitHub account or credential commands. A plan is a consistency check. A process with local access to the descriptor can issue both steps, so enable the official skill only for agents you trust.
