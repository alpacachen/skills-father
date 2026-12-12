<p align="center">
  <img src="build/icon.png" width="88" height="88" alt="">
</p>

<h1 align="center">Skills Father</h1>

<p align="center">
  Install a skill once, then share it with your coding agents through presets.
</p>

<p align="center">
  <a href="https://github.com/alpacachen/skills-father/releases">Releases</a>
  · <a href="README.zh-CN.md">Chinese README</a>
  · <a href="docs/architecture.md">Architecture</a>
  · <a href="https://github.com/alpacachen/skills-father/actions/workflows/ci.yml">CI</a>
  · <a href="LICENSE">MIT License</a>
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

Check [GitHub Releases](https://github.com/alpacachen/skills-father/releases) for installers. If a release is unavailable, [run the app locally](#development).

| Platform | File to choose |
| --- | --- |
| macOS, Apple silicon or Intel | The universal `.dmg` |
| Windows, x64 or ARM64 | The matching `win-x64.exe` or `win-arm64.exe`, or the combined `win.exe` |

To check a download, compare its SHA-256 digest with `SHA256SUMS` in the same release. The app uses the ZIP, manifests and block maps for updates. Node.js is only needed for development and the optional CLI.

## Get started

1. Open **Library → Organize** or paste a repository into **Marketplace**.
2. Choose the skills and a preset. Review the original paths and agent changes before importing.
3. Open an agent in the sidebar and enable the preset. Adding another skill to the same preset updates its links automatically.

A working link means the skill is deployed. The agent icons distinguish a native catalog match from an unconfirmed result. A running conversation may still use a cached list.

Official builds use the project's fixed GitHub Releases feed. Settings shows the installed version and update controls. GitHub sync is available in builds configured with the project's OAuth Client ID.

### Sync your library

Sync is optional. GitHub's OAuth device flow requests the [`repo` scope](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps), which can grant access to other private repositories. Review the [permissions and sync model](docs/github-backup.md) before connecting.

Select **GitHub sync** in the sidebar and connect your account. **Open skills folder** opens the Git worktree. Each skill lives at `<name>/SKILL.md`, alongside its scripts and assets. Review the first upload, including hidden and ignored files. Move secrets outside the folder and rescan. After the first successful sync, the app checks for changes every five minutes while open.

### Use a coding agent

With the desktop app open, run `npm run cli -- list` from a checkout. In **Marketplace → Import**, install the **Official Skills Father skill** and enable its preset for your agent. The bundled client needs Node.js. An agent can compare duplicates or propose a preset change. Writes require a separate `apply` command against the reviewed plan. See [workflow and CLI examples](docs/workflows.md).

## Development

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
