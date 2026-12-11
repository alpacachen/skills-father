# Skills Father

Skills Father 是一个管理 Coding Agent 技能的桌面工具。打开应用后，可以查看本机 Agent 的 Skills、在市场发现技能，并用预设管理各 Agent 启用的技能。

## 当前范围

应用识别 MiniMax Code、DeepSeek Harness、Codex、Claude Code、Cursor、OpenCode、Gemini CLI、GitHub Copilot、Windsurf、Antigravity、Qwen Code、Kimi Code、Droid、Goose、Kiro、TRAE 等 61 种 Agent。检测依据是可执行文件、已知位置的桌面应用或已安装的编辑器扩展。配置位于 [Agent 配置表](src/main/services/agents.cjs)，路径参考 [Skills Manager](https://github.com/xingkongliang/skills-manager/blob/main/src-tauri/src/core/tool_adapters.rs) 与 [Vercel Skills](https://github.com/vercel-labs/skills/blob/main/src/agents/definitions.ts)。

可以在「设置 → 界面语言」切换简体中文和 English。语言偏好保存在本机。

在「设置 → 主题」或侧栏底部的按钮切换浅色、深色，也可以跟随系统。主题偏好保存在本机。

Skills 清单以用户主目录为工作目录，隐藏 Agent 自带的 Skills 和清单里标记为插件提供的 Skills。Codex、OpenCode 和 GitHub Copilot CLI 优先使用各自的清单接口。显示「目录扫描」时，列表来自 Agent 的已知用户级目录，可能包含尚未被 Agent 发现的文件。

Skill 市场默认使用 SkillHub，可在设置中切换为 skills.sh。打开市场时显示对应来源的榜单，输入关键词后显示搜索结果。

每个 Skill 使用一个标签。安装时选择标签，之后可以在技能库按标签筛选和更换标签。Skill 文件保存在 Skills Father 的本机应用数据目录 `library/skills` 下。旧数据中有多个标签的 Skill 会使用第一个标签归类，已有的预设应用记录会保留。

在有独立技能目录的 Agent 页面，可按标签应用预设。Agent 目录保存指向库的链接，安装技能或更换标签时会更新对应的部署。DeepSeek Harness 使用 `$DSH_HOME/skills`（默认 `~/.dsh/skills`），MiniMax Code 使用当前配置的 `.minimax/skills` 或 `.minimax-<profile>/skills`。Cline、Amp、Warp、Zed 和 Replit 可以查看共享目录里的技能。单独启停预设需要 Agent 的独立目录。

使用技能卡片里的「通过 Skills Father 管理」可以将本机技能加入所选预设。接管后，Agent 根据预设创建或移除链接。原有技能目录会移到系统废纸篓。若原安装是第三方工具的链接，接管只会更换 Agent 的链接。

## 技能更新

技能库会在启动和运行期间每六小时检查上游，也可以手动刷新。SkillHub 按发布者限定的名称匹配版本，skills.sh 按 GitHub 上的技能目录检查变化。旧安装会先比对文件来建立基线。

在「有更新」里查看文件增删改并确认。确认后，应用保留原有标签、预设和链接，并把旧文件保存在本机应用数据目录的 `library/previous` 下。

## 应用更新

正式安装版会在启动时及运行期间每六小时检查 GitHub Releases，也可以在设置中手动检查。发现稳定版后，可以在应用内下载，完成后点击「重启并安装」。macOS 支持正式签名版，Windows 支持 NSIS 安装版。

正式安装版使用打包时写入的发行仓库。开发版可在设置中填写 GitHub 发行仓库，从发行页手动下载安装包。旧发行如果缺少更新清单，也可以从对应发行页下载。

### 发布桌面安装包

在公开 GitHub 仓库中配置 macOS 的 Developer ID Application 签名及公证凭据。

| GitHub Actions Secret | 用途 |
| --- | --- |
| `MAC_CSC_LINK` | Base64 编码的 Developer ID Application `.p12` |
| `MAC_CSC_KEY_PASSWORD` | `.p12` 密码 |
| `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID` | Apple 公证 |
| `WIN_CSC_LINK`、`WIN_CSC_KEY_PASSWORD` | 可选，Windows Authenticode 签名 |

将稳定版版本写入 `package.json` 并同步 `package-lock.json`（如运行 `npm version 0.2.0 --no-git-tag-version`）。推送匹配的标签（如 `v0.2.0`）会触发[发布流程](.github/workflows/release.yml)。流水线同时构建 macOS 通用版的 DMG、ZIP 和 Windows x64/ARM64 NSIS 安装器，验证 `latest-mac.yml`、`latest.yml` 引用的文件后随安装包一起发布。

首次验证应用内升级时，先安装一个由此流程发布的版本，然后发布更高的稳定版，以检查下载和重启后的版本号。[electron-builder 自动更新文档](https://www.electron.build/v26/docs/features/auto-update/)

## GitHub 备份

用户在「设置 → GitHub 备份」中使用设备码授权。应用会在该账号下创建或使用名为 `skills-father-backup` 的私有仓库，并通过系统凭据存储保护本机登录令牌。GitHub OAuth App 使用 `repo` 权限创建仓库和写入快照。

首次绑定且仓库暂无快照时会立即备份。应用运行期间自动备份，成功检查之后间隔 24 小时，也可以手动触发。快照包含入库 Skill 的文件、标签和 Agent 预设。新电脑绑定同一 GitHub 账号时，空技能库会自动恢复，并为已检测到的受支持 Agent 重新建立链接。未安装 Agent 或有同名冲突时，可在对应 Agent 页面重新应用预设。已有技能的本机库和从其他电脑改动过的远端快照均有覆盖保护。

### 配置 GitHub 备份授权

面向用户发布前，在 GitHub 注册项目自己的 OAuth App，启用 **Device Flow**，并把下面的字段加到 `package.json` 顶层。Client ID 是公开标识，客户端无需 Client Secret。

```json
"skillsFather": {
  "githubClientId": "YOUR_GITHUB_OAUTH_CLIENT_ID"
}
```

本地开发时可在设置中填写 Client ID，也可以通过 `SKILLS_FATHER_GITHUB_CLIENT_ID` 提供默认值。开发版的手动更新来源可用 `SKILLS_FATHER_RELEASE_REPOSITORY` 设置。

## 本地开发

使用 Node.js 22.12 或更新版本。

```sh
npm ci
npm run dev
```

开发命令会启动 Vite 和 Electron。保存 React 或 CSS 后，桌面窗口会直接更新。修改主进程或其服务会重启 Electron，修改 preload 会重新加载窗口。

- `src/main/` 管理桌面窗口、IPC 和本机服务，包括应用更新和技能更新。
- `src/preload/` 通过 `contextBridge` 向窗口暴露桌面接口。
- `src/renderer/` 包含 React 界面和样式。
- `src/shared/` 定义桌面接口、IPC 通道和共享数据类型。

运行 `npm run build && npm start` 可以预览生产构建，构建文件在 `out/`。

## 验证和打包

```sh
npm test
npm run typecheck
npm run package:mac
npm run package:win
```

本地打包产物在 `dist/`，供手动解压验证。使用 macOS 构建 Mac 版。Apple Silicon 和 Windows on ARM 用 `arm64`，Intel Mac 和常规 64 位 Windows 用 `x64`。

## 图标来源

Agent 图标随应用分发，用于识别对应产品。产品标志归各自品牌所有，随附许可证位于 `src/renderer/public/agents/`。

- 多数新增图标取自 Skills Manager 固定版本的资源目录。 [Skills Manager 图标](https://github.com/xingkongliang/skills-manager/tree/c907d45c125e26739428e9597a896f6b8cff8ad5/public/agent-icons)
- 其余图标取自 Lobe Icons 1.107.0 或相应产品的官方素材。 [Lobe Icons](https://github.com/lobehub/lobe-icons/tree/master/packages/static-svg) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/web/public/favicon.svg) · [Zed](https://zed.dev/brand) · [AiderDesk](https://github.com/hotovo/aider-desk/blob/main/docs-site/static/img/icon.png) · [通义灵码](https://lingma.aliyun.com/lingma/) · [QClaw](https://qclaw.qq.com/) · [EasyClaw](https://www.easyclaw.cn/) · [AutoClaw](https://autoclaw.zhipuai.cn/)
