import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROAD_LINES_FORMAT, type RoadCentreline, type RoadLinesFile } from '../../tools/map/types.ts';
import { MAP_TILE_FORMAT, type MapManifest } from '../../tools/map/world/nav-format.ts';
import { MapData } from './map-tiles.ts';
import { headingTo } from './object-plot.ts';
import { edgeBeside, edgesAround, headingOf, parallelTo, Surroundings, turnedBy, type Edge } from './object-turn.ts';
import type { TileSource } from './world-package.ts';

/** The place `far` m from (x, z) in a direction, degrees from north. */
const away = (deg: number, far: number, x = 0, z = 0): [number, number] => [x + far * Math.sin((deg * Math.PI) / 180), z - far * Math.cos((deg * Math.PI) / 180)];
/** A street through (x, z) in this direction. */
const street = (deg: number, width = 6, x = 0, z = 0, more: Partial<RoadCentreline> = {}): RoadLinesFile => {
  const [[ax, az], [bx, bz]] = [away(deg, -40, x, z), away(deg, 40, x, z)];
  return { format: ROAD_LINES_FORMAT, version: 1, lines: [{ kind: '6m Strasse', surface: 'paved', width, carried: false, points: [ax, 500, az, bx, 510, bz], ...more }] };
};
const wall = (deg: number, x = 0, z = 0, half = 6): [number, number, number, number] => [...away(deg, -half, x, z), ...away(deg, half, x, z)];
const BENCH = [1.8, 0.6] as const;
const beside = (files: RoadLinesFile[], walls: [number, number, number, number][], x: number, z: number, size: readonly [number, number] = BENCH): Edge | undefined => edgeBeside(edgesAround(files, walls, x, z, 50), x, z, size);
/** The angle between two directions without a front, 0 to 90. */
const between = (a: number, b: number): number => Math.abs(((((a - b) % 180) + 270) % 180) - 90);

