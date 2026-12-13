/**
 * A recorded gamepad scenario for the characterisation test of the default
 * bindings (`controls.test.ts`): scripted steps through every mode and
 * button, then a long seeded random sequence. The expected output of each
 * frame was recorded from the fixed mapping before the bindings model
 * replaced it (`pad-recording.json`).
 */
import type { PadMode, PadState } from '../gamepad.ts';

export interface ScenarioFrame {
  pad: PadState | undefined;
  mode: PadMode;
  /** Milliseconds since the start. */
  now: number;
}

function state(axes: number[], values: Record<number, number>, connected = true): PadState {
  const a = [0, 0, 0, 0];
  axes.forEach((v, i) => (a[i] = v));
  const buttons = Array.from({ length: 17 }, (_, i) => {
    const value = values[i] ?? 0;
    return { pressed: value > 0.5, value };
  });
  return { connected, axes: a, buttons };
}

/** A small deterministic generator (mulberry32). */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function padScenario(): ScenarioFrame[] {
  const frames: ScenarioFrame[] = [];
  let now = 0;
  const push = (pad: PadState | undefined, mode: PadMode, n = 1) => {
    for (let i = 0; i < n; i++) frames.push({ pad, mode, now: (now += 16) });
  };
  const idle = state([], {});
  // activation: drift does nothing, the first press only activates
  push(idle, 'walk', 2);
  push(state([0.05, 0.05], {}), 'walk');
  push(state([], { 0: 1 }), 'walk', 2);
  push(idle, 'walk');
  // every button once in every mode, released in between
  for (const mode of ['walk', 'fly', 'drive'] as const) {
    for (let b = 0; b < 17; b++) {
      if (b === 10 && mode === 'drive') continue; // the stick click only sprints on foot and flying
      push(state([], { [b]: 1 }), mode, 2);
      push(idle, mode);
    }
  }
  // sticks, triggers and bumpers in every mode
  const sticks = [
    [0, -1, 0, 0],
    [1, 0, 0, 0],
    [0.5, 0.5, -0.3, 0.8],
    [-0.9, 0.9, 1, -1],
    [0.1, 0.1, 0.12, -0.1],
    [0, 0, 0.575, 0],
  ];
  const triggers: Record<number, number>[] = [{ 7: 1 }, { 6: 1 }, { 6: 0.3, 7: 0.7 }, { 7: 0.04 }, { 5: 1 }, { 4: 1 }, { 4: 1, 7: 0.5 }, { 0: 1 }, { 7: 0.52 }, { 7: 0.53 }];
  for (const mode of ['walk', 'fly', 'drive'] as const) {
    for (const s of sticks) for (const t of triggers) push(state(s, t), mode);
  }
  // the left-stick click: running until the stick is let go; flying: faster on / off
  push(state([0, -1], { 10: 1 }), 'walk');
  push(state([0, -1], {}), 'walk', 3);
  push(idle, 'walk');
  push(state([0, -1], {}), 'walk');
  push(state([], { 10: 1 }), 'fly');
  push(idle, 'fly', 3);
  push(state([0, -1], {}), 'fly', 2);
  push(state([], { 10: 1 }), 'fly');
  push(idle, 'fly', 2);
  // a button held across a mode change fires once
  push(state([], { 3: 1 }), 'walk');
  push(state([], { 3: 1 }), 'drive', 3);
  push(idle, 'drive');
  // pulled out mid-input, a disconnected state, plugged back in with a button held
  push(state([1, 0], { 0: 1, 7: 1 }), 'drive');
  push(undefined, 'drive');
  push(state([1, 0], { 7: 1 }, false), 'drive');
  push(state([], { 3: 1 }), 'drive');
  push(idle, 'drive');
  // a long random sequence: sticks, analogue triggers, a few buttons, mode changes, rare disconnects
  const rnd = random(20261213);
  let mode: PadMode = 'walk';
  for (let i = 0; i < 1500; i++) {
    if (rnd() < 0.02) mode = (['walk', 'fly', 'drive'] as const)[Math.floor(rnd() * 3)]!;
    if (rnd() < 0.005) {
      push(undefined, mode);
      continue;
    }
    const axes = [0, 1, 2, 3].map(() => (rnd() < 0.5 ? 0 : rnd() * 2 - 1));
    const values: Record<number, number> = {};
    for (let b = 0; b < 17; b++) {
      if (b === 10 && mode === 'drive') continue;
      const p = b === 6 || b === 7 ? 0.4 : 0.06;
      if (rnd() < p) values[b] = b === 6 || b === 7 ? rnd() : 1;
    }
    push(state(axes, values), mode);
  }
  return frames;
}
