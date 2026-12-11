// Design review preview — mock window.skillsFather for browser screenshotting.
// NOT part of the app; dev-only harness.
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LanguageProvider } from './i18n';
import { ThemeProvider } from './theme';
import type { Catalog, IntegrationConfig, Library, MarketSkill, SkillUpdate, UpdateStatus } from '../shared/types';
import './styles.css';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const updateBase = { current: '0.1.1', officialRepository: 'example/skills-father' };
const exampleUpdate = { ...updateBase, version: '0.2.0' };
let update: UpdateStatus = new URLSearchParams(location.search).has('release')
  ? { ...exampleUpdate, status: 'available', action: 'download' }
  : { ...updateBase, status: 'current' };
const updateListeners = new Set<(status: UpdateStatus) => void>();
function setUpdate(status: UpdateStatus) {
  update = status;
  for (const listener of updateListeners) listener(update);
}

const agents = [
  { id: 'codex', name: 'Codex CLI', location: '~/.codex/skills', supportsPresets: true },
  { id: 'opencode', name: 'OpenCode', location: '~/.config/opencode/skills', supportsPresets: true },
  { id: 'claude', name: 'Claude Code', location: '~/.claude/skills', supportsPresets: true },
  { id: 'gemini', name: 'Gemini CLI', location: '~/.gemini/skills', supportsPresets: true },
];

const catalogs: Record<string, Catalog> = {
  codex: {
    source: 'agent',
    presetSkills: [
      { id: 's3', name: 'design-master', description: '央美博导·设计大师。UI/UX 设计智能、设计系统管理、品牌 VI、AI 绘图提示词。', path: '~/.codex/skills/design-master', presets: [{ id: 'design', name: '设计' }] },
    ],
    skills: [
      { name: 'a-stock-data', description: 'A股及相关市场数据获取：行情/K线/研报/资金面/财务/公告等 34 个来源、87 个端点。', path: '~/.codex/skills/a-stock-data' },
      { name: 'fetch-news', description: '拉取最新 Google News 与 Hacker News，按兴趣去重。', path: '~/.codex/skills/fetch-news', manual: true },
      { name: 'orchestration', description: '在独立 Orca worker 中运行任务并回收结果。', path: '~/.codex/skills/orchestration' },
      { name: 'orca-cli', description: '操作 Orca 管理的 worktree、终端、仓库与内嵌浏览器。', path: '~/.codex/skills/orca-cli' },
      { name: 'report', description: '收集诊断信息并向 GitHub 提交 issue。', path: '~/.codex/skills/report', enabled: false },
    ],
  },
  opencode: {
    source: 'files',
    presetSkills: [],
    skills: [
      { name: 'design-master', description: '设计系统与 UI/UX 评价。', path: '~/.config/opencode/skills/design-master' },
      { name: 'a-stock-data', description: 'A股市场数据。', path: '~/.config/opencode/skills/a-stock-data' },
    ],
  },
  claude: { source: 'agent', presetSkills: [], skills: [{ name: 'brand-master', description: '品牌定位与 VI 全案。', path: '~/.claude/skills/brand-master' }] },
  gemini: { source: 'agent', presetSkills: [], skills: [] },
};

const tags = [
  { id: 'development', name: '开发' },
  { id: 'design', name: '设计' },
  { id: 'research', name: '研究与数据' },
];

const library: Library = {
  tags,
  skills: [
    { id: 's1', key: 'github:anthropics/skills/prompt-engineering', name: 'prompt-engineering', description: '结构化提示词工程方法论与模板库。', tags: ['development'], publisher: 'anthropics/skills', githubAuthor: 'anthropics' },
    { id: 's2', key: 'github:anthropics/skills/artifacts-builder', name: 'artifacts-builder', description: '构建可交互 Artifacts 的最佳实践。', tags: ['development'], publisher: 'anthropics/skills', githubAuthor: 'anthropics' },
    { id: 's3', key: 'skillhub:@example/design-master', name: 'design-master', description: '设计系统管理器：令牌、主题、跨平台同步。', tags: ['design'], publisher: '@example/design-master' },
    { id: 's4', key: 'skillhub:@example/a-stock-data', name: 'a-stock-data', description: 'A股数据终端。', tags: ['research'], publisher: '@example/a-stock-data' },
  ],
  presets: { codex: { design: ['s3'] }, opencode: {} },
  deployed: { codex: ['s3'], opencode: [] },
};

