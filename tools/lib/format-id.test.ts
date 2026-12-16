import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatId, isFormat, legacyFormatId } from './format-id.ts';

test('formatId adds the current prefix', () => {
  assert.equal(formatId('world'), 'yourmap-world');
});

test('legacyFormatId gives the id the format had before the rename', () => {
  assert.equal(legacyFormatId('yourmap-race-result'), 'village-twin-race-result');
  assert.equal(legacyFormatId('your-other-id'), 'your-other-id');
});

test('isFormat accepts the current and the old id of the same format only', () => {
  assert.ok(isFormat('yourmap-world', 'yourmap-world'));
  assert.ok(isFormat('village-twin-world', 'yourmap-world'));
  assert.ok(!isFormat('village-twin-race', 'yourmap-world'));
  assert.ok(!isFormat('yourmap-race', 'yourmap-world'));
  assert.ok(!isFormat(undefined, 'yourmap-world'));
  assert.ok(!isFormat(5, 'yourmap-world'));
});
