import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ACTIONS, actionOwner, defaultBindings, refuseKey, type Action } from './bindings.ts';
import { HALF_BINDINGS, HALF_KEYS } from './input-source.ts';
import { DesktopInput } from './input.ts';
import { Keyboard } from './keyboard.ts';

describe('the halves of the keyboard', () => {
  it('share no key, and have none that belongs to the browser or the system', () => {
    assert.deepEqual([...HALF_KEYS.left].filter((k) => HALF_KEYS.right.has(k)), []);
    for (const half of ['left', 'right'] as const) {
      for (const code of HALF_KEYS[half]) {
        assert.equal(refuseKey(HALF_BINDINGS[half], code), undefined, code);
        assert.doesNotMatch(code, /^Shift/);
      }
    }
  });

  it('have each action of a person once, and nothing else', () => {
    for (const half of ['left', 'right'] as const) {
      const bound = ACTIONS.filter(({ id }) => HALF_BINDINGS[half][id].keys.length).map((a) => a.id);
      // (`fly` does what `drive` does)
      assert.deepEqual(bound, ACTIONS.filter((a) => actionOwner(a.id) === 'seat' && a.id !== 'fly').map((a) => a.id), half);
      const both = ['drive', 'drive-map'];
      for (const group of ['drive', 'foot']) {
        // (`jump` stops a train; it shares its key with `climb`, which does nothing there)
        const ids = ACTIONS.filter((a) => a.id !== 'jump' && (a.group === group || both.includes(a.id))).map((a) => a.id);
        const all = ids.flatMap((id) => [...HALF_BINDINGS[half][id].keys, ...HALF_BINDINGS[half][id].neg]);
        assert.equal(new Set(all).size, all.length, `no key does two things (${group === 'drive' ? 'driving' : 'in the air'})`);
      }
    }
  });
});