describe('what the direction of an object counts from', () => {
  it('is the street or the wall beside it, in every direction', () => {
    for (let deg = 0; deg < 360; deg += 7.5)
      for (const side of [90, -90]) {
        const [x, z] = away(deg + side, 4.5);
        const road = beside([street(deg)], [], x, z)!;
        assert.equal(road.kind, 'street');
        assert.ok(between(headingOf(road), deg) < 0.06, `street ${deg}`);
        const house = beside([], [wall(deg)], x, z)!;
        assert.equal(house.kind, 'building');
        assert.ok(between(headingOf(house), deg) < 0.06, `wall ${deg}`);
        // a bench looks at the street, and away from the wall
        assert.ok(Math.abs(Math.sin(((parallelTo(road, x, z, 90, 0) - (deg - side)) * Math.PI) / 360)) < 0.01, `bench at the street ${deg}`);
        assert.ok(Math.abs(Math.sin(((parallelTo(house, x, z, 90, 0) - (deg + side)) * Math.PI) / 360)) < 0.01, `bench at the wall ${deg}`);
      }
  });

  it('is measured from the edge of the street, not from its middle, and from the outline of the object', () => {
    // 11 m from the middle of a street of 16 m are 3 m from its edge
    assert.ok(beside([street(0, 16)], [], 11, 0));
    assert.equal(beside([street(0, 6)], [], 11, 0), undefined);
    assert.ok(beside([street(0, 6)], [], 11, 0, [2, 12]));
    assert.equal(beside([], [wall(0)], 5.5, 0), undefined);
    assert.equal(beside([], [], 0, 0), undefined);
  });

  it('is measured from the drawn side of a street that is wider or narrower for a part', () => {
    // 4 m wide, from north to south; 40 m from its start 1.5 m wider on each side, at its end as wide as usual
    const road = street(180, 4, 0, 0, { taper: [0, 0, 40, 1.5, 80, 0] });
    assert.ok(beside([road], [], 7.5, 0));
    assert.equal(beside([road], [], 7.5, 38), undefined);
    assert.equal(beside([street(180, 4)], [], 7.5, 0), undefined);
    assert.equal(beside([street(180, 8, 0, 0, { taper: [0, -2, 80, -2] })], [], 7.5, 0), undefined);
  });

  it('counts the shoulder to the street, of an older file the usual one of its surface', () => {
    // 4 m wide, a bench of 1.8 m: near up to 6.9 m without a shoulder
    assert.ok(beside([street(0, 4, 0, 0, { shoulder: 0.45 })], [], 7.3, 0));
    assert.equal(beside([street(0, 4, 0, 0, { shoulder: 0 })], [], 7.3, 0), undefined);
    assert.ok(beside([street(0, 4)], [], 7.3, 0));
    assert.equal(beside([street(0, 4, 0, 0, { surface: 'path' })], [], 7.3, 0), undefined);
  });

  it('is the nearer one of a street and a wall', () => {
    const [road, house] = [street(20, 6), wall(65, 9, 0)];
    assert.equal(beside([road], [house], 4.5, 0)!.kind, 'street');
    assert.equal(beside([road], [house], 7.5, 0)!.kind, 'building');
  });

  it('is the nearer street at a crossing, and never a tunnel', () => {
    const crossing = [street(10), street(80)];
    assert.ok(between(headingOf(beside(crossing, [], ...away(10, 20, 4, 0))!), 10) < 0.06);
    assert.ok(between(headingOf(beside(crossing, [], ...away(80, 20, 0, 4))!), 80) < 0.06);
    assert.equal(beside([street(10, 6, 0, 0, { tunnel: {} })], [], 4, 0), undefined);
  });

  it('is the longer wall at a corner, and no tiny piece of an outline', () => {
    const corner: [number, number, number, number][] = [[0, 0, 0, 3], [0, 0, 9, -3]];
    assert.equal(headingOf(beside([], corner, -1, -1)!), headingOf({ kind: 'building', a: [0, 0], b: [9, -3], half: 0 }));
    assert.equal(beside([], [[0, 0, 0.3, 0.3]], 0, 1), undefined);
  });
});

describe('turning', () => {
  it('stops at each 45° from the reference, over 0 and 360 too', () => {
    const at = { x: 3, z: 4 };
    for (const [to, stop] of [[0, 352.9], [5, 352.9], [20, 37.9], [37, 37.9], [200, 217.9], [350, 352.9]] as const) assert.equal(headingTo(at, ...away(to, 9, 3, 4), 82.9), stop, `${to}`);
    assert.equal(headingTo(at, ...away(359.8, 9, 3, 4), 0), 0);
    assert.equal(headingTo(at, ...away(17, 9, 3, 4)), 17);
  });

  it('leads back after eight steps from any direction', () => {
    for (const from of [0, 0.1, 12.3, 44.9, 82.875, 359.9, 123.456789])
      for (const by of [45, -45]) {
        let heading = from;
        for (let i = 0; i < 8; i++) heading = turnedBy(heading, by);
        assert.equal(heading, from);
      }
    assert.deepEqual([turnedBy(350, 45), turnedBy(10, -45), turnedBy(315, 45), turnedBy(200, 180)], [35, 325, 0, 20]);
  });

  it('keeps the way that a long thing looks, as far as it can', () => {
    const edge: Edge = { kind: 'street', a: [0, 0], b: away(30, 50), half: 3 };
    assert.deepEqual([0, 100, 130, 300, 310].map((now) => parallelTo(edge, 5, 0, undefined, now)), [30, 30, 210, 210, 30]);
  });
});

