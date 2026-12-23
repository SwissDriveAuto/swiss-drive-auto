import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BUTTON, choosePad, PadMapper, PadPicker, shapeStick, shapeTrigger, type PadState } from './gamepad.ts';

/** A synthetic standard pad: 17 buttons, 4 axes. */
function pad(over: { axes?: number[]; pressed?: number[]; values?: Record<number, number>; connected?: boolean } = {}): PadState {
  const axes = [0, 0, 0, 0];
  (over.axes ?? []).forEach((v, i) => (axes[i] = v));
  const buttons = Array.from({ length: 17 }, (_, i) => {
    const value = over.values?.[i] ?? (over.pressed?.includes(i) ? 1 : 0);
    return { pressed: (over.pressed?.includes(i) ?? false) || value > 0.5, value };
  });
  return { connected: over.connected ?? true, axes, buttons };
}
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

describe('gamepad mapping', () => {
  it('has a radial dead zone and a response curve that reaches full deflection', () => {
    assert.deepEqual(shapeStick(0.1, -0.1, 0.15, 2), { x: 0, y: 0 }, 'drift inside the dead zone');
    const full = shapeStick(1, 0, 0.15, 2);
    assert.ok(near(full.x, 1) && near(full.y, 0));
    const diag = shapeStick(0.9, 0.9, 0.15, 2);
    assert.ok(Math.hypot(diag.x, diag.y) <= 1 + 1e-9, 'stays in the unit circle');
    const half = shapeStick(0.575, 0, 0.15, 2);
    assert.ok(near(half.x, 0.25, 1e-9), `half-way past the dead zone gives a quarter with curve 2 (${half.x})`);
    assert.ok(shapeStick(0.2, 0, 0.15, 2).x < 0.01, 'fine near the centre');
    assert.equal(shapeTrigger(0.04, 0.05), 0);
    assert.ok(near(shapeTrigger(1, 0.05), 1));
    assert.ok(near(shapeTrigger(0.525, 0.05), 0.5));
  });

  it('a button pressed while silent (A on a page) is no handbrake until it is pressed again', () => {
    const m = new PadMapper();
    m.update(pad({ axes: [1] }), 'drive');
    m.update(pad(), 'drive', 0, true);
    m.update(pad({ pressed: [BUTTON.south] }), 'drive', 0, true);
    assert.equal(m.update(pad({ pressed: [BUTTON.south] }), 'drive').intent.handbrake, false);
    m.update(pad(), 'drive');
    assert.equal(m.update(pad({ pressed: [BUTTON.south] }), 'drive').intent.handbrake, true);
  });

  it('activates on the first button press or stick push, without acting on it', () => {
    const m = new PadMapper();
    let f = m.update(pad(), 'walk');
    assert.equal(m.active, false, 'a connected pad at rest stays inactive');
    f = m.update(pad({ axes: [0.05, 0.05] }), 'walk');
    assert.equal(m.active, false, 'stick drift does not activate it');
    f = m.update(pad({ pressed: [BUTTON.south] }), 'walk');
    assert.ok(f.activated && m.active);
    assert.deepEqual(f.actions, [], 'the activating press does not jump');
    f = m.update(pad({ pressed: [BUTTON.south] }), 'walk');
    assert.deepEqual(f.actions, [], 'held: nothing');
    f = m.update(pad(), 'walk');
    f = m.update(pad({ pressed: [BUTTON.south] }), 'walk');
    assert.deepEqual(f.actions, ['jump'], 'pressed again: jump');
  });

  it('maps walking and flying like the keyboard', () => {
    const m = new PadMapper();
    m.update(pad({ pressed: [BUTTON.start] }), 'walk');
    let f = m.update(pad({ axes: [0, -1, 1, -1] }), 'walk');
    assert.ok(near(f.intent.move.y, 1) && near(f.intent.move.x, 0), 'stick up walks forward');
    assert.ok(near(f.intent.look.x, Math.SQRT1_2), `right stick right turns right (${f.intent.look.x})`);
    assert.ok(f.intent.look.y > 0, 'right stick up looks up');
    assert.equal(f.intent.fast, false);
    f = m.update(pad({ axes: [0, -1], values: { [BUTTON.rt]: 0.9 } }), 'walk');
    assert.equal(f.intent.fast, true, 'right trigger runs');
    assert.equal(f.intent.throttle, 0, 'no throttle on foot');
    // left-stick click sprints until the stick is let go
    f = m.update(pad({ axes: [0, -1], pressed: [BUTTON.l3] }), 'walk');
    f = m.update(pad({ axes: [0, -1] }), 'walk');
    assert.equal(f.intent.fast, true);
    f = m.update(pad(), 'walk');
    f = m.update(pad({ axes: [0, -1] }), 'walk');
    assert.equal(f.intent.fast, false, 'sprint ends with the stick');
    // flying: triggers and bumpers climb and sink, the stick click toggles fast flight
    f = m.update(pad({ values: { [BUTTON.rt]: 0.6, [BUTTON.lt]: 0.1 } }), 'fly');
    assert.ok(f.intent.climb > 0.4 && f.intent.climb < 0.6, `climb ${f.intent.climb}`);
    f = m.update(pad({ pressed: [BUTTON.lb] }), 'fly');
    assert.equal(f.intent.climb, -1);
    m.update(pad({ pressed: [BUTTON.l3] }), 'fly');
    f = m.update(pad(), 'fly');
    assert.equal(f.intent.fast, true, 'fast flight stays on');
    f = m.update(pad({ pressed: [BUTTON.west] }), 'fly');
    assert.deepEqual(f.actions, ['fly']);
    m.update(pad(), 'walk');
    assert.deepEqual(m.update(pad({ pressed: [BUTTON.r3] }), 'walk').actions, ['quality'], 'right-stick click cycles the graphics quality');
  });

  it('inverts the look up and down as an option', () => {
    const m = new PadMapper({ invertY: true });
    m.update(pad({ pressed: [BUTTON.start] }), 'walk');
    assert.ok(m.update(pad({ axes: [0, 0, 0, -1] }), 'walk').intent.look.y < 0);
  });

  it('gives analogue throttle, brake and steering while driving', () => {
    const m = new PadMapper();
    m.update(pad({ pressed: [BUTTON.start] }), 'drive');
    let f = m.update(pad({ axes: [0.5, 0], values: { [BUTTON.rt]: 0.4 } }), 'drive');
    assert.ok(f.intent.throttle > 0.3 && f.intent.throttle < 0.4, `part throttle ${f.intent.throttle}`);
    assert.ok(f.intent.steer > 0.1 && f.intent.steer < 0.5, `part steer ${f.intent.steer}`);
    f = m.update(pad({ values: { [BUTTON.rt]: 1, [BUTTON.lt]: 1 } }), 'drive');
    assert.equal(f.intent.throttle, 0, 'both triggers cancel');
    f = m.update(pad({ axes: [-1, 0], values: { [BUTTON.lt]: 1 } }), 'drive');
    assert.equal(f.intent.throttle, -1, 'left trigger brakes and reverses');
    assert.ok(near(f.intent.steer, -1));
    f = m.update(pad({ pressed: [BUTTON.south] }), 'drive');
    assert.equal(f.intent.handbrake, true);
    assert.deepEqual(f.actions, [], 'the handbrake is held, not an action');
    for (const [b, a] of [
      [BUTTON.north, 'drive'],
      [BUTTON.east, 'drive-view'],
      [BUTTON.west, 'drive-reset'],
      [BUTTON.back, 'drive-run'],
      [BUTTON.r3, 'quality'],
    ] as const) {
      m.update(pad(), 'drive');
      assert.deepEqual(m.update(pad({ pressed: [b] }), 'drive').actions, [a]);
    }
  });

  it('leans the motorbike with the right stick up and down (pulled back: wheelie), never inverted, and switches vehicles on LB', () => {
    for (const invertY of [false, true]) {
      const m = new PadMapper({ invertY });
      m.update(pad({ pressed: [BUTTON.start] }), 'drive');
      assert.ok(near(m.update(pad({ axes: [0, 0, 0, 1] }), 'drive').intent.lean, 1), 'stick pulled towards the player leans back');
      assert.ok(near(m.update(pad({ axes: [0, 0, 0, -1] }), 'drive').intent.lean, -1), 'pushed away leans forward');
      assert.equal(m.update(pad({ axes: [0, 0, 0, 1] }), 'walk').intent.lean, 0, 'only while driving');
    }
    const m = new PadMapper();
    m.update(pad({ pressed: [BUTTON.start] }), 'walk');
    m.update(pad(), 'walk');
    assert.deepEqual(m.update(pad({ pressed: [BUTTON.lb] }), 'walk').actions, ['vehicle'], 'on foot, before getting in');
    m.update(pad(), 'drive');
    assert.deepEqual(m.update(pad({ pressed: [BUTTON.lb] }), 'drive').actions, ['vehicle'], 'driving');
    m.update(pad(), 'fly');
    assert.deepEqual(m.update(pad({ pressed: [BUTTON.lb] }), 'fly').actions, [], 'flying: LB sinks');
  });

  it('a button held across a mode change fires once', () => {
    const m = new PadMapper();
    m.update(pad({ pressed: [BUTTON.start] }), 'walk');
    m.update(pad(), 'walk');
    assert.deepEqual(m.update(pad({ pressed: [BUTTON.north] }), 'walk').actions, ['drive']);
    assert.deepEqual(m.update(pad({ pressed: [BUTTON.north] }), 'drive').actions, [], 'still held after getting in');
  });

  it('leaves nothing stuck when the pad is pulled out mid-input', () => {
    const m = new PadMapper();
    m.update(pad({ pressed: [BUTTON.start] }), 'drive');
    let f = m.update(pad({ axes: [1, 0], pressed: [BUTTON.south], values: { [BUTTON.rt]: 1 } }), 'drive');
    assert.equal(f.intent.throttle, 1);
    f = m.update(undefined, 'drive');
    assert.ok(f.lost);
    assert.equal(m.active, false);
    assert.deepEqual([f.intent.throttle, f.intent.steer, f.intent.handbrake], [0, 0, false]);
    f = m.update(pad({ connected: false, axes: [1, 0], values: { [BUTTON.rt]: 1 } }), 'drive');
    assert.equal(f.intent.throttle, 0, 'a disconnected state is ignored');
    assert.equal(f.lost, false, 'lost only once');
    // plugged back in with the trigger still down: it must be activated again, and the held button does not act
    f = m.update(pad({ pressed: [BUTTON.north] }), 'drive');
    assert.ok(f.activated);
    assert.deepEqual(f.actions, []);
  });

  it('prefers a connected pad with the standard mapping', () => {
    const a = { ...pad(), mapping: '' };
    const b = { ...pad(), mapping: 'standard' };
    const c = { ...pad({ connected: false }), mapping: 'standard' };
    assert.equal(choosePad([null, c, a, b]), b);
    assert.equal(choosePad([a]), a);
    assert.equal(choosePad([null, c]), undefined);
  });

  it('follows the pad that is used, not a silent one in an earlier slot', () => {
    const picker = new PadPicker();
    const ghost = { ...pad(), mapping: 'standard' };
    const idle = { ...pad(), mapping: 'standard' };
    const pressed = { ...pad({ pressed: [BUTTON.south] }), mapping: 'standard' };
    assert.equal(picker.pick([ghost, idle]), ghost, 'nothing used yet: the first standard pad');
    assert.equal(picker.pick([ghost, pressed]), pressed, 'a button on the second pad');
    assert.equal(picker.pick([ghost, idle]), idle, 'stays on it after the button is let go');
    assert.equal(picker.pick([ghost, null]), ghost, 'unplugged: back to the first pad');
  });

  it('does not hand the pad to one with a stuck stick', () => {
    const picker = new PadPicker();
    const stuck = { ...pad({ axes: [0, 1] }), mapping: 'standard' };
    const mine = { ...pad({ pressed: [BUTTON.south] }), mapping: 'standard' };
    const mineIdle = { ...pad(), mapping: 'standard' };
    picker.pick([stuck, mineIdle]);
    assert.equal(picker.pick([stuck, mine]), mine);
    assert.equal(picker.pick([stuck, mineIdle]), mineIdle);
    assert.equal(picker.pick([stuck, mineIdle]), mineIdle);
  });
});
