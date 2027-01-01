import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { RoadNetwork, type Segment } from './roadnet.ts';
import { KERB, kerbsAlong, kerbsAround, kerbShape, type Kerb, type KerbSource } from './sidewalks.ts';

const street = (over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: '6m Strasse', surface: 'paved', width: 6, carried: false, points: [-30, 10, 0, 30, 10, 0], ...over });
const everywhere = (): boolean => true;
const segmentsOf = (roads: RoadNetwork): Segment[] => roads.segments.filter((s): s is Segment => !!s);
const ends = (k: Kerb) => [k.a, k.b];

test('a kerb stands at the edge of a street where the ground is paved, as wide as there is room', () => {
  const roads = new RoadNetwork([street()]);
  // paved on the south side only, with a wall 2.5 m from the edge; the ground there is 3 cm higher
  const src: KerbSource = { roads, ground: (_x, z) => ({ paved: z > 0 ? 1 : 0, clear: Math.min(z - 3, 5.5 - z) }), terrain: () => 10.03 };
  const kerbs = segmentsOf(roads).flatMap((s) => kerbsAlong(src, s, everywhere));
  assert.equal(kerbs.length, 20);
  for (const e of kerbs.flatMap(ends)) {
    assert.ok(Math.abs(e.z - 3) < 1e-9 && e.nz > 0.99, `${e.z}`);
    assert.ok(e.wide > 1.5 && e.wide <= 2.5, `${e.wide}`);
    assert.ok(Math.abs(e.out - 10.05) < 1e-6, 'its outer edge lies on the ground');
  }
  // one goes on where the other ends, with the joints of the stones in step
  const along = kerbs.map((k) => [k.a.along, k.b.along]).sort((p, q) => p[0]! - q[0]!);
  along.slice(1).forEach((p, i) => assert.ok(Math.abs(p[0]! - along[i]![1]!) < 1e-9));
  assert.deepEqual(segmentsOf(roads).flatMap((s) => kerbsAlong({ ...src, ground: () => undefined }, s, everywhere)), []);
  assert.equal(segmentsOf(roads).flatMap((s) => kerbsAlong(src, s, (x) => x > 0)).length, 10, 'only what is asked for');
});

test('a building whose box reaches over the street takes no pavement away: its walls count, and the other streets', () => {
  const roads = new RoadNetwork([street()]);
  /** How wide the pavements on the south side are. */
  const wide = (wall: number | undefined, on = roads, over: Partial<KerbSource> = {}): number[] => {
    const src: KerbSource = { roads: on, ground: (_x, z) => ({ paved: z > 0 ? 1 : 0, clear: -4 }), terrain: () => 10, wallFrom: () => wall, ...over };
    const s = segmentsOf(on)[0]!;
    return [...new Set(kerbsAlong(src, s, everywhere).flatMap(ends).map((e) => Number(e.wide.toFixed(6))))];
  };
  assert.deepEqual(wide(9), [2.7], 'no wall near');
  assert.deepEqual(wide(1.8), [1.8], 'up to the wall');
  assert.deepEqual(wide(0.6), [0.6], 'a narrow one');
  assert.deepEqual(wide(0.3), [], 'no room');
  assert.deepEqual(wide(undefined), [], 'the buildings are not known yet');
  assert.deepEqual(wide(9, roads, { ground: () => ({ paved: 0.1, clear: -4 }) }), [], 'not paved');
  // another street 2 m beside this one: only half a pavement, and none on it
  const two = new RoadNetwork([street(), street({ points: [-30, 10, 8, 30, 10, 8] })]);
  assert.deepEqual(wide(9, two), [1.7]);
  // asked at the edge of the street, straight out of it
  const asked: number[][] = [];
  wide(9, roads, { wallFrom: (...of) => (asked.push(of), 9) });
  for (const [, y, z, dx, dz] of asked) assert.ok(y === 10 && Math.abs(z! - 3) < 1e-9 && Math.abs(dx!) < 1e-9 && dz! > 0.99);
});

