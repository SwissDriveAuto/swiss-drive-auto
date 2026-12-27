import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ACTIONS, assign, clearSlot, defaultBindings, findConflicts, hasRoom, invertSource, keyActions, keyName, keyText, keyValue, padText, refuseKey, resetBindings, type Bindings } from './bindings.ts';
import { driveKeyHints, drivePadHints, helpHidden, HOUSE_ACTIONS, keyHelpRows, padLayoutRows } from './controls-help.ts';
import { PadMapper, type PadState } from './gamepad.ts';

function pad(over: { axes?: number[]; pressed?: number[]; values?: Record<number, number> } = {}): PadState {
  const axes = [0, 0, 0, 0];
  (over.axes ?? []).forEach((v, i) => (axes[i] = v));
  const buttons = Array.from({ length: 17 }, (_, i) => {
    const value = over.values?.[i] ?? (over.pressed?.includes(i) ? 1 : 0);
    return { pressed: value > 0.5, value };
  });
  return { connected: true, axes, buttons };
}
/** A mapper with `b`, already activated (by a Menu press and release). */
function mapper(b: Bindings = defaultBindings(), options = {}): PadMapper {
  const m = new PadMapper(options, b);
  m.update(pad({ pressed: [9] }), 'walk');
  m.update(pad(), 'walk');
  return m;
}
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

describe('bindings table', () => {
  it('has unique ids, at most two keys per direction and no conflicts in the defaults', () => {
    const ids = ACTIONS.map((a) => a.id);
    assert.equal(new Set(ids).size, ids.length);
    const b = defaultBindings();
    for (const a of ACTIONS) {
      for (const field of ['keys', 'neg', 'pad'] as const) {
        b[a.id][field].forEach((input, index) => assert.deepEqual(findConflicts(b, { id: a.id, field, index }, input), [], `${a.id}.${field}[${index}] ${input}`));
      }
      assert.ok(b[a.id].keys.length <= 2 && b[a.id].neg.length <= 2);
    }
  });

  it('names keys and pad inputs', () => {
    assert.equal(keyName('KeyW'), 'W');
    assert.equal(keyName('ArrowUp'), '↑');
    assert.equal(keyName('ShiftRight', undefined, true), 'Shift');
    assert.equal(keyName('KeyZ', new Map([['KeyZ', 'y']])), 'Y', 'the layout map wins (QWERTZ)');
    assert.equal(keyName('Numpad4'), 'Num 4');
    const b = defaultBindings();
    assert.equal(keyText(b, 'forward'), 'W S / ↑ ↓');
    assert.equal(keyText(b, 'run'), 'Shift');
    assert.equal(padText(b, 'throttle'), 'RT − LT');
    assert.equal(padText(b, 'drive', true), 'Y / Triangle');
    assert.equal(padText(b, 'forward'), 'Left stick Y');
  });
});

