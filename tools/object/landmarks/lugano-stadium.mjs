/**
 * Makes viewer/public/models/landmarks/lugano-stadium/: the football stadium of Lugano that opened in 2026, with its stands,
 * its terrace and its ramp. No name of a sponsor, no sign, no crest and no advertising is in it.
 *
 *   node tools/object/landmarks/lugano-stadium.mjs [folder]
 *
 * Measured: where it stands, its direction and its outline, 116 × 151 m, and the opening over the pitch (the walls of the
 * building under construction in swissBUILDINGS3D, 2024); the ground around it (swissALTI3D). Published by the city, the
 * builders and an encyclopaedia: 151.2 × 115.6 m, about 8,150 seats on one tier all around, ten floodlight masts on the
 * roof, two screens. From looking at press photos and drawings (none is in the files), to about 1 m: the height of the
 * roof and of the terrace, the depth of the roof, where the masts stand, the terrace, the ramp, the colours.
 * Guessed: the number of the rows, the stairs to the pitch, the inside of the west side, which panes are closed, the seat
 * pattern where no photo shows it.
 *
 * The pitch really lies about 2 m deeper. The map has its old ground there, up to 296.8 m, so the pitch is just above it
 * and the stands are 1 m less high than the real ones; the terrace and the roof have their heights.
 *
 * It is made in the directions of the building: u to the river (its front, about east), v along the pitch (about north),
 * metres from the middle of the roof, and heights above the sea.
 */
import { footballPitch } from '../../../viewer/src/object-sports.ts';
import { Landmark } from './building.mjs';
import { png } from './textures.mjs';

const CENTRE = [2718013, 1097989.3];
/** The direction of v, degrees from north. */
const AXIS = 20.66;

const PITCH = 296.9;
const RING = 302.7;
const ROOF = 310.8;
/** The underside of the edge of the roof: outside, and over the seats. */
const EDGE = 308.4;
const LIP = 308.8;
const FOOT = 293.6;
/** Half of the roof across and along. */
const [U, V] = [57.8, 75.6];
/** The wall around the pitch, how high it is, and the opening in the roof. */
const WALL = { u0: -37.4, u1: 43.8, v: 60, top: PITCH + 1.65 };
const HOLE = { u0: -36.4, u1: 42.7, v: 57 };
const MIDDLE = (WALL.u0 + WALL.u1) / 2;
const ROWS = 15;
const DEEP = 0.8;
const RISE = (RING - WALL.top) / ROWS;
const STAND = ROWS * DEEP;
/** The west side: the rooms begin behind the seats; the terrace; the passage to the sports hall in the north. */
const ROOMS = { u: -50, v: 61 };
const TERRACE = -66.1;
const HALL = 85.5;
const STAIRS = { from: 46, low: 296.1 };
const RAMP = { u0: -153, u1: -67.5, v0: -107, v1: -102.8, low: 296.1, bridge: -62.5 };

const CONCRETE = 0xb7b6b1;
const CONCRETE_DARK = 0x9c9b96;
const METAL = 0xb9bdc0;
const ROOFING = 0xb4b8ba;
const STEEL = 0x4a4f53;
const DARK = 0x25282b;
const GLASS = 0x5d6b73;
const WHITE = 0xe6e8e6;

const m = new Landmark(CENTRE);
const TURF = 0x436030;
/** `shines`: what the floodlights give by night; `lit` is all under the roof that has no picture. */
const materials = {
  metal: { metres: 1.2, image: ribs },
  seats: { metres: 1, image: seats, shines: 0xb4b4ac, sheltered: true },
  turf: { metres: 10.5, image: turf, colour: TURF, shines: 0x3c5a2b },
  lit: { shines: 0x55544e, sheltered: true },
  lamp: { shines: 0xffffff },
  glass: { opacity: 0.3 },
};
for (const kind of Object.keys(materials)) m.surfaces.set(kind, []);

