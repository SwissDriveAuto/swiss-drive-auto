import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { BUTTON, PadMapper, type PadState } from './gamepad.ts';
import { InputHold } from './input-hold.ts';
import { DesktopInput, XrInput, type Action } from './input.ts';
import { Keyboard } from './keyboard.ts';

describe('input hold', () => {
  it('is held from the first hold to the last release', () => {
    const changes: boolean[] = [];
    const hold = new InputHold((held) => changes.push(held));
    const a = hold.hold();
    const b = hold.hold();
    assert.equal(hold.held, true);
    a();
    a(); // a release counts once
    assert.equal(hold.held, true);
    b();
    assert.equal(hold.held, false);
    assert.deepEqual(changes, [true, false]);
  });

  it('keeps the pad silent until one frame has read it after the release', () => {
    const hold = new InputHold(() => undefined);
    hold.hold()(); // held and released between two frames
    assert.equal(hold.padSilent(false), true); // still loading: no frame reads the pad yet
    assert.equal(hold.padSilent(true), true);
    assert.equal(hold.padSilent(true), false);
  });
});

describe('keyboard and mouse while held', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const names = ['window', 'document', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement'];
  let before: unknown[];
  let win: EventTarget;
  let canvas: EventTarget;
  let actions: Action[];
  let input: DesktopInput;
  let keyboard: Keyboard;
  beforeEach(() => {
    before = names.map((n) => g[n]);
    win = new EventTarget();
    canvas = new EventTarget();
    Object.assign(g, { window: win, document: { pointerLockElement: null }, HTMLInputElement: class {}, HTMLSelectElement: class {}, HTMLTextAreaElement: class {} });
    actions = [];
    keyboard = new Keyboard();
    input = new DesktopInput(keyboard, (a) => actions.push(a), canvas as HTMLCanvasElement);
  });
  afterEach(() => {
    keyboard.dispose();
    names.forEach((n, i) => (g[n] = before[i]));
  });
  const send = (target: EventTarget, type: string, more: object) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), more));
  const down = (code: string, repeat = false) => send(win, 'keydown', { code, repeat });

  it('knows when the player last did something: a key, a move of the mouse and its wheel count, a mouse that stands still does not, and what is held lasts', (t) => {
    let now = 100;
    t.mock.method(performance, 'now', () => now);
    assert.equal(input.activeAt, 0);
    send(canvas, 'pointermove', { pointerId: 1, clientX: 5, clientY: 5 });
    assert.equal(input.activeAt, 100);
    now = 200;
    send(canvas, 'pointermove', { pointerId: 1, clientX: 5, clientY: 5, movementX: 0, movementY: 0 });
    assert.equal(input.activeAt, 100);
    send(canvas, 'wheel', {});
    assert.equal(input.activeAt, 200);
    send(win, 'keydown', { code: 'KeyW' });
    now = 900;
    assert.equal(input.activeAt, 900);
    send(win, 'keyup', { code: 'KeyW' });
    assert.equal(input.activeAt, 200);
    assert.equal(input.usedAt, 200, 'the mouse names no keys');
    send(canvas, 'pointerdown', { pointerId: 1, clientX: 5, clientY: 5 });
    now = 9000;
    send(canvas, 'pointerup', { pointerId: 1 });
    now = 9500;
    assert.equal(input.activeAt, 9000, 'the time counts from the release');
  });

  it('does nothing while held, and a key still down waits for a new press', () => {
    const hold = new InputHold((held) => keyboard.setPaused(held));
    down('KeyW');
    assert.equal(input.value('forward'), 1);
    const release = hold.hold();
    assert.equal(input.value('forward'), 0);
    down('KeyW', true);
    down('KeyV');
    send(canvas, 'pointerdown', { clientX: 0, clientY: 0 });
    send(canvas, 'pointermove', { clientX: 50, clientY: 0 });
    assert.equal(input.value('forward'), 0);
    assert.equal(input.yaw, 0);
    assert.deepEqual(actions, []);
    release();
    down('KeyW', true); // still down: the keyboard repeats it
    assert.equal(input.value('forward'), 0);
    send(win, 'keyup', { code: 'KeyW' });
    down('KeyW');
    down('KeyW', true);
    assert.equal(input.value('forward'), 1);
  });
});

describe('gamepad while held', () => {
  const pad = (pressed: number[] = [], axes = [0, 0, 0, 0]): PadState => ({
    connected: true,
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })),
  });

  it('gives no intent or action, and what is still down at the release waits for a new press', () => {
    const m = new PadMapper();
    m.update(pad([BUTTON.south]), 'drive');
    m.update(pad(), 'drive');
    // the throttle was down before the hold, the handbrake, a stick and the get-in button go down during it
    assert.equal(m.update(pad([BUTTON.rt]), 'drive').intent.throttle, 1);
    const all = pad([BUTTON.rt, BUTTON.south, BUTTON.north], [1, 0, 0, 0]);
    const held = m.update(all, 'drive', 0, true);
    assert.deepEqual([held.actions, held.intent.throttle, held.intent.steer], [[], 0, 0]);
    const after = m.update(all, 'drive', 1000);
    assert.deepEqual([after.actions, after.intent.throttle, after.intent.steer, after.intent.handbrake], [[], 0, 0, false]);
    m.update(pad(), 'drive');
    const again = m.update(all, 'drive', 2000);
    assert.equal(again.intent.throttle, 1);
    assert.equal(again.intent.steer, 1);
    assert.equal(again.intent.handbrake, true);
    assert.ok(again.actions.includes('drive'));
  });

  it('ignores a pad first touched while held until it is let go', () => {
    const m = new PadMapper();
    const first = m.update(pad([BUTTON.rt]), 'drive', 0, true);
    assert.equal(first.activated, true);
    assert.equal(m.update(pad([BUTTON.rt]), 'drive').intent.throttle, 0);
  });
});

describe('VR controllers while held', () => {
  it('neither move nor act', () => {
    const actions: Action[] = [];
    const xr = new XrInput((a) => actions.push(a));
    const session = (down: boolean) =>
      ({ inputSources: [{ handedness: 'left', gamepad: { axes: [0, 0, 1, 0], buttons: Array.from({ length: 6 }, (_, i) => ({ pressed: down && i === 4 })) } }] }) as unknown as XRSession;
    xr.update(session(true), true);
    assert.deepEqual([xr.move, actions], [{ x: 0, y: 0 }, []]);
    xr.update(session(true));
    assert.deepEqual(actions, []); // still down
    assert.equal(xr.move.x, 1);
  });
});
