import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BUTTON, choosePad, FixedPad, GamepadInput, PadMapper, PadPicker, shapeStick, shapeTrigger, type PadState } from './gamepad.ts';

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

describe('the gamepads of several people', () => {
  /** As the browser's own: the values are getters of the class, which a copy of the object does not have. */
  class BrowserPad implements PadState {
    readonly id: string;
    readonly mapping = 'standard';
    readonly state: PadState;
    constructor(id: string, state: PadState = pad()) {
      this.id = id;
      this.state = state;
    }
    get connected() { return this.state.connected; }
    get axes() { return this.state.axes; }
    get buttons() { return this.state.buttons; }
  }
  const press = (...pressed: number[]) => pad({ pressed });
  let slots: (BrowserPad | null)[] = [];
  Object.defineProperty(navigator, 'getGamepads', { value: () => slots, configurable: true });
  const person = (index: number, id: string) => {
    const actions: string[] = [];
    const input = new GamepadInput((a) => actions.push(a));
    input.use({ kind: 'pad', index, id });
    return { input, actions };
  };
  /** One frame of the game: everybody reads in turn, and knows what the others have. */
  const frame = (...people: ReturnType<typeof person>[]) =>
    people.map((p) => p.input.poll('drive', false, undefined, people.flatMap((o) => (o === p ? [] : (o.input.slot ?? [])))));

  it('moves each vehicle with its own gamepad: four at once, and a dead one in slot 0', () => {
    slots = [new BrowserPad('dead'), new BrowserPad('a'), new BrowserPad('b'), new BrowserPad('c')];
    const [a, b, c] = [person(1, 'a'), person(2, 'b'), person(3, 'c')];
    frame(a, b, c);
    slots = [new BrowserPad('dead', pad({ axes: [1, 0] })), new BrowserPad('a', pad({ values: { [BUTTON.rt]: 1 } })), new BrowserPad('b', pad({ axes: [-1, 0], pressed: [BUTTON.east] })), new BrowserPad('c')];
    frame(a, b, c);
    assert.deepEqual([a, b, c].map((p) => [p.input.intent.throttle, p.input.intent.steer]), [[1, 0], [0, -1], [0, 0]]);
    assert.deepEqual([a, b, c].map((p) => p.actions), [[], ['drive-view'], []]);
    assert.deepEqual([a, b, c].map((p) => p.input.slot), [1, 2, 3]);
  });

  it('lets what is held at the join wait for a new press, and takes the first press after it', () => {
    slots = [new BrowserPad('a', pad({ axes: [1, 0], pressed: [BUTTON.south], values: { [BUTTON.rt]: 1 } }))];
    const a = person(0, 'a');
    assert.deepEqual(frame(a), [{ activated: true, lost: false }]);
    frame(a);
    assert.deepEqual([a.input.intent.throttle, a.input.intent.steer, a.input.intent.handbrake], [0, 0, false]);
    slots = [new BrowserPad('a')];
    frame(a);
    slots = [new BrowserPad('a', press(BUTTON.east))];
    frame(a);
    assert.deepEqual(a.actions, ['drive-view']);
  });

  it('waits for a button when the gamepad is gone, and never takes the one of somebody else', () => {
    slots = [new BrowserPad('a'), new BrowserPad('b')];
    const [a, b] = [person(0, 'a'), person(1, 'b')];
    frame(a, b);
    slots = [null, new BrowserPad('b', press(BUTTON.south))];
    assert.deepEqual(frame(a, b), [{ activated: false, lost: true }, { activated: false, lost: false }]);
    slots = [null, new BrowserPad('b', press(BUTTON.east))];
    assert.deepEqual(frame(a, b)[0], { activated: false, lost: false }, 'said once');
    assert.deepEqual([a.input.waiting, a.input.slot, a.actions, b.actions], [true, undefined, [], ['drive-view']]);
    // back in another slot, with a button and the trigger down
    slots = [null, new BrowserPad('b'), new BrowserPad('a', pad({ pressed: [BUTTON.east], values: { [BUTTON.rt]: 1 } }))];
    assert.deepEqual(frame(a, b)[0], { activated: true, lost: false });
    frame(a, b);
    assert.deepEqual([a.input.waiting, a.input.slot, a.input.intent.throttle, a.actions], [false, 2, 0, []]);
  });

  it('sees that the slot went to another gamepad, and takes that one only after a press', () => {
    slots = [new BrowserPad('a')];
    const a = person(0, 'a');
    frame(a);
    slots = [new BrowserPad('other', press(BUTTON.lb))];
    assert.equal(frame(a)[0]!.lost, true);
    frame(a);
    assert.equal(a.input.waiting, true, 'a button that was down before is not a press');
    slots = [new BrowserPad('other')];
    frame(a);
    assert.equal(a.input.waiting, true);
    slots = [new BrowserPad('other', press(BUTTON.south))];
    frame(a);
    assert.equal(a.input.slot, 0);
    slots = [new BrowserPad('other')];
    frame(a);
    assert.equal(a.input.slot, 0, 'it is the own one now');
  });

  it('gives one press to one of two people who wait', () => {
    slots = [new BrowserPad('same'), new BrowserPad('same')];
    const [a, b] = [person(0, 'same'), person(1, 'same')];
    frame(a, b);
    slots = [null, null];
    frame(a, b);
    slots = [new BrowserPad('same', press(BUTTON.south)), null];
    frame(a, b);
    assert.deepEqual([a.input.slot, b.input.slot], [0, undefined]);
    slots = [new BrowserPad('same'), new BrowserPad('same', press(BUTTON.south))];
    frame(a, b);
    assert.deepEqual([a.input.slot, b.input.slot], [0, 1]);
  });

  it('says at once when the gamepad is gone before the first frame', () => {
    slots = [];
    assert.equal(frame(person(0, 'a'))[0]!.lost, true);
  });

  it('gives no gamepad to a person with the keyboard, and says no loss', () => {
    slots = [new BrowserPad('a', press(BUTTON.south))];
    const input = new GamepadInput(() => undefined);
    input.poll('drive');
    assert.equal(input.active, true);
    input.use({ kind: 'keys', half: 'left' });
    assert.deepEqual(input.poll('drive'), { activated: false, lost: false });
    assert.deepEqual([input.active, input.raw], [false, undefined]);
    // and everything again when they play alone
    input.use({ kind: 'any' });
    input.poll('drive');
    assert.equal(input.raw, slots[0]);
  });

  it('knows when it was last touched: by the dead zone of the player, and not by a stick that drifts', (t) => {
    let now = 1000;
    t.mock.method(performance, 'now', () => now);
    const input = new GamepadInput(() => undefined);
    /** A second later, with the sticks there: was it touched? */
    const at = (...axes: number[]) => {
      now += 1000;
      slots = [new BrowserPad('a', { ...pad(), axes })];
      input.poll('walk');
      return input.activeAt === now;
    };
    assert.equal(at(0, 0, 0, 0), false);
    assert.equal(at(0, 0, 0.35, 0.35), true, 'less than half on each axis');
    assert.equal(at(0, 0, 0, 0), true, 'let go');
    assert.equal(at(0, 0.12, 0, 0), false, 'inside the dead zone');
    assert.equal(at(0.4, 0, 0, 0), true);
    assert.deepEqual([at(0.42, 0, 0, 0), at(0.39, 0.01, 0, 0), at(0.41, 0, 0, 0)], [false, false, false], 'it drifts');
    assert.deepEqual([at(0.9, 0, 0, 0), at(0.9, 0, 0, 0)], [true, true], 'held');
    input.mapper.options.deadZone = 0.5;
    at(0, 0, 0, 0);
    assert.equal(at(0, 0, 0.35, 0), false, 'a larger dead zone');
  });

  it('a fixed gamepad is not one that moves more', () => {
    const own = { ...pad(), id: 'a' };
    const fixed = new FixedPad(1, 'a');
    assert.equal(fixed.pick([{ ...press(BUTTON.south), id: 'b' }, own]), own);
  });
});