/** The frame of the model: x along the pitch, y away from its front. */
const put = ([u, v, h]) => [v, -u, h];
/** A flat convex piece, against the clock as one sees it; `uv` for its corners. */
const face = (kind, points, colour, uv) => {
  const p = points.map(put);
  for (let i = 2; i < p.length; i++) m.triangle(kind, [p[0], p[i - 1], p[i]], colour, uv && [uv[0], uv[i - 1], uv[i]]);
};
/** An upright box; `sides`: which are drawn (n: +v, e: +u, s, w, t: top, b: bottom). */
function box(kind, u0, u1, v0, v1, h0, h1, colour, sides = 'nesw') {
  const at = (list) => list.map(([u, v, h]) => [u, v, h]);
  if (sides.includes('e')) face(kind, at([[u1, v0, h0], [u1, v1, h0], [u1, v1, h1], [u1, v0, h1]]), colour);
  if (sides.includes('w')) face(kind, at([[u0, v1, h0], [u0, v0, h0], [u0, v0, h1], [u0, v1, h1]]), colour);
  if (sides.includes('n')) face(kind, at([[u1, v1, h0], [u0, v1, h0], [u0, v1, h1], [u1, v1, h1]]), colour);
  if (sides.includes('s')) face(kind, at([[u0, v0, h0], [u1, v0, h0], [u1, v0, h1], [u0, v0, h1]]), colour);
  if (sides.includes('t')) face(kind, at([[u0, v0, h1], [u1, v0, h1], [u1, v1, h1], [u0, v1, h1]]), colour);
  if (sides.includes('b')) face(kind, at([[u0, v1, h0], [u1, v1, h0], [u1, v0, h0], [u0, v0, h0]]), colour);
}
/** A flat ring between two rectangles [u0, u1, v0, v1] at a height; `down`: seen from below. */
function ring(kind, [a, b, c, d], [e, f, g, i], h, colour, down = false) {
  const outer = [[a, c], [b, c], [b, d], [a, d]];
  const inner = [[e, g], [f, g], [f, i], [e, i]];
  outer.forEach((p, k) => {
    const n = (k + 1) % 4;
    const points = [p, outer[n], inner[n], inner[k]].map(([u, v]) => [u, v, h]);
    face(kind, down ? points.reverse() : points, colour);
  });
}

/** 256 seats side by side in the picture, 0.5625 m each, and 8 dots for each row of each stand; what is left of it is white. */
const SEAT = 144 / 256;
const PICTURE = { width: 1024, height: 512 };

// ------------------------------------------------------------------ the pitch

face('turf', [[WALL.u0, -WALL.v, PITCH], [WALL.u1, -WALL.v, PITCH], [WALL.u1, WALL.v, PITCH], [WALL.u0, WALL.v, PITCH]], 0xffffff);
{
  const { ground, standing } = footballPitch([68, 105], true);
  // (x, z) of the pitch of the game: z along it, and z to the viewer when x goes to the right
  const spot = ([x, z], h) => [MIDDLE + x, -z, h];
  for (const { ring: points } of ground) {
    const p = points.map((q) => spot(q, PITCH + 0.03));
    const area = p.reduce((sum, a, i) => sum + a[0] * p[(i + 1) % p.length][1] - a[1] * p[(i + 1) % p.length][0], 0);
    // (the white field of the picture: it is as bright as the seats by night)
    face('seats', area > 0 ? p : p.reverse(), 0xffffff, p.map(() => [0.5, 496 / PICTURE.height]));
  }
  for (const { geometry, material, feet } of standing) {
    const at = geometry.getAttribute('position');
    const index = geometry.index ? Array.from(geometry.index.array) : Array.from({ length: at.count }, (_, i) => i);
    for (const { x, z, turn } of feet) {
      const s = turn ? -1 : 1;
      const corner = (i) => spot([x + s * at.getX(i), z + s * at.getZ(i)], PITCH + Math.max(0, at.getY(i)));
      for (let i = 0; i < index.length; i += 3) {
        const t = [0, 1, 2].map((k) => corner(index[i + k]));
        // (what is under the pitch is flat now)
        if (t.every((p) => p[2] < PITCH + 0.01)) continue;
        face(material === 'net' ? 'glass' : 'lit', t, WHITE);
        if (material === 'net') face('glass', [...t].reverse(), WHITE);
      }
    }
  }
}

// ------------------------------------------------------------------ the stands

