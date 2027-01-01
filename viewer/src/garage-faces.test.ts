/** The faces of a garage: no two lie on each other (the graphics card cannot say which one is in front, so the picture flickers there), and none is missing at the edge of the ground. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Vector3 } from 'three';
import type { ObjectGarage } from '../../tools/object/garage-format.ts';
import type { ObjectPlace } from '../../tools/object/standard.ts';
import { CASTELLO, EXAMPLE, HILL_HALLS, LEVELS, MARKET, TWO_HALLS, TWO_SIDES } from '../../tools/object/test-garages.ts';
import { frameOf, insideRings, onCircle, openingsOf, type Garage, type RoundRamp } from './garage.ts';
import { garageGeometry } from './garage-mesh.ts';
import { garageOf } from './object-garage.ts';

/** Nearer to each other than this they flicker, m. The joints of the ramps (`SILL`) and the paint lie further apart. */
const APART = 0.001;
/** What rounding leaves at a common edge, m². */
const SPECK = 1e-4;

type Flat = [number, number];
interface Triangle { corners: Vector3[]; normal: Vector3; d: number; min: Vector3; max: Vector3 }

function triangles(g: Garage, groundAt: (x: number, y: number) => number): { all: Triangle[]; frame: ReturnType<typeof frameOf> } {
  const origin = { e0: g.at[0], n0: g.at[1] };
  const frame = frameOf(g, origin);
  const { drawn } = garageGeometry(g, origin, (x, z) => g.height + groundAt(...frame.toLocal(x, z)));
  const [position, index] = [drawn.getAttribute('position'), drawn.index!];
  const all: Triangle[] = [];
  for (let i = 0; i < index.count; i += 3) {
    // (heights from the garage's own: small numbers stay exact)
    const corners = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, index.getX(i + k)));
    const normal = new Vector3().crossVectors(corners[1]!.clone().sub(corners[0]!), corners[2]!.clone().sub(corners[0]!));
    if (normal.length() < SPECK) continue;
    normal.normalize();
    all.push({ corners, normal, d: normal.dot(corners[0]!), min: corners[0]!.clone().min(corners[1]!).min(corners[2]!), max: corners[0]!.clone().max(corners[1]!).max(corners[2]!) });
  }
  return { all, frame };
}

/** How much of two triangles in one plane is the same place, m². */
function shared(a: Triangle, b: Triangle): number {
  const u = a.corners[1]!.clone().sub(a.corners[0]!).normalize();
  const v = new Vector3().crossVectors(a.normal, u);
  const flat = (t: Triangle): Flat[] => t.corners.map((c) => [c.dot(u), c.dot(v)]);
  const area = (ring: readonly Flat[]): number => ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length]![1] - ring[(i + 1) % ring.length]![0] * y, 0) / 2;
  let ring = flat(a);
  const cutter = flat(b);
  if (area(cutter) < 0) cutter.reverse();
  cutter.forEach(([ax, ay], i) => {
    const [bx, by] = cutter[(i + 1) % 3]!;
    const side = ([x, y]: Flat): number => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    ring = ring.flatMap((p, k) => {
      const q = ring[(k + 1) % ring.length]!;
      const [s, t] = [side(p), side(q)];
      const cut: Flat[] = s * t < 0 ? [[p[0] + ((q[0] - p[0]) * s) / (s - t), p[1] + ((q[1] - p[1]) * s) / (s - t)]] : [];
      return s >= 0 ? [p, ...cut] : cut;
    });
  });
  return Math.abs(area(ring));
}

