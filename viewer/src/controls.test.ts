/**
 * Characterisation tests: the default bindings must reproduce the viewer's
 * input behaviour from before the bindings model, for the keyboard (the
 * formulas main.ts used, copied below) and the gamepad (a recording of the
 * fixed mapping's output, see testdata/pad-scenario.ts).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { defaultBindings, keyActions, keyHeld, keyValue, MODES } from './bindings.ts';
import { PadMapper } from './gamepad.ts';
import { padScenario } from './testdata/pad-scenario.ts';

interface Recorded {
  a: string[];
  on: boolean;
  lost: boolean;
  i: Record<string, unknown>;
}

const near = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (a && b && typeof a === 'object' && typeof b === 'object') return Object.keys(b).every((k) => near((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  return a === b;
};

describe('default gamepad bindings (characterisation)', () => {
  it('reproduce the recorded intents and actions of the fixed mapping', () => {
    const recorded = JSON.parse(readFileSync(new URL('./testdata/pad-recording.json', import.meta.url), 'utf8')) as Recorded[];
    const frames = padScenario();
    assert.equal(frames.length, recorded.length);
    const m = new PadMapper();
    frames.forEach((f, n) => {
      const r = m.update(f.pad, f.mode, f.now);
      const want = recorded[n]!;
      const ctx = `frame ${n} (${f.mode})`;
      // The recording predates crouching, the graphics-quality action, the map (View on foot and flying), the vehicle switch (LB on foot and driving), the pause (RB there), and the map, the look of the vehicle and the hill to jump from with its strength (D-pad up, down, right and left) while driving.
      assert.deepEqual(r.actions.filter((x) => x !== 'quality' && x !== 'crouch' && x !== 'map' && x !== 'vehicle' && x !== 'pause' && x !== 'drive-map' && x !== 'vehicle-look' && x !== 'jump-hill' && x !== 'hill-strength'), want.a, `${ctx}: actions`);
      assert.equal(r.activated, want.on, `${ctx}: activated`);
      assert.equal(r.lost, want.lost, `${ctx}: lost`);
      const used = f.mode === 'drive' ? { look: r.intent.look, throttle: r.intent.throttle, steer: r.intent.steer, handbrake: r.intent.handbrake } : { move: r.intent.move, look: r.intent.look, fast: r.intent.fast, climb: r.intent.climb };
      assert.ok(near(used, want.i), `${ctx}: intent ${JSON.stringify(used)} != ${JSON.stringify(want.i)}`);
    });
  });
});

/** The key handling before the bindings model, copied from input.ts and main.ts; M has opened the map since the map exists, and the plan colours (J), the frame-rate measurement (P) and the roads overlay (T) have no default key. */
const LEGACY_KEY_ACTIONS: Record<string, string> = {
  KeyF: 'fly',
  KeyR: 'roof',
  KeyC: 'crouch',
  KeyM: 'map',
  KeyO: 'quality',
  KeyH: 'help',
  KeyG: 'stairs',
  KeyB: 'buildings',
  // added after the bindings model: the ground look (game textures / aerial imagery)
  KeyY: 'ground',
  KeyV: 'drive',
  KeyX: 'drive-view',
  KeyU: 'drive-reset',
  KeyN: 'drive-run',
  PageUp: 'level-up',
  PageDown: 'level-down',
};
function legacyAction(code: string): string | undefined {
  const digit = /^Digit([1-9])$/.exec(code);
  return digit ? `level-${Number(digit[1]) - 1}` : code === 'Space' ? 'jump' : LEGACY_KEY_ACTIONS[code];
}
function legacyIntent(keys: ReadonlySet<string>) {
  const axis = (neg: string, pos: string) => (keys.has(pos) ? 1 : 0) - (keys.has(neg) ? 1 : 0);
  return {
    turn: Math.sign(axis('KeyD', 'KeyA') + axis('ArrowRight', 'ArrowLeft')),
    tilt: axis('KeyK', 'KeyI'),
    fwd: Math.sign(axis('KeyS', 'KeyW') + axis('ArrowDown', 'ArrowUp')),
    side: axis('KeyQ', 'KeyE'),
    shift: keys.has('ShiftLeft') || keys.has('ShiftRight'),
    climb: axis('KeyZ', 'Space'),
    throttle: axis('KeyS', 'KeyW') + axis('ArrowDown', 'ArrowUp'),
    steer: axis('KeyA', 'KeyD') + axis('ArrowLeft', 'ArrowRight'),
    handbrake: keys.has('Space'),
  };
}

