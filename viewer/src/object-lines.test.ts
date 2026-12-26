import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3, type Mesh } from 'three';
import { CATEGORIES, isStrip, type StripParts } from './object-catalog.ts';
import { asLine, asPlaced, checkObjects, LINE_LIMITS, lengthOf, lineProblem, OBJECTS_FORMAT, pathOf, type ObjectItem, type ObjectsDoc, type PlacedLine, type PlacedObject } from './object-doc.ts';
import type { GroundTile } from './object-drape.ts';
import { ObjectLayer } from './object-layer.ts';
import { lineGrab, lineHandles, nearestOn, pulledLine, rowPlots, stretchesOf, type Point } from './object-line.ts';
import { savedPoints, worldPoints } from './object-plot.ts';
import { ObjectScene, type ObjectGround } from './object-scene.ts';
import { stripSteps, type Solid } from './object-strip.ts';
import { OBSTACLES } from './obstacles.ts';
import { MemoryUserStore } from './user-store.ts';
import { HeightField } from './world-package.ts';

// an invented park: no real place
const ORIGIN = { e0: 2_600_000, n0: 1_200_000 };
const fence = (id: string, more: Partial<PlacedLine> = {}): PlacedLine => ({ id, kind: 'line', type: 'wooden-fence', points: [[2_600_004, 1_199_996], [2_600_028, 1_199_996], [2_600_028, 1_199_970]], height: 1.1, ...more });
const row = (id: string, more: Partial<PlacedLine> = {}): PlacedLine => ({ id, kind: 'line', type: 'bench', points: [[2_600_004, 1_199_990], [2_600_024, 1_199_990]], every: 5, size: [1.8, 0.6], heading: 90, along: true, ...more });
const doc = (items: unknown[], more: object = {}): unknown => ({ format: OBJECTS_FORMAT, version: 1, id: 'lv95', revision: 'r-1', items, ...more });
const near = (a: number, b: number, by = 1e-6, why = ''): void => assert.ok(Math.abs(a - b) < by, `${a} is not ${b} ${why}`);

