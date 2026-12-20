<h1 align="center">
  <a href="docs/images/agent-presets.zh-CN.png">
    <picture>
      <source media="(max-width: 600px)" srcset="docs/images/cover-mobile.zh-CN.webp">
      <img src="docs/images/cover.zh-CN.webp" width="100%" alt="Skills Father，多个编程 Agent 共用一个技能库">
    </picture>
  </a>
</h1>

<p align="center">
  <strong>集中管理 Codex、Claude Code、Cursor 等编程助手的技能。</strong>
</p>

<p align="center">
  <a href="https://github.com/alpacachen/skills-father/releases/latest"><img src="docs/images/download.zh-CN.svg" width="238" alt="下载 macOS 和 Windows 版"></a><br>
  <a href="#下载安装">安装说明</a> · <a href="#demo">43 秒演示</a> · <a href="README.md">English</a>
</p>

## 快速开始

把一组技能存为**预设**，就能在不同的 Agent 里整组启用或停用。试试让 Codex 和 Claude Code 共用一个网页测试技能。

1. 点左下角的齿轮，把「市场来源」切换为 **skills.sh**。
2. 在「技能市场」搜索 [`webapp-testing`](https://skills.sh/anthropics/skills/webapp-testing)，点开卡片查看 `SKILL.md` 和脚本。
3. 点击下载图标，选择「开发」预设，再点「添加到技能库」。
4. 从侧栏进入 Codex，勾选「开发」。再进入 Claude Code，勾选同一预设。

两个 Agent 通过链接共用**同一份文件**。往「开发」里加技能，两边都会自动更新。只在 Codex 里取消勾选，Claude Code 的链接会保留。

<a name="demo"></a>

https://github.com/user-attachments/assets/2e06b6af-eff6-470a-ad4f-d4dc7143d834

<p align="center"><em>43 秒 · 中文配音和字幕 · 使用示例技能库演示</em></p>

## 下载安装

打开[最新版下载页](https://github.com/alpacachen/skills-father/releases/latest)，在页面顶部选择系统。管理本机技能无需登录，也不用另装其他工具。

- **macOS 13 及以上**（Apple 芯片和 Intel）　打开 `mac-universal.dmg`，把 Skills Father 拖进「应用程序」，再从那里打开。
- **Windows**（x64 和 ARM64）　运行 `win.exe`。也可以按架构选择体积更小的 `win-x64.exe` 或 `win-arm64.exe`。

Mac 版使用临时签名，未经 Apple 公证。Windows 安装包未签名。可用同一版本的 `SHA256SUMS` 核对下载文件。

<details>
<summary><strong>首次打开时，系统提示无法验证开发者或发布者怎么办？</strong></summary>

- **Mac**　如果系统提示无法验证开发者，确认来源可信后，前往「系统设置 → 隐私与安全性 → [仍要打开](https://support.apple.com/zh-cn/102445)」。如果系统报告恶意软件或文件损坏，请停止安装。
- **Windows**　[SmartScreen](https://learn.microsoft.com/zh-cn/windows/apps/package-and-deploy/smartscreen-reputation) 可能提示未知发布者。请先核实下载来源。部分设备会阻止未签名应用运行。

请保持系统安全防护开启。

</details>

## 管理技能

每个技能有一个主预设。多个 Agent 和订阅可以共用同一份技能文件。

- **导入技能**　在 SkillHub 或 skills.sh 搜索技能。也可以把公开的 GitHub 链接或 `owner/repo` 粘贴到「技能市场」，或拖入文件夹、ZIP 批量导入。
- **收藏与关注**　暂时用不到的技能可以先收藏。关注仓库后，能看到作者新增的技能。
- **个人备注**　在技能库卡片的「更多」里添加备注。技能库和 Agent 页的卡片会优先显示备注，搜索也能匹配原描述。备注仅保存在本机。
- **合并副本**　在「技能库 → 整理本机」里比较不同版本，合并相同副本。确认前先看哪些原目录会移到废纸篓，哪些位置会换成链接。标有「仅复制」的共享目录会保留原件。
- **追更和回退**　技能库标明「本地 · 不追更」和「第三方 · 可追更」。「更新中心」只列出有新版本的技能和来源，支持预览改动、批量更新。在卡片「更多 → 追更设置」可锁定或忽略版本，在「版本历史」可回退。
- **管理自写技能**　没有远程来源也能入库。如果以后发布到 GitHub，再点「关联来源」，确认对应目录就能追更。

<details>
<summary><strong>哪些 Agent 能用预设？怎么看是否生效？</strong></summary>

Skills Father 能识别 [61 个 Agent](src/main/services/agents.cjs)。其中 **56 个支持直接启用预设**，包括 OpenCode、Gemini CLI、GitHub Copilot、MiniMax Code 和 DeepSeek Harness。其余 5 个是 Cline、Amp、Warp、Zed 和 Replit。

还没安装 Agent 也可以先建库。首次入库后，点「去启用预设」可以直达所选 Agent。普通的启停操作可以撤销。变更影响其他 Agent 时，应用会让你先确认。

点技能卡片上的 Agent 图标可以查看链接状态。如果 Agent 提供原生清单，还能查看它是否识别了技能。有些 Agent 会读取共享目录，已打开的会话也可能缓存旧列表。详见[状态说明](docs/workflows.md#what-changed-on-my-machine)。

</details>

## 跨设备同步

开启「GitHub 同步」后，预设和技能会同步到你的私有仓库 `skills-father-backup`。无需安装 Git 或 GitHub CLI。

- **未修改的第三方技能**只同步来源和版本信息，其他设备会下载同一版本并校验内容。
- **自写、修改过或无法核实版本的技能**同步完整文件。
- **只放在 Agent 目录里、没有入库的技能**留在原电脑上。

> **绑定前请留意**<br>
> GitHub 的 [`repo` 权限](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps) 可能覆盖其他私有仓库。令牌以明文保存在本机应用数据目录，不随技能库同步。「解除绑定」会删除本机令牌。详见[权限与同步范围](docs/github-backup.md)。

换电脑前先在原电脑点「立即同步」，完成后再到另一台电脑同步。应用运行时每 5 小时自动同步一次。

<details>
<summary><strong>升级已有仓库、首次上传和文件冲突</strong></summary>

**已经在用同步？** 请先在所有设备上更新 Skills Father，再选一台电脑点击「GitHub 同步 → 立即同步 → 预览变更 → 升级并同步」。本机文件和 Git 历史都会保留，完成后再同步其他设备。如果原始来源已下架对应版本，应用会从 Git 历史中查找内容完全匹配的副本。找不到时会停止同步，保留当前技能库。

在「GitHub 同步」中点击「绑定 GitHub」。点「打开技能目录」可以查看本机文件，包括隐藏文件和被 Git 忽略的文件。每个技能的入口都在 `<技能名>/SKILL.md`。上传前请把密钥移出目录，再重新扫描。遇到冲突，可以逐个文件比较，选择保留哪一份。

如果你在其他电脑上为某个 Agent 启用了预设，即便本机没安装它，侧栏也会列出它。你可以先改预设，检测到该 Agent 后，下次同步就会应用。

错过同步时间后，应用会在下次启动或电脑唤醒时补一次。遇到临时网络故障，依次等待 1、5、15 分钟重试。使用 v0.1.3 或更早版本绑定过的设备，需各点一次「重新绑定 GitHub」。

</details>

## 分享和订阅预设

双方都需要绑定 GitHub。你只需维护自己的技能库。

1. **分享**　在「技能库 → 分享」勾选预设，核对来源和文件，发布后复制链接。应用会单独创建公开仓库 `skills-father-public`，私有仓库仍保持私密。
2. **订阅**　在「我的订阅 → 添加订阅」粘贴链接或输入对方的 GitHub 用户名。预览并确认入库后，到各 Agent 页面按需启用预设。
3. **预览变更**　订阅预设只读。发布者调整预设后，点「应用变更」才会更新技能库和 Agent 链接。

确认移除或取消订阅时，没有其他预设引用的技能会移到系统回收站。想保留某个技能，可以先点「存到个人预设」。其他设备会在私有同步后跟进。

原样使用的第三方技能只公开来源，直接跟随原作者更新。自写或改过的技能跟随分享仓库更新，分享前请核对文件。**停止分享无法清除 Git 历史或他人已下载的副本。** [了解分享机制](docs/sharing.md)

## 使用帮助与开发

<details>
<summary><strong>能让 Agent 帮我管理技能库吗？</strong></summary>

保持桌面应用开启，在「技能市场 → 导入」中安装 Skills Father 官方技能，再给 Agent 启用对应预设。内置命令行工具需要 Node.js。也可以在源码目录运行 `npm run cli -- list`。Agent 可以预览变更，写入时需要单独执行 `apply`。详见[命令行示例](docs/workflows.md#run-the-client)。

</details>

<details>
<summary><strong>切换语言、更新应用与反馈问题</strong></summary>

- 在「设置」切换界面语言，或选择 SkillHub 和 skills.sh 中的一个作为数据源。
- 点击「下载更新 → 重启并安装」。Mac 从 v0.1.3 起使用 Sparkle 校验更新，也可以等退出应用时再安装。更早的 Mac 版本需手动替换一次「应用程序」中的旧版，技能库会保留。
- 「设置 → 反馈问题」会打开一份可编辑的 GitHub 草稿，填入应用版本、系统和当前 Agent。提交前请移除私人信息。也可以直接[新建问题](https://github.com/alpacachen/skills-father/issues)。

</details>

<details>
<summary><strong>本地开发与贡献</strong></summary>

使用 Node.js 24.x（至少 24.15），在项目根目录运行以下命令。

```sh
npm ci
npm run dev
```

首次启动时按需下载 Electron。React 和 CSS 支持热更新，修改主进程后 Electron 会自动重启。提交前运行 `npm run check`。要在本机预览生产构建，运行 `npm run build && npm start`。

[贡献指南](AGENTS.md) · [架构](docs/architecture.md) · [工作流与 CLI](docs/workflows.md) · [GitHub 同步](docs/github-backup.md) · [发版手册](docs/releasing.md) · [持续集成](https://github.com/alpacachen/skills-father/actions/workflows/ci.yml) · [版本记录](https://github.com/alpacachen/skills-father/releases)

[产品对比](docs/competitive-analysis.md) · [代码审查](docs/code-review.md) · [核心流程测试](docs/core-flow-testing.md)

</details>

## 许可与致谢

[MIT](LICENSE) © alpacachen。Agent 适配参考了 [Skills Manager](https://github.com/xingkongliang/skills-manager) 和 [Vercel Skills](https://github.com/vercel-labs/skills)。Agent 图标用于识别对应产品，详见[图标来源与许可](src/renderer/public/agents/)。
