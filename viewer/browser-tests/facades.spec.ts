/** The doors and windows of made-up walls on made-up ground, drawn by the real wall shader (facade-walls.ts). */
import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { build, type Rolldown } from 'vite';
import type { MadeWall, Part } from './facade-walls.ts';

let code = '';
test.beforeAll(async () => {
  const out = await build({ configFile: false, logLevel: 'error', build: { write: false, minify: false, lib: { entry: path.join(import.meta.dirname, 'facade-walls.ts'), formats: ['iife'], name: 'walls' } } });
  code = ((Array.isArray(out) ? out[0] : out) as Rolldown.RolldownOutput).output[0].code;
});

const PLASTER = 0;
const HALL = 3;
const MODERN = 4;
const TOWN = 7;
/** What touches the ground, and what is above it, of 24 houses of each look. */
async function look(page: Page, wall: Omit<MadeWall, 'seed' | 'material'>, standsOn?: [number, number]): Promise<{ onGround: Part[]; above: Part[]; most: number }> {
  if (!(await page.evaluate(() => 'openings' in window))) await page.addScriptTag({ content: code });
  const walls = [PLASTER, MODERN].flatMap((material) => Array.from({ length: 24 }, (_, i) => ({ ...wall, material, seed: i * 10 + 3 })));
  const all = await page.evaluate(([list, on]) => list.map((w) => (window as unknown as { openings(w: MadeWall, on?: [number, number]): Part[] }).openings(w, on)), [walls, standsOn] as const);
  const touches = (p: Part) => p.low < 0.06;
  return { onGround: all.flat().filter(touches), above: all.flat().filter((p) => !touches(p)), most: Math.max(...all.map((parts) => parts.filter(touches).length)) };
}

/** Whole doors only: a person can go through, and at most one for each wall. */
function expectDoors({ onGround, above, most }: Awaited<ReturnType<typeof look>>): void {
  expect(onGround.length, 'some houses have their door in this wall').toBeGreaterThan(10);
  expect(most, 'one door for a wall').toBe(1);
  for (const p of onGround) {
    expect(p.high, 'a whole door above the ground').toBeGreaterThan(1.8);
    expect(p.high, 'not one that floats').toBeLessThan(2.5);
    expect(p.to - p.from).toBeLessThan(1.7);
  }
  expect(above.length, 'and there are windows').toBeGreaterThan(100);
}

test('on flat ground a door stands on it and no window is cut', async ({ page }) => {
  expectDoors(await look(page, { ground: [3, 3] }));
  expectDoors(await look(page, { ground: [2, 2] }));
  // the test sees the fault: with the ground line of the data alone the ground cuts windows, and no door is whole
  const before = await look(page, {}, [2, 2]);
  expect(before.onGround.length).toBeGreaterThan(10);
  expect(before.onGround.filter((p) => p.high > 1.8 && p.to - p.from < 1.7)).toHaveLength(0);
});

test('on a slope too, whichever side is higher', async ({ page }) => {
  expectDoors(await look(page, { ground: [2, 5.6] }));
  expectDoors(await look(page, { ground: [4, 2.5] }));
});

test('a wall over a roof or a bridge has windows but no door', async ({ page }) => {
  const over = await look(page, { ground: [-1, -1], edge: 3 }, [3, 3]);
  expect(over.onGround).toHaveLength(0);
  expect(over.above.length).toBeGreaterThan(100);
});

test('fronts down a street keep their windows, until a pixel is as wide as a window', async ({ page }) => {
  await page.addScriptTag({ content: code });
  const share = (metres: number) =>
    page.evaluate(
      ([m, materials]) => {
        const { openShare } = window as unknown as { openShare(w: MadeWall, metres: number): number };
        const all = materials.flatMap((material) => Array.from({ length: 12 }, (_, i) => openShare({ material, seed: i * 10 + 3, ground: [0, 0] }, m)));
        return all.reduce((a, b) => a + b) / all.length;
      },
      [metres, [PLASTER, MODERN]] as const,
    );
  const front = await share(0.025);
  expect(front, 'the windows seen from the front').toBeGreaterThan(0.1);
  expect(await share(0.4), 'seen at an angle').toBeGreaterThan(0.7 * front);
  expect(await share(1.2), 'the mean of the wall from afar').toBeLessThan(0.02);
});

test('one looks into rooms behind the windows, and they turn as one walks past', async ({ page }) => {
  await page.addScriptTag({ content: code });
  const walls = await page.evaluate(
    (list) => {
      const { behind } = window as unknown as { behind(w: MadeWall): { rooms: number; turned: number } };
      return list.map((w) => behind(w));
    },
    Array.from({ length: 12 }, (_, i): MadeWall => ({ material: TOWN, seed: i * 10 + 3, ground: [0, 0] })),
  );
  const [rooms, turned] = walls.reduce(([a, b], w) => [a! + w.rooms, b! + w.turned], [0, 0]);
  // (a wall has 480 × 440 pixels)
  expect(rooms, 'one sees more than a dark pane').toBeGreaterThan(12 * 480 * 440 * 0.02);
  expect(turned, 'and something else from the other side').toBeGreaterThan(0.4 * rooms!);
});