describe('the lines of the document', () => {
  it('reads them, and the objects from before as they were', () => {
    const old = [{ id: 'o-1', kind: 'object', type: 'football-pitch', at: [2_600_050, 1_199_950], heading: 30, size: [37, 55], options: { goals: false }, name: 'Invented park' }];
    assert.deepEqual(checkObjects(doc(old)), doc(old));
    assert.deepEqual(asPlaced(old[0] as ObjectItem), old[0]);
    const lines = [fence('l-1', { closed: true, name: 'Invented garden', options: { colour: 'octarine' } }), row('l-2'), { id: 'l-3', kind: 'line', type: 'later-wall', points: [[1, 2], [3, 4]] }];
    assert.deepEqual(checkObjects(doc(lines)), doc(lines));
    assert.deepEqual(lines.map((l) => asLine(l as ObjectItem)), lines);
    assert.ok(lines.every((l) => !asPlaced(l as ObjectItem)));
  });

  it('keeps lines whose values make no sense or go over the limits, and does not draw them', () => {
    const many = Array.from({ length: LINE_LIMITS.points + 1 }, (_, i) => [i, 0]);
    const bad: object[] = [
      { points: undefined }, { points: 'none' }, { points: [[1, 2]] }, { points: [[1, 2], [3]] }, { points: [[1, 2], [3, null]] }, { points: [[1, 2], [3, '4']] },
      { points: [[1, 2], [3, 4e9]] }, { points: [[1, 2], [Number.NaN, 4]] }, { points: [[1, 2], [Infinity, 4]] }, { points: many },
      { points: [[0, 0], [LINE_LIMITS.length + 1, 0]] }, { height: -1 }, { height: 5000 }, { height: '1' }, { every: 0 }, { every: 0.05, points: [[0, 0], [100, 0]] },
      { size: [1] }, { heading: 'north' }, { along: 1 }, { closed: 'yes' }, { options: [] }, { name: 4 }, { type: 5 },
    ];
    const items = bad.map((b, i) => ({ ...fence(`l-${i}`), ...b })) as ObjectItem[];
    items.forEach((item, i) => assert.equal(asLine(item), undefined, JSON.stringify(bad[i])));
    assert.equal(checkObjects(doc(items)).items.length, bad.length);
  });

  it('says which limit a line goes over', () => {
    const { points, length, objects } = LINE_LIMITS;
    const line = (n: number, by: number): [number, number][] => Array.from({ length: n }, (_, i) => [i * by, 0]);
    assert.equal(lineProblem({ points: line(points, 1) }), undefined);
    assert.equal(lineProblem({ points: line(points + 1, 1) }), 'points');
    assert.equal(lineProblem({ points: line(2, length) }), undefined);
    assert.equal(lineProblem({ points: line(2, length + 1) }), 'length');
    // the way back counts too
    assert.equal(lineProblem({ points: [[0, 0], [length / 2, 0], [length / 2, 10]], closed: true }), 'length');
    assert.equal(lineProblem({ points: line(2, objects - 1), every: 1 }), undefined);
    assert.equal(lineProblem({ points: line(2, objects), every: 1 }), 'objects');
    assert.equal(rowPlots(line(2, objects - 1), { every: 1, size: [1, 1], heading: 0, along: false }, objects).length, objects);
  });

  it('come back from the store as they were saved, with what is not known', async () => {
    const store = new MemoryUserStore();
    const strange = [{ id: 'a-1', kind: 'area', ring: [1] }, { ...fence('l-x', { type: 'later-wall' }), mood: 'good' }];
    await store.put('objects', 'lv95', doc(strange));
    const a = await ObjectLayer.open({ store });
    a.add(fence('l-1', { options: { colour: 'octarine' } }));
    a.add(row('l-2'));
    a.update('l-1', { height: 1.4, name: 'Invented garden' });
    a.update('l-2', { every: 7.5 });
    await a.settled();
    const b = await ObjectLayer.open({ store });
    assert.deepEqual((await store.get<ObjectsDoc>('objects', 'lv95'))!.items, [...strange, fence('l-1', { options: { colour: 'octarine' }, height: 1.4, name: 'Invented garden' }), row('l-2', { every: 7.5 })]);
    assert.deepEqual(b.lines.map((l) => l.id), ['l-x', 'l-1', 'l-2']);
    assert.deepEqual(b.objects, []);
    b.undo();
    b.remove('l-1');
    b.undo();
    assert.equal(b.lines.length, 3);
  });
});

