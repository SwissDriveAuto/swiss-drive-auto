/**
 * Makes viewer/public/models/landmarks/madonna-del-sasso/: a church and a convent on a rock, yellow and white, with clay roofs.
 *
 *   node tools/object/landmarks/madonna-del-sasso.mjs [folder]
 *
 * From swissBUILDINGS3D: every wall and roof, the bell tower and the walls of the terraces. From looking at openly licensed
 * photos of Wikimedia Commons (none is in the files): the colours, the arches of the front, the round window, the arcades of the long
 * sides, the red strips of the choir and the openings of the tower. A guess: the exact places of the windows, and those of the
 * convent on sides without a photo.
 */
import { Landmark } from './building.mjs';

const YELLOW = 0xdfc385;
const WHITE = 0xece6d8;
const TRIM = 0xf4ecd6;
const RED = 0xb8694c;
const STONE = 0xa9a296;
const COPPER = 0x7fa596;
const TILE = 0xb07c66;
const DARK = 0x33302c;
const SHADE = 0x6e5a3e;

const m = new Landmark('madonna-del-sasso');
const MAIN = '1A2828BE';
const TERRACES = ['ED39A2DC', '64F6826C'];

const inTower = (x, y) => x > 19.5 && x < 24.6 && y > -10.2 && y < -5;
const isChurch = (x) => x > -2.75;
m.shapes(TERRACES, () => ({ kind: 'stone', colour: STONE }));
m.shapes([MAIN], (f) => {
  const [x, y] = f.middle;
  if (inTower(x, y) && f.low > 376) return { kind: 'plain', colour: COPPER };
  if (f.up) {
    if (inTower(x, y) && f.low > 375) return { kind: 'plain', colour: COPPER };
    // the flat tops of the front
    if (f.normal[2] > 0.96 && isChurch(x) && x < 5.3 && f.low > 367) return { kind: 'plain', colour: TRIM };
    return { kind: 'tiles', colour: TILE };
  }
  if (!f.wall) return { kind: 'plain', colour: TRIM };
  if (!isChurch(x)) return { split: 351.5, over: { kind: 'plain', colour: x > -9.6 && y < 8 ? YELLOW : WHITE }, under: { kind: 'stone', colour: STONE } };
  const foot = f.normal[1] > 0.3 && x < 34 ? 359.3 : 356.4;
  return { split: foot, over: { kind: 'plain', colour: YELLOW }, under: { kind: 'stone', colour: STONE } };
});

const dark = { colour: DARK, frame: TRIM, border: 0.16 };
/** A strip of trim along a wall. */
const band = (wall, h, height = 0.28, out = 0.14, colour = TRIM, from = 0, to = wall.length) => m.box(wall, from, h, to - from, height, [0, out], colour);
/** Two narrow round windows in one frame. */
const pair = (wall, u, h, width, height) => {
  m.opening(wall, u, h, width, height, { round: true, colour: TRIM, out: 0.05 });
  for (const s of [-1, 1]) m.opening(wall, u + (s * width) / 4.4, h + 0.12, width * 0.36, height - width * 0.3, { round: true, colour: DARK, out: 0.09 });
};
/** An arcade: round openings side by side, with pillars between. */
const arcade = (wall, from, to, count, h, height, { pillar = 0.3, colour = SHADE, round = true } = {}) => {
  const step = (to - from) / count;
  for (let i = 0; i < count; i++) m.opening(wall, from + (i + 0.5) * step, h, step - pillar, height, { round, colour, frame: TRIM, border: 0.1 });
};

// ---------------------------------------------------------------- the front: five arches, a round window between two pairs, strips

const front = m.wall(MAIN, 258, [-0.6, -7.8]);
const floor = 359.4;
{
  const step = front.length / 5;
  for (let i = 0; i < 5; i++) {
    const u = (i + 0.5) * step;
    m.opening(front, u, floor, step - 0.55, 5.1, { round: true, colour: 0x8f6f55, frame: TRIM, border: 0.14 });
    m.opening(front, u, floor, i === 2 ? 1.9 : 1.3, i === 2 ? 3.1 : 2.6, { colour: DARK, out: 0.1 });
  }
  for (let i = 0; i <= 5; i++) m.box(front, Math.max(0, Math.min(front.length - 0.5, i * step - 0.25)), floor, 0.5, 3.1, [0, 0.35], 0xb3aca0);
  band(front, 364.8, 0.45, 0.35);
  // the high part of the wall, and its gable
  const [a, b, centre] = [3.28, 15.65, 9.45];
  band(front, 370.9, 0.4, 0.4, TRIM, a, b);
  for (const u of [a, centre - 2.45, centre + 2, b - 0.45]) m.box(front, u, 365.2, 0.45, 5.7, [0, 0.16], TRIM);
  for (const s of [-1, 1]) pair(front, centre + s * 4.1, 366.6, 1.9, 2.7);
  const ring = (radius, out, colour) => m.piece('plain', Array.from({ length: 14 }, (_, i) => front.at(centre + radius * Math.cos((i / 7) * Math.PI), 368 + radius * Math.sin((i / 7) * Math.PI), out)), colour);
  ring(1.3, 0.06, TRIM);
  ring(1.02, 0.1, DARK);
  for (let i = 0; i < 4; i++) {
    const t = (i / 4) * Math.PI;
    const [c, s] = [Math.cos(t), Math.sin(t)];
    m.piece('plain', [[-1, -0.06], [1, -0.06], [1, 0.06], [-1, 0.06]].map(([p, q]) => front.at(centre + p * c - q * s, 368 + p * s + q * c, 0.13)), TRIM);
  }
}

// ---------------------------------------------------------------- the long side to the hill: an arcade under the roof, arches in the stone