/** Each stand in its own directions: `at(s, d, h)`, s along it from the left as one looks at it from the pitch, d away from the pitch. */
const STANDS = [
  { half: WALL.v, at: (s, d, h) => [WALL.u1 + d, -s, h], long: true },
  { half: WALL.v, at: (s, d, h) => [WALL.u0 - d, s, h], long: true },
  { half: (WALL.u1 - WALL.u0) / 2, at: (s, d, h) => [MIDDLE + s, WALL.v + d, h] },
  { half: (WALL.u1 - WALL.u0) / 2, at: (s, d, h) => [MIDDLE - s, -WALL.v - d, h] },
];
const AISLE = 1.2;
/** The openings to the pitch in the corners: where they begin, how high and how deep they are. */
const TUNNEL = { from: 55.2, to: 58.6, rows: 6, high: 2.5 };

STANDS.forEach(({ half, at, long }, n) => {
  const strip = (kind, a, b, d0, h0, d1, h1, colour, uv) => face(kind, [at(a, d0, h0), at(b, d0, h0), at(b, d1, h1), at(a, d1, h1)], colour, uv);
  strip('lit', -half, half, 0, PITCH, 0, WALL.top, CONCRETE);
  const aisles = long ? [-49, -35, -21, -7, 7, 21, 35, 49] : [-28, -14, 0, 14, 28];
  for (let r = 0; r < ROWS; r++) {
    const [d, h] = [r * DEEP, WALL.top + r * RISE];
    // (the corner is a mitre)
    const end = half + d;
    face('lit', [at(-end, d, h), at(end, d, h), at(end + DEEP, d + DEEP, h), at(-end - DEEP, d + DEEP, h)], CONCRETE_DARK);
    strip('lit', -end - DEEP, end + DEEP, d + DEEP, h, d + DEEP, h + RISE, CONCRETE);
    const last = long && r < TUNNEL.rows ? TUNNEL.from - 0.6 : end - 0.9;
    const edges = [-last, ...aisles.flatMap((a) => [a - AISLE / 2, a + AISLE / 2]), last];
    for (let i = 0; i < edges.length; i += 2) {
      const [a, b] = [edges[i], edges[i + 1]];
      const [ua, ub] = [a, b].map((s) => (s / SEAT + 128) / 256);
      const row = (px) => ((n * ROWS + r) * 8 + px) / PICTURE.height;
      const uv = (low, high) => [[ua, row(low)], [ub, row(low)], [ub, row(high)], [ua, row(high)]];
      strip('seats', a, b, d + 0.2, h + 0.44, d + 0.58, h + 0.42, 0xffffff, uv(7.5, 5.5));
      strip('seats', a, b, d + 0.58, h + 0.42, d + 0.7, h + 0.86, 0xffffff, uv(4.5, 0.5));
      face('seats', [at(b, d + 0.72, h + 0.36), at(a, d + 0.72, h + 0.36), at(a, d + 0.7, h + 0.86), at(b, d + 0.7, h + 0.86)], 0x9a9a9a, uv(4.5, 0.5));
    }
  }
  if (!long) return;
  for (const s of [-1, 1]) {
    // the tunnel: a dark opening in a block of concrete that stands out of the rows
    const [a, b] = s < 0 ? [-TUNNEL.to, -TUNNEL.from] : [TUNNEL.from, TUNNEL.to];
    const back = TUNNEL.rows * DEEP;
    const top = WALL.top + TUNNEL.rows * RISE + 0.5;
    strip('lit', a, b, -0.02, PITCH, -0.02, top, CONCRETE);
    strip('plain', a + 0.4, b - 0.4, -0.06, PITCH, -0.06, PITCH + TUNNEL.high, DARK);
    strip('lit', a, b, -0.02, top, back, top, CONCRETE);
    face('lit', [at(a, back, WALL.top), at(a, -0.02, WALL.top), at(a, -0.02, top), at(a, back, top)], CONCRETE);
    face('lit', [at(b, -0.02, WALL.top), at(b, back, WALL.top), at(b, back, top), at(b, -0.02, top)], CONCRETE);
  }
});

/** Stairs from the pitch to the first row, at both long sides. */
const STEPS = { v0: 44, v1: 49, wide: 1.5 };
for (const [u0, u1] of [[WALL.u0, WALL.u0 + STEPS.wide], [WALL.u1 - STEPS.wide, WALL.u1]]) {
  const count = 6;
  for (let i = 0; i < count; i++) {
    const [v, h] = [STEPS.v0 + ((STEPS.v1 - STEPS.v0) * i) / count, PITCH + (1.65 * (i + 1)) / count];
    box('lit', u0, u1, v, STEPS.v1 + 0.6, PITCH, h, CONCRETE, i === count - 1 ? 'nestw' : 'estw');
  }
}