describe('objects along a line', () => {
  const one = { size: [1, 1], heading: 0, along: true } as const;

  it('stand at their distance, around corners too, turned with the line or fixed', () => {
    // east, then south
    const path: Point[] = [[0, 0], [10, 0], [10, 10]];
    const plots = rowPlots(path, { ...one, every: 4, heading: 90 }, 100);
    assert.deepEqual(plots.map((p) => [p.x, p.z]), [[0, 0], [4, 0], [8, 0], [10, 2], [10, 6], [10, 10]]);
    assert.deepEqual(plots.map((p) => Math.round(p.heading)), [180, 180, 180, 270, 270, 270]);
    assert.ok(rowPlots(path, { ...one, every: 4, heading: 45, along: false }, 100).every((p) => p.heading === 45));
    assert.equal(rowPlots(path, { ...one, every: 4 }, 3).length, 3);
  });

  it('leave out points on the same place, and stand once on a line that is shorter than the distance', () => {
    const twice: Point[] = [[0, 0], [0, 0], [6, 0], [6, 0], [6, 0.001], [12, 0]];
    assert.deepEqual(rowPlots(twice, { ...one, every: 6 }, 100).map((p) => Math.round(p.x)), [0, 6, 12]);
    assert.equal(rowPlots([[0, 0], [0.2, 0]], { ...one, every: 6 }, 100).length, 1);
    assert.deepEqual(rowPlots([[3, 3], [3, 3]], { ...one, every: 6 }, 100), []);
  });

  it('do not stand twice where a closed line begins', () => {
    const square: Point[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const plots = rowPlots(pathOf(square, true), { ...one, every: 5 }, 100);
    assert.equal(plots.length, 8);
    assert.equal(new Set(plots.map((p) => `${p.x.toFixed(2)} ${p.z.toFixed(2)}`)).size, 8);
    assert.equal(lengthOf(pathOf(square, true)), 40);
    // two points have no way back
    assert.equal(pathOf(square.slice(0, 2), true).length, 2);
  });
});

/** Hilly ground: tiles of 32 × 32 m from (x0, z0) with posts `step` m apart. */
const hill = (x: number, z: number): number => 500 + 3 * Math.sin(x / 7) + 2 * Math.cos(z / 5) + 0.3 * x;
const steep = (x: number, z: number): number => 500 + 1.2 * x + 0.8 * z;
function tile(x0: number, z0: number, step: number, height = hill): HeightField {
  const n = 32 / step;
  const h = new Float32Array((n + 1) ** 2);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) h[j * (n + 1) + i] = height(x0 + i * step, z0 + j * step);
  return new HeightField(x0, z0, step, step, n, h);
}
const heightOn = (tiles: readonly GroundTile[], x: number, z: number): number | undefined => tiles.map((t) => t.at(x, z)).find((y) => y !== undefined);
const strip = (path: readonly Point[], width: number, parts: StripParts, tiles: readonly GroundTile[]): { solids: (Solid & { x: number; z: number })[] } => ({
  solids: stretchesOf(path, width, parts.posts?.every).map((s) => {
    const steps = stripSteps(s, parts, tiles);
    let step = steps.next();
    while (!step.done) step = steps.next();
    return { ...step.value, x: s.x, z: s.z };
  }),
});
type Triple = [number, number, number];
/** The triangles in world coordinates, with their normals. */
const triangles = ({ solids }: ReturnType<typeof strip>): { p: [Triple, Triple, Triple]; n: Triple }[] =>
  solids.flatMap(({ position, normal, x, z }) =>
    Array.from({ length: position.length / 9 }, (_, i) => ({
      p: [0, 3, 6].map((k) => [position[i * 9 + k]! + x, position[i * 9 + k + 1]!, position[i * 9 + k + 2]! + z]) as [Triple, Triple, Triple],
      n: [...normal.subarray(i * 9, i * 9 + 3)] as Triple,
    })),
  );