{
  const long = m.wall(MAIN, 354, [21, 6]);
  band(long, 359.3, 0.3);
  arcade(long, 2.4, long.length - 0.4, 9, 360.4, 2.9);
  arcade(long, 2.4, long.length - 0.4, 6, 353.4, 4.6, { pillar: 0.9, colour: 0x4d4a45 });
  pair(long, 1.2, 361, 1.5, 2);
  const near = m.wall(MAIN, 351, [6, 5.6]);
  band(near, 359.3, 0.3);
  arcade(near, 0.6, near.length - 0.4, 5, 360.8, 2.8);
  arcade(near, 0.8, near.length - 0.4, 3, 353.4, 4.6, { pillar: 0.9, colour: 0x4d4a45 });
}

// ---------------------------------------------------------------- the choir: red strips at its corners, high round windows

for (const [azimuth, near, us] of [ [35, [39.8, 3.3], [1.65]], [83, [41.4, 0.6], [1.75]], [127, [40.6, -2.3], [1.6]], [171, [36.7, -4], [1.9]]]) {
  const wall = m.wall(MAIN, azimuth, near);
  const top = wall.top - 0.35;
  for (const u of [0, wall.length - 0.42]) m.box(wall, u, 356.4, 0.42, top - 356.4, [0, 0.07], RED);
  band(wall, 356.3, 0.3, 0.12, RED);
  for (const u of us) {
    m.opening(wall, u, 363.4, 1.15, 2.7, { ...dark, round: true });
    m.opening(wall, u, 360.4, 1.05, 1.5, { ...dark });
    m.opening(wall, u, 357.3, 1.5, 1.2, { ...dark, round: true });
    m.opening(wall, u, 351.6, 1.6, 2.6, { round: true, colour: DARK });
  }
}

// ---------------------------------------------------------------- the long side to the lake

{
  const lake = m.wall(MAIN, 168, [13, -15.6]);
  band(lake, 359.2, 0.3);
  arcade(lake, 4.4, lake.length - 1, 8, 359.9, 2.7);
  arcade(lake, 4.4, lake.length - 1, 5, 353, 2.8, { pillar: 1.4, colour: DARK });
  for (const u of [1.9]) m.opening(lake, u, 360, 1.5, 3.2, { ...dark, round: true });
  const wing = m.wall(MAIN, 169, [30, -8.7]);
  for (const u of [5.8, 9, 12.2]) {
    m.opening(wing, u, 362, 1, 1.9, { ...dark, round: true });
    m.opening(wing, u, 358, 1, 1.7, { ...dark });
  }
  band(wing, 356.3, 0.3, 0.12, RED);
  const side = m.wall(MAIN, 79, [24.9, -11.6]);
  m.opening(side, 1.3, 360, 0.9, 1.8, { ...dark, round: true });
}

// ---------------------------------------------------------------- the bell tower

for (const [azimuth, near] of [[79, [23.8, -7.2]], [169, [22.3, -9.4]], [259, [20, -7.9]], [349, [21.5, -5.6]]]) {
  const wall = m.wall(MAIN, azimuth, near);
  const centre = wall.length / 2;
  for (const u of [0, wall.length - 0.5]) m.box(wall, u, 366.2, 0.5, 9.8, [0, 0.1], TRIM);
  for (const h of [370.4, 375.7]) band(wall, h, 0.35, 0.25);
  pair(wall, centre, 371.2, 2.1, 3.9);
  m.opening(wall, centre, 367.7, 1, 1.7, { ...dark, round: true });
}

// ---------------------------------------------------------------- the convent: rows of windows with a pale frame

/** Windows in rows: as many as fit, `every` metres apart. */
const rows = (azimuth, near, heights, { every = 3, width = 0.95, height = 1.45, round = false, margin = 1.3 } = {}) => {
  const wall = m.wall(MAIN, azimuth, near);
  const count = Math.max(1, Math.floor((wall.length - 2 * margin) / every) + 1);
  for (let i = 0; i < count; i++) for (const h of heights) m.opening(wall, wall.length / 2 + (i - (count - 1) / 2) * every, h, width, height, { colour: 0x4a453e, frame: 0xd6cdbb, border: 0.12, round });
};
rows(191, [-35, 2], [355.4, 352.3], { round: true, every: 2.6, height: 1.9 });
rows(190, [-43, 4.6], [355.4, 352.3], { round: true, every: 2.6, height: 1.9 });
rows(269, [-46, 9.7], [355.4, 352.3]);
rows(271, [-50.6, 20.4], [357.6, 354.3]);
rows(2, [-42.5, 25.9], [357.6, 354.3], { every: 3.4 });
rows(358, [-23, 33.9], [357.6, 354.3]);
rows(89, [-15.4, 29], [357.6, 354.3]);
rows(358, [-11.7, 26], [357.6]);
rows(92, [-8.4, 17], [357.6, 354.3], { every: 3.4 });
rows(182, [-16.4, 1], [361.2, 358], { every: 2.8 });
rows(201, [-27, -2.4], [356.6, 353.4]);
rows(96, [-23.8, -1], [356.6]);
// round the yard
rows(3, [-22.7, 5.4], [361.2, 358, 354.6], { every: 2.9 });
rows(178, [-22, 18.7], [357.8, 354.8], { every: 2.9 });
rows(271, [-15.2, 12], [357.8], { every: 2.9 });
{
  const yard = m.wall(MAIN, 271, [-15.2, 12]);
  arcade(yard, 3.5, 10.5, 2, 351.9, 3.6, { colour: 0x8d5b45 });
}

m.write({ id: 'madonna-del-sasso', name: 'Madonna del Sasso', ground: 343.35, sheet: '1312-42', notes: ['Openly licensed photos on Wikimedia Commons, to see the colours, the windows and the arches'] }, process.argv[2]);