test('the kerbs of a street end at the junction, and others go around it from street to street', () => {
  const ring = [-6, 10, -6, -6, 10, 6, 6, 10, 6, 6, 10, -6];
  const arm = (dx: number, dz: number): RoadCentreline => street({ points: [0, 10, 0, 40 * dx, 10, 40 * dz] });
  // three streets: the west side of the junction has none
  const roads = new RoadNetwork([arm(1, 0), arm(0, 1), arm(0, -1)], 32, [{ points: [0, 10, 0, ...ring] }]);
  const src: KerbSource = { roads, ground: () => ({ paved: 1, clear: 9 }), terrain: () => 10 };
  const along = segmentsOf(roads).flatMap((s) => kerbsAlong(src, s, everywhere));
  assert.ok(along.length > 0);
  for (const e of along.flatMap(ends)) assert.ok(Math.max(Math.abs(e.x), Math.abs(e.z)) > 6 - 0.05, `${e.x} ${e.z}`);
  const around: Kerb[] = [];
  roads.forEachJunction(0, 0, 10, (patch) => around.push(...kerbsAround(src, patch)));
  assert.ok(around.length > 0);
  // along the west side, just inside the ring's shoulder, looking out
  for (const e of around.flatMap(ends)) assert.ok(e.x < -5 && e.x > -6 && e.nx < 0, `${e.x} ${e.z} ${e.nx}`);
  const [from, to] = [Math.min(...around.flatMap(ends).map((e) => e.z)), Math.max(...around.flatMap(ends).map((e) => e.z))];
  assert.ok(from < -5 && to > 5, `${from} ${to}`);
});

test('the kerb around a junction begins where the one along the street ends', () => {
  // the corners of the patch are cut
  const ring = [-3.45, 10, -9, 3.45, 10, -9, 5, 10, -5, 9, 10, -3.45, 9, 10, 3.45, 5, 10, 5, 3.45, 10, 9, -3.45, 10, 9];
  const roads = new RoadNetwork([street({ points: [0, 10, 0, 40, 10, 0] }), street({ points: [0, 10, 0, 0, 10, 40] }), street({ points: [0, 10, 0, 0, 10, -40] })], 32, [{ points: [0, 10, 0, ...ring] }]);
  const src: KerbSource = { roads, ground: () => ({ paved: 1, clear: 9 }), terrain: () => 10 };
  const along = segmentsOf(roads).flatMap((s) => kerbsAlong(src, s, everywhere)).flatMap(ends);
  const around: Kerb[] = [];
  roads.forEachJunction(0, 0, 10, (patch) => around.push(...kerbsAround(src, patch)));
  // the two corners beside the street to the east
  for (const side of [-1, 1]) {
    const [end, begin] = [along, around.flatMap(ends)].map((list) => list.filter((e) => Math.abs(e.z - 3 * side) < 0.01 && e.nz * side > 0.99).map((e) => e.x));
    assert.ok(Math.abs(Math.min(...end!) - Math.max(...begin!)) < 0.02, `${Math.min(...end!)} ${Math.max(...begin!)}`);
  }
});

test('where a wide street goes on as a narrow one, the kerb follows the junction, not the width of the wide street', () => {
  // from the west 11 m wide, to the east 7 m, and a street to the south; the patch narrows on its north side
  const ring = [-10, 10, 5.95, -10, 10, 0, -10, 10, -5.95, 3, 10, -3.95, 3, 10, 0, 3, 10, 3.95, 3, 10, 8, 0, 10, 8, -3, 10, 8, -3, 10, 5.95];
  const roads = new RoadNetwork([street({ width: 11, points: [-40, 10, 0, 0, 10, 0] }), street({ width: 7, points: [0, 10, 0, 40, 10, 0] }), street({ points: [0, 10, 0, 0, 10, 40] })], 32, [{ points: [-2, 10, 1, ...ring] }]);
  const src: KerbSource = { roads, ground: () => ({ paved: 1, clear: 9 }), terrain: () => 10 };
  const wide = segmentsOf(roads).filter((s) => s.half === 5.5);
  const along = wide.flatMap((s) => kerbsAlong(src, s, everywhere)).flatMap(ends);
  assert.ok(along.length > 0 && along.every((e) => e.x < -10 + 0.05), `${Math.max(...along.map((e) => e.x))}`);
  const around: Kerb[] = [];
  roads.forEachJunction(0, 0, 10, (patch) => around.push(...kerbsAround(src, patch)));
  const north = around.flatMap(ends).filter((e) => e.z < 0);
  assert.ok(Math.min(...north.map((e) => e.x)) < -9.5 && Math.max(...north.map((e) => e.x)) > 2.5, 'from street to street');
  // (none across a street)
  for (const k of around) assert.ok(Math.abs(k.z) > 3 && !(k.z > 7), `${k.x} ${k.z}`);
});

