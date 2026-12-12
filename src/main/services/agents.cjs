const path = require('node:path');
const localizedAgentNames = require('../locales/agent-names.json');

const configHome = ({ home, env }) => env.XDG_CONFIG_HOME || path.join(home, '.config');
const homeOf = ({ home, env }, key, fallback) => env[key] || path.join(home, fallback);
const shared = '.agents/skills';
const configShared = (context) => path.join(configHome(context), 'agents', 'skills');
const claude = (context) => path.join(homeOf(context, 'CLAUDE_CONFIG_DIR', '.claude'), 'skills');
const codex = (context) => path.join(homeOf(context, 'CODEX_HOME', '.codex'), 'skills');
const dsh = (context) => path.join(homeOf(context, 'DSH_HOME', '.dsh'), 'skills');
const copilot = (context) => path.join(homeOf(context, 'COPILOT_HOME', '.copilot'), 'skills');
const minimax = ({ home, env }) => {
  const profile = env.MINIMAX_PROFILE?.trim();
  const suffix = /^[a-z0-9][a-z0-9_-]*$/i.test(profile || '') && profile !== 'default' ? `-${profile}` : '';
  return path.join(home, `.minimax${suffix}`, 'skills');
};

// Installation evidence, readable skill directories, and the private preset destination.
// Reference data: Skills Manager's tool_adapters.rs and Vercel Skills' agent definitions.
const agents = [
  { id: 'codex', name: 'Codex', cli: ['codex'], apps: ['Codex'], root: codex, scans: [shared] },
  { id: 'claude', name: 'Claude Code', cli: ['claude'], extensions: ['anthropic.claude-code'], root: claude },
  { id: 'opencode', name: 'OpenCode', cli: ['opencode'], apps: ['OpenCode'], root: (c) => path.join(c.env.OPENCODE_CONFIG_DIR || path.join(configHome(c), 'opencode'), 'skills'), scans: [shared, claude], flat: true },
  { id: 'cursor', name: 'Cursor', cli: ['cursor-agent', 'cursor'], apps: ['Cursor'], root: '.cursor/skills', scans: [shared, claude, codex] },
  { id: 'gemini', name: 'Gemini CLI', cli: ['gemini'], root: (c) => path.join(homeOf(c, 'GEMINI_CLI_HOME', ''), '.gemini', 'skills'), scans: [shared] },
  { id: 'copilot', name: 'GitHub Copilot', cli: ['copilot'], extensions: ['github.copilot-chat', 'github.copilot'], root: copilot, scans: [shared, '.github/skills', '.claude/skills'] },
  { id: 'dsh', name: 'DeepSeek Harness', cli: ['dsh'], apps: ['DeepSeek Harness'], root: dsh, scans: [(c) => path.join(homeOf(c, 'DSH_AGENTS_HOME', '.agents'), 'skills')], flat: true },
  { id: 'minimax', name: 'MiniMax Code', cli: ['mcode'], apps: ['MiniMax Code'], root: minimax, scans: [shared] },
  { id: 'windsurf', name: 'Windsurf', cli: ['windsurf'], apps: ['Windsurf'], root: '.codeium/windsurf/skills', scans: [shared] },
  { id: 'antigravity', name: 'Antigravity', cli: ['agy', 'antigravity'], apps: ['Antigravity', 'Antigravity IDE'], root: '.gemini/config/skills', scans: ['.gemini/antigravity/skills', shared] },
  { id: 'qwen', name: 'Qwen Code', cli: ['qwen', 'qwen-code'], root: '.qwen/skills', scans: [shared] },
  { id: 'kimi', name: 'Kimi Code CLI', cli: ['kimi', 'kimi-code'], root: (c) => path.join(homeOf(c, 'KIMI_CODE_HOME', '.kimi-code'), 'skills'), scans: [shared, '.kimi/skills'], flat: true },
  { id: 'droid', name: 'Factory Droid', cli: ['droid'], root: '.factory/skills', scans: [shared] },
  { id: 'kiro', name: 'Kiro', cli: ['kiro-cli', 'kiro'], apps: ['Kiro'], root: '.kiro/skills', scans: [shared] },
  { id: 'goose', name: 'Goose', cli: ['goose'], apps: ['Goose'], root: (c) => path.join(configHome(c), 'goose', 'skills'), scans: [shared] },
  { id: 'pi', name: 'Pi', cli: ['pi'], root: (c) => path.join(homeOf(c, 'PI_CODING_AGENT_DIR', '.pi/agent'), 'skills'), scans: [shared] },
  { id: 'omp', name: 'Oh My Pi', cli: ['omp'], root: '.omp/agent/skills' },
  { id: 'cline', name: 'Cline', cli: ['cline'], extensions: ['saoudrizwan.claude-dev'], scans: [shared, '.cline/skills'] },
  { id: 'roo', name: 'Roo Code', cli: ['roo'], extensions: ['rooveterinaryinc.roo-cline'], root: '.roo/skills' },
  { id: 'kilo', name: 'Kilo Code', cli: ['kilo', 'kilocode'], apps: ['Kilo', 'Kilo Code'], extensions: ['kilocode.kilo-code'], root: '.kilo/skills', scans: ['.kilocode/skills', shared] },
  { id: 'continue', name: 'Continue', cli: ['cn', 'continue'], extensions: ['continue.continue'], root: '.continue/skills' },
  { id: 'trae', name: 'TRAE', cli: ['trae'], apps: ['TRAE'], root: '.trae/skills' },
  { id: 'trae-cn', name: 'TRAE CN', cli: ['trae-cn'], apps: ['TRAE CN', 'Trae CN'], windows: ['TRAE CN/TRAE.exe'], root: '.trae-cn/skills' },
  { id: 'codebuddy', name: 'CodeBuddy', cli: ['codebuddy'], apps: ['CodeBuddy', 'CodeBuddy IDE'], root: '.codebuddy/skills' },
  { id: 'qoder', name: 'Qoder', cli: ['qoder'], apps: ['Qoder'], root: '.qoder/skills' },
  { id: 'qoder-cn', name: 'Qoder CN', cli: ['qoder-cn'], apps: ['Qoder CN'], root: '.qoder-cn/skills' },
  { id: 'devin', name: 'Devin', cli: ['devin'], apps: ['Devin'], root: (c) => path.join(configHome(c), 'devin', 'skills') },
  { id: 'aider-desk', name: 'AiderDesk', cli: ['aider-desk'], apps: ['AiderDesk', 'Aider Desk'], root: '.aider-desk/skills' },
  { id: 'crush', name: 'Crush', cli: ['crush'], root: (c) => path.join(configHome(c), 'crush', 'skills') },
  { id: 'amp', name: 'Amp', cli: ['amp'], extensions: ['sourcegraph.amp'], scans: [shared, configShared] },
  { id: 'warp', name: 'Warp', cli: ['warp'], apps: ['Warp'], scans: [shared] },
  { id: 'zed', name: 'Zed', cli: ['zed'], apps: ['Zed', 'Zed Preview'], windows: ['Zed/zed.exe'], scans: [shared] },
  { id: 'openhands', name: 'OpenHands', cli: ['openhands'], root: '.openhands/skills' },
  { id: 'deepagents', name: 'Deep Agents', cli: ['deepagents', 'deepagents-cli'], root: '.deepagents/agent/skills' },
  { id: 'augment', name: 'Augment Code', cli: ['auggie'], extensions: ['augment.vscode-augment'], root: '.augment/skills' },
  { id: 'junie', name: 'Junie', cli: ['junie'], root: '.junie/skills' },
  { id: 'grok', name: 'Grok Build', cli: ['grok'], root: (c) => path.join(homeOf(c, 'GROK_HOME', '.grok'), 'skills') },
  { id: 'vibe', name: 'Mistral Vibe', cli: ['vibe'], root: (c) => path.join(homeOf(c, 'VIBE_HOME', '.vibe'), 'skills') },
  { id: 'iflow', name: 'iFlow CLI', cli: ['iflow'], root: '.iflow/skills' },
  { id: 'lingma', name: localizedAgentNames.lingma, cli: ['lingma'], apps: ['Lingma', localizedAgentNames.lingma], root: '.lingma/skills' },
  { id: 'gitlab-duo', name: 'GitLab Duo CLI', cli: ['glab-duo', 'duo-cli'],
    root: (c) => path.join(c.platform === 'win32' ? path.join(c.env.APPDATA || path.join(c.home, 'AppData', 'Roaming'), 'GitLab', 'duo')
      : c.env.GLAB_CONFIG_DIR || (c.env.XDG_CONFIG_HOME ? path.join(c.env.XDG_CONFIG_HOME, 'gitlab', 'duo') : path.join(c.home, '.gitlab', 'duo')), 'skills'),
    scans: [shared] },
  { id: 'bob', name: 'IBM Bob', cli: ['bob'], apps: ['IBM Bob', 'Bob IDE'], root: '.bob/skills' },
  { id: 'cortex', name: 'Cortex Code', cli: ['cortex', 'cortex-code'], root: '.snowflake/cortex/skills' },
  { id: 'command-code', name: 'Command Code', cli: ['commandcode'], root: '.commandcode/skills' },
  { id: 'firebender', name: 'Firebender', cli: ['firebender'], apps: ['Firebender'], root: '.firebender/skills' },
  { id: 'replit', name: 'Replit', apps: ['Replit'], cli: ['replit'], scans: [configShared] },
  { id: 'kode', name: 'Kode', cli: ['kode'], root: '.kode/skills' },
  { id: 'mcpjam', name: 'MCPJam', cli: ['mcpjam'], apps: ['MCPJam'], root: '.mcpjam/skills' },
  { id: 'mux', name: 'Mux', cli: ['mux'], apps: ['Mux'], root: '.mux/skills' },
  { id: 'neovate', name: 'Neovate', cli: ['neovate'], root: '.neovate/skills' },
  { id: 'pochi', name: 'Pochi', cli: ['pochi'], root: '.pochi/skills' },
  { id: 'zcode', name: 'ZCode', cli: ['zcode'], apps: ['ZCode'], root: '.zcode/skills' },
  { id: 'zencoder', name: 'Zencoder', cli: ['zencoder'], extensions: ['zencoderai.zencoder'], root: '.zencoder/skills' },
  { id: 'adal', name: 'AdaL', cli: ['adal'], root: '.adal/skills' },
  { id: 'workbuddy', name: 'WorkBuddy', cli: ['workbuddy'], apps: ['WorkBuddy'], root: '.workbuddy/skills' },
  { id: 'workbuddy-ai', name: 'WorkBuddy AI', apps: ['WorkBuddy AI'], root: '.workbuddy-ai/skills' },
  { id: 'openclaw', name: 'OpenClaw', cli: ['openclaw'], apps: ['OpenClaw'], root: (c) => path.join(homeOf(c, 'OPENCLAW_STATE_DIR', '.openclaw'), 'skills') },
  { id: 'hermes', name: 'Hermes Agent', cli: ['hermes'], apps: ['Hermes Agent'], root: (c) => path.join(homeOf(c, 'HERMES_HOME', '.hermes'), 'skills') },
  { id: 'qclaw', name: 'QClaw', apps: ['QClaw'], root: '.qclaw/skills' },
  { id: 'easyclaw', name: 'EasyClaw', cli: ['easyclaw'], apps: ['EasyClaw'], root: '.easyclaw/skills' },
  { id: 'autoclaw', name: 'AutoClaw', cli: ['autoclaw'], apps: ['AutoClaw'], root: '.openclaw-autoclaw/skills' },
];

