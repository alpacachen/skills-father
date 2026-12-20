// Design review preview — mock window.skillsFather for browser screenshotting.
// NOT part of the app; dev-only harness.
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LanguageProvider } from './i18n';
import { ThemeProvider } from './theme';
import type { BackupStatus, Comparison, Impact, ImportSession, Placement, Catalog, Library, MarketSkill, SkillUpdate, UpdateStatus } from '../shared/types';
import './styles.css';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const updateBase = { current: '0.1.1' };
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
      { id: 's3', name: 'ui-review', description: 'Design systems, brand identity, and image prompts.', path: '~/.codex/skills/ui-review', presets: [{ id: 'design', name: 'Design' }] },
    ],
    skills: [
      { name: 'table-insights', description: 'Market data, research, and company filings.', path: '~/.codex/skills/table-insights' },
      { name: 'news-digest', description: 'Collect and deduplicate news by topic.', path: '~/.codex/skills/news-digest', manual: true },
      { name: 'task-router', description: 'Run tasks in separate workers and collect the results.', path: '~/.codex/skills/task-router' },
      { name: 'workspace-tools', description: 'Manage worktrees, terminals, and repositories.', path: '~/.codex/skills/workspace-tools' },
      { name: 'report', description: 'Collect diagnostic information for a GitHub issue.', path: '~/.codex/skills/report', enabled: false },
    ],
  },
  opencode: {
    source: 'files',
    presetSkills: [],
    skills: [
      { name: 'ui-review', description: 'Review design systems and interfaces.', path: '~/.config/opencode/skills/ui-review' },
      { name: 'table-insights', description: 'Browse market data.', path: '~/.config/opencode/skills/table-insights' },
    ],
  },
  claude: { source: 'agent', presetSkills: [], skills: [{ name: 'brand-master', description: 'Plan a brand identity.', path: '~/.claude/skills/brand-master' }] },
  gemini: { source: 'agent', presetSkills: [], skills: [] },
};

const tags = [
  { id: 'development', name: 'Development' },
  { id: 'design', name: 'Design' },
  { id: 'research', name: 'Research and data' },
];

const library: Library = {
  tags,
  skills: [
    { id: 's5', updateSource: null, key: 'local:s5', name: 'weekly-log', description: 'Write a weekly summary from team notes.', tags: ['research'] },
    { id: 's1', updateSource: 'GitHub', key: 'github:anthropics/skills/prompt-engineering', name: 'prompt-engineering', description: 'Structured prompts and templates.', tags: ['development'], publisher: 'anthropics/skills', githubAuthor: 'anthropics' },
    { id: 's2', updateSource: 'skills.sh', key: 'github:anthropics/skills/artifacts-builder', name: 'artifacts-builder', description: 'Build interactive artifacts.', tags: ['development'], publisher: 'anthropics/skills', githubAuthor: 'anthropics' },
    { id: 's3', updateSource: 'SkillHub', key: 'skillhub:@example/ui-review', name: 'ui-review', description: 'Manage design tokens and themes.', tags: ['design'], publisher: '@example/ui-review' },
    { id: 's4', updateSource: 'SkillHub', key: 'skillhub:@example/table-insights', name: 'table-insights', description: 'Market data terminal.', tags: ['research'], publisher: '@example/table-insights' },
  ],
  presets: { codex: { design: ['s3'] }, opencode: {} },
  configuredAgents: [{ id: 'codex', name: 'Codex' }],
  deployed: { codex: ['s3'], opencode: [] },
};

const market: MarketSkill[] = [
  { name: 'pdf', description: 'Fill out PDF forms, extract data, and merge documents.', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 48213, install: { provider: 'skillhub', name: 'pdf', version: '1.4.2' } },
  { name: 'brand-voice', description: 'Write in your brand voice everywhere.', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 31504, install: { provider: 'skillhub', name: 'brand-voice', version: '2.0.0' } },
  { name: 'canvas-design', description: 'Design posters and visual content.', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 22160, install: { provider: 'skillhub', name: 'canvas-design', version: '0.9.7' } },
  { name: 'docx', description: 'Create and edit Word documents.', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 19871, install: { provider: 'skillhub', name: 'docx', version: '1.2.0' } },
  { name: 'xlsx', description: 'Work with spreadsheets and formulas.', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 15038, install: { provider: 'skillhub', name: 'xlsx', version: '1.1.3' } },
  { name: 'webapp-testing', description: 'Test web apps with Playwright.', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 12490, install: { provider: 'skillhub', name: 'webapp-testing', version: '3.1.0' } },
  { name: 'mcp-builder', description: 'Create MCP servers with best practices.', publisher: 'anthropics/skills', githubAuthor: 'anthropics', popularity: 9802, install: { provider: 'skillhub', name: 'mcp-builder', version: '2.4.1' } },
  { name: 'slack-gif-cto', description: 'Create custom Slack GIFs.', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 6420, install: { provider: 'skillhub', name: 'slack-gif-cto', version: '0.6.2' } },
  { name: 'internal-docs', description: 'Search internal documentation.', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 5130, install: { provider: 'skillhub', name: 'internal-docs', version: '1.0.8' } },
  { name: 'brand-guidelines', description: 'Apply brand guidelines to assets.', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 4871, install: { provider: 'skillhub', name: 'brand-guidelines', version: '1.3.0' } },
  { name: 'frontend-pretty', description: 'Make web pages beautiful.', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 3954, install: { provider: 'skillhub', name: 'frontend-pretty', version: '2.2.0' } },
  { name: 'theme-factory', description: 'Manage themes and design tokens.', publisher: 'workflows/skills', githubAuthor: 'workflows', popularity: 3407, install: { provider: 'skillhub', name: 'theme-factory', version: '1.8.1' } },
];