// ------------------------------------------------------------------ the ring behind the seats, the terrace, the ways up

const back = { u0: WALL.u0 - STAND, u1: WALL.u1 + STAND, v: WALL.v + STAND };
box('lit', back.u1, U, -V, V, FOOT, RING, CONCRETE, 't');
box('lit', -U, back.u1, back.v, V, FOOT, RING, CONCRETE, 't');
box('lit', -U, back.u1, -V, -back.v, FOOT, RING, CONCRETE, 't');
box('lit', -U, back.u0, -back.v, back.v, FOOT, RING, CONCRETE, 't');
box('plain', TERRACE, -U, -V, V, FOOT, RING, CONCRETE, 't');
box('plain', TERRACE, STAIRS.from, V, HALL, FOOT, RING, CONCRETE, 'wtn');
// the plinth
box('plain', TERRACE, U + 0.25, -V - 0.25, V + 0.25, FOOT, RING, CONCRETE, 'esw');
box('plain', STAIRS.from, U + 0.25, -V - 0.25, V + 0.25, FOOT, RING, CONCRETE, 'n');
box('plain', U, U + 0.25, -V - 0.25, V + 0.25, FOOT, RING, CONCRETE, 't');
for (const v of [-62, -38, -14, 10, 34, 58]) box('plain', U, U + 0.29, v, v + 4.2, FOOT, 298.6, 0x77756f, 'e');
// parapets
const RAIL = RING + 1;
for (const [u0, u1, v0, v1] of [[TERRACE, TERRACE + 0.2, -V, HALL], [TERRACE, RAMP.u1, -V - 0.25, -V - 0.05], [RAMP.bridge, -U, -V - 0.25, -V - 0.05]]) if (u1 > u0) box('plain', u0, u1, v0, v1, RING, RAIL, CONCRETE_DARK, 'neswt');
// the stairs in the passage
{
  const count = 20;
  for (let i = 0; i < count; i++) {
    const [u, h] = [U - ((U - STAIRS.from) * i) / count, STAIRS.low + ((RING - STAIRS.low) * (i + 1)) / count];
    const next = U - ((U - STAIRS.from) * (i + 1)) / count;
    face('plain', [[u, V, h - (RING - STAIRS.low) / count], [u, HALL, h - (RING - STAIRS.low) / count], [u, HALL, h], [u, V, h]], CONCRETE_DARK);
    face('plain', [[next, V, h], [u, V, h], [u, HALL, h], [next, HALL, h]], CONCRETE);
  }
  box('plain', STAIRS.from, U, V, HALL, FOOT, STAIRS.low, CONCRETE, 'e');
}
// the bridge and the long ramp to the west
box('plain', RAMP.u1, RAMP.bridge, RAMP.v0, -V, FOOT, RING, CONCRETE_DARK, 'eswt');
{
  const { u0, u1, v0, v1, low } = RAMP;
  face('plain', [[u0, v0, low], [u1, v0, RING], [u1, v1, RING], [u0, v1, low]], CONCRETE);
  face('plain', [[u0, v0, FOOT], [u1, v0, FOOT], [u1, v0, RAIL], [u0, v0, low + 1]], CONCRETE_DARK);
  face('plain', [[u1, v1, FOOT], [u0, v1, FOOT], [u0, v1, low + 1], [u1, v1, RAIL]], CONCRETE_DARK);
  face('plain', [[u0, v0 + 0.15, low], [u0, v0 + 0.15, low + 1], [u1, v0 + 0.15, RAIL], [u1, v0 + 0.15, RING]], CONCRETE_DARK);
  face('plain', [[u1, v1 - 0.15, RING], [u1, v1 - 0.15, RAIL], [u0, v1 - 0.15, low + 1], [u0, v1 - 0.15, low]], CONCRETE_DARK);
  face('plain', [[u0, v1, FOOT], [u0, v0, FOOT], [u0, v0, low], [u0, v1, low]], CONCRETE_DARK);
  box('plain', RAMP.bridge - 0.2, RAMP.bridge, v0, -V, RING, RAIL, CONCRETE_DARK, 'ewt');
  box('plain', u1, RAMP.bridge, v0, v0 + 0.2, RING, RAIL, CONCRETE_DARK, 'nst');
  box('plain', u1, u1 + 0.2, v1, -V, RING, RAIL, CONCRETE_DARK, 'ewt');
}