const market: MarketSkill[] = [
  { name: 'pdf', description: 'Fill out PDF forms, extract data, and merge documents.', descriptionZh: '填写 PDF 表单、提取数据、合并文档。', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 48213, install: { provider: 'skillhub', name: 'pdf', version: '1.4.2' } },
  { name: 'brand-voice', description: 'Write in your brand voice everywhere.', descriptionZh: '用一致的品牌语气写作。', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 31504, install: { provider: 'skillhub', name: 'brand-voice', version: '2.0.0' } },
  { name: 'canvas-design', description: 'Design posters and visual content.', descriptionZh: '设计海报与视觉内容。', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 22160, install: { provider: 'skillhub', name: 'canvas-design', version: '0.9.7' } },
  { name: 'docx', description: 'Create and edit Word documents.', descriptionZh: '创建与编辑 Word 文档。', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 19871, install: { provider: 'skillhub', name: 'docx', version: '1.2.0' } },
  { name: 'xlsx', description: 'Work with spreadsheets and formulas.', descriptionZh: '处理电子表格与公式。', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 15038, install: { provider: 'skillhub', name: 'xlsx', version: '1.1.3' } },
  { name: 'webapp-testing', description: 'Test web apps with Playwright.', descriptionZh: '用 Playwright 测试 Web 应用。', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 12490, install: { provider: 'skillhub', name: 'webapp-testing', version: '3.1.0' } },
  { name: 'mcp-builder', description: 'Create MCP servers with best practices.', descriptionZh: '按最佳实践创建 MCP 服务器。', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 9802, install: { provider: 'skillhub', name: 'mcp-builder', version: '2.4.1' } },
  { name: 'slack-gif-cto', description: 'Create custom Slack GIFs.', descriptionZh: '创建自定义 Slack GIF。', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 6420, install: { provider: 'skillhub', name: 'slack-gif-cto', version: '0.6.2' } },
  { name: 'internal-docs', description: 'Search internal documentation.', descriptionZh: '搜索内部文档。', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 5130, install: { provider: 'skillhub', name: 'internal-docs', version: '1.0.8' } },
  { name: 'brand-guidelines', description: 'Apply brand guidelines to assets.', descriptionZh: '将品牌规范应用到资产。', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 4871, install: { provider: 'skillhub', name: 'brand-guidelines', version: '1.3.0' } },
  { name: 'frontend-pretty', description: 'Make web pages beautiful.', descriptionZh: '让网页变美。', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 3954, install: { provider: 'skillhub', name: 'frontend-pretty', version: '2.2.0' } },
  { name: 'theme-factory', description: 'Manage themes and design tokens.', descriptionZh: '管理主题与设计令牌。', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 3407, install: { provider: 'skillhub', name: 'theme-factory', version: '1.8.1' } },
];

const skillUpdates: SkillUpdate[] = [
  { id: 's3', status: 'available', current: '2.2.1', latest: '2.3.0' },
  { id: 's4', status: 'current', current: '1.0.0', latest: '1.0.0' },
];

function mockPreview(name: string, description: string) {
  return {
    token: 'preview-fixture',
    entry: 'SKILL.md',
    files: ['SKILL.md', 'references/guide.md', 'scripts/run.py'],
    document: {
      kind: 'text' as const,
      text: `---
name: ${name}
description: ${description}
---

# ${name}

${description} 这个 Skill 会把常见的工作流拆成可复用的步骤，并在每一步给出可验证的输出。

## 什么时候使用

- 需要按固定流程整理一份长文档
- 多个 Agent 之间共享同一套方法
- 想把团队约定沉淀成可执行指令

## 工作流程

1. 读取项目上下文，确认目标与约束
2. 生成计划，并对关键假设做二次确认
3. 执行修改，随后运行检查

> 提示：所有改动都应保持可回滚。

### 示例代码

\`\`\`ts
const result = await tools.search({ query: 'design tokens' });
console.log(result.items.length);
\`\`\`

| 步骤 | 输出 | 检查 |
| --- | --- | --- |
| 读取 | 上下文摘要 | 是否覆盖约束 |
| 计划 | 任务列表 | 是否有依赖顺序 |
| 执行 | 变更文件 | 是否通过测试 |

参考 [完整指南](references/guide.md)。
`,
    },
  };
}

