import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signedArea } from '../lib/geometry.ts';
import { evenRoof } from './even-roof.ts';

type P2 = [number, number];
type P3 = [number, number, number];

/** How far a point lies from the nearest wall. */
const wallDistance = (p: readonly number[], rings: readonly P2[][]): number => {
  let d = Infinity;
  for (const r of rings)
    r.forEach((a, i) => {
      const b = r[(i + 1) % r.length]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const u = Math.max(0, Math.min(1, ((p[0]! - a[0]) * (b[0] - a[0]) + (p[1]! - a[1]) * (b[1] - a[1])) / (l * l)));
      d = Math.min(d, Math.hypot(p[0]! - a[0] - (b[0] - a[0]) * u, p[1]! - a[1] - (b[1] - a[1]) * u));
    });
  return d;
};

/** Checks that the faces are flat, face up, cover the outline and rise by `pitch` from their wall; gives them back. */
function checked(rings: P2[][], pitch = 0.5, rise = 100): P3[][][] {
  const faces = evenRoof(rings, 10, pitch, rise);
  assert.ok(faces, `no roof for ${JSON.stringify(rings)}`);
  const area = faces.reduce((s, f) => s + f.reduce((a, r) => a + signedArea(r.map(([x, y]) => [x, y] as const)), 0), 0);
  assert.ok(Math.abs(area - rings.reduce((s, r) => s + signedArea(r), 0)) < 0.05);
  for (const [ring] of faces) {
    const [a, b] = [ring![0]!, ring![1]!];
    if (ring!.every((p) => Math.abs(p[2] - ring![0]![2]) < 1e-6)) continue;
    // the foot of the slope is level, and each point is as high as it is far from that line
    assert.ok(Math.abs(a[2] - b[2]) < 1e-6);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const p of ring!) {
      const off = ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l;
      assert.ok(Math.abs(p[2] - a[2] - off * pitch) < 0.01, `${p} over ${a} ${b}`);
      // and never higher than it is far from the nearest wall (lower only beside corners that point inwards)
      assert.ok(p[2] - 10 <= wallDistance(p, rings) * pitch + 0.01, `${p} is ${wallDistance(p, rings)} m from a wall`);
    }
  }
  return faces;
}

const high = (faces: P3[][][]): number => Math.max(...faces.flat(2).map((p) => p[2])) - 10;

test('a rectangle gets four slopes and a ridge', () => {
  const faces = checked([[[0, 0], [20, 0], [20, 8], [0, 8]]]);
  assert.equal(faces.length, 4);
  assert.ok(Math.abs(high(faces) - 2) < 1e-6);
  const ridge = faces.flat(2).filter((p) => p[2] > 11.99).map((p) => p[0]);
  assert.deepEqual([Math.min(...ridge), Math.max(...ridge)].map((x) => Math.round(x * 100) / 100), [4, 16]);
});

test('houses with wings get a slope for each wall, with valleys', () => {
  const shapes: [string, P2[], number][] = [
    ['an L with even wings', [[0, 0], [20, 0], [20, 8], [8, 8], [8, 18], [0, 18]], 2],
    ['an L with a narrow wing', [[0, 0], [20, 0], [20, 10], [6, 10], [6, 22], [0, 22]], 2.5],
    ['a T', [[0, 0], [30, 0], [30, 8], [19, 8], [19, 20], [11, 20], [11, 8], [0, 8]], 2],
    ['a U', [[0, 0], [30, 0], [30, 20], [22, 20], [22, 8], [8, 8], [8, 20], [0, 20]], 2],
    ['an H', [[0, 0], [8, 0], [8, 10], [20, 10], [20, 0], [28, 0], [28, 28], [20, 28], [20, 18], [8, 18], [8, 28], [0, 28]], 2],
    ['a cross', [[10, 0], [18, 0], [18, 10], [28, 10], [28, 18], [18, 18], [18, 28], [10, 28], [10, 18], [0, 18], [0, 10], [10, 10]], 2],
    ['a house with a small bay', [[0, 0], [12, 0], [12, 9], [7, 9], [7, 10], [5, 10], [5, 9], [0, 9]], 2.25],
    ['a bend', [[0, 0], [15, 4], [28, 15], [23, 21], [11, 11], [-2, 8]], 1.9],
  ];
  for (const [name, ring, top] of shapes) {
    const faces = checked([ring]);
    assert.ok(faces.length >= ring.length - 2 && faces.length <= ring.length + 4, `${name}: ${faces.length} faces`);
    assert.ok(Math.abs(high(faces) - top) < 0.35, `${name}: ${high(faces)}`);
  }
});

test('the way round a courtyard has a ridge, and a wide roof is cut off flat', () => {
  const block: P2[] = [[0, 0], [40, 0], [40, 30], [0, 30]];
  const yard: P2[] = [[10, 10], [10, 20], [30, 20], [30, 10]];
  const faces = checked([block, yard]);
  assert.ok(Math.abs(high(faces) - 2.5) < 1e-6);
  const cut = checked([block, yard], 0.5, 1.5);
  assert.ok(Math.abs(high(cut) - 1.5) < 1e-6);
  const flat = cut.filter((f) => f[0]!.every((p) => p[2] > 11.49));
  assert.deepEqual(flat.map((f) => f.length), [2], 'one flat part with a hole');
  // two wings that are too wide end in two flat parts
  const u = checked([[[0, 0], [40, 0], [40, 40], [24, 40], [24, 6], [16, 6], [16, 40], [0, 40]]], 0.5, 3);
  assert.equal(u.filter((f) => f[0]!.every((p) => p[2] > 12.99)).length, 2);
});

test('any outline with right angles gets a whole roof', () => {
  let seed = 7;
  const random = (n: number): number => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  for (let k = 0; k < 400; k++) {
    // a row of parts of different depth: a front and a back with steps
    const parts = 2 + random(5);
    const front: P2[] = [];
    const back: P2[] = [];
    let x = 0;
    for (let i = 0; i < parts; i++) {
      const [w, a, b] = [2 + random(9), random(5), 8 + random(12)];
      front.push([x, a], [x + w, a]);
      back.push([x, b], [x + w, b]);
      x += w;
    }
    const all = [...front, ...back.reverse()];
    // (without the points on straight walls)
    const ring = all.filter((p, i) => {
      const [q, r] = [all[(i + all.length - 1) % all.length]!, all[(i + 1) % all.length]!];
      return (p[0] - q[0]) * (r[1] - p[1]) - (p[1] - q[1]) * (r[0] - p[0]) !== 0;
    });
    // turned, so that nothing is even
    const turn = random(628) / 100;
    checked([ring.map(([a, b]): P2 => [a * Math.cos(turn) - b * Math.sin(turn), a * Math.sin(turn) + b * Math.cos(turn)])]);
  }
});