test('in a sharp bend too the light falls on each stone from the side that it looks to', () => {
  const bend = new RoadNetwork([street({ points: [-28, 10, -28, 0, 10, 0, 28, 10, -28] })]);
  const src: KerbSource = { roads: bend, ground: () => ({ paved: 1, clear: 9 }), terrain: () => 10 };
  const kerbs = segmentsOf(bend).flatMap((s) => kerbsAlong(src, s, everywhere));
  assert.ok(Math.max(...kerbs.flatMap(ends).map((e) => Math.abs(e.nz))) > 1.06, 'longer than 1 where the edges are cut askew');
  const g = kerbShape(kerbs);
  const [p, normal, index] = [g.getAttribute('position'), g.getAttribute('normal'), g.getIndex()!];
  for (let t = 0; t < index.count; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(p, index.getX(t + k))) as [Vector3, Vector3, Vector3];
    const face = b.sub(a).cross(c.sub(a));
    if (face.length() < 1e-6) continue;
    for (const k of [0, 1, 2]) {
      const n = new Vector3().fromBufferAttribute(normal, index.getX(t + k));
      assert.ok(n.dot(face.normalize()) > 0.25, `${n.toArray()} on a face that looks to ${face.toArray()}`);
      assert.ok(Math.abs(n.length() - 0.95) < 0.05, `${n.length()}`);
    }
  }
});

test('the shape faces up and towards the street on both sides of it', () => {
  const roads = new RoadNetwork([street()]);
  const src: KerbSource = { roads, ground: () => ({ paved: 1, clear: 9 }), terrain: () => 10 };
  const kerbs = segmentsOf(roads).flatMap((s) => kerbsAlong(src, s, everywhere));
  const g = kerbShape(kerbs);
  const p = g.getAttribute('position');
  const own = g.getAttribute('vtKerb');
  const index = g.getIndex()!;
  assert.equal(index.count, kerbs.length * 5 * 6);
  let [top, faces] = [-Infinity, 0];
  for (let t = 0; t < index.count; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index.getX(t + k)) as [number, number, number];
    const [ux, uy, uz] = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)];
    const [vx, vy, vz] = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)];
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    if (Math.hypot(nx, ny, nz) < 1e-9) continue;
    faces++;
    const side = Math.sign(p.getZ(a));
    assert.ok(ny > 1e-9 || nz * side < 0, `a face looks away: ${nx} ${ny} ${nz} at ${p.getZ(a)}`);
    top = Math.max(top, p.getY(a), p.getY(b), p.getY(c));
  }
  assert.ok(faces >= kerbs.length * 6);
  assert.ok(Math.abs(top - 10 - KERB.height) < 1e-5);
  for (let i = 0; i < own.count; i++) {
    assert.ok([1, 2, 3].includes(Math.abs(own.getZ(i))), 'stone, slabs or gutter');
    assert.ok(own.getX(i) > -0.3 && own.getX(i) < 3);
    // the setts of the gutter lie in the street, over the drawn road (0.03 m above its line) and under the top of the kerb
    if (Math.abs(own.getZ(i)) === 3) assert.ok(own.getX(i) <= 0 && Math.abs(p.getZ(i)) < 3 + 1e-6 && p.getY(i) > 10.03 && p.getY(i) < 10 + KERB.height, `${own.getX(i)} ${p.getY(i)}`);
  }
});
