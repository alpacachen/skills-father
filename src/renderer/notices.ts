import type { Language } from './i18n';

const english: Record<string, string> = {
  '找不到本机 SKILL.md。': 'Couldn’t find the local SKILL.md.',
  '找不到本机技能的原始文件。': 'Couldn’t find the original skill files.',
  '原始路径已指向技能库里的副本。': 'The original path now points to the library copy.',
  '本机技能缺少有效的技能名称。': 'The original skill needs a valid name in its Markdown metadata.',
  '本机技能文件已变化，请重试。': 'The original skill files changed. Try again.',
  '不能将技能库目录导入自身。': 'The library folder cannot be imported into itself.',
  '原始技能名称已变化，无法同步现有技能。': 'The original skill was renamed. It can’t be synced in place.',
  '找不到该技能文件。': 'Couldn’t find this skill file.',
  '技能预览已关闭。': 'The skill preview is closed.',
  '技能目录包含太多文件。': 'The skill folder contains too many files to preview.',
  'Skill 的上游版本标识无效。': 'The upstream skill revision is invalid.',
  '无法读取完整的 GitHub 技能目录。': 'Couldn’t read the complete GitHub skill directory.',
  '无法唯一匹配上游技能目录。': 'Couldn’t identify a single upstream skill directory.',
  '未找到同一发布者的 SkillHub 版本。': 'Couldn’t find a SkillHub version from the same publisher.',
  '无法恢复中断的技能更新。': 'Couldn’t recover an interrupted skill update.',
  '上游技能名称已变化，无法更新现有安装。': 'The upstream skill was renamed. This installation can’t be updated in place.',
  '请重新检查技能更新。': 'Check for skill updates again.',
  '请重新查看技能更新。': 'Open the update preview again.',
  '本机技能已变化，请重新查看更新。': 'The local skill changed. Open the update preview again.',
  '下载的更新已变化，请重新查看更新。': 'The downloaded update changed. Open the preview again.',
  '操作失败，请重试。': 'Something went wrong. Try again.',
  '该 Skill 暂无可用的安装来源。': 'This skill has no usable installation source.',
  'SkillHub 返回了未知的下载地址。': 'SkillHub returned an unrecognized download address.',
  '暂时无法下载该 Skill。': 'Couldn’t download this skill.',
  'Skill 包或文件超过大小限制。': 'The skill package or file exceeds the size limit.',
  '源压缩包包含太多文件。': 'The source archive contains too many files.',
  '在安装包中无法唯一定位此 Skill。': 'Couldn’t identify a single matching skill in the package.',
  'Skill 包包含不支持的文件路径或链接。': 'The skill package contains an unsupported file path or link.',
  'Skill 包包含重复路径。': 'The skill package contains duplicate paths.',
  'Skill 内容超过大小限制。': 'The skill content exceeds the size limit.',
  '请选择一个有效标签。': 'Choose one valid tag.',
  '请输入 1 到 32 个字符的标签名。': 'Enter a tag name between 1 and 32 characters.',
  '已有同名标签。': 'A tag with this name already exists.',
  '暂不支持向此 Agent 部署预设。': 'This agent doesn’t support presets yet.',
  '此 Agent 的技能目录指向共享目录，无法独立应用预设。': 'This agent’s skill folder points to a shared directory. Presets cannot be applied independently.',
  '当前技能库已有 Skills，恢复会覆盖现有内容。请在空技能库恢复。': 'Restore into an empty library to keep your existing skills safe.',
  '技能库目录已有文件，无法安全恢复。': 'The library folder already contains files. Restore requires an empty folder.',
  '库里已有同名 Skill，请选择其他来源。': 'A skill with this name is already in the library. Choose another source.',
  '找不到该标签。': 'This tag could not be found.',
  '仍有技能使用这个标签，请先为它们更换标签。': 'Some skills still use this tag. Move them to another tag first.',
  '找不到该 Skill。': 'This skill could not be found.',
  '只能移除 Agent 技能目录里的本机技能。': 'Only local skills inside the agent’s skill folders can be removed.',
  '只能接管 Agent 技能目录里的本机技能。': 'Only local skills inside the agent’s skill folders can be managed.',
  '此 Skill 位于多个 Agent 共用的目录，无法单独接管。': 'This skill is in a folder shared by multiple agents and can’t be managed for one agent.',
  '此 Skill 没有独立的目录，无法接管。': 'This skill needs its own folder before it can be managed.',
  '此 Agent 通过多个路径加载同一份 Skill，无法单独接管。': 'This agent loads the same skill from multiple paths and can’t manage just one.',
  '原安装和技能库里的内容不同，请先保留要接管的版本。': 'The original installation and the library copy differ. Keep the version you want to manage before trying again.',
  '无法恢复中断的技能接管。': 'Couldn’t recover an interrupted skill transfer.',
  '上一次技能接管的原文件尚未移到废纸篓。': 'The previous transfer still has original files waiting to be moved to the trash.',
  '技能文件已变化，请重新打开详情。': 'The skill files changed. Reopen the details and try again.',
  '无法将该技能移到系统废纸篓。': 'Couldn’t move this skill to the system trash.',
  '无法恢复中断的技能删除。': 'Couldn’t recover the interrupted skill removal.',
  '找不到该预设。': 'This preset could not be found.',
  '这个预设还没有 Skills。': 'This preset has no skills yet.',
  '技能库超出当前 GitHub 快照的大小限制。': 'The library exceeds the GitHub snapshot size limit.',
  '压缩快照超出 GitHub 单文件大小限制。': 'The compressed snapshot exceeds GitHub’s file size limit.',
  '备份文件超出大小限制。': 'The backup file exceeds the size limit.',
  '备份文件无法解压或格式不正确。': 'Couldn’t decompress the backup or recognize its format.',
  '备份内容损坏，或使用了当前应用无法识别的格式。': 'The backup is corrupted or uses a format this version can’t read.',
  '发行仓库请填写 owner/repo。': 'Enter the release repository in owner/repo format.',
  'GitHub OAuth Client ID 格式不正确。': 'The GitHub OAuth Client ID has an invalid format.',
  'GitHub 备份操作失败。': 'The GitHub backup operation failed.',
  'GitHub 登录已失效，请重新绑定。': 'GitHub sign-in has expired. Reconnect your account.',
  'GitHub 上的快照文件不受支持。': 'The snapshot file on GitHub is unsupported.',
  'GitHub 快照的大小不一致。': 'The GitHub snapshot size doesn’t match.',
  'GitHub 快照未完整下载。': 'The GitHub snapshot download was incomplete.',
  '本机技能库与已有备份一致。': 'Your local library matches the existing backup.',
  '远端备份已变更。可以在空技能库恢复，当前库和远端文件均已保留。': 'The remote backup has changed. Both copies were kept. You can restore it into an empty library.',
  '技能库已备份到最新状态。': 'Your backup is up to date.',
  'GitHub 未返回新的备份版本。': 'GitHub did not return the new backup revision.',
  '无法识别 GitHub 账号。': 'Couldn’t identify your GitHub account.',
  'GitHub 未确认已创建私有仓库。': 'GitHub didn’t confirm that a private repository was created.',
  '设备验证码已过期，请重新连接。': 'The device code has expired. Reconnect to get a new code.',
  'GitHub 授权未完成，请重新连接。': 'GitHub authorization wasn’t completed. Try reconnecting.',
  '无法读取本机保存的 GitHub 登录，请重新绑定。': 'Couldn’t read the saved GitHub credentials. Reconnect your account.',
  '私有仓库里还没有备份。': 'There is no backup in the private repository yet.',
  '请先填写启用了 Device Flow 的 GitHub OAuth Client ID。': 'Enter a GitHub OAuth Client ID with Device Flow enabled first.',
  '当前系统的凭据存储不可用。': 'The system credential store is unavailable.',
  '无法取得 GitHub 设备验证码。': 'Couldn’t get a GitHub device code.',
  '等待当前备份操作结束后再解除绑定。': 'Wait for the backup operation to finish before disconnecting.',
  '请先检测本机 Agent。': 'Scan for local agents first.',
};