describe('re-mapping the keyboard', () => {
  it('a new key for an action triggers it, the old one no longer does', () => {
    const b = assign(defaultBindings(), { id: 'fly', field: 'keys', index: 0 }, 'KeyJ');
    assert.deepEqual(keyActions(b, 'KeyJ', 'walk'), ['fly']);
    assert.deepEqual(keyActions(b, 'KeyF', 'walk'), []);
    const w = assign(defaultBindings(), { id: 'forward', field: 'keys', index: 0 }, 'KeyO');
    assert.equal(keyValue(w, 'forward', new Set(['KeyO'])), 1);
    assert.equal(keyValue(w, 'forward', new Set(['KeyW'])), 0);
    assert.equal(keyValue(w, 'throttle', new Set(['KeyW'])), 1, 'driving keeps W');
  });

  it('leans the motorbike on Q / E and switches vehicles on F3 (also on foot), the lean only on the keyboard', () => {
    const b = defaultBindings();
    assert.equal(keyValue(b, 'lean', new Set(['KeyQ'])), 1, 'Q leans back');
    assert.equal(keyValue(b, 'lean', new Set(['KeyE'])), -1, 'E leans forward');
    assert.deepEqual(keyActions(b, 'KeyQ', 'drive'), [], 'leaning is held, not an action');
    for (const mode of ['walk', 'fly', 'drive'] as const) assert.deepEqual(keyActions(b, 'F3', mode), ['vehicle'], mode);
    assert.equal(padText(b, 'lean'), '', 'the pad leans with the right stick on the bike, no binding of its own');
    assert.equal(padText(b, 'vehicle'), 'LB');
  });

  it('takes two keys per action', () => {
    let b = assign(defaultBindings(), { id: 'jump', field: 'keys', index: 1 }, 'KeyJ');
    assert.deepEqual(b.jump.keys, ['Space', 'KeyJ']);
    assert.deepEqual(keyActions(b, 'KeyJ', 'walk'), ['jump']);
    assert.deepEqual(keyActions(b, 'Space', 'walk'), ['jump']);
    assert.equal(hasRoom({ id: 'jump', field: 'keys' }, b), false);
    b = clearSlot(b, { id: 'jump', field: 'keys', index: 0 });
    assert.deepEqual(b.jump.keys, ['KeyJ'], 'the clear button removes one key');
  });

  it('finds conflicts within a group and with General, not across on foot and driving', () => {
    const b = defaultBindings();
    assert.deepEqual(findConflicts(b, { id: 'stairs', field: 'keys', index: 0 }, 'KeyF'), [{ id: 'fly', field: 'keys', index: 0 }]);
    assert.deepEqual(findConflicts(b, { id: 'jump', field: 'keys', index: 0 }, 'KeyR'), [{ id: 'roof', field: 'keys', index: 0 }], 'General');
    assert.deepEqual(findConflicts(b, { id: 'fly', field: 'keys', index: 0 }, 'KeyX'), [], 'X is the car camera, a different mode');
    const x = assign(b, { id: 'fly', field: 'keys', index: 0 }, 'KeyX');
    assert.deepEqual(keyActions(x, 'KeyX', 'walk'), ['fly']);
    assert.deepEqual(keyActions(x, 'KeyX', 'drive'), ['drive-view'], 'the same key does one thing on foot and another in the car');
  });

  it('swaps or replaces a conflicting key', () => {
    const swap = assign(defaultBindings(), { id: 'stairs', field: 'keys', index: 0 }, 'KeyF', 'swap');
    assert.deepEqual([swap.stairs.keys, swap.fly.keys], [['KeyF'], ['KeyG']]);
    const replace = assign(defaultBindings(), { id: 'stairs', field: 'keys', index: 0 }, 'KeyF', 'replace');
    assert.deepEqual([replace.stairs.keys, replace.fly.keys], [['KeyF'], []]);
    // moving a key within one axis: W from forward to back
    const back = assign(defaultBindings(), { id: 'forward', field: 'neg', index: 0 }, 'KeyW', 'swap');
    assert.deepEqual([back.forward.keys, back.forward.neg], [['KeyS', 'ArrowUp'], ['KeyW', 'ArrowDown']]);
  });

  it('refuses reserved keys and the settings key, with a reason', () => {
    const b = defaultBindings();
    for (const code of ['Escape', 'Tab', 'F5', 'F12', 'ControlLeft', 'MetaLeft', 'Comma']) assert.match(refuseKey(b, code) ?? '', /\w/, code);
    assert.match(refuseKey(b, 'KeyW', { ctrl: true }) ?? '', /Ctrl/);
    assert.equal(refuseKey(b, 'KeyJ'), undefined);
    assert.equal(refuseKey(b, 'F1'), undefined);
  });

  it('resets the keyboard, the pad or both', () => {
    let b = assign(defaultBindings(), { id: 'fly', field: 'keys', index: 0 }, 'KeyJ');
    b = assign(b, { id: 'fly', field: 'pad', index: 0 }, 'b1');
    const keys = resetBindings(b, 'keys');
    assert.deepEqual([keys.fly.keys, keys.fly.pad], [['KeyF'], ['b1']]);
    const pads = resetBindings(b, 'pad');
    assert.deepEqual([pads.fly.keys, pads.fly.pad], [['KeyJ'], ['b2']]);
    assert.deepEqual(resetBindings(b, 'all'), defaultBindings());
  });
});

