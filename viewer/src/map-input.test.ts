import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ActionId } from './bindings.ts';
import type { PadState } from './gamepad.ts';
import { MapInput } from './map-input.ts';

const pad = (down: number[] = [], axes = [0, 0, 0, 0]): PadState => ({ connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) }) as unknown as PadState;
const keys = (values: Partial<Record<ActionId, number>>) => ({ value: (id: ActionId) => values[id] ?? 0, held: (id: ActionId) => !!values[id] });

test('a button acts once, and one that was down when the map opened waits', () => {
  const m = new MapInput();
  m.wait(pad([12]));
  assert.deepEqual(m.pad(pad([12]), 5, [12]).presses, [], 'the button that opened it');
  assert.deepEqual(m.pad(pad([12, 0]), 5, [12]).presses, ['pick']);
  assert.deepEqual(m.pad(pad([0]), 5, [12]).presses, []);
  assert.deepEqual(m.pad(pad([5]), 5, [12]).presses, ['teleport']);
  assert.deepEqual(m.pad(pad([12]), 5, [12]).presses, ['close']);
  assert.deepEqual(m.pad(pad([8]), undefined, [8]).presses, ['close'], 'once, also with two reasons');
});

test('the left stick moves, the triggers and the right stick zoom', () => {
  const m = new MapInput();
  const move = m.pad(pad([7], [1, -1, 0, 0]), 5, []);
  assert.deepEqual([move.x, move.y, move.nearer], [1, -1, 1]);
  assert.equal(m.pad(pad([], [0.1, 0, 0, 1]), 5, []).nearer, -1);
  assert.equal(m.pad(pad([], [0.1, 0, 0, 0]), 5, []).x, 0, 'a stick at rest');
});

test('the driving keys move the map, and the handbrake chooses once', () => {
  const m = new MapInput();
  m.wait(undefined);
  assert.deepEqual(m.keys(keys({ throttle: 1, steer: -1, handbrake: 1 })), { x: -1, y: -1, nearer: 0, presses: [] });
  assert.deepEqual(m.keys(keys({})).presses, []);
  assert.deepEqual(m.keys(keys({ handbrake: 1, lean: 1 })), { x: 0, y: -0, nearer: 1, presses: ['pick'] });
  assert.deepEqual(m.keys(keys({ handbrake: 1 })).presses, []);
});