const wall: StripParts = { material: 'solid', bars: [{ outline: [[-0.4, -0.5], [0.4, -0.5], [0.4, 1.5], [-0.4, 1.5]], colour: [1, 1, 1] }] };
/** Volume inside the surface: of a closed one only when every side looks out and nothing is missing. */
const volume = (all: ReturnType<typeof triangles>): number => {
  const [ox, oy, oz] = all[0]!.p[0];
  return all.reduce((sum, { p }) => {
    const [a, b, c] = p.map(([x, y, z]) => [x - ox, y - oy, z - oz]) as [Triple, Triple, Triple];
    return sum + (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }, 0);
};

describe('a continuous piece', () => {
  it('is a closed body whose sides look out, also around corners and closed to a ring', () => {
    const flat = [tile(0, 0, 2, () => 500), tile(32, 0, 2, () => 500)];
    const straight = triangles(strip([[2, 5], [50, 5]], 0.8, wall, flat));
    near(volume(straight), 48 * 0.8 * 2, 1e-2);
    // an outline the other way round is the same
    const turned: StripParts = { ...wall, bars: [{ ...wall.bars[0]!, outline: [...wall.bars[0]!.outline].reverse() }] };
    near(volume(triangles(strip([[2, 5], [50, 5]], 0.8, turned, flat))), 48 * 0.8 * 2, 1e-2);
    // the mitre of a right angle has what the middle line has
    near(volume(triangles(strip([[2, 5], [22, 5], [22, 25]], 0.8, wall, flat))), 40 * 0.8 * 2, 1e-2);
    const ring = triangles(strip(pathOf([[4, 4], [24, 4], [24, 24], [4, 24]], true), 0.8, wall, flat));
    near(volume(ring), 80 * 0.8 * 2, 1e-2);
    // no end caps in a ring: no side looks along the line at its start
    assert.ok(!ring.some(({ p }) => p.every(([x]) => Math.abs(x - 4) < 1e-3)));
  });

  it('follows the ground on hills and steep slopes, across tiles of different detail, without gaps', () => {
    for (const height of [hill, steep]) {
      const tiles = [tile(0, 0, 2, height), tile(32, 0, 4, height)];
      const path: Point[] = [[3, 4], [45, 21], [40, 30], [6, 28]];
      const all = triangles(strip(path, 0.8, wall, tiles));
      for (const { p } of all)
        for (const [x, y, z] of p) {
          const middle = nearestPlace(path, x, z);
          const ground = heightOn(tiles, ...middle)!;
          // each corner is 0.5 m below or 1.5 m above the ground under the middle of the line (a corner of the path has one height)
          assert.ok([-0.5, 1.5].some((up) => Math.abs(y - ground - up) < 0.9), `${y - ground} at ${x} ${z}`);
        }
      // the middle of the top between two corners stays within a few centimetres too
      for (const { p, n } of all.filter((t) => t.n[1] > 0.3 && t.p.every(([x, y, z]) => y > heightOn(tiles, x, z)!))) {
        const [x, y, z] = [0, 1, 2].map((k) => (p[0][k]! + p[1][k]! + p[2][k]!) / 3) as Triple;
        const middle = nearestPlace(path, x, z);
        assert.ok(Math.abs(y - heightOn(tiles, ...middle)! - 1.5) < 0.5, `the top at ${x} ${z}, normal ${n}`);
      }
    }
  });

  it('lies on every bend of the ground within 2 cm under its middle', () => {
    const tiles = [tile(0, 0, 2), tile(32, 0, 4)];
    // so thin that it is its middle
    const thin: StripParts = { material: 'solid', bars: [{ outline: [[-0.001, 0], [0.001, 0], [0, 1]], colour: [1, 1, 1] }] };
    const path: Point[] = [[1, 2], [60, 27]];
    const tops = triangles(strip(path, 0.002, thin, tiles)).flatMap(({ p }) => p).filter(([x, y, z]) => y > heightOn(tiles, x, z)! + 0.5).sort((a, b) => a[0] - b[0]);
    assert.ok(tops.length > 20);
    for (let x = 1.5; x < 59.5; x += 0.25) {
      // (the two tiles have other heights where they meet: there the piece goes from one to the other within a cell)
      const by = x > 32 && x < 36 ? 0.12 : 0.03;
      const z = 2 + ((x - 1) * 25) / 59;
      const [a, b] = [tops.filter((p) => p[0] <= x).at(-1)!, tops.find((p) => p[0] > x)!];
      const y = a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0] || 1);
      near(y - 1, heightOn(tiles, x, z)!, by, `at ${x}`);
    }
  });

  it('goes on over a corner that is too sharp for a mitre, and over parts shorter than its width', () => {
    const flat = [tile(0, 0, 2, () => 500)];
    for (const path of [[[4, 10], [24, 10], [5, 12]], [[4, 10], [24, 10], [4, 10]], [[4, 10], [14, 10], [14.1, 10.3], [14.1, 20]], [[4, 10], [4, 10], [24, 10], [24.001, 10], [24, 26]]] as Point[][]) {
      const all = triangles(strip(path, 0.8, wall, flat));
      assert.ok(all.length && all.every(({ p }) => p.flat().every(Number.isFinite)));
      // closed bodies that overlap: none is inside out, and no less than the line has
      assert.ok(volume(all) > lengthOf(path) * 1.6 - 0.1, String(volume(all)));
      for (const { p } of all) for (const [x, , z] of p) assert.ok(nearestOn(path, x, z).distance < 0.4 * Math.SQRT2 + 1e-3);
    }
    assert.deepEqual(stretchesOf([[3, 3], [3, 3]], 0.8), []);
  });

  it('is cut into stretches that meet, each with its own middle', () => {
    const stretches = stretchesOf([[0, 0], [400, 0], [400, 300]], 0.8);
    assert.ok(stretches.length >= 7 && stretches.length <= 13, String(stretches.length));
    for (const [i, s] of stretches.entries()) {
      assert.ok(s.radius < 70);
      const next = stretches[i + 1];
      if (next) assert.deepEqual(s.runs.at(-1)!.stations.at(-1), next.runs[0]!.stations[0]);
    }
    // only the two ends of the line are closed
    assert.deepEqual([stretches.flatMap((s) => s.runs).filter((r) => r.startCap).length, stretches.flatMap((s) => s.runs).filter((r) => r.endCap).length], [1, 1]);
  });

  it('has a post at each corner and at most about its distance apart, each once and from below the ground', () => {
    const parts: StripParts = { material: 'solid', bars: [], posts: { every: 2, half: 0.05, from: -0.5, to: 1, colour: [1, 1, 1] } };
    const tiles = [tile(0, 0, 2), tile(32, 0, 2)];
    const tops = (path: readonly Point[]): [number, number][] => {
      const points = triangles(strip(path, 0.1, parts, tiles)).filter(({ p, n }) => n[1] > 0.99 && p.every(([x, y, z]) => y > heightOn(tiles, x, z)! + 0.5));
      // two triangles for each
      assert.equal(points.length % 2, 0);
      return points.filter((_, i) => i % 2 === 0).map(({ p }) => [(p[0][0] + p[2][0]) / 2, (p[0][2] + p[2][2]) / 2]);
    };
    const path: Point[] = [[2, 3], [11, 3], [11, 4], [60, 20]];
    const open = tops(path);
    for (const [x, z] of path) assert.equal(open.filter((p) => Math.hypot(p[0] - x, p[1] - z) < 1e-2).length, 1, `${x} ${z}`);
    for (const [i, p] of open.entries()) if (i) assert.ok(Math.hypot(p[0] - open[i - 1]![0], p[1] - open[i - 1]![1]) < 2.11);
    const square = tops(pathOf([[4, 4], [24, 4], [24, 24], [4, 24]], true));
    assert.equal(square.length, 40);
  });

  it('leaves out where there is no ground', () => {
    const all = triangles(strip([[10, 5], [80, 5]], 0.8, wall, [tile(0, 0, 2)]));
    assert.ok(all.length && all.every(({ p }) => p.every(([x]) => x < 32.1)));
    assert.equal(triangles(strip([[10, 5], [80, 5]], 0.8, wall, [])).length, 0);
  });

  it('is made of convex bars, for every type, height and colour', () => {
    for (const type of CATEGORIES.flatMap((c) => c.types).filter(isStrip))
      for (const height of [type.height.standard, ...type.height.range]) {
        const { bars, posts } = type.strip(height, Object.fromEntries(type.options.map((o) => [o.id, o.standard])));
        assert.ok(bars.length);
        for (const { outline } of bars)
          outline.forEach(([x, y], i) => {
            const [[bx, by], [cx, cy]] = [outline[(i + 1) % outline.length]!, outline[(i + 2) % outline.length]!];
            assert.ok((bx - x) * (cy - by) - (by - y) * (cx - bx) > 0, `${type.id} ${height}`);
            assert.ok(Math.abs(x) <= type.width / 2 && y <= height + 1e-9);
          });
        near(Math.max(posts?.to ?? 0, ...bars.flatMap((b) => b.outline.map((p) => p[1]))), height);
      }
  });
});
const nearestPlace = (path: readonly Point[], x: number, z: number): Point => {
  const { after } = nearestOn(path, x, z);
  const [[ax, az], [bx, bz]] = [path[after]!, path[after + 1]!];
  const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
  return [ax + (bx - ax) * t, az + (bz - az) * t];
};

