<p align="center">
  <img src="build/icon.png" width="88" height="88" alt="">
</p>

<h1 align="center">Skills Father</h1>

<p align="center">
  Install a skill once, then share it with your coding agents through presets.
</p>

<p align="center">
  <a href="https://github.com/alpacachen/skills-father/releases/latest"><strong>Download for macOS 13+ or Windows</strong></a>
  · <a href="#install">First launch</a>
  · <a href="https://github.com/alpacachen/skills-father/issues">Report an issue</a>
  · <a href="LICENSE">MIT</a>
  · <a href="README.zh-CN.md">Chinese README</a>
</p>

<p align="center">
  <img src="docs/images/agent-presets.png" width="100%" alt="Codex with Development and Design enabled, showing both presets and local skills">
</p>

## What you can do

| Start here | What happens |
| --- | --- |
| **Marketplace** | Search SkillHub and skills.sh, bookmark results, paste a public GitHub URL or `owner/repo`, or drop a folder or ZIP. Preview instructions and scripts, then import several skills at once. |
| **Library** | Organize local copies, compare variants and assign one preset per skill. Click the agent icons to check deployment and native discovery. |
| **Agents** | Enable whole presets, see which skills came from another agent, and undo ordinary toggles. Review link changes before moving or deleting skills. |
| **Update center** | Connect local skills to GitHub, follow new skills, compare changed lines, lock or skip versions, update in batches and restore an earlier copy. |
| **GitHub sync** | Review uploads, sync real files to a private repository, compare conflicting edits and choose a version for each file. |

The [agent catalog](src/main/services/agents.cjs) includes 61 adapters. Of these, 56 have a directory for preset links. Some agents also read shared directories. Check the agent's own catalog to confirm discovery.

## Install

Choose your system at the top of the [latest release](https://github.com/alpacachen/skills-father/releases/latest). Local skill management works without a GitHub account. The app includes its runtime.

| Platform | Installation |
| --- | --- |
| macOS 13+ · Apple silicon and Intel | Open `mac-universal.dmg`, drag Skills Father to **Applications**, then open it there. |
| Windows · x64 and ARM64 | Run the combined `win.exe` installer. The smaller `win-x64.exe` and `win-arm64.exe` installers are also available. |

**First launch on Mac.** The app has an ad-hoc signature and no Apple notarization. If macOS cannot verify the developer, confirm that you trust the download, then choose **System Settings → Privacy & Security → [Open Anyway](https://support.apple.com/102445)**. Stop if macOS reports malware or damage.

**First launch on Windows.** The installer is unsigned. [SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) may warn about an unknown publisher. Verify the source before proceeding. Some devices block unsigned apps.

Compare the file's SHA-256 digest with `SHA256SUMS` in the same release to check the download. Leave system security protections enabled.

## Get started

1. Browse **Marketplace**, import a folder or use **Library → Organize** to bring in existing skills. You can build a library before installing an agent.
2. Choose the skills and a preset. Review the original paths and agent changes before importing.
3. After your first import, select an agent and click **Go to presets**. Click the highlighted preset to enable it. You can also open an agent from the sidebar. Adding a skill to an enabled preset updates its links automatically.

Use **Settings → Report an issue** to open an editable GitHub draft with your app version, platform and the current agent, if any. Remove private details before submitting.

A working link means the skill is deployed. The agent icons distinguish a native catalog match from an unconfirmed result. A running conversation may still use a cached list.

Skills Father checks GitHub Releases for new versions. On macOS and Windows, choose **Download update**, then **Restart and install**. Mac builds from v0.1.3 use Sparkle to verify updates and can also install when you quit. On v0.1.2 or earlier, replace the app in Applications manually once. Your library lives outside the app.

### Sync your library

Sync is optional. GitHub's OAuth device flow requests the [`repo` scope](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps), which can grant access to other private repositories. Review the [permissions and sync model](docs/github-backup.md) before connecting.

The app stores GitHub tokens in plain text in the local app data folder, outside your synced library. **Disconnect** removes them from this device. If you connected with v0.1.3 or earlier, choose **Reconnect GitHub** once on each device to resume syncing.

Select **GitHub sync** in the sidebar and connect your account. **Open skills folder** opens the Git worktree. Each skill lives at `<name>/SKILL.md`, alongside its scripts and assets. Review the first upload, including hidden and ignored files. Move secrets outside the folder and rescan.

The app checks for changes every five hours while running, starting from the last successful sync. An overdue check runs on startup or wake. Temporary network failures retry after 1, 5 and 15 minutes. Before switching computers, choose **Sync now** on the first device, then on the other.

Agents with enabled presets appear below local agents when this device cannot detect them. You can edit their shared presets there. The next sync after detection applies the selections. Skills kept only in an agent’s own folder stay on that device.

### Use a coding agent

With the desktop app open, run `npm run cli -- list` from a checkout. In **Marketplace → Import**, install the **Official Skills Father skill** and enable its preset for your agent. The bundled client needs Node.js. An agent can compare duplicates or propose a preset change. Writes require a separate `apply` command against the reviewed plan. See [workflow and CLI examples](docs/workflows.md).

## Development

[CI status](https://github.com/alpacachen/skills-father/actions/workflows/ci.yml) · [Release history](https://github.com/alpacachen/skills-father/releases)

Use a current Node.js 24 release (24.15 or later) to run the same checks as CI.

```sh
npm ci
npm run dev
npm run check
```

The first launch downloads the matching Electron binary if needed. React and CSS changes hot-reload. Electron restarts when main-process code changes. Use `npm run build && npm start` to preview a production build locally.

| Document | Covers |
| --- | --- |
| [Contributor and agent guide](AGENTS.md) | Entry points, rules for changes, and verification commands |
| [Architecture](docs/architecture.md) | IPC boundaries, canonical storage, presets, and recovery |
| [Workflows and CLI](docs/workflows.md) | Source association, previews, recovery, and commands for agents |
| [GitHub sync](docs/github-backup.md) | Device authorization, folder layout, migration and conflicts |
| [Release playbook](docs/releasing.md) | CI, signing, dry runs, and update verification |
| [Product comparison](docs/competitive-analysis.md) | Comparable tools and implementation status |
| [Code review](docs/code-review.md) | Findings from this engineering pass |

## Credits

Agent logos identify their respective products. Attribution and third-party license files live in [the icon directory](src/renderer/public/agents/). Agent adapters reference [Skills Manager](https://github.com/xingkongliang/skills-manager) and [Vercel Skills](https://github.com/vercel-labs/skills).
