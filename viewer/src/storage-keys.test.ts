import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readMigrated, type KeyStorage } from './storage-keys.ts';

function memory(initial: Record<string, string> = {}, failWrites = false): KeyStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      if (failWrites) throw new Error('quota');
      data.set(k, v);
    },
    removeItem: (k) => void data.delete(k),
  };
}

test('a value under the old key moves to the new key', () => {
  const s = memory({ old: 'x' });
  assert.equal(readMigrated(s, 'new', 'old'), 'x');
  assert.deepEqual([...s.data], [['new', 'x']]);
  assert.equal(readMigrated(s, 'new', 'old'), 'x');
});

test('the new key wins and the old one is left alone', () => {
  const s = memory({ old: 'x', new: 'y' });
  assert.equal(readMigrated(s, 'new', 'old'), 'y');
  assert.equal(s.data.get('old'), 'x');
});

test('nothing stored is null', () => {
  assert.equal(readMigrated(memory(), 'new', 'old'), null);
});

test('when the copy fails the old value is returned and kept', () => {
  const s = memory({ old: 'x' }, true);
  assert.equal(readMigrated(s, 'new', 'old'), 'x');
  assert.equal(s.data.get('old'), 'x');
});
