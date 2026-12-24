/**
 * Makes viewer/public/models/landmarks/castello-di-montebello/: a castle on a hill with a keep, a ring wall with round towers, an
 * outer gate with drawbridges, and the walls that go down from it to the town.
 *
 *   node tools/object/landmarks/castello-di-montebello.mjs [folder]
 *
 * From swissBUILDINGS3D: every wall, roof, tower and open gate, and the lines of the parapets. From looking at openly licensed photos
 * of Wikimedia Commons (none is in the files): the colours, the merlons (with two points, or flat on the round towers and the
 * low walls), the tops of the walls that hang over on brackets, the openings under the roofs, the slots and beams of the drawbridges.
 * The photos: "Bellinzona - Castello di Montebello, Ostseite mit Zugbrücke (2015)" (JoachimKohler-HB, CC BY-SA 4.0), "Bellinzona Castello di
 * Montebello 1" to "4", "Hof 01" to "08", "Vorburg 1" to "5" and "Wohnturm" (Zairon, CC BY-SA 3.0), "Montebello castle, Switzerland" and
 * "Bellinzona castles" (Viktar Palstsiuk, CC BY-SA 4.0), "Montebello Castle Aerial" (Claudio Vosti, CC BY-SA 2.0), "Bellinzona from above. Montebello
 * Castle view 060622" (Bob Tan, CC BY-SA 4.0), "Catello di Montebello Bellinzona 20230529" and "Castello di Montebello Bellinzona 20240325"
 * (Tilman2007, CC BY-SA 4.0), "Castello Montebello - Retro" and "Torre del Castello Montebello" (WPestana, CC BY-SA 3.0).
 * A guess: the exact number and place of the merlons, brackets and smaller windows, and the sides without a photo.
 */
import { Landmark } from './building.mjs';

// (the stone of the two other castles)
const WALL = 0xbdb7ab;
const TOWER = 0xb1aa9d;
const ROOF = 0x8d877d;
const DARK = 0x2a2825;
const FRAME = 0xd5cfc2;
const WOOD = 0x4a3a2c;
const NICHE = 0x5d574e;

const m = new Landmark('castello-di-montebello');
/** All walls with their towers, one body from the castle down to the town. */
const WALLS = 'F5E43D3C';
const [KEEP, GATE, PALACE, CORE, SMALL_HOUSE] = ['B8B15A17', '668B039C', '87311C4D', '9CE4E07A', '2F4449CD'];
const CORE_WALLS = [CORE, 'FBA3A851', '4E048656', '503645BA'];

// ---------------------------------------------------------------- the walls and their merlons

/** Towers whose top is a flat floor in the data: a parapet goes on it. */
const ROUND = [7.95, 30.3];
const flatTops = [
  { corners: Array.from({ length: 16 }, (_, i) => [ROUND[0] + 3.38 * Math.cos((i * Math.PI) / 8), ROUND[1] + 3.38 * Math.sin((i * Math.PI) / 8)]), top: 320.3, swallow: false },
  { corners: Array.from({ length: 16 }, (_, i) => [-156.65 + 3.68 * Math.cos((i * Math.PI) / 8), -115.05 + 3.68 * Math.sin((i * Math.PI) / 8)]), top: 263.6, swallow: false },
  { corners: [[-46.7, 106.5], [-51.6, 111.7], [-56.1, 107.5], [-51, 102]], top: 267.9, swallow: true },
];
const MERLON = 1.35;
const lines = m.parapets(WALLS);
/** Low walls in the outer yard and beside the gates: no merlons in the photos. */
const plain = ([e, , h]) => e > 29 && h < 313.5;
const crowned = lines.filter((l) => !plain(l.points[0]));
m.lower(WALLS, crowned, MERLON, { keep: (p) => Math.hypot(p[0] - ROUND[0], p[1] - ROUND[1]) < 3.7 && p[2] > 320.2 });

