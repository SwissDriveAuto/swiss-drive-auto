/**
 * Makes viewer/public/models/landmarks/zytglogge/: an old city gate that became a clock tower.
 *
 *   node tools/object/landmarks/zytglogge.mjs [folder]
 *
 * From swissBUILDINGS3D: the walls up to the first cornice with the open gate and its vault, the stair turret, the roof with
 * its two slopes, the lantern and the spire. From looking at openly licensed photos of Wikimedia Commons (none is in the
 * files): the two big dials and the calendar dial, the corner stones, the frieze under the roof, the dormers, the bell and the
 * colours. A guess: the sizes of these parts, and the upper walls. The data have one straight wall from the ground to the
 * eaves, as wide as the roof; the model keeps it where people walk and goes in by 0.9 m over the cornice, so that the roof
 * hangs over as on the photos. The hands do not tell the time.
 */
import { Landmark } from './building.mjs';

const SANDSTONE = 0x9d9e8e;
const PLASTER = 0xcfccbd;
const QUOINS = [0x8c9290, 0x979c98, 0x83898a];
const CORNICE = 0x7f8480;
const SLATE = 0x555b60;
const TILE = 0xa8694f;
const COPPER = 0x86b8a0;
const NIGHT = 0x23262e;
const GOLD = 0xd2a84a;
const DARK = 0x2b2c2b;
const PAINT = 0x59606b;
const RED = 0x8e3a35;

const m = new Landmark('zytglogge');
const ALL = '';
const GROUND = 540.5;
const CORNICE_AT = 552;
const EAVES = 564.1;

// what the data have: all of it below the cornice, the turret, the roofs
m.shapes([ALL], (f) => {
  const turret = f.middle[0] > 6.42;
  if (f.low > 570.5) return { kind: 'plain', colour: f.wall && f.low < 571 ? DARK : COPPER };
  if (f.low > EAVES - 0.3) return { kind: 'tiles', colour: TILE };
  if (turret && f.up) return { kind: 'plain', colour: SLATE };
  if (f.wall && f.high > CORNICE_AT) return undefined;
  return { kind: 'plain', colour: turret ? CORNICE : SANDSTONE };
});
for (const f of m.faces(ALL)) {
  const heights = f.points.map((p) => p[2]);
  const top = Math.max(...heights);
  if (Math.abs(f.normal[2]) < 0.2 && top > CORNICE_AT && Math.min(...heights) < CORNICE_AT && f.points.every((p) => p[0] < 6.42)) m.slice('plain', f.points, 530, CORNICE_AT, SANDSTONE);
}

const OUTER = [[-7.5, -6.9], [6.4, -6.8], [6.35, 7.3], [-7.5, 7.3]];
const MIDDLE = [-0.55, 0.2];
/** The outline, `by` metres narrower on each side. */
const inside = (by) => OUTER.map((p) => p.map((v, k) => v - Math.sign(v - MIDDLE[k]) * by));
const [south, east, north, west] = m.walls(OUTER, GROUND, CORNICE_AT);
const upper = m.walls(inside(0.9), CORNICE_AT, EAVES);

// the cornice, and the upper walls with their corner stones
m.loft('plain', inside(0), CORNICE_AT - 0.45, inside(-0.22), CORNICE_AT - 0.2, CORNICE);
m.loft('plain', inside(-0.22), CORNICE_AT - 0.2, inside(-0.22), CORNICE_AT, CORNICE);
m.loft('plain', inside(-0.22), CORNICE_AT, inside(0.9), CORNICE_AT + 0.35, SLATE);
m.loft('plain', inside(0.9), CORNICE_AT, inside(0.9), 562.1, PLASTER);
for (const w of upper) m.courses(w, CORNICE_AT + 0.3, 562.1, 0.62, 1.05, (u, h, r, i) => (u < (r % 2 ? 0.8 : 1.1) || u > w.length - (r % 2 ? 0.8 : 1.1) ? QUOINS[(r + i) % 3] : undefined), { out: 0.05 });
for (const w of [south, east, north, west]) m.courses(w, GROUND - 0.6, CORNICE_AT - 0.45, 0.62, 1.1, (u, h, r, i) => ((u < (r % 2 ? 0.6 : 1.15) || u > w.length - (r % 2 ? 0.6 : 1.15)) ? QUOINS[(r + i) % 3] : undefined), { out: 0.05 });
// the frieze under the roof: it goes out to the eaves, with a row of small openings
m.loft('plain', inside(0.9), 561.9, inside(0.55), 562.3, CORNICE);
m.loft('plain', inside(0.55), 562.3, inside(0.55), 563.5, SANDSTONE);
m.loft('plain', inside(0.55), 563.5, inside(-0.25), EAVES + 0.02, CORNICE);
for (const w of m.walls(inside(0.55), 562.3, 563.5)) for (let i = 0; i < 5; i++) m.opening(w, ((i + 0.5) * w.length) / 5, 562.55, 1.5, 0.7, { colour: 0x4a4a45, frame: CORNICE, border: 0.1 });

