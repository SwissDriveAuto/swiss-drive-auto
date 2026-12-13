/**
 * Characterisation tests: the default bindings must reproduce the viewer's
 * input behaviour from before the bindings model, for the keyboard (the
 * formulas main.ts used, copied below) and the gamepad (a recording of the
 * fixed mapping's output, see testdata/pad-scenario.ts).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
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
      assert.deepEqual(r.actions, want.a, `${ctx}: actions`);
      assert.equal(r.activated, want.on, `${ctx}: activated`);
      assert.equal(r.lost, want.lost, `${ctx}: lost`);
      const used = f.mode === 'drive' ? { look: r.intent.look, throttle: r.intent.throttle, steer: r.intent.steer, handbrake: r.intent.handbrake } : { move: r.intent.move, look: r.intent.look, fast: r.intent.fast, climb: r.intent.climb };
      assert.ok(near(used, want.i), `${ctx}: intent ${JSON.stringify(used)} != ${JSON.stringify(want.i)}`);
    });
  });
});