// ------------------------------------------------------------------ the outside: glass between posts, metal in the west

/** A pane: seen from both sides. */
function pane(a, b, h0, h1, colour = GLASS) {
  const p = [[...a, h0], [...b, h0], [...b, h1], [...a, h1]];
  face('glass', p, colour);
  face('glass', [...p].reverse(), colour);
}
pane([U - 0.1, -V], [U - 0.1, V], RING, EDGE);
for (const s of [-1, 1]) {
  pane([-28, s * (V - 0.1)], [U, s * (V - 0.1)], RING, EDGE);
  // the part near the west side is closed
  box('metal', -U, -28, s > 0 ? V - 0.3 : -V, s > 0 ? V : -V + 0.3, RING, EDGE, STEEL, 'nesw');
}
const POST = 2.7;
for (let v = -V + 0.1; v < V; v += (2 * V - 0.2) / Math.round((2 * V) / POST)) box('plain', U - 0.16, U + 0.02, v - 0.05, v + 0.05, RING, EDGE, STEEL);
for (const s of [-1, 1]) for (let u = -U + 0.1; u < U; u += (2 * U - 0.2) / Math.round((2 * U) / POST)) box('plain', u - 0.05, u + 0.05, s * V - 0.1, s * V + 0.08, RING, EDGE, STEEL);
box('plain', U - 0.14, U, -V, V, 305.4, 305.5, STEEL, 'ew');

// the west side: a high band of metal with slots, and a dark floor under it that stands back
const BAND = 305.9;
box('metal', -U, -U + 0.3, -V, V, BAND, ROOF, METAL, 'ew');
box('plain', -U, ROOMS.u, -V, V, BAND, ROOF, DARK, 'b');
for (let v = -70; v < 70; v += 11.7) box('plain', -U - 0.03, -U, v, v + 7.4, 307.4, 308, DARK, 'w');
const HOLLOW = -56.3;
box('plain', HOLLOW, ROOMS.u, -ROOMS.v, ROOMS.v, RING, BAND, DARK, 'nws');
for (let v = -59; v < 58; v += 6.1) box('lit', HOLLOW - 0.04, HOLLOW, v, v + 4.6, RING + 0.1, RING + 2.5, 0x4b565d, 'w');
// the rooms behind the seats: two floors of glass
box('lit', HOLLOW, ROOMS.u, -ROOMS.v, ROOMS.v, RING, LIP, 0x39434a, 'nes');
box('lit', ROOMS.u, ROOMS.u + 0.7, -ROOMS.v, ROOMS.v, 305.5, 305.9, WHITE, 'nestwb');
for (let v = -ROOMS.v; v <= ROOMS.v + 0.1; v += ROOMS.v / 14) box('plain', ROOMS.u, ROOMS.u + 0.08, v - 0.06, v + 0.06, RING, LIP, DARK, 'nes');

// ------------------------------------------------------------------ the roof

const outer = [-U, U, -V, V];
const hole = [HOLE.u0, HOLE.u1, -HOLE.v, HOLE.v];
const grown = ([a, b, c, d], by) => [a - by, b + by, c - by, d + by];
ring('plain', grown(outer, -0.4), grown(hole, 0.3), ROOF - 0.15, ROOFING);
// its edges stand up a little
ring('plain', outer, grown(outer, -0.4), ROOF, METAL);
ring('plain', grown(hole, 0.3), hole, ROOF, METAL);
ring('plain', outer, hole, LIP - 0.1, 0x83888b, true);
box('metal', -U, U, -V, V, EDGE, ROOF, METAL, 'nes');
for (const [u0, u1, v0, v1, side] of [[HOLE.u0 - 0.2, HOLE.u0, -HOLE.v, HOLE.v, 'e'], [HOLE.u1, HOLE.u1 + 0.2, -HOLE.v, HOLE.v, 'w'], [HOLE.u0, HOLE.u1, -HOLE.v - 0.2, -HOLE.v, 'n'], [HOLE.u0, HOLE.u1, HOLE.v, HOLE.v + 0.2, 's']]) box('metal', u0, u1, v0, v1, LIP - 0.1, ROOF, METAL, side);
// the back of the edge, seen from the seats
box('plain', U - 0.3, U - 0.2, -V, V, EDGE, LIP, STEEL, 'w');
for (const s of [-1, 1]) box('plain', -U, U, s * (V - 0.25) - 0.05, s * (V - 0.25) + 0.05, EDGE, LIP, STEEL, 'ns');