m.shapes([WALLS], (f) => (f.up && f.normal[2] < 0.97 && f.high > 318.9 && f.middle[0] > 22 ? { kind: 'slabs', colour: ROOF } : { kind: 'stone', colour: WALL }));
m.shapes(CORE_WALLS, () => ({ kind: 'stone', colour: WALL }));

const length = (points) => points.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0);
const done = [];
for (const { points, free } of crowned.sort((a, b) => length(b.points) - length(a.points))) {
  if (length(points) < 1.5) continue;
  const crest = points.map(([e, n, h]) => [e, n, h - MERLON]);
  if (free) {
    // (both sides of a wall that stands free are in the list: one gets the merlons)
    const [a, b] = [points[0], points[1]];
    const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const beside = done.some((line) => line.slice(1).some((q, i) => {
      const p = line[i];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const u = ((middle[0] - p[0]) * (q[0] - p[0]) + (middle[1] - p[1]) * (q[1] - p[1])) / l;
      return u > 0 && u < l && Math.abs((middle[0] - p[0]) * (q[1] - p[1]) - (middle[1] - p[1]) * (q[0] - p[0])) / l < 1.2;
    }));
    if (beside) continue;
    done.push(points);
    m.battlements(crest, { height: MERLON, colour: WALL, swallow: false, depth: 0.6, width: 1.35, gap: 1.05 });
    continue;
  }
  const [e, n, h] = points[0];
  // the inner side of the gate wall has no brackets
  const inside = Math.abs(e - 39.8) < 0.2 && Math.abs(n - 18.8) < 0.2;
  const round = h > 322;
  const swallow = !round && !(h > 319 && e < 6 && n > 20);
  const front = inside ? crest : m.overhang(crest, { under: 1.25, colour: WALL, brackets: e < -45 ? false : {} });
  m.battlements(front, { height: MERLON + (round ? 0.1 : 0), colour: WALL, swallow, deep: 0.55, depth: inside ? 0.5 : 0.75, width: 1.3, gap: 1 });
}
for (const { corners, top, swallow } of flatTops) {
  const rim = [...corners, corners[0]].map(([e, n]) => [e, n, top + 0.75]);
  const front = m.overhang(rim, { under: 1.5, back: 0.35, colour: TOWER });
  m.battlements(front, { height: 1.2, colour: TOWER, swallow, deep: 0.55, depth: 0.75, width: 1.25, gap: 0.8 });
}

// ---------------------------------------------------------------- helpers for the houses and the towers

const window = (wall, u, h, width = 0.8, height = 1.15) => m.opening(wall, u, h, width, height, { colour: DARK, frame: FRAME, border: 0.1 });
const slit = (wall, u, h) => m.opening(wall, u, h, 0.16, 0.8, { colour: DARK });
/** The edge of a roof of slabs that stands out over a wall. */
const eaves = (wall, h, out = 0.35) => m.box(wall, -0.15, h - 0.08, wall.length + 0.3, 0.16, [0, out], ROOF, 'slabs');
/** A row of openings between the merlons under a roof. */
const openings = (wall, count, h, { width = 0.95, height = 1.2, out = 0.05, from = 0, to = wall.length } = {}) => {
  for (let i = 0; i < count; i++) m.opening(wall, from + ((i + 0.5) * (to - from)) / count, h, width, height, { colour: 0x1d1b19, out });
};
/** The point of a roof: a thin rod with a knob. */
const rod = (e, n, h, height = 1.8) => {
  const ring = (r) => [0, 1, 2, 3].map((i) => [e + r * Math.cos((i * Math.PI) / 2), n + r * Math.sin((i * Math.PI) / 2)]);
  m.loft('plain', ring(0.18), h - 0.3, ring(0.09), h + 0.5, 0x7d8a80);
  m.loft('plain', ring(0.04), h + 0.5, [[e, n]], h + height, 0x4c4c4a);
};
/** The slots of a drawbridge with their beams: `us` on a wall, from the height `h` to `top`. */
const slots = (wall, us, h, top) => {
  for (const u of us) {
    m.opening(wall, u, h, 0.32, top - h, { colour: 0x1d1b19, out: 0.1 });
    m.box(wall, u - 0.13, h + 0.1, 0.26, 0.28, [0, 2.9], WOOD);
  }
  m.box(wall, us[0] - 0.3, h + 0.12, us[1] - us[0] + 0.6, 0.2, [2.6, 2.8], WOOD);
};

