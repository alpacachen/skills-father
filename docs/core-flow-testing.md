# Preset acceptance tests

A successful deployment means the agent has a valid link to the library. A running agent may cache its own catalog. Check the filesystem, the Skills Father group and the agent's own catalog separately. Discovery alone does not prove a model invoked a skill.

## Repeatable checks

Run `node --test test/deployment.test.cjs test/transfers.test.cjs test/versions.test.cjs test/sync-review.test.cjs test/commands.test.cjs` for the service suites. They use temporary homes, a local Git remote and fixture downloads. Include `npm run check` before release.

For a desktop run, isolate Electron user data **and** the individual agent roots. Changing the Electron profile alone leaves the normal agent directories in scope. Set `CODEX_HOME`, `OPENCODE_CONFIG_DIR`, `DSH_HOME` and `DSH_AGENTS_HOME` to fresh directories. Use an unused MiniMax profile or a disposable OS account. Use distinct fixture names and compare only those names. Start the native clients before the first change to expose stale results. Avoid model requests.

| Operation | Expected checks |
| --- | --- |
| Preview a ZIP and open a referenced Markdown file | Both documents render before installation. No agent files change. |
| Install A into Development and B into Review | A preset is mandatory. Each skill has one canonical directory and no deployments yet. |
| Enable Development on two agents and Review on just one | Compare resolved paths with the canonical directories. Check each enabled group and the local section for duplicates. |
| Add C to Development, then move C to Review | Both agents gain C. Only the Review agent retains C after the move. No reapply action is needed. |
| Disable one preset on one agent | Its other preset and the second agent keep their deployments. Library files survive. |
| Move the final member out, reopen the library and add a new member | The enabled empty preset gains the new member. A disabled preset remains off. |
| Restore an enabled empty preset to another device, then install its first member | The link appears immediately, even before the next sync. |
| Delete and reinstall a skill between syncs | The receiving device can reuse its verified link. A user replacement at the same path blocks the merge. |
| Switch MiniMax profiles and reapply a preset | The previous profile does not count as active. A collision preserves the previous link. A successful reapply moves the link. |
| Inspect a preset from another agent that also scans its directory | The inherited library link has no local delete or adoption action. |
| Install a second skill while checking for updates | The final result covers both skills. Update a skill on the second device and check the badge after sync. |
| Rename and delete a custom preset | Renaming preserves assignments. Deletion is blocked until all members move. |
| Adopt a local directory into an enabled preset | Its original location becomes a link. Its card appears once under the preset. |
| Attempt an install with a local name collision | Preserve the local directory, index and other agents. Retry after moving the conflicting fixture. |
| Cancel a library deletion, then confirm it | Cancellation leaves everything intact. Confirmation removes only the selected skill and its managed links. |
| Remove one managed link externally | The agent view reports a missing deployment. Reapply restores the link. |
| Scan two copies and a divergent third installation | Compare the two variants, adopt only the reviewed paths and verify every resolved target. |
| Paste a fixture repository, drag a folder and a ZIP, then import the official skill | Check the selected preset and the untouched source files. Run the bundled CLI against the isolated profile. |
| Connect a different upstream revision to a local skill | The original files, ID and links survive. Inspect the script diff before updating. |
| Lock, ignore one offer, check a batch and restore a version | Verify each policy separately and verify restored file contents through the original links. |
| Review an initial upload with a fixture credential and ignored files | No push until approval. Remove the credential, rescan and check the actual Git tree. |
| Edit the same file on two devices | Inspect both versions, export and resolve. Verify the worktree, retained copies and history. |

## Native discovery observations on macOS

For the latest pass, start with skill A in a disabled preset. Enable the preset, add B, move B to a disabled preset and disable the first preset. Check for `0 → 1 → 2 → 1 → 0` matching fixture entries. The filesystem sequence passed for Codex, OpenCode, DeepSeek Harness and MiniMax. Codex CLI 0.177.3 and a separate resident OpenCode 2.5.1 service also returned that sequence in their own inventories after a 1.3-second settling interval. The latest run did not establish native discovery for DeepSeek Harness or MiniMax. The interval is an observation on one machine. It is not a refresh guarantee.


| Client | Probe | Observed behavior |
| --- | --- | --- |
| Codex CLI 0.177.1 | Same app-server process, `skills/list` for a fixed working directory | Ordinary reads retained removed entries and missed additions. A subsequent `forceReload: true` read reflected the current files. The application uses a separate process for its own query. |
| OpenCode 2.5.1 | `opencode api skill.list --server <isolated-server> --param "location[directory]=<workspace>"` | The live service picked up changes. One disable returned the old list immediately and the expected list after a one-second wait. A fresh standalone query could return an empty catalog even with a valid deployment. |
| DeepSeek Harness 0.2.2-rc.5 | Web composer slash suggestions in the same isolated server | Suggestions retained the old list after deployment and removal. Reloading the web page reflected both changes. |
| MiniMax Code | Isolated profile directory and Skills Father groups | Verified links and file contents only. The installed connector CLI did not expose a native skill-list command. |

The desktop run used fixture SkillHub responses and ZIP archives, a test confirmation dialog and a temporary trash directory. It did not validate the public SkillHub service or OS trash integration. A separate service run used the [Vercel archive](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97) with three real skills. Codex returned 0, 2, 3, 1 and 0 of those skills across the two preset toggles in each direction. Repeat the native checks when agent versions change and test junctions on Windows before shipping.