describe('the handles of a line', () => {
  const points: Point[] = [[0, 0], [100, 0], [100, 100]];

  it('are its points and one between two that are not close together on the screen', () => {
    assert.deepEqual(lineHandles(points, false, 1).map((h) => `${h.kind} ${h.index} ${h.x} ${h.z}`), ['new 1 50 0', 'new 2 100 50', 'point 0 0 0', 'point 1 100 0', 'point 2 100 100']);
    assert.equal(lineHandles(points, true, 1).filter((h) => h.kind === 'new').length, 3);
    assert.equal(lineHandles(points, false, 3).filter((h) => h.kind === 'new').length, 0);
    // as small as a handle: none
    assert.deepEqual(lineHandles(points, false, 10), []);
  });

  it('move the whole, a point or a new point', () => {
    const grab = (x: number, z: number, mpp = 1) => lineGrab(points, false, 0.8, x, z, mpp);
    assert.deepEqual([grab(3, 4), grab(52, -3), grab(20, 5), grab(20, 30), grab(50, 40, 10)], [{ kind: 'point', index: 0 }, { kind: 'new', index: 1 }, { kind: 'move' }, undefined, { kind: 'move' }]);
    assert.deepEqual(pulledLine(points, { kind: 'move' }, 1, 2), [[1, 2], [101, 2], [101, 102]]);
    assert.deepEqual(pulledLine(points, { kind: 'point', index: 1 }, 1, 2), [[0, 0], [101, 2], [100, 100]]);
    assert.deepEqual(pulledLine(points, { kind: 'new', index: 1 }, 0, 5), [[0, 0], [50, 5], [100, 0], [100, 100]]);
    // on the way back of a closed one
    assert.deepEqual(pulledLine(points, { kind: 'new', index: 3 }, 0, 0), [[0, 0], [100, 0], [100, 100], [50, 50]]);
  });

  it('are saved to the centimetre, the same from every start block', () => {
    const saved = savedPoints([[1.23456, 2.34567]], ORIGIN);
    assert.deepEqual(saved, [[2_600_001.23, 1_199_997.65]]);
    const other = { e0: ORIGIN.e0 + 16_000, n0: ORIGIN.n0 - 16_000 };
    assert.deepEqual(savedPoints(worldPoints(saved, other), other), saved);
  });
});

