import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PadState } from './gamepad.ts';
import { SecondPad } from './second-pad.ts';

const pad = (...down: number[]): PadState => ({ connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) });
const yes = () => true;

test('one gamepad is never two, also when it lies beside another one', () => {
  const s = new SecondPad();
  for (const b of [0, 1, 2]) assert.equal(s.update([pad(b), pad()], yes), false);
  assert.equal(s.update([pad(), pad()], yes), false);
});

test('a press on the second one is told once', () => {
  const s = new SecondPad();
  s.update([pad(0), null], yes);
  s.update([pad(), null], yes);
  assert.equal(s.update([pad(), pad(3)], yes), true);
  s.update([pad(), pad()], yes);
  assert.equal(s.update([pad(), pad(3)], yes), false);
});

test('it waits for a moment in which it is of use', () => {
  const s = new SecondPad();
  s.update([pad(0), pad()], yes);
  assert.equal(s.update([pad(), pad(3)], () => false), false, 'in a race');
  assert.equal(s.update([pad(), pad(3)], yes), false, 'the button is only still held');
  assert.equal(s.update([pad(1), pad()], yes), true, 'the next press, on either of them');
});

test('the same gamepad shown twice is one', () => {
  const s = new SecondPad();
  for (const b of [0, 1, 2]) {
    assert.equal(s.update([pad(b), pad()], yes), false, 'one of the two is a frame late');
    assert.equal(s.update([pad(b), pad(b)], yes), false);
    assert.equal(s.update([pad(), pad()], yes), false);
  }
});