const skillUpdates: SkillUpdate[] = [
  { id: 's1', status: 'available', current: 'bf50323', latest: '51eeb61' },
  { id: 's2', status: 'available', current: 'c174567', latest: '5228aba' },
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

${description} This skill breaks a workflow into steps with verifiable results.

## When to use it

- Organize a long document with a consistent process
- Share the same method across agents
- Turn team conventions into executable instructions

## Workflow

1. Read the project context and confirm the goal and constraints
2. Make a plan and verify its assumptions
3. Make the changes and run checks

> Keep the changes reversible.

### Example

\`\`\`ts
const result = await tools.search({ query: 'design tokens' });
console.log(result.items.length);
\`\`\`

| Step | Output | Check |
| --- | --- | --- |
| Read | Context summary | Covers constraints |
| Plan | Task list | Orders dependencies |
| Execute | Changed files | Passes tests |

See the [full guide](references/guide.md).
`,
    },
  };
}

const placement: Placement = {
  agent: 'codex', agentName: 'Codex CLI', id: 's3', skill: 'ui-review',
  path: '~/.codex/skills/ui-review', action: 'linked', discovery: 'found',
};
const impact: Impact = { stamp: 'example', blocked: false, changes: [{ ...placement, action: 'add' }] };
const exampleFiles: Comparison = {
  changes: [{ path: 'SKILL.md', status: 'changed' }],
  diffs: [{ path: 'SKILL.md', status: 'changed', kind: 'text', lines: [
    { kind: 'remove', before: 1, text: 'Check the document.' },
    { kind: 'add', after: 1, text: 'Check the document and its references.' },
  ] }],
};
const exampleVersion = { ...exampleFiles, token: 'preview', localChanges: false };
const exampleImport: ImportSession = {
  kind: 'file', token: 'example', entries: [
    { id: 'notes', name: 'notes', description: 'Organize your notes.' },
    { id: 'ui-review', name: 'ui-review', description: 'Inspect design tokens.' },
  ], issues: [],
};
const exampleSync: BackupStatus = {
  configured: true, reauthorizationRequired: false, login: 'example', repository: 'skills-father-backup', needsFirstSync: false,
  lastSync: new Date(Date.now() - 3600_000 * 5).toISOString(), pendingAgents: [], review: null, history: [],
  device: null, working: null, notice: null,
};