describe('the edges around the places', () => {
  const edge: Edge = { kind: 'building', a: [0, 0], b: [9, 0], half: 0 };
  const rest = (ms: number) => new Promise((done) => setTimeout(done, ms));

  it('are read once for a square; what is on its way when the map changes is not used', async () => {
    let [reads, told] = [0, 0];
    const around = new Surroundings(async () => (reads++, [edge]), () => told++);
    assert.equal(around.known(1, 1, BENCH), undefined);
    const first = around.read(1, 1, BENCH);
    assert.equal(around.read(30, 9, BENCH), first);
    await first;
    assert.deepEqual([around.known(12, 25, BENCH), reads, told], [[edge], 1, 1]);
    const late = around.read(40, 1, BENCH);
    around.clear();
    await late;
    assert.deepEqual([reads, told, around.known(40, 1, BENCH), around.known(1, 1, BENCH)], [2, 1, undefined, undefined]);
  });

  it('are not read for the squares that the mouse sweeps over, only where it rests', async () => {
    const reads: number[] = [];
    const around = new Surroundings(async (x) => (reads.push(x), [edge]), () => {});
    for (let x = 0; x < 100; x++) around.wish(x * 32 + 1, 1, BENCH);
    await rest(100);
    assert.deepEqual(reads, [99 * 32 + 16]);
    assert.ok(around.known(99 * 32 + 1, 1, BENCH));
  });

  it('are read for at most two squares at a time under the mouse, and kept for the last hundred', async () => {
    let answers: (() => void)[] = [];
    const slow = new Surroundings(() => new Promise((done) => answers.push(() => done([edge]))), () => {});
    for (const x of [0, 40, 80]) {
      slow.wish(x, 1, BENCH);
      await rest(80);
    }
    assert.equal(answers.length, 2);
    answers.forEach((answer) => answer());
    await rest(100);
    assert.equal(answers.length, 3);
    const many = new Surroundings(async () => [edge], () => {});
    for (let i = 0; i < 101; i++) await many.read(i * 32 + 1, 1, BENCH);
    assert.deepEqual([many.known(1, 1, BENCH), many.known(33, 1, BENCH)], [undefined, [edge]]);
  });

  it('do not wait for ever behind squares that never come, and end when the tool closes', async () => {
    const asked: number[] = [];
    const around = new Surroundings((x) => (asked.push(x), x > 3 * 32 ? Promise.resolve([edge]) : new Promise(() => {})), () => {});
    for (const x of [0, 40]) {
      around.wish(x, 1, BENCH);
      await rest(80);
    }
    around.wish(100, 1, BENCH);
    await rest(200);
    assert.deepEqual(asked, [16, 48]);
    await rest(1000);
    assert.deepEqual([asked, !!around.known(100, 1, BENCH)], [[16, 48, 112], true]);
    // closed while one is wished
    around.wish(200, 1, BENCH);
    around.clear();
    await rest(100);
    assert.equal(asked.length, 3);
  });
});

it('finds the walls of the map around a place over the side of a tile, without the cut there', async () => {
  // a house from x = 90 to 110 and z = 40 to 50 on two tiles of 100 m, each cut 1 m outside of the tile (tools/map/world/navmap.ts)
  const tile = (x0: number, ring: number[]) => ({ format: MAP_TILE_FORMAT, version: 1, x0, z0: 0, q: 1, lines: {}, areas: { building: [[ring]] } });
  const files: Record<string, unknown> = { 'map/0_0.json': tile(0, [90, 40, 11, 0, 0, 10, -11, 0]), 'map/1_0.json': tile(100, [-1, 40, 11, 0, 0, 10, -11, 0]) };
  const source = { fetch: async (file: string) => new TextEncoder().encode(JSON.stringify(files[file])).buffer } as unknown as TileSource;
  const data = new MapData({ originX: 0, originZ: 0, levels: [{ size: 100, minMetresPerPixel: 0, files: 'map/{x}_{y}.json', tiles: [[0, 0], [1, 0]] }] } as unknown as MapManifest, source);
  const walls = await data.wallsNear(100, 45, 20);
  const upright = walls.filter(([ax, , bx]) => ax === bx).map(([ax]) => ax);
  assert.deepEqual([walls.length, upright.sort((a, b) => a - b)], [6, [90, 110]]);
  assert.deepEqual(await data.wallsNear(50, 80, 20), []);
});