describe('race designer and races on the pad', () => {
  it('lets the designer take buttons while it is on, and gives them back after', () => {
    const m = mapper();
    const press = (i: number, mode: 'walk' | 'drive', layer: 'design' | undefined, now = 0) => {
      const a = m.update(pad({ pressed: [i] }), mode, now, false, layer).actions;
      m.update(pad(), mode, now, false, layer);
      return a;
    };
    assert.deepEqual(press(11, 'walk', 'design'), ['design-add'], 'R3 adds a checkpoint instead of the graphics quality');
    assert.deepEqual(press(11, 'walk', undefined), ['quality']);
    assert.deepEqual(press(12, 'walk', 'design'), ['design-wider']);
    assert.deepEqual(press(12, 'walk', undefined), ['level-up']);
    assert.deepEqual(press(8, 'drive', 'design'), ['design-save']);
    assert.deepEqual(press(8, 'drive', undefined), ['drive-run']);
    assert.deepEqual(press(3, 'drive', 'design'), ['drive'], 'Y still gets in and out (and starts a race at a start marker)');
  });

  it('keeps the left-stick click for fast flight in the designer; holding it deletes', () => {
    const m = mapper();
    m.update(pad({ pressed: [9] }), 'fly', 0, false, 'design');
    m.update(pad(), 'fly', 0, false, 'design');
    let f = m.update(pad({ pressed: [10] }), 'fly', 1000, false, 'design');
    assert.deepEqual(f.actions, [], 'nothing on the press');
    assert.equal(f.intent.fast, false);
    f = m.update(pad(), 'fly', 1100, false, 'design');
    assert.equal(f.intent.fast, true, 'a short click switches fast flight on at the release');
    m.update(pad({ pressed: [10] }), 'fly', 2000, false, 'design');
    assert.deepEqual(m.update(pad({ pressed: [10] }), 'fly', 2900, false, 'design').actions, ['design-delete'], 'holding L3 deletes');
    f = m.update(pad(), 'fly', 3000, false, 'design');
    assert.equal(f.intent.fast, true, 'the hold leaves fast flight as it was');
    m.update(pad({ pressed: [11] }), 'fly', 4000, false, 'design');
    assert.deepEqual(m.update(pad({ pressed: [11] }), 'fly', 4900, false, 'design').actions, ['design-remove-map'], 'holding R3: a tree everywhere');
    m.update(pad(), 'fly', 5000, false, 'design');
    m.update(pad({ pressed: [10] }), 'fly', 6000, false, 'design');
    assert.equal(m.update(pad(), 'fly', 6100, false, 'design').intent.fast, false, 'another click switches it off');
  });

  it('D-pad up opens the map while driving, and is the next level on foot', () => {
    const m = mapper();
    assert.deepEqual(m.update(pad({ pressed: [12] }), 'drive').actions, ['drive-map']);
    m.update(pad(), 'walk');
    assert.deepEqual(m.update(pad({ pressed: [12] }), 'walk').actions, ['level-up']);
    m.update(pad(), 'drive');
    assert.deepEqual(m.update(pad({ pressed: [12] }), 'drive', 0, false, 'design').actions, ['design-wider'], 'the designer has it first');
  });

  it('aborts a race on a long View press while driving', () => {
    const m = mapper();
    assert.deepEqual(m.update(pad({ pressed: [8] }), 'drive', 0).actions, ['drive-run']);
    assert.deepEqual(m.update(pad({ pressed: [8] }), 'drive', 900).actions, ['race-abort']);
  });
});