describe('drawing lines', () => {
  const field = tile(0, 0, 2);
  const ground = (id = 'a'): ObjectGround & { drawnVersion: number } => ({ drawnGround: (b) => (b.minX < 32 && b.maxX > 0 ? [{ id, heights: field }] : []), drawnVersion: 1, terrainHeightAt: (x, z) => field.at(x, z) });
  const draw = (s: ObjectScene, eye: Vector3, g: ObjectGround): void => {
    let frames = 0;
    do s.update([eye], g);
    while (++frames < 500 && s.count.waiting);
  };
  const eye = new Vector3(0, 500, 0);
  const strips = (s: ObjectScene): Mesh[] => s.root.children.filter((c) => c.name === 'wooden-fence strip') as Mesh[];

  it('stands a fence and a row on the ground, each bench at its foot', () => {
    const s = new ObjectScene(() => {});
    s.set([fence('l-1'), row('l-2')], ORIGIN);
    draw(s, eye, ground());
    assert.deepEqual(s.count, { objects: 2, near: 1, laid: 0, lines: 0, strips: 1, standing: 5, waiting: 0 });
    const benches = s.root.children.find((c) => c.name === 'placed-parts') as Mesh & { instanceMatrix: { array: Float32Array } };
    for (let i = 0; i < 5; i++) {
      const [x, y, z] = benches.instanceMatrix.array.subarray(i * 16 + 12, i * 16 + 15) as unknown as Triple;
      near(x, 4 + 5 * i, 1e-3);
      near(y, field.at(x, z)!, 1e-3);
    }
    assert.ok(strips(s)[0]!.castShadow);
    s.set([], ORIGIN);
    draw(s, eye, ground());
    assert.equal(s.root.children.length, 0);
    s.dispose();
  });

  it('makes only what changed again: not the other lines, nothing without a change, a line on other terrain', () => {
    const s = new ObjectScene(() => {});
    const [a, b, c] = [fence('l-1'), fence('l-2', { points: [[2_600_002, 1_199_980], [2_600_022, 1_199_980]] }), row('l-3')];
    s.set([a, b, c], ORIGIN);
    draw(s, eye, ground());
    const [first, second] = strips(s);
    const benches = s.root.children.find((o) => o.name === 'placed-parts') as Mesh & { instanceMatrix: { version: number } };
    const { version } = benches.instanceMatrix;
    draw(s, new Vector3(30, 500, 0), ground());
    s.set([a, { ...b, height: 2 }, c], ORIGIN);
    // the old picture is gone with the old line, the others stay
    draw(s, eye, ground());
    assert.ok(strips(s).includes(first!) && !strips(s).includes(second!) && strips(s).length === 2);
    assert.equal(benches.instanceMatrix.version, version);
    draw(s, eye, { ...ground('b'), drawnVersion: 2 });
    assert.ok(!strips(s).includes(first!) && strips(s).length === 2);
    assert.equal(benches.instanceMatrix.version, version);
  });

  it('draws a long line only near the camera, in stretches with bounds of their own', () => {
    const s = new ObjectScene(() => {});
    s.set([fence('l-1', { points: [[2_600_000, 1_199_990], [2_604_000, 1_199_990]] })], ORIGIN);
    const all = { ...ground(), drawnGround: () => [{ id: 'a', heights: { ...field, at: () => 500 } as unknown as HeightField }] };
    draw(s, eye, all);
    assert.ok(s.count.strips >= 7 && s.count.strips <= 10, String(s.count.strips));
    for (const mesh of strips(s)) {
      mesh.geometry.computeBoundingSphere();
      assert.ok(mesh.geometry.boundingSphere!.radius < 45);
    }
    // the first stretches are left behind
    draw(s, new Vector3(2000, 500, 0), all);
    assert.ok(strips(s).every((m) => Math.abs(m.position.x - 2000) < 600));
  });

  it('draws equal objects in squares, so that those out of sight are not drawn', () => {
    const s = new ObjectScene(() => {});
    const flat: ObjectGround = { drawnGround: () => [], drawnVersion: 1, terrainHeightAt: () => 500 };
    s.set([row('l-1', { points: [[2_600_000, 1_199_990], [2_600_400, 1_199_990]] })], ORIGIN);
    draw(s, eye, flat);
    const meshes = s.root.children as (Mesh & { boundingSphere: { radius: number }; count: number })[];
    assert.deepEqual([meshes.length, meshes.reduce((n, m) => n + m.count, 0)], [3, 81]);
    assert.ok(meshes.every((m) => m.boundingSphere.radius < 80));
  });

  it('draws no pitch along a line, no fence alone, and nothing of an unknown type or kind', () => {
    const s = new ObjectScene(() => {});
    const alone = { id: 'o-1', kind: 'object', type: 'wooden-fence', at: [2_600_010, 1_199_990], heading: 0, size: [2, 2] } as PlacedObject;
    s.set([alone, row('l-1', { type: 'football-pitch' }), fence('l-2', { type: 'later-wall' }), { id: 'a-1', kind: 'area' }, fence('l-3', { height: -4 })], ORIGIN);
    draw(s, eye, ground());
    assert.deepEqual([s.count.objects, s.root.children.length], [0, 0]);
  });

  it('is not among the obstacles, and hides with the other objects in a race', () => {
    for (const kind of Object.keys(OBSTACLES)) assert.ok(!/placed|object|fence|hedge/i.test(kind), kind);
    const s = new ObjectScene(() => {});
    s.set([fence('l-1'), row('l-2')], ORIGIN);
    draw(s, eye, ground());
    s.shown = false;
    assert.equal(s.root.visible, false);
    // the grass stays under a fence and a bench
    s.shown = true;
    assert.ok(!s.bare(4, 10) && !s.bare(10, 4));
  });
});