// steel beams under it, and round columns
const COLUMN = 0.42;
const beam = (u0, u1, v0, v1) => box('plain', Math.min(u0, u1), Math.max(u0, u1), Math.min(v0, v1), Math.max(v0, v1), LIP - 0.95, LIP - 0.1, 0xa3a8ab, 'neswb');
function column(u, v) {
  const corners = Array.from({ length: 8 }, (_, i) => [u + COLUMN * Math.cos((i * Math.PI) / 4), v + COLUMN * Math.sin((i * Math.PI) / 4)]);
  corners.forEach((a, i) => face('lit', [[...a, RING], [...corners[(i + 1) % 8], RING], [...corners[(i + 1) % 8], LIP - 0.5], [...a, LIP - 0.5]], 0x8b9092));
}
for (let k = -5; k <= 5; k++) {
  const v = k * 13.3;
  if (Math.abs(v) < HOLE.v) {
    beam(HOLE.u1, U - 0.3, v - 0.12, v + 0.12);
    beam(ROOMS.u, HOLE.u0, v - 0.12, v + 0.12);
  }
  column(U - 1.3, v);
}
for (const s of [-1, 1])
  for (let k = -3; k <= 3; k++) {
    const u = MIDDLE + k * 13;
    if (u > HOLE.u0 && u < HOLE.u1) beam(u - 0.12, u + 0.12, s * HOLE.v, s * (V - 0.3));
    column(u, s * (V - 2.4));
  }

// on top: a dark channel and small boxes in the west and the south, a low ridge, solar panels in the south-east
box('plain', -52.6, -50.6, -V + 3, V - 3, ROOF - 0.15, ROOF + 0.25, 0x3a3c3f, 'neswt');
for (let v = -54; v <= 66; v += 6) box('plain', -44.5, -43.2, v, v + 1.2, ROOF - 0.15, ROOF + 0.75, 0x8d8378, 'neswt');
for (let u = -30; u <= 28; u += 7) box('plain', u, u + 1.2, -66.6, -65.4, ROOF - 0.15, ROOF + 0.75, 0x8d8378, 'neswt');
box('plain', 49.8, 50.6, -52, V - 6, ROOF - 0.15, ROOF + 0.12, METAL, 'neswt');
box('plain', -34, 40, 66, 66.8, ROOF - 0.15, ROOF + 0.12, METAL, 'neswt');
for (let i = 0; i < 4; i++) for (const u of [36.5, 46.5]) box('plain', u, u + 9, -73 + i * 4.4, -69.2 + i * 4.4, ROOF - 0.15, ROOF + 0.2, 0x1c2230, 'neswt');

// the passage to the sports hall: beams over it, and the edge of the roof goes on in front
box('metal', U - 0.3, U, V, HALL, EDGE, ROOF, METAL, 'ew');
for (let u = -U + 2; u < U - 2; u += 3.6) box('plain', u, u + 0.2, V, HALL, 309.2, 309.9, STEEL, 'ewb');

// two screens under the edge of the roof, one behind each goal; they show nothing
for (const s of [-1, 1]) box('plain', MIDDLE - 7.3, MIDDLE + 7.3, s > 0 ? HOLE.v - 0.9 : -HOLE.v, s > 0 ? HOLE.v : -HOLE.v + 0.9, 305.4, 309.4, 0x17191c, 'neswtb');

// ------------------------------------------------------------------ the lights

