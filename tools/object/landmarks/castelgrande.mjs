/**
 * Makes viewer/public/models/landmarks/castelgrande/: a hill castle of grey stone with two towers.
 *
 *   node tools/object/landmarks/castelgrande.mjs [folder]
 *
 * From swissBUILDINGS3D: every wall, roof and tower. From looking at openly licensed photos of Wikimedia Commons (none is in the
 * files): the colours, the merlons with two points, the rows of windows, the openings under the roofs of the towers. A
 * guess: the exact number and place of the merlons and of the smaller windows, and the windows on sides without a photo.
 */
import { Landmark } from './building.mjs';

const WALL = 0xbdb7ab;
const PLASTER = 0xcdc8bd;
const TOWER = 0xb1aa9d;
const ROOF = 0x8d877d;
const DARK = 0x2a2825;

const m = new Landmark('castelgrande');
const [WEST_WING, FRONT, NORTH, TERRACE, HOUSE, BLACK, WHITE] = ['61730362', '3003CA22', 'C6C9EACC', '7F76B87B', '1A2695E0', '4FB694B8', 'FEA651F2'];
const SMALL = ['ED619D2D', '478DE4C1', 'D0A17061'];
/** The long walls down to the town, with a plain crest as in the data. */
const LONG = ['52AC7C42', '0752DA81', 'FF121ABE'];

// ---------------------------------------------------------------- walls with merlons: the shapes go up to the tops of the merlons

const MERLON = 1.15;
const gate = (p) => p[0] > 16 && p[0] < 23.6 && p[1] > -50.2 && p[1] < -42.2;
/** The walls whose crest has merlons: those round the yard and the front wall, not the low ones on the slope. */
const crowned = (p) => !gate(p) && p[2] > 270.5 && !(p[1] < -42 && p[0] < 14) ;
const outer = [
  // [azimuth, a point near it]: the outer side of each stretch of the front wall
  [115, [26, -51]], [130, [28.5, -36]], [137, [33, -32]], [127, [37.7, -27]], [129, [40, -24]], [117, [42, -21]], [109, [49, -2]], [130, [51, 1]], [117, [52, 4]], [120, [30, -22]], [159, [47, 12.6]],
];
const crests = outer.map(([azimuth, near]) => {
  const wall = m.wall(FRONT, azimuth, near);
  return { wall, crest: m.crest([FRONT], wall) };
});
const north = [
  [82, [31, 22]], [352, [18, 30]], [255, [8.5, 21]],
  // the wall between the towers
  [344, [-3, 10]],
].map(([azimuth, near]) => ({ wall: m.wall(NORTH, azimuth, near) }));
m.reshape([FRONT], (p) => (crowned(p) ? p[2] - MERLON : p[2]));
m.reshape([NORTH], (p) => (Math.abs(p[2] - 284) < 0.05 || p[2] > 287.7 ? p[2] - MERLON : p[2]));

m.shapes([FRONT, NORTH, TERRACE, ...SMALL, ...LONG], (f) => (f.up && f.high > 283.4 && f.normal[2] < 0.95 ? { kind: 'slabs', colour: ROOF } : { kind: 'stone', colour: WALL }));
for (const { wall, crest } of crests) m.merlons(wall, { height: MERLON, colour: WALL, crest: (u) => crest(u) - MERLON });
for (const { wall } of north) m.merlons(wall, { height: MERLON, colour: WALL, crest: () => wall.top - MERLON });

// ---------------------------------------------------------------- the wings

m.shapes([WEST_WING, HOUSE], (f) => (f.up ? { kind: 'slabs', colour: ROOF } : { kind: 'stone', colour: PLASTER }));
const window = (wall, u, h, width = 0.85, height = 1.15) => m.opening(wall, u, h, width, height, { colour: DARK, frame: 0xd5cfc2, border: 0.1 });

