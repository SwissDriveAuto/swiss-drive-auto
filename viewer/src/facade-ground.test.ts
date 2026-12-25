import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FACADE_UNIT } from '../../tools/map/facade-style.ts';
import { GROUND_KNOTS, groundFacades, packTops, TOP_UNIT, type Walls } from './facade-ground.ts';

/** A box of 12 × 12 m and 11 m high with its lowest point at 500 m: walls of two triangles with corners of their own, as the build writes them. */
function house({ foot = [0, 0, 0, 0], floor = 0, code = 1 << 7 } = {}): Walls & { count: number } {
  const w = { position: [] as number[], facade: [] as number[], shape: [] as number[], index: [] as number[] };
  const u = (m: number): number => Math.round(m / FACADE_UNIT);
  // south, east, north, west; seen from outside u runs to the right
  const corners = [[0, 12], [12, 12], [12, 0], [0, 0]] as const;
  corners.forEach(([ax, az], i) => {
    const [bx, bz] = corners[(i + 1) % 4]!;
    const y0 = foot[i]!;
    for (const [s, y] of [[0, y0], [1, y0], [1, 11], [0, y0], [1, 11], [0, 11]] as const) {
      w.index.push(w.index.length);
      w.position.push(ax + (bx - ax) * s, 500 + y, az + (bz - az) * s);
      w.facade.push(u(12 * s), u(y - floor), u(y0 - floor), u(12));
      w.shape.push(u(11 - floor), u(6), u(11 - floor), code);
    }
  });
  return { ...w, count: 8 };
}

/** The ground at the knots of a wall (0 south, 1 east, 2 north, 3 west): heights above the base, and whether the wall reaches it; undefined where nothing was written. */
function ground(w: ReturnType<typeof house>, heightAt: (x: number, z: number) => number | undefined): { done: boolean; walls: ({ at: number[]; stands: number[] } | undefined)[] } {
  const n = w.position.length / 3;
  const out = [new Int16Array(n * 4), new Int16Array(n * 4)] as const;
  const done = groundFacades(w, [0, w.count], heightAt, out);
  const walls = [0, 1, 2, 3].map((i) => {
    const all = Array.from({ length: 6 }, (_, k) => [...out[0].slice((i * 6 + k) * 4, (i * 6 + k) * 4 + 4), ...out[1].slice((i * 6 + k) * 4, (i * 6 + k) * 4 + 4)]);
    for (const c of all) assert.deepEqual(c, all[0], 'every corner of a wall has the same ground, so an opening is decided as a whole');
    return all[0]!.slice(0, 3).some((v) => v) ? { at: all[0]!.map((v) => Math.floor(v / 2) * FACADE_UNIT), stands: all[0]!.map((v) => v & 1) } : undefined;
  });
  return { done, walls };
}
const near = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < 0.03, `${a} is not ${b}`));

test('flat ground 3 m above the foot of the walls: the same all round', () => {
  const { done, walls } = ground(house(), () => 503);
  assert.ok(done);
  for (const w of walls) {
    near(w!.at, new Array(GROUND_KNOTS).fill(3));
    assert.deepEqual(w!.stands, new Array(GROUND_KNOTS).fill(1));
  }
});

test('on a slope each wall has the ground under it, also when opposite walls look the same', () => {
  // rises 0.3 m per metre to the east
  const { walls } = ground(house(), (x) => 502 + 0.3 * x);
  const along = Array.from({ length: GROUND_KNOTS }, (_, k) => 2 + (3.6 * k) / (GROUND_KNOTS - 1));
  near(walls[0]!.at, along);
  near(walls[1]!.at, new Array(GROUND_KNOTS).fill(5.6));
  near(walls[2]!.at, [...along].reverse());
  near(walls[3]!.at, new Array(GROUND_KNOTS).fill(2));
});

test('ground that is not loaded yet: nothing is written, until all of it is there', () => {
  const w = house();
  const half = ground(w, (x) => (x > 6 ? undefined : 503));
  assert.equal(half.done, false);
  assert.ok(half.walls.every((x) => x === undefined));
  assert.ok(ground(w, () => 503).done);
});

test('a wall over a roof keeps its lower edge and does not stand on the ground', () => {
  const { walls } = ground(house({ foot: [6, 0, 0, 0] }), () => 503);
  near(walls[0]!.at, new Array(GROUND_KNOTS).fill(6));
  assert.deepEqual(walls[0]!.stands, new Array(GROUND_KNOTS).fill(0));
  assert.deepEqual(walls[2]!.stands, new Array(GROUND_KNOTS).fill(1));
});

test('a wall whose foot is at the base and hangs over the ground is told apart from one without ground', () => {
  const { walls } = ground(house(), () => 490);
  assert.ok(walls.every((w) => w && w.stands.every((s) => s === 0)));
});

test('buildings with a real ground floor and the walls of airports are left alone', () => {
  for (const w of [house({ floor: 1 }), house({ code: -5 })]) {
    const { done, walls } = ground(w, () => 503);
    assert.ok(done);
    assert.ok(walls.every((x) => x === undefined));
  }
});

test('the real top edge of a wall that is higher than the data says, and nothing where the data is right', () => {
  /** A wall 16 m long: 10 m high up to `step`, then 4 m, which the data gives for all of it. */
  const topsOf = (step: number, data = 4): number[] => {
    const u = (m: number): number => Math.round(m / FACADE_UNIT);
    const quad = (a: number, b: number, h: number) => [[a, 0], [b, 0], [b, h], [a, 0], [b, h], [a, h]] as const;
    const corners = [...quad(0, step, 10), ...quad(step, 16, 4)];
    const w: Walls = {
      position: corners.flatMap(([x, y]) => [x, 500 + y, 0]),
      facade: corners.flatMap(([x, y]) => [u(x), u(y), 0, u(16)]),
      shape: corners.flatMap(() => [u(data), 0, u(data), 1 << 7]),
      index: corners.map((_, i) => i),
    };
    const tops = new Int16Array(corners.length * 4);
    assert.ok(groundFacades(w, [0, 4], () => 500, [new Int16Array(corners.length * 4), new Int16Array(corners.length * 4)], tops));
    for (let c = 1; c < corners.length; c++) assert.deepEqual([...tops.slice(c * 4, c * 4 + 4)], [...tops.slice(0, 4)], 'the same at every corner');
    return [...tops.slice(0, 4)].flatMap((two) => [(two % 128) * TOP_UNIT, Math.floor(two / 128) * TOP_UNIT]);
  };
  assert.deepEqual(topsOf(8), [10, 10, 10, 10, 4, 4, 4, 4]);
  // a part with the step in it counts at its lowest
  assert.deepEqual(topsOf(7), [10, 10, 10, 4, 4, 4, 4, 4]);
  assert.deepEqual(topsOf(8, 10), [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(packTops(1000, 1000), 127 + 128 * 127);
});