// ten masts; the bright side of each lamp looks to the pitch and down
for (const [u, side] of [[-36.9, 1], [43.6, -1]])
  for (const v of [-37.5, -18.5, 0.5, 19.5, 38.5]) {
    const TOP = 325.8;
    box('plain', u - 0.2, u + 0.2, v - 0.2, v + 0.2, ROOF - 0.2, 319.5, METAL);
    box('plain', u - 0.12, u + 0.12, v - 0.12, v + 0.12, 319.5, TOP, METAL, 'neswt');
    for (let r = 0; r < 5; r++) {
      const h = 320.2 + r * 1.25;
      box('plain', u - 0.06, u + 0.06, v - 1.5, v + 1.5, h - 0.42, h - 0.3, METAL, 'ewtb');
      for (const w of [-1.2, -0.45, 0.45, 1.2]) {
        const [a, b] = [v + w - 0.31, v + w + 0.31];
        const [near, low] = [u + side * 0.25, u + side * 0.05];
        const p = [[low, a, h - 0.28], [low, b, h - 0.28], [near, b, h + 0.32], [near, a, h + 0.32]];
        face('lamp', side > 0 ? p : [...p].reverse(), 0xdfe3e4);
        face('plain', side > 0 ? [...p].reverse() : p, 0x7d8285);
      }
    }
  }
// under the roof, near its inner edge
const down = (u, v) => face('lamp', [[u - 0.35, v + 0.2, LIP - 0.97], [u + 0.35, v + 0.2, LIP - 0.97], [u + 0.35, v - 0.2, LIP - 0.97], [u - 0.35, v - 0.2, LIP - 0.97]], WHITE);
for (let v = -48; v <= 48; v += 12) for (const u of [HOLE.u0 - 4, HOLE.u1 + 4]) for (const d of [-0.9, 0.9]) down(u, v + d);
for (let u = -28; u <= 36; u += 12.8) for (const s of [-1, 1]) for (const d of [-0.9, 0.9]) down(u + d, s * (HOLE.v + 4));

// ------------------------------------------------------------------ pictures

/** A metal sheet with upright ribs. */
function ribs() {
  const size = 64;
  return png(size, Float32Array.from({ length: size * size }, (_, i) => 0.86 + 0.14 * Math.sin(((i % size) / size) * 4 * 2 * Math.PI)));
}
/** Two stripes of the mower. */
function turf() {
  const size = 128;
  let s = 5;
  const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return png(size, Float32Array.from({ length: size * size }, (_, i) => (i % size < size / 2 ? 0.98 : 0.84) + (rand() - 0.5) * 0.08));
}
/** Every seat, black or white, with the row under its back; a stand after the other. */
function seats() {
  const { width, height } = PICTURE;
  const out = new Float32Array(width * height).fill(0.1);
  for (let n = 0; n < 4; n++)
    for (let r = 0; r < ROWS; r++)
      for (let s = 0; s < 256; s++) {
        const tone = white(n, s - 128, r) ? 0.93 : 0.13;
        for (let y = 0; y < 8; y++) for (let x = 0; x < 3; x++) out[((n * ROWS + r) * 8 + y) * width + s * 4 + x] = y < 5 ? tone : y < 7 ? tone * 0.82 : 0.1;
      }
  out.fill(1, width * (ROWS * 32));
  return png(width, out, height);
}
/** The pattern as steps of two seats: the year 1908 of the club in the east, slanted fields elsewhere. `s`: seats from the middle, `r`: the row. */
function white(stand, s, r) {
  const slant = (from) => s - from + (r >> 1) * 4;
  if (stand === 0) {
    const DIGITS = { 1: '00100011000010000100001000010001110', 9: '01110100011000101111000010000101110', 0: '01110100011000110001100011000101110', 8: '01110100011000101110100011000101110' };
    for (const [digit, from] of [['1', -57], ['9', -32], ['0', 17], ['8', 42]]) {
      const [x, y] = [Math.floor((s - from) / 3), Math.floor((ROWS - 1 - r) / 2)];
      if (x >= -1 && x <= 5) return x >= 0 && x < 5 && y < 7 && DIGITS[digit][y * 5 + x] === '1';
    }
    if (Math.abs(s) < 14) return Math.abs(s) > 4 + (7 - Math.abs(r - 7)) * 0.7;
    return s < 0 ? slant(-84) < 0 : slant(84) > 14;
  }
  const field = ((slant(0) % 56) + 56) % 56;
  return stand === 1 ? field < 16 : field < 30;
}

// ------------------------------------------------------------------ what is solid, and what is gone

