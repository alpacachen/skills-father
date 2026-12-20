const assert = require('node:assert/strict');
const test = require('node:test');

function device() {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}

test('notes survive a reload by library ID and stay on the original device', async () => {
  const { readNotes, saveNotes, updateNote } = await import('../src/renderer/skillNotes.mts');
  const storage = device();
  const initial = readNotes(storage);
  const first = updateNote(initial, 'one', '  Fix spacing\nReview hierarchy  ');
  saveNotes(storage, updateNote(first, 'two', 'Other note'));
  assert.equal(initial.size, 0);
  assert.equal(readNotes(device()).size, 0);
  const reloaded = readNotes(storage);
  assert.equal(reloaded.get('one'), 'Fix spacing\nReview hierarchy');
  saveNotes(storage, updateNote(reloaded, 'one', '  \n '));
  assert.deepEqual([...readNotes(storage)], [['two', 'Other note']]);
  saveNotes(storage, updateNote(readNotes(storage), 'two', ''));
  assert.equal(readNotes(storage).size, 0);
});

test('search matches notes alongside original fields without changing the skill', async () => {
  const { matchesSkill } = await import('../src/renderer/skillNotes.mts');
  const skill = Object.freeze({ name: 'layout', publisher: 'example', description: 'Check spacing' });
  const note = 'Review\n\u5c42\u7ea7';
  assert.equal(matchesSkill(skill, ' REVIEW \u5c42\u7ea7 ', note), true);
  assert.equal(matchesSkill(skill, 'layout review spacing example', note), true);
  assert.equal(matchesSkill(skill, 'spacing', note), true);
  assert.equal(matchesSkill(skill, 'review missing', note), false);
  assert.equal(matchesSkill(skill, 'review'), false);
  assert.equal(matchesSkill(skill, '   '), true);
});
