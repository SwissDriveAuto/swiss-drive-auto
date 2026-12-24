/**
 * Makes viewer/public/models/landmarks/castello-di-sasso-corbaro/: a small square castle of brown stone.
 *
 *   node tools/object/landmarks/castello-di-sasso-corbaro.mjs [folder]
 *
 * From swissBUILDINGS3D: every wall and roof, the parts that hang over, and the merlons of the small tower. From looking at
 * openly licensed photos of Wikimedia Commons (none is in the files): the colours, the merlons with two points on the walls, the
 * brackets under them and the small light windows of the keep. A guess: the exact number and place of the merlons and
 * brackets, and the openings of the yard.
 */
import { Landmark } from './building.mjs';

const STONE = 0xa99c87;
const LIGHT = 0xc4b9a4;
const ROOF = 0x7f7a72;
const FRAME = 0xe6e0d2;

const m = new Landmark('castello-di-sasso-corbaro');
const CASTLE = '79D1FFB8';
const YARD_WALL = 'C70BE95C';

// the walls hang over at the top; their crest in the data is the tops of the merlons
const MERLON = 1.2;
const crowns = [
  [m.wall(CASTLE, 288, [-9.3, 5.8]), 472.9],
  [m.wall(CASTLE, 19, [5.3, 13.8]), 472.7],
  [m.wall(CASTLE, 198, [0.9, -14.7]), 472.2],
];
const yard = [[204, [-22, -10]], [292, [-23, -1]], [18, [-15, 10.5]], [287, [-18, 9]]].map(([azimuth, near]) => m.wall(YARD_WALL, azimuth, near));
const yardTop = yard[0].top;
const tower = (p) => p[0] < -9 && p[1] < -4.9;
m.reshape([CASTLE], (p) => (p[2] > 472.1 && p[2] < 473 && !tower(p) ? p[2] - MERLON : p[2]));
m.reshape([YARD_WALL], (p) => (Math.abs(p[2] - yardTop) < 0.05 ? p[2] - 0.9 : p[2]));

const inYard = (f) => f.middle[0] > -5 && f.middle[0] < 13.5 && f.middle[1] > -10 && f.middle[1] < 13;
m.shapes([''], (f) => {
  if (f.up && f.normal[2] < 0.97) return { kind: 'slabs', colour: ROOF };
  if (f.up && Math.abs(f.high - 473.1) < 0.1) return { kind: 'slabs', colour: ROOF };
  return { kind: 'stone', colour: f.wall && inYard(f) && f.high < 468 ? LIGHT : STONE };
});
for (const [wall, top] of crowns) {
  m.merlons(wall, { height: MERLON, colour: STONE, width: 1.15, gap: 0.85, crest: () => top - MERLON });
}
for (const wall of yard) m.merlons(wall, { height: 0.9, colour: STONE, swallow: false, crest: () => yardTop - 0.9 });

// brackets under what hangs over: on the wall below it
for (const [azimuth, near, h, options] of [
  [288, [-9, 4], 469.85, { from: 1, to: 24 }],
  [19, [4.6, 13.4], 469.75, {}],
  [199, [-0.6, -13.5], 469.35, { from: 6.2 }],
  [289, [-15.4, -8], 474.45, {}],
  [200, [-13.6, -11.5], 474.45, {}],
]) m.corbels(m.wall(CASTLE, azimuth, near), h, { colour: STONE, ...options });

// the keep: small light windows under the roof, one lower
const window = (wall, u, h, width = 0.75, height = 0.95) => m.opening(wall, u, h, width, height, { frame: FRAME, border: 0.14 });
for (const [azimuth, near, us, low] of [[111, [24.8, 1.3], [2.2, 6, 9.8], [[7.6, 469.2]]], [20, [21, 10.6], [2, 5.8], []], [201, [16.5, -2], [7.6, 11.2], []], [290, [12.9, 6.5], [9.5], []]]) {
  const wall = m.wall(CASTLE, azimuth, near);
  for (const u of us) window(wall, u, 473.2);
  for (const [u, h] of low) window(wall, u, h, 0.7, 1.1);
}
const east = m.wall(CASTLE, 109, [14.9, -10]);
for (const u of [3, 8]) window(east, u, 468.5, 0.6, 0.9);
// the openings of the houses in the yard
const wing = m.wall(CASTLE, 109, [-0.4, 4.7]);
for (const u of [3, 6.6, 10.2, 13.2]) {
  window(wing, u, 464.6, 0.7, 1.1);
  m.opening(wing, u, 460.6, 0.8, 1.5, { frame: FRAME, border: 0.14, round: true });
}
m.write({ id: 'castello-di-sasso-corbaro', name: 'Castello di Sasso Corbaro', ground: 450.8, sheet: '1313-24', notes: ['Openly licensed photos on Wikimedia Commons, to see the colours, the windows and the merlons'] }, process.argv[2]);