/** The shapes in the frame of the model: across it v, to its front u. */
const solid = (middle) => {
  const round = (x) => Math.round(x * 100) / 100;
  const place = (u0, u1, v0, v1) => ({ at: [round((v0 + v1) / 2 - middle[0]), round((u0 + u1) / 2 + middle[1])], width: round(v1 - v0), length: round(u1 - u0) });
  const block = (u0, u1, v0, v1, top) => ({ shape: 'box', ...place(u0, u1, v0, v1), height: round(top - PITCH) });
  const ramp = (u0, u1, v0, v1, low, top, up) => ({ shape: 'ramp', ...place(u0, u1, v0, v1), low: round(low - PITCH), height: round(top - PITCH), up });
  const seat = WALL.top - 0.15;
  return [
    block(WALL.u0, WALL.u1, -WALL.v, WALL.v, PITCH + 0.02),
    ramp(WALL.u1, back.u1, -back.v, back.v, seat, RING, '+z'),
    ramp(back.u0, WALL.u0, -back.v, back.v, seat, RING, '-z'),
    ramp(back.u0, back.u1, WALL.v, back.v, seat, RING, '+x'),
    ramp(back.u0, back.u1, -back.v, -WALL.v, seat, RING, '-x'),
    block(back.u1, U + 0.25, -V - 0.25, V + 0.25, RING),
    block(TERRACE, U, back.v, V + 0.25, RING),
    block(TERRACE, U, -V - 0.25, -back.v, RING),
    block(TERRACE, back.u0, -back.v, back.v, RING),
    block(TERRACE, STAIRS.from, V, HALL, RING),
    ramp(STAIRS.from, U, V, HALL, STAIRS.low, RING, '-z'),
    block(RAMP.u1, RAMP.bridge, RAMP.v0, -V, RING),
    ramp(RAMP.u0, RAMP.u1, RAMP.v0, RAMP.v1, RAMP.low, RING, '+z'),
    ...[[WALL.u0, WALL.u0 + STEPS.wide], [WALL.u1 - STEPS.wide, WALL.u1]].map(([u0, u1]) => ramp(u0, u1, STEPS.v0, STEPS.v1 + 0.6, PITCH, WALL.top, '+x')),
    block(U - 0.2, U + 0.05, -V, V, ROOF),
    block(-U, U, V - 0.3, V, ROOF),
    block(-U, U, -V, -V + 0.3, ROOF),
    block(HOLLOW, ROOMS.u, -ROOMS.v, ROOMS.v, ROOF),
  ];
};

/** The box around a building of swissBUILDINGS3D, 2024, from its west, east, south and north. */
const gone = (id, w, e, s, n) => ({ id, at: [(w + e) / 2, (s + n) / 2].map((v) => Math.round(v * 100) / 100), size: [e - w, n - s].map((v) => Math.round(v * 100) / 100) });

m.write({
  id: 'lugano-stadium',
  name: 'Lugano football stadium',
  ground: PITCH,
  sheet: '1353-21',
  heading: AXIS + 90,
  collision: solid,
  clears: {
    buildings: [
      // the stadium as it was under construction
      gone('ID_E50C1D46-BF5C-48E7-A9AC-143BACEB1536', 2717924.2, 2718094.1, 1097897.3, 1098084.2),
      // the three stands of the old one, pulled down in 2026
      gone('ID_2C1BFA2A-C916-47BC-A03D-15192458524B', 2717860.1, 2717930.4, 1097971.5, 1098011.1),
      gone('ID_6EA46009-4E53-463B-BDBC-C630758F259F', 2717909.1, 2717979.5, 1098101, 1098140.4),
      gone('ID_259BF513-C95F-42CE-9169-788BCCEBA0FE', 2717840.1, 2717877.8, 1098037.2, 1098120.4),
      // a building where the ramp is now
      gone('ID_8D4C000B-D87F-4573-A992-A1088AE6946E', 2717901, 2717935, 1097899, 1097918),
    ],
    // the pitch of the old one, with the running track around it
    pitches: [{ at: [2717920, 1098055], size: [40, 40] }],
  },
  materials,
  notes: ['Press photos and drawings of the city, the builders and the club, to see the heights, the parts and the colours', 'swissALTI3D, 2022, © swisstopo (the ground around it)'],
}, process.argv[2]);