describe('default keyboard bindings (characterisation)', () => {
  const b = defaultBindings();

  it('give the same movement, look and driving values for every combination of the movement keys', () => {
    const codes = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyQ', 'KeyE', 'KeyI', 'KeyK', 'KeyZ', 'Space', 'ShiftLeft', 'ShiftRight'];
    for (let mask = 0; mask < 1 << codes.length; mask++) {
      const keys = new Set(codes.filter((_, i) => mask & (1 << i)));
      const want = legacyIntent(keys);
      const got = {
        // main.ts: yaw -= sign(turn); the turn axis is positive to the right
        turn: -Math.sign(keyValue(b, 'turn', keys)) || 0,
        tilt: keyValue(b, 'look', keys),
        fwd: Math.sign(keyValue(b, 'forward', keys)),
        side: keyValue(b, 'strafe', keys),
        shift: keyHeld(b, 'run', keys),
        climb: keyValue(b, 'climb', keys),
        throttle: keyValue(b, 'throttle', keys),
        steer: keyValue(b, 'steer', keys),
        handbrake: keyHeld(b, 'handbrake', keys),
      };
      assert.deepEqual(got, { ...want, turn: want.turn || 0 }, [...keys].join('+'));
    }
  });

  it('trigger the same actions for every key in every mode (plus L, the new settings key, Enter for races, P for the next driver, J for the pause, G for a hill and I for its strength)', () => {
    const codes = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `Key${c}`).concat([...'0123456789'].map((d) => `Digit${d}`), ['Space', 'PageUp', 'PageDown', 'ArrowUp', 'ShiftLeft', 'Comma', 'Escape', 'Enter', 'F1']);
    for (const mode of MODES) {
      for (const code of codes) {
        // Enter starts a race (in the car; on foot it says to get in)
        // T lost the roads overlay: outside the map it now teleports to the map's destination, as the map's own key
        // (G walks the stairs of the house on foot; in a vehicle it was free)
        const legacy = code === 'KeyG' && mode === 'drive' ? 'jump-hill' : code === 'KeyI' ? 'hill-strength' : code === 'KeyL' ? 'mouse-lock' : code === 'Comma' ? 'settings' : code === 'Enter' ? 'race-start' : code === 'KeyT' ? 'map-teleport' : code === 'KeyP' ? 'race-driver' : code === 'KeyJ' ? 'pause' : legacyAction(code);
        assert.deepEqual(keyActions(b, code, mode), legacy ? [legacy] : [], `${code} in ${mode}`);
      }
    }
  });

  it('keep every old key while the race designer is on, and give it only keys that are free elsewhere', () => {
    const codes = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => `Key${c}`).concat([...'0123456789'].map((d) => `Digit${d}`), ['Space', 'PageUp', 'PageDown', 'ArrowUp', 'ShiftLeft', 'Comma', 'Escape', 'F1']);
    for (const mode of MODES) for (const code of codes) assert.deepEqual(keyActions(b, code, mode, 'design'), keyActions(b, code, mode), `${code} in ${mode}`);
    assert.deepEqual(keyActions(b, 'Insert', 'drive', 'design'), ['design-add']);
    assert.deepEqual(keyActions(b, 'Insert', 'walk'), [], 'nothing outside the designer');
  });
});