// ---------------------------------------------------------------- the keep

m.shapes([KEEP], (f) => (f.up ? { kind: 'slabs', colour: ROOF } : { kind: 'stone', colour: TOWER }));
for (const [azimuth, count, slits] of [[74, 4, [[3.2, 329], [6.8, 326.6], [3.4, 323.4], [6.3, 320.6]]], [253, 5, [[6.4, 328.6], [4.2, 325.8], [8.3, 322]]], [149, 2, [[2.8, 328.4], [2.5, 324]]], [354, 2, [[2.9, 328.4], [2.7, 324.4]]]]) {
  const wall = m.wall(KEEP, azimuth);
  openings(wall, count, wall.top - 1.5);
  eaves(wall, wall.top);
  for (const [u, h] of slits) slit(wall, u, h);
}
rod(18.6, 13.6, 334.9);
rod(20.2, 8.6, 334.9);

// ---------------------------------------------------------------- the inner gate: a tower with a drawbridge, and the house behind it

m.shapes([GATE], (f) => (f.up && f.high > 320 ? { kind: 'slabs', colour: ROOF } : { kind: 'stone', colour: TOWER }));
const gate = m.wall(GATE, 86, [34.3, -2.7]);
const towerSides = [gate, m.wall(GATE, 176, [31.3, -6.5]), m.wall(GATE, 4, [31.5, 0.9])];
const corners = [[28.1, -6.8], [34.5, -6.3], [34, 0.8], [28.9, 1.1]];
m.overhang(corners.map(([e, n]) => [e, n, 324.85]), { out: 0.35, under: 2.9, colour: TOWER });
for (const [wall, count] of [[gate, 3], [towerSides[1], 3], [towerSides[2], 2]]) openings(wall, count, 323.35, { out: 0.4 });
{
  const u = (n) => (gate.at(0, 0)[1] - n) / -Math.abs(gate.along[1]);
  const middle = u(-2);
  m.arch(gate, middle, 311, 2.6, 5.3, FRAME);
  slots(gate, [middle - 0.95, middle + 0.95], 316.6, 320.6);
  window(gate, 1.3, 318, 0.7, 0.9);
}
const behind = m.wall(GATE, 270, [23.9, 0]);
for (const u of [2.2, 5.4]) window(behind, u, 318.3, 0.9, 1.3);
window(behind, 2.4, 315.9, 0.7, 1);
rod(31.3, -2.8, 327.6, 1.5);

// ---------------------------------------------------------------- the outer gate

const outer = m.wall(WALLS, 4, [57.4, 20.9]);
const at = (wall, e, n) => (e - wall.from[0]) * wall.along[0] + (n - wall.from[1]) * wall.along[1];
{
  const middle = at(outer, 57, 20.6);
  m.arch(outer, middle, 309.5, 2.2, 5.4, FRAME);
  slots(outer, [middle - 0.95, middle + 0.95], 315.6, 317.1);
  // the room over the gate stands out a little
  const [room] = m.walls([[60.4, 20.7], [54.5, 21.1]], 317.1, 321.1);
  const over = at(room, 57, 20.9);
  for (const u of [over - 0.95, over + 0.95]) m.opening(room, u, 317.1, 0.32, 1.9, { colour: 0x1d1b19 });
  for (const u of [over - 1.5, over + 1.1]) m.opening(room, u, 319.4, 0.7, 1, { colour: DARK });
  eaves(room, room.top, 0.3);
  // the bridge over the ditch (what people walk on stays the ground and the path of the map, which comes from the left)
  m.box(outer, middle - 1.2, 310.02, 2.4, 0.16, [0, 3.4], 0x6d5a45);
  for (const [u, posts] of [[middle - 1.2, [0.3, 1.3]], [middle + 1.12, [0.3, 1.75, 3.2]]]) {
    for (const out of posts) m.box(outer, u, 310.18, 0.08, 0.95, [out, out + 0.08], WOOD);
    m.box(outer, u, 311.1, 0.08, 0.08, [0.3, posts.at(-1) + 0.08], WOOD);
  }
  for (const u of [middle - 1, middle + 0.8]) m.box(outer, u, 308.2, 0.2, 1.82, [2.4, 2.6], WOOD);
}
// its side to the yard: deep arches, and the way out
const yard = m.wall(WALLS, 184, [49.5, 17.9]);
for (const u of [2.8, 6.2, 9.6, 13]) m.opening(yard, u, 310.4, 2.3, 3.5, { round: true, colour: NICHE, out: 0.15 });
m.arch(yard, at(yard, 56.9, 17.4), 310, 2.2, 4.9, FRAME);
m.opening(m.wall(WALLS, 184, [57.3, 18.7]), 2.9, 317.6, 0.9, 1.8, { colour: DARK });

