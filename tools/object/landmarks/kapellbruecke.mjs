/**
 * Makes viewer/public/models/landmarks/kapellbruecke/: a covered wooden bridge over a river, and the stone tower that
 * stands in the water beside it.
 *
 *   node tools/object/landmarks/kapellbruecke.mjs [folder]
 *
 * From swissBUILDINGS3D: every wall and roof of the bridge, of the small house at its end and of the tower. From looking at
 * openly licensed photos of Wikimedia Commons (none is in the files): the open sides over the boards, the posts, the
 * flowers, the legs in the water, the wooden storey of the tower, its windows and all colours. A guess: the number and place of
 * the posts and legs. The two ends are closed in the data, so nobody walks in there; the model shows gates of boards.
 */
import { Landmark } from './building.mjs';

const BOARDS = [0x86664e, 0x7a5c46, 0x90705a];
const POST = 0x5f4939;
const INSIDE = 0x9c7850;
const BRIDGE_ROOF = 0xb0956c;
const TOWER_ROOF = 0x8a6250;
const STONE = 0xb5aa94;
const LEAVES = 0x6d8c4c;
const FLOWERS = 0xcb4038;
const CONCRETE = 0xa7a59d;

const m = new Landmark('kapellbruecke');
const BRIDGE = '4CDF289D';
const TOWER = '28316B1A';
const WATER = 433.4;
const LOW = 435.5;
/** The boards at the side go up to here; over it the side is open up to the beam under the roof. */
const RAIL = 437.25;
const BEAM = 438.4;

// the bridge: the roof with its underside, the boards outside and inside, the floor
const reversed = (p) => [p[0], p[2], p[1]];
/** The outline: each piece of wall that stands on the lowest edge. */
const sides = [];
for (const f of m.faces(BRIDGE)) {
  if (f.normal[2] > 0.2) {
    m.triangle('tiles', f.points, BRIDGE_ROOF);
    m.triangle('plain', reversed(f.points), POST);
  } else if (f.normal[2] < -0.2) {
    m.triangle('plain', f.points, POST);
    if (f.points.every((p) => p[2] < LOW + 0.1)) m.triangle('plain', reversed(f.points).map((p) => [p[0], p[1], p[2] + 0.55]), INSIDE);
  } else {
    const foot = f.points.filter((p) => p[2] < LOW + 0.1);
    if (foot.length === 2) {
      const n = [f.normal[0], f.normal[1]].map((v) => v / Math.hypot(f.normal[0], f.normal[1]));
      const along = foot.map((p) => -n[1] * p[0] + n[0] * p[1]);
      const [a, b] = along[0] < along[1] ? foot : [foot[1], foot[0]];
      sides.push(m.walls([a, b].map((p) => [p[0], p[1]]), LOW, BEAM)[0]);
    }
  }
}
/** The walls at the two ends, where a path comes in. */
const ENDS = [[65.1, 120.8], [-48, -36.5]];
const near = ([x, y], q, by) => Math.hypot(x - q[0], y - q[1]) < by;
const isEnd = (w) => w.length > 1.5 && ENDS.some((e) => near(w.at(w.length / 2, 0), e, 1.2));
/** Where the bridge touches the tower. */
const atTower = (w) => near(w.at(w.length / 2, 0), [0, 0], 8.2);
for (const f of m.faces(BRIDGE)) {
  if (Math.abs(f.normal[2]) > 0.2) continue;
  const middle = [0, 1].map((k) => (f.points[0][k] + f.points[1][k] + f.points[2][k]) / 3);
  const closed = ENDS.some((e) => near(middle, e, 2) && sides.some((w) => isEnd(w) && Math.abs((middle[0] - w.from[0]) * w.normal[0] + (middle[1] - w.from[1]) * w.normal[1]) < 0.1));
  for (const [points, colour] of [[f.points, BOARDS[0]], [reversed(f.points), INSIDE]])
    for (const [from, to] of closed ? [[430, 450]] : [[430, RAIL], [BEAM, 450]]) m.slice('plain', points, from, to, colour);
}
for (const w of sides) {
  if (isEnd(w)) {
    // a gate of boards in a frame
    const u = w.length / 2;
    m.box(w, u - 1.15, LOW + 0.55, 2.3, 2.5, [0, 0.06], POST);
    for (let i = 0; i < 6; i++) m.box(w, u - 1.02 + i * 0.34, LOW + 0.6, 0.31, 2.32, [0.06, 0.1], BOARDS[(i % 2) + 1]);
    continue;
  }
  if (w.length < 1) continue;
  // the posts between the boards and the beam, and a rail over the boards
  const posts = Math.max(1, Math.round(w.length / 3.2));
  for (let i = 0; i < posts; i++) m.box(w, ((i + 0.5) * w.length) / posts - 0.11, RAIL, 0.22, BEAM - RAIL + 0.05, [-0.2, 0.02], POST);
  m.box(w, 0, RAIL - 0.08, w.length, 0.1, [-0.12, 0.06], POST);
  if (atTower(w)) continue;
  // the flowers hang on the boards, a piece for each post
  for (let i = 0; i < posts; i++) {
    const [u, v] = [(i * w.length) / posts + 0.12, ((i + 1) * w.length) / posts - 0.12];
    const [back, edge, foot] = [[0.05, RAIL - 0.12], [0.36, RAIL - 0.3], [0.2, RAIL - 0.95]];
    const row = ([out, h], x) => w.at(x, h, out);
    m.piece('plain', [row(edge, u), row(edge, v), row(back, v), row(back, u)], FLOWERS);
    m.piece('plain', [row(foot, u), row(foot, v), row(edge, v), row(edge, u)], LEAVES);
    m.piece('plain', [w.at(u + 0.3, RAIL - 0.42, 0.37), w.at(v - 0.3, RAIL - 0.42, 0.37), row(edge, v - 0.3), row(edge, u + 0.3)], FLOWERS);
  }
}