describe('re-mapping the gamepad', () => {
  it('toggles crouch once per B press on foot and keeps the driving camera binding', () => {
    const m = mapper(defaultBindings());
    const b = pad({ pressed: [1] });
    assert.deepEqual(m.update(b, 'walk').actions, ['crouch']);
    assert.deepEqual(m.update(b, 'walk').actions, []);
    m.update(pad(), 'drive');
    assert.deepEqual(m.update(b, 'drive').actions, ['drive-view']);
  });

  it('a new button for an action triggers it, the old one no longer does', () => {
    const b = assign(defaultBindings(), { id: 'jump', field: 'pad', index: 0 }, 'b1');
    const m = mapper(b);
    assert.deepEqual(m.update(pad({ pressed: [1] }), 'walk').actions, ['jump']);
    m.update(pad(), 'walk');
    assert.deepEqual(m.update(pad({ pressed: [0] }), 'walk').actions, [], 'A does nothing on foot now');
    m.update(pad(), 'drive');
    assert.equal(m.update(pad({ pressed: [0] }), 'drive').intent.handbrake, true, 'A is still the handbrake');
  });

  it('a button pressed past half way on a stick works as a button', () => {
    const b = assign(defaultBindings(), { id: 'stairs', field: 'pad', index: 0 }, 'a3+', 'replace');
    const m = mapper(b);
    assert.deepEqual(m.update(pad({ axes: [0, 0, 0, 0.9] }), 'walk').actions, ['stairs']);
  });

  it('binds the throttle to other triggers, with invert', () => {
    let b = defaultBindings();
    b = clearSlot(clearSlot(b, { id: 'throttle', field: 'pad', index: 1 }), { id: 'throttle', field: 'pad', index: 0 });
    b = assign(b, { id: 'throttle', field: 'pad', index: 0 }, 'b5');
    b = assign(b, { id: 'throttle', field: 'pad', index: 1 }, 'b4');
    b = invertSource(b, { id: 'throttle', field: 'pad', index: 1 });
    assert.deepEqual(b.throttle.pad, ['b5', '-b4']);
    const m = mapper(b);
    assert.equal(m.update(pad({ pressed: [5] }), 'drive').intent.throttle, 1);
    assert.equal(m.update(pad({ pressed: [4] }), 'drive').intent.throttle, -1);
    assert.equal(m.update(pad({ values: { 7: 1 } }), 'drive').intent.throttle, 0, 'RT no longer throttles');
    assert.equal(m.update(pad({ values: { 6: 0.5 } }), 'drive').intent.throttle, 0);
  });

  it('binds an axis to a stick axis with invert and the dead zone', () => {
    // walk forward with the right stick, pushed down
    const b = assign(clearSlot(defaultBindings(), { id: 'forward', field: 'pad', index: 0 }), { id: 'forward', field: 'pad', index: 0 }, 'a3', 'replace');
    assert.deepEqual(b.look.pad, [], 'the right stick y was taken from looking');
    let m = mapper(b, { deadZone: 0.3 });
    assert.ok(near(m.update(pad({ axes: [0, 0, 0, 1] }), 'walk').intent.move.y, 1));
    assert.equal(m.update(pad({ axes: [0, 0, 0, 0.25] }), 'walk').intent.move.y, 0, 'inside the dead zone');
    m = mapper(invertSource(b, { id: 'forward', field: 'pad', index: 0 }), { deadZone: 0.3 });
    assert.ok(near(m.update(pad({ axes: [0, 0, 0, 1] }), 'walk').intent.move.y, -1), 'inverted');
  });

  it('opens the settings on a long Menu press and shows the help on a short one', () => {
    const m = mapper();
    assert.deepEqual(m.update(pad({ pressed: [9] }), 'walk', 1000).actions, ['help']);
    assert.deepEqual(m.update(pad({ pressed: [9] }), 'walk', 1500).actions, []);
    assert.deepEqual(m.update(pad({ pressed: [9] }), 'walk', 1810).actions, ['settings']);
    assert.deepEqual(m.update(pad({ pressed: [9] }), 'walk', 3000).actions, [], 'once per hold');
    m.update(pad(), 'walk', 3100);
    assert.deepEqual(m.update(pad({ pressed: [9] }), 'walk', 3200).actions, ['help']);
    assert.deepEqual(m.update(pad(), 'walk', 3300).actions, []);
  });

  it('acts on nothing while silent, and a button held from then on does nothing until pressed again', () => {
    const m = mapper();
    const f = m.update(pad({ pressed: [0], axes: [0, -1], values: { 7: 1 } }), 'walk', 0, true);
    assert.deepEqual([f.actions, f.intent.move.y, f.intent.fast], [[], 0, false]);
    assert.deepEqual(m.update(pad({ pressed: [0] }), 'walk', 16).actions, [], 'held over from the settings page');
    m.update(pad(), 'walk', 32);
    assert.deepEqual(m.update(pad({ pressed: [0] }), 'walk', 48).actions, ['jump']);
  });
});

describe('gamepad sensitivity options', () => {
  it('at 100 % change nothing', () => {
    const a = mapper();
    const b = mapper(defaultBindings(), { lookSpeed: 1, moveSpeed: 1, steerSensitivity: 1 });
    for (const [s, mode] of [
      [pad({ axes: [0.4, -0.7, 0.6, -0.3] }), 'walk'],
      [pad({ axes: [0.55, 0.2, -0.9, 0.1], values: { 7: 0.6 } }), 'drive'],
    ] as const) assert.deepEqual(b.update(s, mode).intent, a.update(s, mode).intent);
  });

  it('50 % look speed halves the look rate, 50 % move speed halves the walk', () => {
    const a = mapper();
    const b = mapper(defaultBindings(), { lookSpeed: 0.5, moveSpeed: 0.5 });
    const s = pad({ axes: [0.3, -0.8, 0.7, -0.6] });
    const x = a.update(s, 'walk').intent;
    const y = b.update(s, 'walk').intent;
    assert.ok(near(y.look.x, x.look.x / 2) && near(y.look.y, x.look.y / 2));
    assert.ok(near(y.move.x, x.move.x / 2) && near(y.move.y, x.move.y / 2));
  });

  it('lower steering sensitivity is gentler near the centre and still reaches full lock', () => {
    const a = mapper();
    const b = mapper(defaultBindings(), { steerSensitivity: 0.5 });
    const half = pad({ axes: [0.6, 0] });
    assert.ok(b.update(half, 'drive').intent.steer < a.update(half, 'drive').intent.steer * 0.7);
    assert.ok(near(b.update(pad({ axes: [1, 0] }), 'drive').intent.steer, 1));
    assert.ok(near(b.update(pad({ axes: [-1, 0] }), 'drive').intent.steer, -1));
  });
});

