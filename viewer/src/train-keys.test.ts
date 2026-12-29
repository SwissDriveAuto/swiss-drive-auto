/** The line of keys near a train and on it: which keys and buttons it names, and when it shows. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assign, defaultBindings } from './bindings.ts';
import { deviceKeys, trainHints, type TrainLine } from './controls-help.ts';
import { usesPad, type Seat } from './game-seat.ts';

const text = (line: TrainLine, pad: boolean, b = defaultBindings()) => trainHints(b, line, pad).map(({ chips, label }) => `${chips.map((c) => c.join(' ')).join(' / ')}: ${label}`);

test('the line on a train names the keys, or the buttons while the gamepad is in use', () => {
  assert.deepEqual(text({ at: 'ride', stands: false }, false).map((s) => s.split(':')[0]), ['Space', 'V', 'F', 'A D / ← → / I K']);
  assert.deepEqual(text({ at: 'ride', stands: false }, true), ['A: stop', 'Y: get off', 'X: fly away', 'Right stick: look around']);
  assert.equal(text({ at: 'ride', stands: true }, true)[0], 'A: go on');
  assert.deepEqual(text({ at: 'ride', stands: true, shared: true }, true).slice(0, 2), ['A: go on', 'Y: fly away'], 'on the split screen who gets off flies');
});

test('a changed key and a changed button have their own names, and what has no button keeps its key', () => {
  let b = assign(defaultBindings(), { id: 'drive', field: 'keys', index: 0 }, 'KeyG');
  b = assign(b, { id: 'drive', field: 'pad', index: 0 }, 'b13');
  assert.equal(text({ at: 'ride', stands: true }, false, b)[1]!.split(':')[0], 'G');
  assert.equal(text({ at: 'ride', stands: true }, true, b)[1]!.split(':')[0], 'D-pad ↓');
  b.drive.pad = [];
  assert.equal(deviceKeys(b, 'drive', true), 'G');
  b.drive.keys = [];
  assert.equal(deviceKeys(b, 'drive', true), '(not bound)');
  assert.ok(!text({ at: 'ride', stands: true }, true, b).some((h) => h.endsWith('get off')));
});

test('the device in use is the one that was used last', () => {
  const seat = (active: boolean, padAt: number, keyAt: number, hasKeys = true) => ({ gamepad: { active, usedAt: padAt }, desktop: { usedAt: keyAt, hasKeys } }) as unknown as Seat;
  assert.equal(usesPad(seat(true, 5, 3)), true);
  assert.equal(usesPad(seat(true, 5, 9)), false);
  assert.equal(usesPad(seat(false, 5, 3)), false, 'it was pulled out');
  assert.equal(usesPad(seat(true, 0, 9, false)), true, 'a person who has only a gamepad');
});
