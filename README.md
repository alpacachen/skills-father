<h1 align="center">
  <a href="docs/images/agent-presets.png">
    <picture>
      <source media="(max-width: 600px)" srcset="docs/images/cover-mobile.webp">
      <img src="docs/images/cover.webp" width="100%" alt="Skills Father — a shared skill library for coding agents">
    </picture>
  </a>
</h1>

<p align="center">
  <strong>A desktop skill manager for Codex, Claude Code, Cursor and more.</strong>
</p>

<p align="center">
  <a href="https://github.com/alpacachen/skills-father/releases/latest"><img src="docs/images/download.svg" width="275" alt="Download for macOS and Windows"></a><br>
  <a href="#install">Install</a> · <a href="#demo">43s demo</a> · <a href="README.zh-CN.md">Chinese</a>
</p>

## Get started

A **preset** is a group of skills you can turn on or off for each agent. Try sharing a web testing skill between Codex and Claude Code.

1. Click the gear at the bottom left. Select **English** and set **Marketplace source** to **skills.sh**.
2. In **Marketplace**, search for [`webapp-testing`](https://skills.sh/anthropics/skills/webapp-testing). Open the card to inspect `SKILL.md` and the scripts.
3. Click the download icon, choose **Development**, then **Add to library**.
4. Open **Codex** in the sidebar and enable **Development**. Repeat for **Claude Code**.

Both agents link to the **same files**. New skills in this preset reach both agents automatically. If you disable it in Codex, Claude Code keeps its links.

<a name="demo"></a>

https://github.com/user-attachments/assets/38020edc-2250-4435-a0dd-4a11b3904e37

<p align="center"><em>43 seconds · English narration and captions · Sample library</em></p>

## Install

Pick your system at the top of the [latest release](https://github.com/alpacachen/skills-father/releases/latest). The desktop app works locally without an account or extra tools.

- **macOS 13+** (Apple silicon and Intel) — Open `mac-universal.dmg`, drag Skills Father to **Applications** and launch it there.
- **Windows** (x64 and ARM64) — Run `win.exe`. For a smaller download, choose `win-x64.exe` or `win-arm64.exe`.

Check the download against `SHA256SUMS` in the same release. The Mac app has an ad-hoc signature without Apple notarization. The Windows installer is unsigned.

<details>
<summary><strong>First launch warnings</strong></summary>

- **Mac** — If macOS cannot verify the developer and you trust the download, go to **System Settings → Privacy & Security → [Open Anyway](https://support.apple.com/102445)**. Stop if macOS reports malware or a damaged app.
- **Windows** — [SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) may flag an unknown publisher. Check the source before proceeding. Some devices block unsigned apps.

Leave system protections enabled.

</details>

## Manage your skills

Each skill has one primary preset. Multiple agents and subscriptions can use the same installed copy.

- **Import skills** from SkillHub or skills.sh. Paste a public GitHub URL or `owner/repo`, or drop a folder or ZIP onto **Marketplace** to import a batch.
- **Save skills for later.** Bookmark a search result or follow a repository to see new skills as they appear.
- **Add a personal note** from a library card’s **More** menu. Library and agent cards show your note first. Search matches both your note and the original description. Notes stay on this device.
- **Merge duplicates** in **Library → Organize**. Compare versions and review which originals will move to the trash and where links will be created. **Copy only** leaves shared originals in place.
- **Track updates** with the Local and Third-party labels on library cards. **Update center** shows available versions and their sources. Review changes and update several skills together. Lock or skip a version under **More → Update preferences**, or roll back in **Version history**.
- **Add your own skills** without a remote source. If you publish one later, use **Connect source** to track the matching GitHub folder.

<details>
<summary><strong>Which agents support presets? How can I check the links?</strong></summary>

Skills Father recognizes [61 agents](src/main/services/agents.cjs). **56 support direct preset links**, including OpenCode, Gemini CLI, GitHub Copilot, MiniMax Code and DeepSeek Harness. The other five are Cline, Amp, Warp, Zed and Replit.

You can build a library before installing an agent. After your first import, **Go to presets** opens the selected agent. Simple toggles offer **Undo**. Changes that affect other agents may need review.

Click the agent icons on a library card to check the links and, where available, the agent’s own catalog. Some agents read shared directories. An existing chat may cache an older list. [Check deployment and discovery](docs/workflows.md#what-changed-on-my-machine)

</details>

## Sync across computers

**GitHub sync** keeps presets and skills in your private `skills-father-backup` repository. No Git or GitHub CLI installation is required.

- **Unmodified third-party skills** sync by source and version. Other devices download and verify the same release.
- **Your own skills, edited copies and packages without a verifiable version** sync with all their files.
- **Skills kept only in an agent’s folder** stay on that device.

> **Before connecting**<br>
> GitHub’s [`repo` permission](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps) can cover other private repositories. Tokens are stored in plain text in local app data, outside the library. **Disconnect** removes them from this device. [Permissions and sync details](docs/github-backup.md)

When switching computers, click **Sync now** on the first and wait for it to finish. Then sync the second. The app syncs every five hours while open.

<details>
<summary><strong>Upgrading, first upload and conflicts</strong></summary>

**Already syncing?** Update Skills Father on all devices first. On one device choose **GitHub sync → Sync now → Review changes → Upgrade and sync**. The upgrade keeps local folders and Git history. Sync the other devices afterward. If a version disappears from its source, the app looks for an exact copy in Git history. If none exists, it stops and keeps your current library intact.

Select **GitHub sync → Connect GitHub**. Use **Open skills folder** to review the local files, including hidden and Git-ignored files. Each skill starts at `<name>/SKILL.md`. Move secrets outside the folder and rescan before uploading. Compare conflicting edits and choose a version per file.

Agents with enabled presets stay in the sidebar even on computers without them. Edit their presets here. Once the app detects the agent, the next sync applies your selections.

Overdue syncs run on startup or wake. Temporary failures retry after 1, 5 and 15 minutes. If you connected with v0.1.3 or earlier, choose **Reconnect GitHub** once per device.

</details>

## Share presets

Connect GitHub on both sides. Your private library remains the place to edit.

1. **Share** from the library. Pick presets, review the references and files, then publish and copy the link. Skills Father creates a separate public `skills-father-public` repository.
2. **Subscribe** from **Subscriptions → Add subscription**. Paste the link or enter the owner's username. Review the contents, then choose which agents should use the new presets.
3. **Review changes** when the publisher edits a preset. Subscribed presets are read-only. Your library and agent links stay as they are until you choose **Apply changes**.

When you apply a removal or confirm **Unsubscribe**, skills that no other preset uses move to the system trash. Choose **Save to personal preset** before applying to keep a skill. Private sync carries the change to your other devices.

Unmodified third-party skills are shared as references and get updates from the original developer. Original or edited skills follow the publisher's repository. Review those files before sharing. **Stopping sharing cannot erase Git history or existing copies.** [How sharing works](docs/sharing.md)

## Help and development

<details>
<summary><strong>Can a coding agent manage my library?</strong></summary>

Keep the desktop app open. In **Marketplace → Import**, install the **Official Skills Father skill** and enable its preset for your agent. The bundled CLI needs Node.js. From a source checkout, try `npm run cli -- list`. Your agent can preview changes. Writing them requires a separate `apply` command. [CLI examples](docs/workflows.md#run-the-client)

</details>

<details>
<summary><strong>Preferences, app updates and feedback</strong></summary>

- In **Settings**, change the display language or switch between SkillHub and skills.sh.
- Choose **Download update → Restart and install**. Mac builds from v0.1.3 use Sparkle and can install on quit. On older Mac builds, replace the app in Applications manually once. Your library stays in place.
- **Settings → Report an issue** opens an editable GitHub draft with the app version, platform and current agent, if any. Remove private information before submitting. You can also [open an issue](https://github.com/alpacachen/skills-father/issues).

</details>

<details>
<summary><strong>Build and contribute</strong></summary>

Use Node.js 24.x (24.15 or newer). Run these commands from the repository root.

```sh
npm ci
npm run dev
```

The first launch downloads Electron if needed. React and CSS changes reload automatically. Main-process edits restart Electron. Run `npm run check` before submitting changes. To preview the production build, run `npm run build && npm start`.

[Contributing](AGENTS.md) · [Architecture](docs/architecture.md) · [Workflows and CLI](docs/workflows.md) · [GitHub sync](docs/github-backup.md) · [Releasing](docs/releasing.md) · [CI](https://github.com/alpacachen/skills-father/actions/workflows/ci.yml) · [Releases](https://github.com/alpacachen/skills-father/releases)

[Product comparison](docs/competitive-analysis.md) · [Code review](docs/code-review.md) · [Core flow tests](docs/core-flow-testing.md)

</details>

## License and credits

[MIT](LICENSE) © alpacachen. Agent support draws on [Skills Manager](https://github.com/xingkongliang/skills-manager) and [Vercel Skills](https://github.com/vercel-labs/skills). Agent logos identify their respective products. See [icon credits and licenses](src/renderer/public/agents/).