const patterns = [
  [/^上游查询失败（HTTP (\d+)）。$/, 'Upstream lookup failed (HTTP $1).'],
  [/^路径已有其他文件，无法应用预设：(.+)$/, 'A file already exists at $1. Move it before applying this preset.'],
  [/^技能库里缺少 (.+) 的文件。$/, 'The library is missing files for $1.'],
  [/^链接已被替换：(.+)$/, 'The link at $1 has been replaced.'],
  [/^技能库文件名不适合跨平台恢复：(.+)$/, 'This library path cannot be restored on all platforms: $1'],
  [/^技能库包含无法备份的文件链接：(.+)$/, 'A file link in the library cannot be backed up: $1'],
  [/^GitHub 更新检查失败（HTTP (\d+)）。$/, 'GitHub update check failed (HTTP $1).'],
  [/^GitHub 请求失败（HTTP (\d+)）。$/, 'GitHub request failed (HTTP $1).'],
  [/^无法完成 GitHub 授权（HTTP (\d+)）。$/, 'GitHub authorization failed (HTTP $1).'],
  [/^配置的 GitHub 仓库 (.+) 需要是私有仓库。$/, 'The GitHub repository $1 must be private.'],
  [/^同名仓库 (.+) 已存在且公开，请将它设为私有后重试。$/, 'The repository $1 is public. Make it private and try again.'],
] as const;

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error:\s*/, '') : '操作失败，请重试。';
}

export function localizeNotice(message: string, language: Language) {
  if (!message || language === 'zh-CN') return message;
  if (Object.hasOwn(english, message)) return english[message];
  const restored = /^恢复了 (\d+) 个 Skill。(?: (.+) 的预设待应用。)?$/.exec(message);
  if (restored) return `Restored ${restored[1]} ${restored[1] === '1' ? 'skill' : 'skills'}.${restored[2] ? ` Presets are pending for ${restored[2].replaceAll('、', ', ')}.` : ''}`;
  const backedUp = /^已备份 (\d+) 个 Skill。$/.exec(message);
  if (backedUp) return `Backed up ${backedUp[1]} ${backedUp[1] === '1' ? 'skill' : 'skills'}.`;
  for (const [pattern, replacement] of patterns) {
    if (pattern.test(message)) return message.replace(pattern, replacement);
  }
  return message;
}