/** The places where two faces lie on each other: x, y in the garage, the height over its own, and how much, m². */
function doubled(g: Garage, groundAt: (x: number, y: number) => number): string[] {
  const { all, frame } = triangles(g, groundAt);
  all.sort((a, b) => a.min.x - b.min.x);
  const out: string[] = [];
  all.forEach((a, i) => {
    for (let k = i + 1; k < all.length && all[k]!.min.x < a.max.x + APART; k++) {
      const b = all[k]!;
      if (b.min.y > a.max.y + APART || b.max.y < a.min.y - APART || b.min.z > a.max.z + APART || b.max.z < a.min.z - APART) continue;
      // (also back to back: both sides are drawn)
      if (Math.abs(a.normal.dot(b.normal)) < 0.99999 || !b.corners.every((c) => Math.abs(a.normal.dot(c) - a.d) < APART)) continue;
      const area = shared(a, b);
      if (area < SPECK) continue;
      const [x, y, z] = a.min.clone().max(b.min).add(a.max.clone().min(b.max)).multiplyScalar(0.5).toArray();
      out.push(`${frame.toLocal(x, z).map((v) => v.toFixed(2)).join(', ')} at ${(y - g.height).toFixed(2)}: ${area.toFixed(4)}`);
    }
  });
  return out;
}

/** The ground over a garage, and that of a hill behind its level way in. */
const falls = (x: number, y: number): number => 0.1 + 0.002 * x - 0.004 * y;
const hill = (slope: number) => (x: number): number => Math.min(0, -10.15 + Math.max(0, 30.5 - x) * slope);
const withWalls = ({ garage, place }: { garage: ObjectGarage; place: ObjectPlace }) => ({ place, garage: { ...garage, parapet: 1 } });
/** A ground with an edge of the map's triangles in the middle of a metre: it falls through the floor of the way in only after that. */
const bent = (x: number): number => -10 + (x > 35 ? 0.2 : x > 34.5 ? 0.08 + (x - 34.5) * 0.24 : x > 34 ? -0.2 + (x - 34) * 0.56 : x > 32 ? -0.2 : (32 - x) * 2 - 0.2);
/** The ramp of a real garage without a street over it, where one drives in from between two corners of the circle. */
const openRamp = (() => {
  const g = JSON.parse(readFileSync(new URL('../public/models/garages/lugano-piazza-castello.json', import.meta.url), 'utf8')) as Garage;
  return { ...g, parapet: 0, ramps: g.ramps.map((r) => ({ ...(r as RoundRamp), street: undefined, rim: 2.5, top: [102.5, 185] as [number, number] })) };
})();
/** The ground sinks where the map has the real ramp, and the flat part of the garage's lies a few metres beside it. */
const dip = (deep: number) => (x: number, y: number): number => falls(x, y) - deep * Math.max(0, 1 - Math.hypot(x + 4, y - 2) / 12);
const files = new URL('../public/models/garages/', import.meta.url);

const CASES: readonly (readonly [string, Garage, (x: number, y: number) => number])[] = [
  ...readdirSync(files).filter((f) => f.endsWith('.json')).map((f) => [f, JSON.parse(readFileSync(new URL(f, files), 'utf8')) as Garage, falls] as const),
  ...Object.entries({ EXAMPLE, CASTELLO, TWO_HALLS, TWO_SIDES }).map(([name, o]) => [name, garageOf(name, o.garage, o.place), falls] as const),
  ['LEVELS', garageOf('levels', LEVELS.garage, LEVELS.place), (x) => Math.min(0.2, -6 + Math.max(0, 31 - x) * 2)],
  ...Object.entries({ MARKET, HILL_HALLS }).flatMap(([name, o]) => [20, 0.35, 0].map((slope) => [`${name} at a slope of ${slope}`, garageOf(name, withWalls(o).garage, o.place), hill(slope)] as const)),
  ['MARKET on a bent ground', garageOf('market', withWalls(MARKET).garage, MARKET.place), bent],
  ['a round ramp open from 102.5 degrees', openRamp, falls],
  ...[0.6, 1, 1.4].map((deep) => [`CASTELLO with a dip of ${deep} m at its round ramp`, garageOf('dip', CASTELLO.garage, CASTELLO.place), dip(deep)] as const),
];

for (const [name, garage, ground] of CASES) test(`no two faces of a garage lie on each other: ${name}`, () => {
  const out = doubled(garage, ground);
  assert.equal(out.length, 0, `${out.length} places, such as\n${out.slice(0, 12).join('\n')}`);
});