describe('the keyboard of several people', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const names = ['window', 'document', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement'];
  class Field extends EventTarget {}
  let before: unknown[];
  let win: EventTarget;
  let keyboard: Keyboard;
  let actions: string[];
  let one: DesktopInput;
  let two: DesktopInput;
  beforeEach(() => {
    before = names.map((n) => g[n]);
    win = new EventTarget();
    Object.assign(g, { window: win, document: { pointerLockElement: null }, HTMLInputElement: Field, HTMLSelectElement: Field, HTMLTextAreaElement: Field });
    actions = [];
    keyboard = new Keyboard();
    const person = (name: string) => {
      const d = new DesktopInput(keyboard, (a: Action) => actions.push(`${name} ${a}`));
      d.mode = 'drive';
      return d;
    };
    one = person('one');
    two = person('two');
  });
  afterEach(() => {
    keyboard.dispose();
    names.forEach((n, i) => (g[n] = before[i]));
  });
  const send = (type: string, code = '', more: object = {}): Event => {
    const e = Object.assign(new Event(type, { cancelable: true }), { code, ...more });
    win.dispatchEvent(e);
    return e;
  };
  const down = (code: string, more?: object) => send('keydown', code, more);
  const drives = (d: DesktopInput) => [d.value('throttle'), d.value('steer'), d.value('lean'), d.held('handbrake')];
  const halves = () => {
    one.use({ kind: 'keys', half: 'left' });
    two.use({ kind: 'keys', half: 'right' });
  };

  it('gives each half to its person, also when both hold their keys', () => {
    halves();
    for (const code of ['KeyW', 'KeyA', 'Space', 'KeyQ', 'ArrowDown', 'ArrowRight', 'Slash', 'Period']) down(code);
    assert.deepEqual(drives(one), [1, -1, 1, true]);
    assert.deepEqual(drives(two), [-1, 1, -1, true]);
    send('keyup', 'ArrowDown');
    send('keyup', 'Space');
    assert.deepEqual(drives(one), [1, -1, 1, false]);
    assert.deepEqual(drives(two), [0, 1, -1, true]);
    send('blur');
    assert.deepEqual([...one.keys, ...two.keys], []);
  });

  it('gives an action to the person whose key it is; the comma does not open the settings', () => {
    halves();
    for (const code of ['KeyX', 'KeyR', 'KeyF', 'KeyL', 'KeyP', 'KeyO', 'Comma']) down(code);
    assert.deepEqual(actions, ['one drive-view', 'one drive-reset', 'one vehicle', 'two drive-view', 'two drive-reset', 'two vehicle']);
  });

  it('opens the map with C and M of the halves, in every mode, and with M of the whole keyboard', () => {
    halves();
    for (const mode of ['drive', 'fly'] as const) {
      one.mode = two.mode = mode;
      down('KeyC');
      down('KeyM');
    }
    assert.deepEqual(actions.splice(0), ['one drive-map', 'two drive-map', 'one drive-map', 'two drive-map']);
    one.mode = two.mode = 'drive';
    one.use({ kind: 'pad', index: 0, id: 'Pad' });
    two.use({ kind: 'keys', half: 'all' });
    down('KeyM');
    assert.deepEqual(actions, ['two map']);
  });

  it('gives every button action of a half with its key', () => {
    halves();
    for (const [half, name] of [['left', 'one'], ['right', 'two']] as const)
      for (const a of ACTIONS) {
        const [key] = HALF_BINDINGS[half][a.id].keys;
        if (a.kind !== 'button' || !key) continue;
        down(key);
        assert.deepEqual(actions.splice(0), [`${name} ${a.id}`]);
      }
  });

  it('keeps the keys of a half from the browser, but not a shortcut of the browser', () => {
    halves();
    assert.equal(down('Slash').defaultPrevented, true);
    assert.equal(down('Slash', { repeat: true }).defaultPrevented, true);
    assert.equal(down('KeyR', { ctrlKey: true }).defaultPrevented, false);
    assert.deepEqual(actions, ['two jump'], 'once, not for each repeat');
  });

  it('lets a key of nobody ask for what is nobody’s own, with the own keys of the first person', () => {
    halves();
    const own = defaultBindings();
    own.map.keys = ['KeyG'];
    one.bindings = own;
    // the pause, the map (its own key; M is the map of the right half), the help; the game says of the others that they do nothing now (game-controls.ts)
    for (const code of ['KeyJ', 'KeyG', 'KeyM', 'KeyH', 'F2', 'Enter']) down(code);
    assert.deepEqual(actions, ['one pause', 'one map', 'two drive-map', 'one help', 'one design', 'one race-start']);
    // two gamepads: the right half is free, and the comma opens the settings again
    one.use({ kind: 'pad', index: 0, id: 'a' });
    two.use({ kind: 'pad', index: 1, id: 'b' });
    actions.length = 0;
    for (const code of ['Comma', 'KeyX', 'ArrowUp']) down(code);
    assert.deepEqual(actions, ['one settings']);
    assert.deepEqual([drives(one)[0], drives(two)[0]], [0, 0]);
  });

  it('leaves the whole keyboard with the own keys to a person beside a gamepad', () => {
    const own = defaultBindings();
    own['drive-view'].keys = ['KeyG'];
    one.bindings = own;
    one.use({ kind: 'keys', half: 'all' });
    two.use({ kind: 'pad', index: 0, id: 'a' });
    for (const code of ['ArrowUp', 'KeyG', 'KeyJ']) down(code);
    assert.equal(one.value('throttle'), 1);
    assert.deepEqual(actions, ['one drive-view', 'one pause']);
    assert.deepEqual([...two.keys], []);
  });

  it('lets a key that is held at a change wait for a new press', () => {
    two.use({ kind: 'pad', index: 0, id: 'a' });
    down('KeyW');
    assert.equal(one.value('throttle'), 1);
    halves();
    down('KeyW', { repeat: true });
    assert.equal(one.value('throttle'), 0);
    send('keyup', 'KeyW');
    down('KeyW');
    assert.equal(one.value('throttle'), 1);
  });

  it('gives nobody a key during a pause or while somebody types', () => {
    halves();
    down('KeyW');
    keyboard.setPaused(true);
    for (const code of ['KeyS', 'ArrowUp', 'KeyJ']) down(code);
    assert.deepEqual([drives(one)[0], drives(two)[0], actions], [0, 0, []]);
    // somebody who comes during the pause waits too
    const mouse = new EventTarget();
    const three = new DesktopInput(keyboard, () => undefined, mouse as HTMLCanvasElement);
    const move = (type: string, clientX: number) => mouse.dispatchEvent(Object.assign(new Event(type), { clientX, clientY: 0 }));
    move('pointerdown', 0);
    move('pointermove', 50);
    assert.equal(three.yaw, 0);
    keyboard.setPaused(false);
    const typed = Object.assign(new Event('keydown'), { code: 'KeyW' });
    const field = new Field();
    // (as an event that bubbles from the field to the window)
    Object.defineProperty(typed, 'target', { get: () => field });
    win.dispatchEvent(typed);
    assert.equal(one.value('throttle'), 0);
  });

  it('forgets a person who leaves', () => {
    halves();
    two.dispose();
    down('ArrowUp');
    assert.equal(two.value('throttle'), 0);
    one.use({ kind: 'any' });
    down('ArrowUp', { repeat: true });
    down('Comma');
    assert.equal(one.value('throttle'), 0);
    assert.deepEqual(actions, ['one settings']);
  });
});