const byId = new Map(agents.map((agent) => [agent.id, agent]));

function resolveRoot(root, context) {
  if (!root) return null;
  return typeof root === 'function' ? root(context) : path.join(context.home, root);
}

function deploymentRoot(id, context) {
  return resolveRoot(byId.get(id)?.root, context);
}

function diskRoots(id, context) {
  const agent = byId.get(id);
  return [...new Set([deploymentRoot(id, context), ...(agent?.scans || []).map((root) => resolveRoot(root, context))].filter(Boolean))];
}

function sharedSkillRoots(context) {
  return [resolveRoot(shared, context), configShared(context), path.join(homeOf(context, 'DSH_AGENTS_HOME', '.agents'), 'skills')];
}

const supportsPresetAgent = (id) => Boolean(byId.get(id)?.root);
const allowsFlatSkills = (id) => byId.get(id)?.flat === true;

// An enabled preset can have zero members. An empty agent record, on the
// other hand, is left behind by older clients after the last toggle.
function configuredAgents(presets) {
  return agents.filter(({ id, root }) => root && Object.keys(presets[id] || {}).length)
    .map(({ id, name }) => ({ id, name }));
}

module.exports = { agents, allowsFlatSkills, configuredAgents, deploymentRoot, diskRoots, sharedSkillRoots, supportsPresetAgent };