test('the walls beside a level way reach the ground also where it bends between two metres', () => {
  const g = garageOf('market', MARKET.garage, MARKET.place);
  const { all, frame } = triangles(g, bent);
  for (const side of [9, 15]) {
    // the walls of this side as x and height over the garage's own
    const walls = all.map((t) => t.corners.map((c) => [...frame.toLocal(c.x, c.z), c.y - g.height] as const)).filter((t) => t.every(([, y]) => Math.abs(y - side) < 1e-3));
    for (let x = 31.005; x < 38; x += 0.01) {
      // (the floor of the way goes from the ground at its beginning to the hall, level in the last metre)
      const floor = -10 + 0.2 * (1 - Math.min(1, (38 - x) / 7));
      const [low, high] = [floor, bent(x)].sort((a, b) => a - b) as Flat;
      for (let y = low + 0.005; y < high - 0.005; y += 0.01) {
        const inside = walls.some((t) => {
          const turns = t.map(([ax, , ay], i) => ((t[(i + 1) % 3]![0] - ax) * (y - ay) - (t[(i + 1) % 3]![2] - ay) * (x - ax)));
          return turns.every((v) => v >= -1e-5) || turns.every((v) => v <= 1e-5);
        });
        assert.ok(inside, `open beside the way at ${x.toFixed(2)}, ${side}: ${(y - floor).toFixed(3)} m over its floor`);
      }
    }
  }
});

test('the floor of an open round ramp reaches the edge of the ground where one drives in', () => {
  const { around, outside, top } = openRamp.ramps[0]!;
  const { all, frame } = triangles(openRamp, falls);
  // (not the halls and the lanes below)
  const floors = all.filter((t) => Math.abs(t.normal.y) > 0.5 && t.min.y > openRamp.height - 1).map((t) => t.corners.map((c) => frame.toLocal(c.x, c.z)));
  const [hole] = openingsOf(openRamp);
  const inside = (ring: readonly (readonly [number, number])[], [x, y]: Flat): boolean => ring.reduce((odd, [ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length]!;
    return ay > y !== by > y && x < ax + ((bx - ax) * (y - ay)) / (by - ay) ? !odd : odd;
  }, false);
  for (let a = top[0] + 0.05; a < top[1]; a += 0.1) for (let r = outside - 0.03; r < outside + 0.01; r += 0.001) {
    const p = onCircle(around, r, a) as Flat;
    if (inside(hole!, p)) assert.ok(floors.some((t) => inside(t, p)), `no ground and no floor at ${a.toFixed(2)} degrees, ${r.toFixed(3)} m`);
  }
});

test('no ceiling comes out of the flat part of a round ramp where the ground dips', () => {
  const g = garageOf('low', CASTELLO.garage, CASTELLO.place);
  const r = g.ramps.find((w): w is RoundRamp => w.kind === 'round')!;
  const ground = dip(1.2);
  const { all, frame } = triangles(g, ground);
  // (faces that lie down, not the walls)
  const lying = all.filter((t) => Math.abs(t.normal.y) > 0.5).map((t) => ({ t, ring: t.corners.map((c) => frame.toLocal(c.x, c.z)) }));
  let low = 0;
  // (beside the low wall at its first edge)
  for (let a = r.top[0] + 5; a < r.top[1]; a += 3) for (const radius of [5, 7.9, 10.3, 12.9]) {
    const [x, y] = onCircle(r.around, radius, a);
    if (y > r.street!.from[1] - 0.3) continue;
    const heights = lying.filter(({ ring }) => insideRings([ring], x, y)).map(({ t }) => t.corners[0]!.y - (t.normal.x * (frame.toWorld(x, y)[0] - t.corners[0]!.x) + t.normal.z * (frame.toWorld(x, y)[1] - t.corners[0]!.z)) / t.normal.y - g.height);
    const top = Math.max(...heights);
    assert.ok(Math.abs(top - ground(x, y)) < 0.06, `${(top - ground(x, y)).toFixed(2)} m over the ground at ${a} degrees, ${radius} m`);
    low = Math.min(low, ground(x, y));
  }
  assert.ok(low < -0.7, `${low}`);
});