// the front of the wing over the town: three flat parts, and the high part with round tops
const low = m.wall(WEST_WING, 181, [-14, -66.7]);
for (const u of [2.4, 6.6, 9.2]) window(low, u, 283.6);
for (const u of [2.2, 6.4, 9]) window(low, u, 280.7);
const low2 = m.wall(WEST_WING, 174, [-5, -66.5]);
window(low2, 4.3, 283.6);
window(low2, 2.8, 280.7);
const middle = m.wall(WEST_WING, 162, [5, -64]);
for (const u of [2.9, 7.3, 11.7]) window(middle, u, 283.9);
for (const u of [3, 7.8]) window(middle, u, 281);
for (const u of [2.3, 5.9]) window(middle, u, 277.4, 1.5, 1.6);
const right = m.wall(WEST_WING, 133, [16.5, -56.7]);
for (const u of [4.8, 9.3]) window(right, u, 283.9);
for (const u of [4.6, 9.4]) window(right, u, 281);
for (const u of [4.2, 9.4]) window(right, u, 277.4, 1.5, 1.6);
for (const [azimuth, near, us] of [[180, [-33, -70.2], [2.6]], [177, [-28, -70.1], [2.2]], [175, [-22, -69.8], [3.6]]]) {
  const wall = m.wall(WEST_WING, azimuth, near);
  for (const u of us) for (const [h, w, t] of [[285.4, 0.95, 1.7], [282.2, 0.95, 1.7], [278.6, 1.15, 2.1]]) m.opening(wall, u, h, w, t, { round: true, colour: DARK, frame: 0xe2dccf, border: 0.12 });
  // the old openings between the merlons, now under the roof
  for (let u = 0.9; u < wall.length - 0.5; u += 1.85) m.opening(wall, u, 288.8, 0.5, 0.9, { colour: 0x6f695f });
}
const corner = m.wall(WEST_WING, 192, [-42.5, -69.3]);
for (const u of [1, 2.9]) for (const h of [283, 280]) window(corner, u, h, 0.6, 1);
// the sides to the yard
for (const [azimuth, near, us] of [[339, [1.5, -58], [2, 5.5, 9]], [317, [12, -51.5], [2, 5.5, 9]], [0, [-12, -60.4], [3, 7.5, 12]]]) {
  const wall = m.wall(WEST_WING, azimuth, near);
  for (const u of us) for (const h of [283.6, 280.6]) window(wall, u, h);
}
// the long wing: high windows at its end to the towers
const long = m.wall(WEST_WING, 107, [-24, -31]);
for (const u of [3, 6, 9]) m.opening(long, long.length - u, 278.6, 1.1, 5.2, { colour: 0x39434c, frame: 0xd8d3c8, border: 0.1 });

// the house beside the white tower
const left = m.wall(HOUSE, 174, [19.8, 3.5]);
for (const [u, h, w, t] of [[1.8, 284, 0.85, 1.2], [4.7, 284, 0.85, 1.2], [1.8, 281.7, 0.85, 1.2], [4.7, 281.7, 0.85, 1.2], [2.6, 279.4, 0.5, 0.9], [4.8, 279.4, 0.5, 0.9]]) window(left, u, h, w, t);
const front = m.wall(HOUSE, 159, [28, 5.7]);
for (const h of [284, 281.7]) for (const u of [3.7, 6.5, 8.2, 9.8]) window(front, u, h, 0.75, 1.2);
window(front, 3.7, 279.2, 0.7, 1.1);
window(front, 8.4, 278.8, 0.95, 1.6);
m.opening(front, 8.6, 276.2, 1.2, 2.3, { colour: DARK });
const side = m.wall(HOUSE, 82, [32.6, 10.5]);
for (const u of [1.7, 4.2]) for (const h of [284, 281.7]) window(side, u, h, 0.75, 1.2);

// ---------------------------------------------------------------- the towers

m.shapes([BLACK, WHITE], (f) => (f.up ? { kind: 'slabs', colour: ROOF } : { kind: 'stone', colour: TOWER }));
for (const [id, top, azimuths, count, windows] of [
  [BLACK, 303.6, [83, 173, 263, 353], 3, [298, 294.4, 288.6, 282.4]],
  [WHITE, 307, [91, 184, 273, 3], 2, [302.8, 299.6, 293.4, 290.2]],
])
  for (const azimuth of azimuths) {
    const wall = m.wall(id, azimuth);
    const step = wall.length / count;
    // the openings between the merlons under the roof
    for (let i = 0; i < count; i++) m.opening(wall, (i + 0.5) * step, top - 1.45, 0.95, 1.25, { colour: 0x1d1b19 });
    for (const [i, h] of windows.entries()) window(wall, wall.length / 2 + (i % 2 ? 0.25 : -0.1), h, 0.5, 0.75);
  }

m.write({ id: 'castelgrande', name: 'Castelgrande', ground: 230, sheet: '1313-24', notes: ['Openly licensed photos on Wikimedia Commons, to see the colours, the windows and the merlons'] }, process.argv[2]);