/** A flat ring or disc on a wall. */
const N = 28;
const on = (w, u, h, r, a, out) => w.at(u + r * Math.sin(a), h + r * Math.cos(a), out);
const disc = (w, u, h, r, out, colour) => m.piece('plain', Array.from({ length: N }, (_, i) => on(w, u, h, r, (-i / N) * 2 * Math.PI, out)), colour);
const ring = (w, u, h, r1, r2, out, colour) => {
  for (let i = 0; i < N; i++) {
    const [a, b] = [i, i + 1].map((k) => (-k / N) * 2 * Math.PI);
    m.piece('plain', [on(w, u, h, r1, a, out), on(w, u, h, r2, a, out), on(w, u, h, r2, b, out), on(w, u, h, r1, b, out)], colour);
  }
};
/** A stroke from the middle of a dial, at `a` from the top with the clock, wide at `r1` and at `r2`. */
const stroke = (w, u, h, a, r1, r2, w1, w2, out, colour) => {
  const p = (r, s) => w.at(u + r * Math.sin(a) + s * Math.cos(a), h + r * Math.cos(a) - s * Math.sin(a), out);
  m.piece('plain', [p(r1, w1 / 2), p(r2, w2 / 2), p(r2, -w2 / 2), p(r1, -w1 / 2)], colour);
};
/** The hands: one with a star, one with a hand. */
const hands = (w, u, h, r, out, [long, short]) => {
  stroke(w, u, h, long, -r * 0.3, r * 0.86, 0.16, 0.1, out, GOLD);
  stroke(w, u, h, short, -r * 0.25, r * 0.55, 0.2, 0.14, out + 0.02, GOLD);
  for (let i = 0; i < 4; i++) stroke(w, u + r * 0.62 * Math.sin(short), h + r * 0.62 * Math.cos(short), (i * Math.PI) / 4, -r * 0.14, r * 0.14, 0.09, 0.09, out + 0.03, GOLD);
  disc(w, u, h, r * 0.09, out + 0.05, GOLD);
};

// the big dial over the street in the east: night blue with gold
{
  const w = upper[1];
  const [u, h, r] = [w.length / 2, 557.5, 3.15];
  disc(w, u, h, r, 0.12, NIGHT);
  ring(w, u, h, r, r + 0.13, 0.13, GOLD);
  ring(w, u, h, r * 0.7, r * 0.7 + 0.07, 0.14, GOLD);
  for (let i = 0; i < 12; i++) stroke(w, u, h, (i * Math.PI) / 6, r * 0.75, r * 0.94, 0.3, 0.42, 0.14, GOLD);
  hands(w, u, h, r, 0.2, [2.9, 0.6]);
  for (const x of [-1.6, 1.6]) m.opening(w, u + x, 561.05, 0.5, 0.6, { frame: CORNICE, border: 0.1 });
}
// the big dial in the west: a painted square with a ring of dark fields
{
  const w = upper[3];
  const [u, h, r] = [w.length / 2, 557.3, 3.3];
  m.box(w, u - 4, 552.6, 8, 9.1, [0, 0.06], 0xb9b2a5);
  for (const [x, y, c, s] of [[-3.1, 553, 0xc9c4b5, 1.5], [1.7, 553, RED, 1.4], [-0.9, 560.85, 0x7a4a42, 1.8]]) m.box(w, u + x, y, s, 0.75 * s, [0.06, 0.08], c);
  disc(w, u, h, r, 0.12, 0xc2b8a4);
  for (let i = 0; i < 12; i++) stroke(w, u, h, (i * Math.PI) / 6, r * 0.66, r * 0.97, 1, 1.55, 0.13, PAINT);
  disc(w, u, h, r * 0.62, 0.14, 0xb58a56);
  ring(w, u, h, r * 0.62, r * 0.62 + 0.09, 0.15, GOLD);
  hands(w, u, h, r, 0.2, [3.3, 0.35]);
}
// the calendar dial over the gate in the east, on a painted field, and the box with the figures beside it
{
  const w = east;
  const u = w.length / 2;
  m.box(w, u - 2.1, 546.6, 5.2, 4.8, [0, 0.05], PAINT);
  m.box(w, u - 2.1, 551, 5.2, 0.42, [0.05, 0.1], 0xa08a6a);
  const [x, h, r] = [u + 0.05, 548.75, 1.75];
  disc(w, x, h, r, 0.1, NIGHT);
  ring(w, x, h, r, r + 0.1, 0.12, GOLD);
  ring(w, x, h, r * 0.62, r * 0.84, 0.13, RED);
  disc(w, x, h, r * 0.5, 0.13, 0x7f95a3);
  ring(w, x, h - 0.25, r * 0.28, r * 0.34, 0.14, GOLD);
  for (let i = 0; i < 24; i++) stroke(w, x, h, (i * Math.PI) / 12, r * 0.88, r * 0.97, 0.07, 0.09, 0.13, GOLD);
  hands(w, x, h, r, 0.18, [0.8, 2.4]);
  const box = u + 2.25;
  m.box(w, box, 547.6, 0.9, 2.5, [0.05, 0.5], 0x6b6250);
  m.opening(w, box + 0.45, 548.1, 0.6, 0.8, { round: true, out: 0.52, colour: DARK });
  m.opening(w, box + 0.45, 549.1, 0.6, 0.8, { round: true, out: 0.52, colour: RED });
  m.block('plain', [[box - 0.1, 550.1], [box + 1, 550.1], [box + 0.45, 551]].map(([a, b]) => [w.at(a, b, 0.05), w.at(a, b, 0.55)]), GOLD);
}
// a border around the gate, on both sides: it stands in the wall, not in the way
for (const w of [east, west]) {
  // (the middle of the gate, seen from outside)
  const u = w === east ? 0.3 + 6.8 : 7.3 - 0.2;
  const half = 1.36;
  const arc = Array.from({ length: 9 }, (_, i) => (i / 8) * Math.PI);
  arc.slice(1).forEach((b, i) => {
    const a = arc[i];
    const p = (r, t) => w.at(u + r * Math.cos(t), 544.4 + r * Math.sin(t), 0.06);
    m.piece('plain', [p(half + 0.02, a), p(half + 0.55, a), p(half + 0.55, b), p(half + 0.02, b)], QUOINS[i % 3]);
  });
  for (const s of [-1, 1]) m.box(w, u + s * (half + 0.28) - 0.26, 539.8, 0.52, 4.6, [0, 0.06], QUOINS[0]);
}
// windows on the two other sides
for (const w of [upper[0], upper[2]]) for (const [x, h] of [[-2, 554.5], [2, 554.5], [-2, 558.6], [2, 558.6]]) m.opening(w, w.length / 2 + x, h, 0.9, 1.6, { frame: CORNICE });
for (const h of [543.3, 546.6]) m.opening(m.walls([[7.56, -3.6], [7.6, -2.5]], 538, 551)[0], 0.55, h, 0.22, 1, { colour: DARK });