describe('help from the bindings', () => {
  it('shows the defaults and follows a re-mapping', () => {
    const rows = keyHelpRows(defaultBindings(), 'foot');
    assert.deepEqual(rows[0], { chips: [['W', 'S'], ['↑', '↓']], label: 'Walk forward and back', with: [{ chips: [['Shift']], label: 'run' }, { chips: [['Space']], label: 'jump' }] });
    assert.deepEqual(rows.find((r) => r.label.startsWith('Jump to a level'))?.chips, [['1…9'], ['PgUp'], ['PgDn']]);
    const b = assign(defaultBindings(), { id: 'fly', field: 'keys', index: 0 }, 'KeyJ');
    assert.deepEqual(keyHelpRows(b, 'foot').find((r) => r.label.startsWith('Fly'))?.chips, [['J']]);
  });

  it('lists the pad layout per input, on foot and driving', () => {
    const rows = padLayoutRows(defaultBindings());
    assert.deepEqual(rows.find((r) => r.input === 'RT / R2'), { input: 'RT / R2', foot: ['run', 'flying up'], drive: ['throttle'], design: [] });
    assert.deepEqual(rows.find((r) => r.input === 'Menu / Options'), { input: 'Menu / Options', foot: ['help', 'settings (hold)'], drive: ['help', 'settings (hold)'], design: [] });
    assert.deepEqual(rows.find((r) => r.input === 'D-pad ↑'), { input: 'D-pad ↑', foot: ['next level'], drive: ['map'], design: ['wider'] }, 'the race designer takes the d-pad while it is on');
    assert.deepEqual(rows[0]?.input, 'Left stick');
    assert.ok(rows.find((r) => r.input === 'Right stick')?.drive.includes('motorbike: lean (down: wheelie)'), 'the help says the right stick leans the bike');
  });

  it('names no house keys without a house, and keeps what the game hides', () => {
    assert.deepEqual(helpHidden(['race-driver'], true), ['race-driver']);
    const hide = helpHidden(['race-driver'], false);
    assert.ok(hide.includes('race-driver'));
    // a house key bound by the player is not listed either
    const b = assign(defaultBindings(), { id: 'colours', field: 'keys', index: 0 }, 'KeyJ');
    const labels = (skip: readonly string[]) => (['foot', 'general'] as const).flatMap((g) => keyHelpRows(b, g, undefined, skip)).map((r) => r.label);
    const dropped = labels([]).filter((l) => !labels(HOUSE_ACTIONS).includes(l));
    assert.equal(dropped.length, 4, `levels, stairs, roof and colours: ${dropped.join(', ')}`);
    assert.ok(labels(hide).includes('Walk forward and back'));
    const pad = JSON.stringify(padLayoutRows(b, hide));
    for (const text of ['roof', 'level', 'stairs']) assert.ok(!pad.includes(text), `the pad layout names no ${text}`);
    assert.match(JSON.stringify(padLayoutRows(b, helpHidden([], true))), /next level/);
  });
});

describe('the next engine sound', () => {
  it('has no default key or button and is in no help until it gets one', () => {
    const b = defaultBindings();
    const shown = () => [driveKeyHints(b).some((h) => h.id === 'engine-sound'), drivePadHints(b).some((h) => h.id === 'engine-sound'), padLayoutRows(b).some((r) => r.drive.includes('next engine sound'))];
    assert.deepEqual(defaultBindings()['engine-sound'], { keys: [], neg: [], pad: [] });
    assert.deepEqual(shown(), [false, false, false]);
    b['engine-sound'].keys = ['F7'];
    assert.deepEqual(shown(), [true, false, false]);
    b['engine-sound'].pad = ['b5'];
    assert.deepEqual(shown(), [true, true, true]);
    assert.deepEqual(keyActions(b, 'F7', 'drive'), ['engine-sound']);
  });
});