// the legs in the water: a pair under the bridge every 8 metres
const LINE = [[64.2, 113.8], [37.9, 73.9], [10.7, 32.6], [-5.3, 10.7], [-17.5, 1.6], [-50, -22.7]];
let rest = 4;
LINE.slice(1).forEach((b, i) => {
  const a = LINE[i];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const d = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  let at = rest;
  for (; at < length; at += 8) {
    const c = [a[0] + d[0] * at, a[1] + d[1] * at];
    const square = (s, half, low) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [0, 1].map((k) => c[k] + d[k] * p * half + (k ? d[0] : -d[1]) * (s * (0.95 + low) + q * half)));
    for (const s of [-1, 1]) m.loft('plain', square(s, 0.36, 0.25), WATER - 2, square(s, 0.22, 0), LOW + 0.05, i > 2 ? CONCRETE : POST);
    const beam = [[-0.16, -1.5], [0.16, -1.5], [0.16, 1.5], [-0.16, 1.5]].map(([p, q]) => [0, 1].map((k) => c[k] + d[k] * p + (k ? d[0] : -d[1]) * q));
    m.loft('plain', beam, LOW - 0.35, beam, LOW + 0.02, POST, { bottom: true });
  }
  rest = at - length;
});
// two points on the roof of the house at the end
for (const [x, y] of [[65.2, 115.6], [65.7, 121]]) {
  const square = (r) => [[-r, -r], [r, -r], [r, r], [-r, r]].map(([a, b]) => [x + a, y + b]);
  m.loft('plain', square(0.09), 441.4, [[x, y]], 443.6, 0x3d4a46);
}

// the tower: stone, a storey of boards that hangs over, the roof
const OVER = 452.6;
m.shapes([TOWER], (f) => {
  if (f.up) return { kind: 'tiles', colour: TOWER_ROOF };
  if (!f.wall) return { kind: 'plain', colour: POST };
  return f.low > OVER - 0.3 ? { kind: 'plain', colour: BOARDS[0] } : { kind: 'stone', colour: STONE };
});
const corners = m.faces(TOWER).flatMap((f) => f.points).filter((p) => p[2] < 431).map((p) => [p[0], p[1]]);
const outline = corners.filter((p, i) => corners.findIndex((q) => near(p, q, 0.05)) === i).sort((p, q) => Math.atan2(p[1], p[0]) - Math.atan2(q[1], q[0]));
m.walls(outline, 431, OVER).filter((w) => w.length > 3).forEach((wall, i) => {
  if (i % 2 === 0) for (const u of [-0.9, 0.9]) m.opening(wall, wall.length / 2 + u, 448.6, 0.45, 1.9, { frame: 0xc9c0ad, border: 0.15 });
  else m.opening(wall, wall.length / 2, 444.4, 0.4, 1.2, { frame: 0xc9c0ad, border: 0.12 });
});

m.write({ id: 'kapellbruecke', name: 'Kapellbrücke and Wasserturm', ground: WATER, sheet: '1150-41', notes: ['Openly licensed photos on Wikimedia Commons, to see the sides, the legs, the flowers, the windows and the colours'] }, process.argv[2]);