window.skillsFather = {
  detect: () => delay(600).then(() => agents),
  skills: (id: string) => delay(400).then(() => catalogs[id] ?? { source: 'agent', skills: [], presetSkills: [] }),
  readAgentSkill: async (_id: string, file: string) => mockPreview(file, '本机技能预览。'),
  revealAgentSkill: async () => {},
  trashAgentSkill: async () => false,
  importAgentSkill: () => delay(300).then(() => library),
  onAgentChanged: () => () => {},
  marketCategories: async () => [],
  searchMarket: () => delay(700).then(() => market),
  githubAvatar: async (author: string) => `https://github.com/${author}.png?size=64`,
  readMarketSkill: async (source: NonNullable<MarketSkill['install']>) => {
    const skill = market.find((item) => item.install === source);
    return mockPreview(skill?.name ?? 'SKILL.md', skill?.description ?? '');
  },
  library: () => delay(500).then(() => library),
  readLibrarySkill: async (id: string) => {
    const skill = library.skills.find((item) => item.id === id);
    return mockPreview(skill?.name ?? 'SKILL.md', skill?.description ?? '');
  },
  revealLibrarySkill: async () => {},
  trashLibrarySkill: async () => null,
  readPreviewFile: async () => ({ kind: 'text', text: '# 参考资料' }),
  closeSkillPreview: async () => {},
  openPreviewLink: async () => {},
  checkSkillUpdates: () => delay(300).then(() => skillUpdates),
  previewSkillUpdate: () => delay(600).then(() => ({
    status: 'available', token: 'tok', current: '2.2.1', latest: '2.3.0', localChanges: true,
    changes: [
      { path: 'SKILL.md', status: 'changed' as const },
      { path: 'references/design-system-guide.md', status: 'added' as const },
      { path: 'scripts/old-theme.py', status: 'removed' as const },
    ],
  })),
  discardSkillUpdate: () => Promise.resolve(),
  applySkillUpdate: () => delay(800).then(() => library),
  install: () => delay(800).then(() => library),
  editTag: () => delay(300).then(() => library),
  removeTag: () => delay(300).then(() => library),
  editSkillTag: () => delay(300).then(() => library),
  applyPreset: () => delay(600).then(() => library),
  onLibraryRestored: () => () => {},
  integrations: () => delay(200).then(() => ({ githubClientId: '', releaseRepository: updateBase.officialRepository })),
  saveIntegrations: (config: IntegrationConfig) => delay(300).then(() => config),
  updateStatus: () => Promise.resolve(update),
  onUpdateChanged: (listener: (status: UpdateStatus) => void) => {
    updateListeners.add(listener);
    return () => { updateListeners.delete(listener); };
  },
  checkUpdates: async () => {
    setUpdate({ ...updateBase, status: 'checking' });
    await delay(400);
    setUpdate({ ...exampleUpdate, status: 'available', action: 'download' });
  },
  downloadUpdate: async () => {
    setUpdate({ ...exampleUpdate, status: 'downloading', percent: 35 });
    await delay(800);
    setUpdate({ ...exampleUpdate, status: 'ready' });
  },
  installUpdate: async () => { setUpdate({ ...exampleUpdate, status: 'installing' }); },
  openRelease: () => delay(200).then(() => {}),
  backupStatus: () => delay(400).then(() => ({
    login: 'chenxiang', repository: 'skills-father-backup', lastBackup: null,
    lastSync: new Date(Date.now() - 3600_000 * 5).toISOString(), pendingAgents: [],
    device: null, working: null, notice: null,
  })),
  beginBackupLogin: () => delay(400).then(() => ({ login: null, repository: 'skills-father-backup', lastBackup: null, lastSync: null, pendingAgents: [], device: { code: 'ABCD-1234', expires: 0 }, working: null, notice: null })),
  cancelBackupLogin: () => delay(300).then(() => ({ login: null, repository: 'skills-father-backup', lastBackup: null, lastSync: null, pendingAgents: [], device: null, working: null, notice: null })),
  disconnectBackup: () => delay(300).then(() => ({ login: null, repository: 'skills-father-backup', lastBackup: null, lastSync: null, pendingAgents: [], device: null, working: null, notice: null })),
  runBackup: () => delay(900).then(() => ({ login: 'chenxiang', repository: 'skills-father-backup', lastBackup: new Date().toISOString(), lastSync: new Date().toISOString(), pendingAgents: [], device: null, working: null, notice: { kind: 'success', text: '备份完成' } })),
  restoreBackup: () => delay(900).then(() => library).then(() => ({ login: 'chenxiang', repository: 'skills-father-backup', lastBackup: null, lastSync: null, pendingAgents: [], device: null, working: null, notice: null })),
  openDeviceLogin: () => delay(200).then(() => {}),
  openBackupRepository: () => delay(200).then(() => {}),
} as unknown as Window['skillsFather'];

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <LanguageProvider><App /></LanguageProvider>
  </ThemeProvider>,
);
