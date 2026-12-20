const { gitSha, safePath, validRef } = require('./skill-package.cjs');
const { supportsPresetAgent } = require('./agents.cjs');
const { sharedMetadata } = require('./shared-presets.cjs');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const defaultTags = new Set(['development', 'review', 'design', 'writing', 'research', 'automation']);

function portableState(state, fail = () => { throw new Error('Invalid Skills Father library metadata.'); }) {
  const { tags, skills, presets } = state || {};
  if (!Array.isArray(tags) || !Array.isArray(skills) || !presets || Array.isArray(presets) || typeof presets !== 'object') fail();
  const tagIds = new Set();
  const tagNames = new Set();
  for (const tag of tags) {
    if (typeof tag?.id !== 'string' || (!defaultTags.has(tag.id) && !uuid.test(tag.id) && !/^saved(?:-[1-9]\d{0,8})?$/.test(tag.id))
      || typeof tag.name !== 'string' || !tag.name.trim() || tag.name.length > 32 || tagIds.has(tag.id)) fail();
    const name = tag.name.normalize('NFKC').toLowerCase();
    if (tagNames.has(name)) fail();
    tagIds.add(tag.id);
    tagNames.add(name);
  }
  const { fields, groups: subscribed } = sharedMetadata(state, tagIds, fail);
  const skillIds = new Set();
  const skillNames = new Set();
  const sourceKeys = new Set();
  for (const skill of skills) {
    if (typeof skill?.id !== 'string' || !uuid.test(skill.id) || skillIds.has(skill.id)
      || typeof skill.name !== 'string' || !skillName.test(skill.name) || !safePath(skill.name) || skill.name.length > 64 || skillNames.has(skill.name)
      || typeof skill?.key !== 'string' || !skill.key || sourceKeys.has(skill.key) || typeof skill.description !== 'string'
      || !Array.isArray(skill.tags) || !skill.tags.length
      || skill.tags.some((tag) => !tagIds.has(tag) && !subscribed.get(tag)?.includes(skill.id))) fail();
    if (skill.marketplace !== undefined && skill.marketplace !== 'skills-sh'
      || skill.locked !== undefined && typeof skill.locked !== 'boolean'
      || skill.ignored !== undefined && (typeof skill.ignored !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(skill.ignored))) fail();
    const origin = skill.origin;
    if (origin !== undefined && (!origin || typeof origin !== 'object' || Array.isArray(origin)
      || origin.version !== undefined && (typeof origin.version !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(origin.version))
      || origin.ref !== undefined && !validRef(origin.ref)
      || origin.explicit !== undefined && typeof origin.explicit !== 'boolean'
      || origin.folder !== undefined && (typeof origin.folder !== 'string' || origin.folder && !safePath(origin.folder))
      || origin.revision !== undefined && (typeof origin.revision !== 'string' || !gitSha.test(origin.revision))
      || origin.tree !== undefined && (typeof origin.tree !== 'string' || !gitSha.test(origin.tree))
      || origin.digest !== undefined && (typeof origin.digest !== 'string' || !/^[a-f0-9]{64}$/.test(origin.digest)))) fail();
    skillIds.add(skill.id);
    skillNames.add(skill.name);
    sourceKeys.add(skill.key);
  }
  for (const members of subscribed.values()) if (members.some((id) => !skillIds.has(id))) fail();
  for (const [agent, groups] of Object.entries(presets)) {
    if (!supportsPresetAgent(agent) || !groups || Array.isArray(groups) || typeof groups !== 'object') fail();
    for (const [tag, members] of Object.entries(groups)) {
      if (!Array.isArray(members) || members.some((id) => !skillIds.has(id))) fail();
      if (!tagIds.has(tag)) {
        const expected = subscribed.get(tag);
        if (!expected || expected.length !== members.length || expected.some((id) => !members.includes(id))) fail();
      }
    }
  }
  return { tags, skills: skills.map(({ localSource, sourceHint, updateSource, ...skill }) => skill), presets, ...fields };
}

module.exports = { portableState };