const previewUrl = 'https://github.com/example/skills-father-public';
let previewTags: string[] = [];
let previewOwner = '';
let removing = false;
window.skillsFather = {
  previewPublication: async (ids) => {
    previewTags = ids;
    const presets = tags.filter((tag) => ids.includes(tag.id)).map((tag) => ({
      ...tag, skills: library.skills.filter((skill) => skill.tags[0] === tag.id)
        .map(({ name, key }) => ({ name, source: name === 'ui-review' ? 'bundled' : key })),
    }));
    const files = ids.includes('design') ? ['skills/ui-review/SKILL.md', 'skills/ui-review/examples.md'] : [];
    return { token: 'example', url: previewUrl, tags: ids, creating: !library.sharing, presets, files };
  },
  publish: async () => {
    library.sharing = { owner: 'example', privateId: 42, publicId: 43, tags: previewTags };
    exampleSync.publication = { state: 'published', url: previewUrl };
    return { ...exampleSync };
  },
  previewSubscription: async (input, remove = false) => {
    previewOwner = input.replace(/^https:\/\/github\.com\/|^@/, '').split('/')[0];
    removing = remove;
    const existing = !!library.subscriptions?.some(({ owner }) => owner === previewOwner);
    const skills = library.skills.slice(0, 3).map(({ name, key }) => ({ name, source: key }));
    return { token: 'example', owner: previewOwner, existing, remove, current: existing && !remove, groupChanges: [],
      presets: remove ? [] : [{ id: 'tools', name: 'Studio tools', skills }],
      added: existing ? [] : skills.map(({ name }) => name), removed: remove ? skills.map(({ name }) => name) : [],
      uninstall: [], modified: [], impact: { ...impact, changes: [] } };
  },
  confirmSubscription: async () => {
    library.subscriptions = (library.subscriptions || []).filter(({ owner }) => owner !== previewOwner);
    if (!removing) library.subscriptions.push({ owner: previewOwner, ownerId: 1, repoId: 2, digest: 'example', revision: 'example',
      groups: [{ id: previewOwner + '-tools', remoteId: 'tools', name: 'Studio tools', members: ['s1', 's2', 's3'] }] });
    return { ...library };
  },
  checkSubscriptions: async () => library.subscriptions?.map(({ owner }) => ({ owner, status: 'current' })) ?? [],
  usage: async (id) => !id || id === placement.id ? [placement] : [],
  previewChange: async () => impact,
  commitChange: async () => library,
  organize: async () => ({ ...exampleImport, kind: 'organize' }),
  inspectFile: async () => exampleImport,
  inspectRepository: async () => ({ ...exampleImport, kind: 'github' }),
  dropImport: async () => exampleImport,
  previewImport: async () => impact,
  applyImport: async () => library,
  closeImport: async () => {},
  readImport: async (_, name) => mockPreview(name, 'Example'),
  compareImports: async () => exampleFiles,
  cleanBroken: async () => false,
  sourceHints: async () => [{ repo: 'example/skills' }],
  previewSource: async () => exampleVersion,
  attachSource: async () => library,
  versions: async () => [{ token: 'example', reason: 'update', savedAt: new Date().toISOString() }],
  previewRestore: async () => exampleVersion,
  versionChanges: async () => exampleFiles,
  applyUpdates: async () => library,
  setUpdatePolicy: async () => library,
  repositoryFolders: async (repo) => ({ repo, folders: [] }),
  onSyncStatusChanged: () => () => {},
  syncReview: async () => ({ files: [], conflicts: [], references: [], fullSkills: [], grouped: [] }),
  compareSync: async () => exampleFiles.diffs[0],
  approveSync: async () => exampleSync,
  exportSyncCopy: async () => false,
  openSyncCopies: async () => {},
  detect: () => delay(600).then(() => agents),
  skills: (id: string) => delay(400).then(() => catalogs[id] ?? { source: 'agent', skills: [], presetSkills: [] }),
  readAgentSkill: async (_id: string, file: string) => mockPreview(file, 'Preview a local skill.'),
  revealAgentSkill: async () => {},
  trashAgentSkill: async () => false,
  onAgentChanged: () => () => {},
  marketCategories: async () => [],
  searchMarket: () => delay(700).then(() => ({ skills: market, next: null })),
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
  readPreviewFile: async () => ({ kind: 'text', text: '# Reference' }),
  closeSkillPreview: async () => {},
  openPreviewLink: async () => {},
  checkSkillUpdates: () => delay(300).then(() => skillUpdates),
  previewSkillUpdate: () => delay(600).then(() => ({
    status: 'available', token: 'tok', current: '2.2.1', latest: '2.3.0', localChanges: true,
    ...exampleFiles,
  })),
  readUpdateDiff: async (_, file) => exampleFiles.diffs.find((diff) => diff.path === file) ?? { kind: 'binary' },
  discardSkillUpdate: () => Promise.resolve(),
  applySkillUpdate: () => delay(800).then(() => library),
  install: () => delay(800).then(() => library),
  editTag: () => delay(300).then(() => library),
  removeTag: () => delay(300).then(() => library),
  onLibraryRestored: () => () => {},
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
  openFeedback: async () => {},
  backupStatus: () => delay(400).then(() => exampleSync),
  beginBackupLogin: async () => ({ ...exampleSync, login: null, device: { code: 'ABCD-1234', expires: 0 } }),
  cancelBackupLogin: async () => ({ ...exampleSync, login: null }),
  disconnectBackup: async () => ({ ...exampleSync, login: null }),
  syncLibrary: async () => ({ ...exampleSync, lastSync: new Date().toISOString(), notice: { kind: 'success', text: 'Library synced.' } }),
  openLibraryFolder: async () => {},
  openDeviceLogin: () => delay(200).then(() => {}),
  openBackupRepository: () => delay(200).then(() => {}),
};

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <LanguageProvider><App /></LanguageProvider>
  </ThemeProvider>,
);
