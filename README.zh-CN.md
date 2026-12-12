<p align="center">
  <img src="build/icon.png" width="88" height="88" alt="">
</p>

<h1 align="center">Skills Father</h1>

<p align="center">Skill 只装一次，按预设分给不同的 Coding Agent。</p>

<p align="center">
  <a href="https://github.com/alpacachen/skills-father/releases">版本发布</a>
  · <a href="README.md">English</a>
  · <a href="docs/architecture.md">架构</a>
  · <a href="LICENSE">MIT 许可证</a>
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

在 [GitHub Releases](https://github.com/alpacachen/skills-father/releases) 查看安装包。如果暂时没有发布版本，可以[从源码启动](#本地开发)。

| 系统 | 选择安装包 |
| --- | --- |
| macOS，Apple 芯片和 Intel | 通用版 `.dmg` |
| Windows，x64 和 ARM64 | 对应架构的 `win-x64.exe` 或 `win-arm64.exe`，不确定时选择合并版 `win.exe` |

可将下载文件的 SHA-256 与同一版本的 `SHA256SUMS` 核对。ZIP、更新清单和分块校验文件用于应用更新。安装桌面版无需另装 Node.js，开发或使用命令行时才需要。

## 快速开始

1. 在「技能库」里选择「整理本机」，或在「技能市场」粘贴仓库地址。
2. 勾选技能，选择一个预设。确认原文件的去向及受影响的 Agent，再导入。
3. 在侧栏选择 Agent，启用预设。之后往这个预设添加技能，链接也会自动更新。

链接已创建只能说明部署成功。点击卡片上的 Agent 图标，可以查看哪些 Agent 的原生清单已识别该技能。已打开的会话有时还会使用缓存。

正式安装版使用项目固定的 GitHub Releases 地址检查更新。设置页提供检查、下载和重启安装操作。发行版已预先配置 GitHub 同步。

### 同步技能库

同步为可选功能。GitHub 设备授权使用 [`repo` 权限](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)，授权范围可能覆盖其他私有仓库。绑定前请先了解[权限和同步方式](docs/github-backup.md)。

点击侧栏的「GitHub 同步」并绑定账号。「打开技能目录」会打开 Git 工作区，每个技能的入口文件都在 `<技能名>/SKILL.md`。首次上传前会列出变更，包含隐藏文件和被 `.gitignore` 忽略的文件。请将密钥移出目录后重新扫描。首次同步成功后，应用运行期间每 5 分钟检查一次变更。

### 让 Agent 帮你管理

保持桌面应用开启，在「技能市场 → 导入」中安装 Skills Father 官方技能，再给 Agent 启用相应预设。内置命令行工具需要 Node.js，源码目录下也可以直接运行 `npm run cli -- list`。Agent 可以检查重复技能、预览预设变更，写入时还需要单独执行 `apply`。详见[工作流和命令行示例](docs/workflows.md)。

## 本地开发

请使用 Node.js 24 的近期版本（24.15 或更高），与 CI 保持一致。

```sh
npm ci
npm run dev
npm run check
```

首次启动时会按需下载对应版本的 Electron。React 和 CSS 变更支持热更新。修改 Electron 主进程后，应用会自动重启。更多细节见 [贡献指南](AGENTS.md)、[同步说明](docs/github-backup.md) 和 [发版手册](docs/releasing.md)。

## 致谢

Agent 图标用于识别对应产品，第三方许可证见 [资源目录](src/renderer/public/agents/)。Agent 适配参考了 [Skills Manager](https://github.com/xingkongliang/skills-manager) 和 [Vercel Skills](https://github.com/vercel-labs/skills)。
