/** The line of keys near a train and on it: which keys and buttons it names, and when it shows. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assign, defaultBindings } from './bindings.ts';
import { deviceKeys, trainHints, type TrainLine } from './controls-help.ts';
import { HALF_BINDINGS } from './input-source.ts';
import { usesPad, type Seat } from './game-seat.ts';

const text = (line: TrainLine, pad: boolean, b = defaultBindings()) => trainHints(b, line, pad).map(({ chips, label }) => `${chips.length ? `${chips.map((c) => c.join(' ')).join(' / ')}: ` : ''}${label}`);

test('the line on a train names the keys, or the buttons while the gamepad is in use', () => {
  assert.deepEqual(text({ at: 'ride', to: 'To Mill', stands: false }, false).map((s) => s.split(':')[0]), ['To Mill', 'Space', 'V', 'F', 'A D / ← → / I K']);
  assert.deepEqual(text({ at: 'ride', to: 'To Mill', stands: false }, true), ['To Mill', 'A: stop', 'Y: get off', 'X: fly away', 'Right stick: look around']);
  assert.equal(text({ at: 'ride', to: 'To Mill', stands: true }, true)[1], 'A: go on');
  assert.deepEqual(text({ at: 'ride', to: 'To Mill', stands: true, shared: true }, true).slice(1, 3), ['A: go on', 'X: fly away'], 'on the split screen who gets off flies');
  assert.equal(text({ at: 'ride', to: 'To Mill', stands: true, shared: true }, false, HALF_BINDINGS.left)[2], '1: fly away', 'a half of the keyboard has no key for flying');
});

test('a changed key and a changed button have their own names, and what has no button keeps its key', () => {
  let b = assign(defaultBindings(), { id: 'drive', field: 'keys', index: 0 }, 'KeyG');
  b = assign(b, { id: 'drive', field: 'pad', index: 0 }, 'b13');
  assert.equal(text({ at: 'ride', to: 'To Mill', stands: true }, false, b)[2]!.split(':')[0], 'G');
  assert.equal(text({ at: 'ride', to: 'To Mill', stands: true }, true, b)[2]!.split(':')[0], 'D-pad ↓');
  b.drive.pad = [];
  assert.equal(deviceKeys(b, 'drive', true), 'G');
  b.drive.keys = [];
  assert.equal(deviceKeys(b, 'drive', true), '(not bound)');
  assert.ok(!text({ at: 'ride', to: 'To Mill', stands: true }, true, b).some((h) => h.endsWith('get off')));
});

test('the device in use is the one that was used last', () => {
  const seat = (active: boolean, padAt: number, keyAt: number, hasKeys = true) => ({ gamepad: { active, usedAt: padAt }, desktop: { usedAt: keyAt, hasKeys } }) as unknown as Seat;
  assert.equal(usesPad(seat(true, 5, 3)), true);
  assert.equal(usesPad(seat(true, 5, 9)), false);
  assert.equal(usesPad(seat(false, 5, 3)), false, 'it was pulled out');
  assert.equal(usesPad(seat(true, 0, 9, false)), true, 'a person who has only a gamepad');
});
