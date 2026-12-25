/**
 * A drive recorded before and after a change that must not change how vehicles drive (viewer/README.md, "A drive before
 * and after a change"). Not part of the normal run: it has tests only with `DRIVE_RECORD=<folder>`. The first run writes
 * the recordings into that folder, a later run compares with them.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SETTINGS_KEY } from '../src/storage-keys.ts';
import { expect, test, type Game } from './game.ts';

const folder = process.env.DRIVE_RECORD;

interface Clock {
  start(): void;
  /** Draws the next frame, 1/60 s after the one before. */
  step(): Promise<void>;
}
type ClockWindow = Window & { testClock: Clock };

/** From `start` on, time goes on only with `step`: each run then has the same frames. */
function stoppedClock(): void {
  const now = performance.now.bind(performance);
  const draw = window.requestAnimationFrame.bind(window);
  const waiting = new Map<number, FrameRequestCallback>();
  let stopped = false;
  let time = 0;
  let id = 1e6;
  const later = (f: FrameRequestCallback): number => (waiting.set(++id, f), id);
  (window as unknown as ClockWindow).testClock = {
    start() {
      time = Math.ceil(now());
      stopped = true;
    },
    step() {
      time += 1000 / 60;
      const frames = [...waiting.values()];
      waiting.clear();
      for (const f of frames) f(time);
      return new Promise((done) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => done();
        channel.port2.postMessage(0);
      });
    },
  };
  performance.now = () => (stopped ? time : now());
  window.requestAnimationFrame = (f) => (stopped ? later(f) : draw((t) => (stopped ? void later(f) : f(t))));
}

interface Recording {
  /** The vehicle and its rules in the race and after it. */
  race: unknown;
  after: unknown;
  /** The race's time, s, and the text after the finish. */
  time: number;
  summary: unknown;
  /** Place, direction (radians) and speed (km/h) at each frame: the race, then 15 s of driving freely. */
  frames: number[][];
}

async function drive(game: Game, options: Record<string, unknown>): Promise<Recording> {
  await game.page.addInitScript(stoppedClock);
  await game.page.addInitScript(([key, saved]) => localStorage.setItem(key as string, JSON.stringify({ version: 1, options: saved })), [SETTINGS_KEY, options] as const);
  game.addRace({ id: 'street', name: 'Street race' });
  await game.open({ x: 420, y: 15 });
  await game.press('Enter');
  await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
  // everything near the street is loaded before the clock stops
  await game.page.waitForTimeout(3000);
  return game.vt(async (vt) => {
    const clock = (window as unknown as ClockWindow).testClock;
    const down = new Set<string>();
    const key = (code: string, on: boolean) => {
      if (on === down.has(code)) return;
      if (on) down.add(code);
      else down.delete(code);
      window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true }));
    };
    const steps = async (n: number) => {
      for (let i = 0; i < n; i++) await clock.step();
    };
    const facts = () => {
      const { kind, topSpeedScale, raceRules, treeCollisions } = vt.driving;
      const run = vt.races.run;
      return { kind, topSpeedScale, raceRules, treeCollisions, class: run && [run.vehicle, run.trees, run.realistic] };
    };
    const frames: number[][] = [];
    const note = () => {
      const d = vt.driving;
      frames.push([d.x, d.y, d.z, d.yaw, d.speedKmh]);
    };
    clock.start();
    // the last frame that was asked for before
    await new Promise((r) => setTimeout(r, 200));
    vt.races.restart();
    await steps(400);
    const race = facts();
    for (let i = 0; i < 4000 && !vt.races.run?.summary; i++) {
      const d = vt.driving;
      const ahead = vt.roadAhead(Math.max(8, d.speedKmh / 5));
      const turn = ahead ? Math.atan2(-(ahead.x - d.x), -(ahead.z - d.z)) - d.yaw : 0;
      const off = Math.atan2(Math.sin(turn), Math.cos(turn));
      // (a short turn to each side, too)
      key('KeyA', off > 0.03 || (i > 150 && i < 165));
      key('KeyD', off < -0.03 || (i > 180 && i < 195));
      key('KeyW', d.speedKmh < 120);
      key('KeyS', d.speedKmh > 130);
      await clock.step();
      note();
    }
    for (const code of [...down]) key(code, false);
    const { elapsed: time, summary } = vt.races.run;
    vt.races.abort('');
    vt.placeCar(420, -20, -Math.PI / 2);
    await steps(60);
    const after = facts();
    key('KeyW', true);
    for (let i = 0; i < 900; i++) {
      await clock.step();
      note();
    }
    key('KeyW', false);
    return { race, after, time, summary, frames };
  });
}

/** Writes the first recording; compares a later one with it. */
function keepOrCompare(name: string, now: Recording): void {
  const file = path.join(folder!, `${name}.json`);
  expect(now.summary, 'the race came to its finish').toBeTruthy();
  if (!existsSync(file)) {
    mkdirSync(folder!, { recursive: true });
    writeFileSync(file, JSON.stringify(now));
    console.log(`${name}: recorded, ${now.frames.length} frames, ${now.time.toFixed(3)} s`);
    return;
  }
  const before = JSON.parse(readFileSync(file, 'utf8')) as Recording;
  const { frames, ...rest } = JSON.parse(JSON.stringify(now)) as Recording;
  const { frames: old, ...oldRest } = before;
  const first = frames.findIndex((f, i) => f.some((v, k) => v !== old[i]?.[k]));
  expect({ first, now: frames[first] }, 'the first frame that differs').toEqual({ first: -1, now: undefined });
  expect(frames.length, 'the number of frames').toBe(old.length);
  expect(rest).toEqual(oldRest);
  console.log(`${name}: the same as before in all ${frames.length} frames, ${now.time.toFixed(3)} s`);
}

if (folder) {
  test('the car, with the usual settings', async ({ game }) => keepOrCompare('car', await drive(game, {})));
  test('the motorbike, with a top speed of 50 km/h, without trees, realistic races', async ({ game }) =>
    keepOrCompare('bike', await drive(game, { vehicle: 1, bikeTopSpeed: 50, trees: false, treeCollisions: false, realisticRaces: true })));
}
