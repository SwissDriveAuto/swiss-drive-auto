import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NO_PAD_INTENT } from './gamepad.ts';
import { addTouch, pinch, TouchMapper } from './touch-mapper.ts';

/** A mapper with the stick's finger (1) at (x, y), in radii. */
function stick(x: number, y: number): TouchMapper {
  const m = new TouchMapper();
  m.press(1, 'stick');
  m.move(1, x, y);
  return m;
}

describe('touch controls: the mapping', () => {
  it('the stick walks, analogue, and runs past its edge', () => {
    const half = stick(0, 0.5).intent('walk');
    assert.ok(half.move.y > 0.1 && half.move.y < 0.6 && half.move.x === 0 && !half.fast);
    assert.deepEqual([stick(1, 0).intent('walk').move, stick(1, 0).intent('walk').fast], [{ x: 1, y: 0 }, false]);
    assert.equal(stick(0, 1.5).intent('walk').fast, true);
    assert.equal(stick(0, 1.5).intent('fly').fast, false);
    assert.deepEqual(stick(0.05, -0.05).intent('walk').move, { x: 0, y: 0 }, 'a dead zone in the middle');
  });

  it('in a vehicle it steers, however high the thumb is, and does not walk', () => {
    const drive = stick(1, 0.9).intent('drive');
    assert.deepEqual([drive.steer, drive.move], [1, { x: 0, y: 0 }]);
    assert.ok(stick(-0.4, 0).intent('drive').steer < 0 && stick(-0.4, 0).intent('drive').steer > -0.5, 'finely near the middle');
  });

  it('several fingers at once: steer, throttle and handbrake', () => {
    const m = stick(-1, 0);
    m.press(2, 'throttle');
    m.press(3, 'handbrake');
    assert.deepEqual(m.intent('drive'), { ...NO_PAD_INTENT, steer: -1, throttle: 1, handbrake: true });
    m.release(2);
    m.press(4, 'brake');
    assert.deepEqual(m.intent('drive'), { ...NO_PAD_INTENT, steer: -1, throttle: -1, handbrake: true });
  });

  it('a finger keeps its control until it is lifted; another one does not move the stick', () => {
    const m = stick(1, 0);
    assert.equal(m.press(2, 'stick'), false);
    assert.equal(m.move(2, -1, 0), false);
    m.release(2);
    assert.equal(m.intent('drive').steer, 1);
    m.press(3, 'throttle');
    m.press(4, 'throttle');
    m.release(3);
    assert.equal(m.intent('drive').throttle, 1, 'the second finger still holds the pedal');
    m.release(4);
    m.release(1);
    assert.equal(m.intent('drive'), NO_PAD_INTENT);
  });

  it('after everything was let go of, a finger still down does nothing', () => {
    const m = stick(1, 0);
    m.press(2, 'throttle');
    m.releaseAll();
    assert.equal(m.move(1, -1, 0), false);
    m.release(2);
    assert.equal(m.intent('drive'), NO_PAD_INTENT);
    assert.deepEqual(m.knob, { x: 0, y: 0 });
  });

  it('the knob stays on the rim, and a train has no controls', () => {
    assert.deepEqual(stick(4, 0).knob, { x: 1, y: 0 });
    assert.equal(stick(1, 1).intent('ride'), NO_PAD_INTENT);
  });

  it('adds up with a gamepad, within the full way', () => {
    const pad = { ...NO_PAD_INTENT, steer: 0.5, throttle: 1, look: { x: 0.3, y: 0 } };
    assert.equal(addTouch(pad, NO_PAD_INTENT), pad);
    assert.deepEqual(addTouch(pad, { ...NO_PAD_INTENT, steer: 0.8, throttle: 0.5 }), { ...pad, steer: 1 });
  });
});

describe('two fingers on the map', () => {
  it('apart zooms in around their middle, together out, side by side moves', () => {
    const a = { x: 100, y: 100 };
    const b = { x: 200, y: 100 };
    assert.deepEqual(pinch(a, b, { x: 50, y: 100 }, { x: 250, y: 100 }), { dx: 0, dy: 0, x: 150, y: 100, factor: 0.5 });
    assert.equal(pinch(a, b, { x: 125, y: 100 }, { x: 175, y: 100 }).factor, 2);
    assert.deepEqual(pinch(a, b, { x: 110, y: 130 }, { x: 210, y: 130 }), { dx: 10, dy: 30, x: 160, y: 130, factor: 1 });
  });
  it('two fingers in one place give no endless zoom', () => assert.equal(pinch({ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }).factor, 1));
});
