<p align="center">
  <img src="build/icon.png" width="88" height="88" alt="">
</p>

<h1 align="center">Skills Father</h1>

<p align="center">Skill 只装一次，按预设分给不同的 Coding Agent。</p>

<p align="center">
  <a href="https://github.com/alpacachen/skills-father/releases/latest"><strong>下载 macOS 13+ / Windows 版</strong></a>
  · <a href="#下载安装">首次安装</a>
  · <a href="https://github.com/alpacachen/skills-father/issues">反馈问题</a>
  · <a href="LICENSE">MIT</a>
  · <a href="README.md">English</a>
</p>

<p align="center">
  <img src="docs/images/agent-presets.zh-CN.png" width="100%" alt="Codex 已启用开发、设计两组预设，下方按来源列出技能">
</p>

## 你可以用它做什么

| 页面 | 用途 |
| --- | --- |
| **技能市场** | 搜索 SkillHub 和 skills.sh，收藏技能。粘贴公开的 GitHub 链接或 `owner/repo`，也能拖入文件夹或 ZIP，预览后批量导入。 |
| **技能库** | 整理本机副本、比较同名技能。每个技能属于一个预设，点击卡片上的 Agent 图标可查看链接和识别状态。 |
| **Agent** | 按预设启停，查看本机、预设和其他 Agent 目录中的技能。普通启停可以撤销，移动或删除前可查看影响范围。 |
| **追更中心** | 给本机技能关联 GitHub 来源，关注仓库新增技能，逐行比较改动，锁定或忽略版本，批量更新，也能恢复历史版本。 |
| **GitHub 同步** | 将技能文件直接同步到私有仓库。上传前检查文件，有冲突时逐个比较并选择保留哪一份。 |

内置 [61 个 Agent 适配项](src/main/services/agents.cjs)，其中 56 个配置了独立的预设目录。有些 Agent 还会读取共享目录，实际识别结果以客户端清单为准。

## 下载安装

打开[最新版下载页](https://github.com/alpacachen/skills-father/releases/latest)，在页面顶部选择系统即可。管理本机技能无需登录 GitHub，也无需另装 Node.js。

| 系统 | 安装方法 |
| --- | --- |
| macOS 13 及以上，Apple 芯片和 Intel | 打开以 `mac-universal.dmg` 结尾的文件，把 Skills Father 拖进「应用程序」，再从那里打开。 |
| Windows，x64 和 ARM64 | 运行以 `win.exe` 结尾的通用安装包。知道芯片型号时，也可以选择体积较小的 `win-x64.exe` 或 `win-arm64.exe`。 |

**Mac 首次打开**　应用使用临时签名，未经过 Apple 公证。如果系统提示无法验证开发者，确认下载来源可信后，前往「系统设置 → 隐私与安全性 → [仍要打开](https://support.apple.com/zh-cn/102445)」。如果系统报告恶意软件或文件损坏，请停止安装。

**Windows 首次安装**　安装包未签名，[SmartScreen](https://learn.microsoft.com/zh-cn/windows/apps/package-and-deploy/smartscreen-reputation) 可能提示未知发布者。请先确认来源可信。部分设备的安全策略可能禁止运行。

可用同一版本的 `SHA256SUMS` 核对文件的 SHA-256。请保持系统安全防护开启。

## 快速开始

1. 从「技能市场」挑选技能、导入文件夹，或在「技能库」里选择「整理本机」。还没安装 Agent 也可以先建库。
2. 勾选技能，选择一个预设。确认原文件的去向及受影响的 Agent，再导入。
3. 首次入库后，选择 Agent，点「去启用预设」，再点击高亮的预设即可启用。也可以随时从侧栏进入 Agent 页面操作。之后往这个预设添加技能，链接会自动更新。

遇到问题时，点击「设置 → 反馈问题」。应用会在 GitHub 打开一份草稿，填入应用版本、系统和当前页面的 Agent 名称。提交前请检查并移除私人信息。

链接已创建只能说明部署成功。点击卡片上的 Agent 图标，可以查看哪些 Agent 的原生清单已识别该技能。已打开的会话有时还会使用缓存。

Mac 和 Windows 都可以直接点击「下载更新」，再选择「重启并安装」。Mac 从 v0.1.3 起使用 Sparkle 校验更新，也可以等退出应用时安装。如果你在使用 v0.1.2 或更早的 Mac 版本，需先手动下载一次，替换「应用程序」中的旧版本。技能库会保留。

### 同步技能库

同步为可选功能。GitHub 设备授权使用 [`repo` 权限](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)，授权范围可能覆盖其他私有仓库。绑定前请先了解[权限和同步方式](docs/github-backup.md)。

GitHub 令牌以明文保存在本机应用数据目录中，不随技能库同步。点击「解除绑定」会删除本机令牌。使用 v0.1.3 或更早版本绑定过的设备，各需点击一次「重新绑定 GitHub」恢复同步。

点击侧栏的「GitHub 同步」并绑定账号。「打开技能目录」会打开 Git 工作区，每个技能的入口文件都在 `<技能名>/SKILL.md`。首次上传前会列出变更，包含隐藏文件和被 `.gitignore` 忽略的文件。请将密钥移出目录后重新扫描。

从上次同步成功算起，应用运行时每 5 小时自动同步一次。错过同步时间后，下次启动或唤醒电脑时会补一次。遇到临时网络故障时，会依次等待 1、5、15 分钟重试。换电脑前，建议先在原电脑点「立即同步」，成功后再到另一台电脑同步。

已启用预设、本机未检测到的 Agent 会列在侧栏下方。你可以在这里修改共享预设，安装 Agent 后，下次同步会自动应用。只放在 Agent 自己目录里的本地技能不会同步。

### 让 Agent 帮你管理

保持桌面应用开启，在「技能市场 → 导入」中安装 Skills Father 官方技能，再给 Agent 启用相应预设。内置命令行工具需要 Node.js，源码目录下也可以直接运行 `npm run cli -- list`。Agent 可以检查重复技能、预览预设变更，写入时还需要单独执行 `apply`。详见[工作流和命令行示例](docs/workflows.md)。

## 本地开发

[架构说明](docs/architecture.md) · [版本记录](https://github.com/alpacachen/skills-father/releases)

请使用 Node.js 24 的近期版本（24.15 或更高），与 CI 保持一致。

```sh
npm ci
npm run dev
npm run check
```

首次启动时会按需下载对应版本的 Electron。React 和 CSS 变更支持热更新。修改 Electron 主进程后，应用会自动重启。更多细节见 [贡献指南](AGENTS.md)、[同步说明](docs/github-backup.md) 和 [发版手册](docs/releasing.md)。

## 致谢

Agent 图标用于识别对应产品，第三方许可证见 [资源目录](src/renderer/public/agents/)。Agent 适配参考了 [Skills Manager](https://github.com/xingkongliang/skills-manager) 和 [Vercel Skills](https://github.com/vercel-labs/skills)。