test('a high hall is no plain surface, its neighbours differ, and its lit windows are the windows of the day', async ({ page }) => {
  await page.addScriptTag({ content: code });
  const halls = await page.evaluate(
    (walls) => {
      const w = window as unknown as { plainHeight(w: MadeWall): number; lights(w: MadeWall): { lit: number; beside: number }; canvasOf(w: MadeWall): string };
      return walls.map((wall) => ({ plain: w.plainHeight(wall), ...w.lights(wall), picture: w.canvasOf(wall) }));
    },
    Array.from({ length: 24 }, (_, i): MadeWall => ({ material: HALL, seed: i * 10 + 3, ground: [1, 1] })),
  );
  for (const h of halls) expect(h.plain, 'of 10 m').toBeLessThan(6);
  expect(new Set(halls.map((h) => h.picture)).size).toBeGreaterThan(18);
  expect(halls.filter((h) => h.lit > 0).length, 'a few are lit at night').toBeGreaterThan(2);
  for (const h of halls) expect(h.beside, 'light beside a window').toBe(0);
});

test('modern blocks have many colours, and some have loggias above the ground and the door', async ({ page }) => {
  await page.addScriptTag({ content: code });
  const blocks = await page.evaluate(
    (walls) => {
      const w = window as unknown as { openings(w: MadeWall): Part[]; wallColour(w: MadeWall): number[] };
      return walls.map((wall) => ({ colour: w.wallColour(wall).map((v) => Math.round(v / 4)).join(), parts: w.openings(wall) }));
    },
    Array.from({ length: 48 }, (_, i): MadeWall => ({ material: MODERN, seed: i * 5 + 3, ground: [3, 3] })),
  );
  expect(new Set(blocks.map((b) => b.colour)).size).toBeGreaterThan(8);
  // a loggia with its parapet is as high as a storey, a window is not
  const loggias = blocks.map((b) => b.parts.filter((p) => p.high - p.low > 2.4));
  const some = loggias.filter((l) => l.length).length;
  expect(some).toBeGreaterThan(8);
  expect(some).toBeLessThan(40);
  for (const p of loggias.flat()) expect(p.low, 'not in the ground').toBeGreaterThan(0.2);
});

test('a wall with a step in its top edge has windows up to the real edge, and none beside it', async ({ page }) => {
  // its right half ends 5 m up, 2 m above the ground: too low for a window; the left half goes up to 11 m
  const { above } = await look(page, { ground: [3, 3], low: 5 });
  expect(above.length).toBeGreaterThan(60);
  for (const p of above) expect(p.to, 'on the high half').toBeLessThanOrEqual(6);
  // the same at the edge of the data: a wall without a step has no other windows than before
  const whole = await look(page, { ground: [3, 3] });
  expect(whole.above.length).toBeGreaterThan(above.length);
});

test('a representative building has rows of tall windows, no shops, and another look than its neighbours', async ({ page }) => {
  await page.addScriptTag({ content: code });
  const fronts = await page.evaluate(
    (walls) => {
      const w = window as unknown as { openings(w: MadeWall): Part[]; canvasOf(w: MadeWall): string };
      return walls.map((wall) => ({ parts: w.openings(wall), picture: w.canvasOf(wall), plain: w.canvasOf({ ...wall, grand: undefined }) }));
    },
    Array.from({ length: 24 }, (_, i): MadeWall => ({ material: TOWN, seed: i * 10 + 3, ground: [0, 0], grand: 2 })),
  );
  for (const { parts, picture, plain } of fronts) {
    expect(picture).not.toBe(plain);
    // The pixel comparison also detects pieces of frames, hoods and sills.
    const windows = parts.filter((p) => p.low > 0.06 && p.to - p.from > 0.15 && p.high - p.low > 1);
    expect(windows.length, 'several windows').toBeGreaterThanOrEqual(4);
    expect(new Set(windows.map((p) => p.low > 5)).size, 'both rows have windows').toBe(2);
    for (const p of windows) {
      expect(p.high - p.low, 'tall').toBeGreaterThan(2);
      expect(p.to - p.from, 'narrow, so no shop').toBeLessThan(2.2);
    }
  }
});

test('a 22 m representative facade with three storeys draws three rows', async ({ page }) => {
  await page.addScriptTag({ content: code });
  const wall: MadeWall = { material: TOWN, seed: 43, ground: [0, 0], grand: 3, height: 22 };
  const rows = await page.evaluate((wall) => {
    const { openings } = window as unknown as { openings(w: MadeWall): Part[] };
    const sills = openings(wall).filter(({ low, high }) => low > 0.3 && high - low > 2).map(({ low }) => Math.round(low));
    return [...new Set(sills)].sort((a, b) => a - b);
  }, wall);
  expect(rows).toEqual([2, 9, 16]);
});

test('an explicit wall colour shows on halls, modern buildings and sheds', async ({ page }) => {
  await page.addScriptTag({ content: code });
  const colours = await page.evaluate((materials) => {
    const { wallColour } = window as unknown as { wallColour(w: MadeWall): number[] };
    return materials.map((material) => {
      const wall = { material, seed: 43, ground: [0, 0] as [number, number] };
      return [wallColour({ ...wall, wallColour: [195, 60, 60] }), wallColour({ ...wall, wallColour: [60, 60, 195] })];
    });
  }, [HALL, MODERN, 5]);
  for (const [red, blue] of colours) {
    expect(red![0]! - red![2]!).toBeGreaterThan(30);
    expect(blue![2]! - blue![0]!).toBeGreaterThan(30);
  }
});