// the square tower between the ring wall and the outer gate, open under its roof
m.overhang([[30.9, 16.4], [30.2, 22.2], [23.7, 21.3]].map(([e, n]) => [e, n, 320]), { out: 0.35, under: 2.6, colour: WALL });
openings(m.wall(WALLS, 82, [30.5, 19.3]), 2, 318.8, { out: 0.4, width: 1, height: 1, from: 1.9 });
openings(m.wall(WALLS, 352, [27, 21.8]), 3, 318.8, { out: 0.4, width: 1, height: 1 });

// ---------------------------------------------------------------- the pointed tower, the small towers of the walls

for (const [azimuth, near] of [[86, [44.4, -7]], [134, [43.5, -9.8]], [178, [41.2, -10.8]], [233, [38.8, -9.2]]]) {
  const wall = m.wall(WALLS, azimuth, near);
  openings(wall, wall.length > 3 ? 2 : 1, 317, { width: 1, height: 1.2, out: 0.38 });
}
m.overhang([[37.5, -7.5], [40, -10.8], [42.5, -10.8], [44.6, -8.7], [44.3, -5.2]].map(([e, n]) => [e, n, 318.45]), { out: 0.33, under: 2.3, colour: TOWER });
rod(41, -7.9, 321.3, 1.4);

// ---------------------------------------------------------------- the palace and the houses

m.shapes([PALACE, SMALL_HOUSE], (f) => (f.up ? { kind: 'slabs', colour: ROOF } : { kind: 'stone', colour: WALL }));
const south = m.wall(PALACE, 145, [8.3, 0]);
for (const h of [321.6, 318]) window(south, 4.6, h, 0.8, 1.2);
const west = m.wall(CORE, 224, [-3, 0.6]);
for (const h of [321, 317.6]) window(west, 2.6, h, 0.8, 1.2);
const west2 = m.wall(PALACE, 186, [2.4, -1.7]);
for (const h of [321.6, 318]) window(west2, 3.2, h, 0.9, 1.2);
window(west2, 3.2, 314.8, 0.9, 0.7);
const north = m.wall(PALACE, 337, [6, 15.3]);
window(north, 2.8, 321, 0.7, 1.1);
slit(m.wall(CORE, 317, [-0.2, 12]), 3.2, 318.5);
const small = m.wall(SMALL_HOUSE, 116, [-12.4, 0.3]);
for (const u of [2.4, 7.6]) window(small, u, 316.2, 0.9, 1.2);
m.opening(small, 5, 313, 1.1, 2.2, { colour: WOOD, frame: FRAME, border: 0.15 });
const small2 = m.wall(SMALL_HOUSE, 212, [-16.5, -3.3]);
for (const h of [316.6, 313.6]) window(small2, 2, h, 0.9, 1.3);

m.write({ id: 'castello-di-montebello', name: 'Castello di Montebello', ground: 234, sheet: '1313-24', notes: ['Openly licensed photos on Wikimedia Commons, to see the colours, the windows and the merlons'] }, process.argv[2]);
