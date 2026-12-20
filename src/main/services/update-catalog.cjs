const fs = require('node:fs/promises');
const path = require('node:path');
const { normalizeSkillHubIcon, normalizeUpstreamUrl, skillPresentation, sourceKey } = require('./skill-package.cjs');
const { readSkillFiles, updateSource } = require('./skill-updates.cjs');

const backgroundFreshness = 5 * 60 * 1000;
const originKey = (skill) => JSON.stringify([skill.key, skill.origin, skill.locked, skill.ignored]);
const releaseKey = (offer) => offer?.origin?.version || offer?.origin?.tree || offer?.origin?.revision || offer?.latest;
function version(origin) {
  if (origin?.version) return /^[a-f0-9]{64}$/.test(origin.version) ? origin.version.slice(0, 7) : origin.version;
  return (origin?.tree || origin?.revision)?.slice(0, 7);
}

function createUpdateCatalog({ root, serialize, read, save, makeLookup, fetchSkill, loadLocal, skillPath }) {
  let checking;
  let checkingInBackground;
  let offers = new Map();

  async function loadCandidate(offer, directory) {
    const metadata = offer.localSource ? await loadLocal(offer.localSource, directory) : await fetchSkill(offer.source, directory);
    if (metadata.name !== offer.name) throw new Error(offer.localSource
      ? 'The original skill was renamed. It can’t be synced in place.'
      : 'The upstream skill was renamed. This installation can’t be updated in place.');
    const contents = await readSkillFiles(directory);
    return { metadata, contents, origin: { ...offer.origin, digest: contents.digest } };
  }

  function trackedSkills(state) {
    return state.skills.filter((skill) => updateSource(skill) !== null);
  }

  // These two paths have already verified a live content hash during the install.
  // Do not immediately re-download every attachment or look up the same Git tree.
  function rememberDownload(skill) {
    const liveWebsite = skill.key.startsWith('well-known:') && skill.origin?.version;
    const liveTree = skill.key.startsWith('github:') && skill.origin?.tree && !skill.origin.revision;
    if (!liveWebsite && !liveTree) return;
    const current = version(skill.origin);
    offers.set(skill.id, { id: skill.id, name: skill.name, base: originKey(skill),
      status: 'current', current, latest: current, checkedAt: Date.now() });
  }

  async function checkUpdates(background, lookup = makeLookup(undefined, { background })) {
    const skills = trackedSkills(await serialize(read));
    const results = new Map();
    const baselines = [];
    const skillHubSources = new Map();
    for (let offset = 0; offset < skills.length; offset += 3) {
      await Promise.all(skills.slice(offset, offset + 3).map(async (skill) => {
        try {
          if (skill.locked) {
            results.set(skill.id, { id: skill.id, status: 'locked', current: version(skill.origin) });
            return;
          }
          const previous = offers.get(skill.id);
          const base = originKey(skill);
          if (background && previous?.base === base && previous.name === skill.name
              && previous.checkedAt + backgroundFreshness > Date.now()) {
            results.set(skill.id, previous);
            return;
          }
          const offer = { ...await lookup(skill), id: skill.id, name: skill.name, base, checkedAt: Date.now() };
          if (offer.source?.provider === 'skillhub') skillHubSources.set(skill.id, offer.source);
          if (offer.status === 'compare') {
            // Only old installs without a verifiable revision need to download for a comparison.
            if (previous?.status === 'available' && previous.base === offer.base
              && JSON.stringify(previous.origin) === JSON.stringify(offer.origin)) {
              offer.status = 'available';
            } else {
              const temp = await fs.mkdtemp(path.join(root, '.compare-'));
              try {
                const candidate = await loadCandidate(offer, temp);
                const current = await readSkillFiles(skillPath(skill));
                if (candidate.contents.digest === current.digest) {
                  baselines.push({ ...offer, origin: candidate.origin });
                  offer.status = 'current';
                  offer.current = offer.latest;
                } else offer.status = 'available';
              } finally {
                await fs.rm(temp, { recursive: true, force: true });
              }
            }
          }
          results.set(skill.id, offer);
        } catch (error) {
          results.set(skill.id, { id: skill.id, status: 'unavailable', error: error.message });
        }
      }));
    }
    const retry = await serialize(async () => {
      const state = await read();
      // Network requests run outside the mutation queue. If the list or the
      // installed revision changed, don't publish a stale shared result.
      const installed = trackedSkills(state);
      const checked = new Map(skills.map((skill) => [skill.id, skill]));
      if (installed.some((skill) => {
        const old = checked.get(skill.id);
        return !old || old.key !== skill.key || originKey(old) !== originKey(skill);
      })) return true;

      let changed = false;
      for (const baseline of baselines) {
        const skill = state.skills.find(({ id }) => id === baseline.id);
        if (!skill || originKey(skill) !== baseline.base) continue;
        const current = await readSkillFiles(skillPath(skill)).catch(() => null);
        if (!current || current.digest !== baseline.origin.digest) {
          results.delete(skill.id);
          continue;
        }
        skill.origin = baseline.origin;
        changed = true;
      }
      const installedIds = new Set(state.skills.map(({ id }) => id));
      for (const id of results.keys()) if (!installedIds.has(id)) results.delete(id);
      for (const skill of state.skills) {
        const source = skillHubSources.get(skill.id);
        const iconUrl = normalizeSkillHubIcon(source?.iconUrl);
        const upstreamUrl = normalizeUpstreamUrl(source?.upstreamUrl);
        if (source && sourceKey(source) === skill.key && (
          (iconUrl && skill.iconUrl !== iconUrl) || (upstreamUrl && skill.upstreamUrl !== upstreamUrl)
        )) {
          if (iconUrl) skill.iconUrl = iconUrl;
          if (upstreamUrl) skill.upstreamUrl = upstreamUrl;
          changed = true;
        }
        const result = results.get(skill.id);
        if (result?.status === 'available' && result.base !== originKey(skill)) {
          results.delete(skill.id);
        } else if (result && source) {
          result.presentation = skillPresentation(skill.key, skill.upstreamUrl, skill.iconUrl);
        }
      }
      if (changed) await save(state);
      offers = results;
      return false;
    });
    if (retry) return checkUpdates(background, lookup);
    return skills.flatMap(({ id, ignored }) => {
      const result = results.get(id);
      if (!result) return [];
      const { current, latest, error, presentation } = result;
      const status = result.status === 'available' && ignored && ignored === releaseKey(result)
        ? 'ignored' : result.status;
      return [{ id, status, current, latest, error, presentation }];
    });
  }

  function check(mode) {
    const background = mode === 'background';
    if (checking && checkingInBackground && !background) return checking.then(() => check());
    if (!checking) {
      checkingInBackground = background;
      checking = checkUpdates(background).finally(() => { checking = null; });
    }
    return checking;
  }

  return {
    loadCandidate, rememberDownload, check,
    offer: (id) => offers.get(id),
    drop: (id) => offers.delete(id),
  };
}

module.exports = { createUpdateCatalog, originKey, releaseKey, version };