// a dormer on the roof in the east and in the west
for (const w of [upper[1], upper[3]]) {
  const u = w.length / 2;
  const back = -3.2;
  const face = -0.9;
  const o = m.outline(u, 565, 1.5, 2.1, true);
  m.block('plain', o.map(([a, b]) => [w.at(a, b, back), w.at(a, b, face)]), PLASTER);
  m.opening(w, u, 565.35, 0.8, 1.35, { round: true, out: face + 0.03, colour: DARK });
}
// the lantern: posts at its corners, the bell in the dark, a rail
const lantern = [[-2.2, -1.4], [1.1, -1.4], [1.1, 1.9], [-2.2, 1.9]];
for (const w of m.walls(lantern, 570.9, 576.4)) {
  for (const u of [0, w.length - 0.4]) m.box(w, u, 570.9, 0.4, 5.4, [0, 0.08], 0x5d6a62);
  m.box(w, 0, 571, w.length, 1.1, [0, 0.1], COPPER);
  m.box(w, 0, 575.6, w.length, 0.8, [0, 0.14], 0x5d6a62);
  const u = w.length / 2;
  m.piece('plain', [w.at(u - 0.75, 572.7, 0.05), w.at(u + 0.75, 572.7, 0.05), w.at(u + 0.4, 574.6, 0.05), w.at(u - 0.4, 574.6, 0.05)], GOLD);
}
// the ball and the vane
const ball = (r) => [[-r, -r], [r, -r], [r, r], [-r, r]].map(([a, b]) => [-0.55 + a, 0.25 + b]);
m.loft('plain', ball(0.02), 589.4, ball(0.24), 589.8, GOLD);
m.loft('plain', ball(0.24), 589.8, ball(0.03), 590.2, GOLD);
m.loft('plain', ball(0.03), 590.2, ball(0.03), 591.3, GOLD);
m.box(m.walls([[-0.55, 0.25], [-0.55, 1.25]], 590, 592)[0], 0, 590.7, 0.9, 0.5, [-0.02, 0.02], GOLD);

m.write({ id: 'zytglogge', name: 'Zytglogge', ground: GROUND, sheet: '1166-42', year: 2021, notes: ['Openly licensed photos on Wikimedia Commons, to see the dials, the corner stones, the frieze and the colours'] }, process.argv[2]);
