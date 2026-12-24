/**
 * Makes viewer/public/models/landmarks/tell-monument-tower/: the painted tower behind the Tell monument.
 *
 *   node tools/object/landmarks/tell-monument-tower.mjs [folder]
 *
 * From swissBUILDINGS3D: the outline of the shaft and the heights of the cornice, the eaves, the dome, the lantern and the spire.
 * From looking at openly licensed photos of Wikimedia Commons (none is in the files): the granite base, the painted blocks
 * and the painted arch on the front, the two storeys over the cornice (one round body in the data), the windows and the
 * colours. A guess: the height of the base (3.8 m), the exact blocks and windows, and the back. The top of the
 * spire, which the data cut off, is that of swissSURFACE3D.
 */
import { Landmark } from './building.mjs';

const GRANITE = [0xa9a9a4, 0xb3b2ac, 0x9f9f9b];
const PAINTED = [0xb27767, 0xbb9a66, 0x868687];
const SAND = [0xcbb385, 0xc3ab7e, 0xd0b98c];
const PLASTER = 0xcdb48c;
const CORNICE = 0x6f6a62;
const RED = 0x924c44;
const SLATE = 0x3f454d;
const LEAD = 0x4b5258;

const m = new Landmark('tell-monument-tower');
const FOOT = 455.8;
const GROUND = 458.4;
const BASE = 462.2;
const TOP = 472.2;
const SHAFT = [[-4, -0.7], [0.8, -4], [4, 0.7], [-0.8, 4]];
/** The outline of the shaft, `by` metres wider on each side. */
const wider = (by) => SHAFT.map((p) => p.map((v) => v * (1 + by / 2.88)));
/** A regular outline with `n` corners; one side looks to the front. */
const round = (radius, n) => Array.from({ length: n }, (_, i) => {
  const a = ((304.3 + 180 / n - (360 / n) * i) * Math.PI) / 180;
  return [radius * Math.sin(a), radius * Math.cos(a)];
});
/** The same colours in every run, without a pattern that one sees. */
const pick = (list, a, b) => list[(a * 7 + b * 3 + ((a * b) % 5)) % list.length];

// the base: courses of granite, and its cover
const [side] = m.walls(wider(0.42), FOOT, BASE);
for (const wall of m.walls(wider(0.42), FOOT, BASE)) m.courses(wall, FOOT, BASE - 0.35, 0.62, 1.6, (u, h, r, i) => pick(GRANITE, r, i));
m.loft('plain', wider(0.55), BASE - 0.35, wider(0.55), BASE - 0.1, GRANITE[1], { top: true, bottom: true });
m.loft('plain', wider(0.55), BASE - 0.1, wider(0), BASE + 0.05, GRANITE[1]);
m.opening(side, 1.7, GROUND + 0.1, 1, 2.2, { colour: 0x5a3b28, frame: GRANITE[2], border: 0.15 });

// the shaft: painted blocks on the front, and at the corners of the other sides
const walls = m.walls(SHAFT, BASE, TOP);
const ARCH = { half: 1.62, spring: BASE + 6.8 };
/** Whether a point on the front is in the arch, `by` metres wider. */
const inArch = (u, h, by = 0) => {
  const x = Math.abs(u - walls[3].length / 2);
  return h < ARCH.spring ? x < ARCH.half + by : Math.hypot(x, h - ARCH.spring) < ARCH.half + by;
};
walls.forEach((wall, k) => {
  if (k === 3) m.courses(wall, BASE, TOP - 0.55, 0.42, 0.72, (u, h, r, i) => (inArch(u, h, -0.35) ? undefined : pick(PAINTED, r, i + (u > 2.9 ? 1 : 0))));
  else m.courses(wall, BASE, TOP - 0.55, 0.6, 0.95, (u, h, r, i) => (u < 0.6 || u > wall.length - 0.6 ? pick(PAINTED, r, i) : pick(SAND, r, i)));
});
// the painted arch: a ring of stones, the sky, the mountains with snow, the wood, the meadow
{
  const wall = walls[3];
  const mid = wall.length / 2;
  const { half, spring } = ARCH;
  const low = BASE + 1.6;
  const at = (radius, a, out) => wall.at(mid + radius * Math.cos(a), spring + radius * Math.sin(a), out);
  const steps = 13;
  for (let i = 0; i < steps; i++) {
    const [a, b] = [i, i + 1].map((k) => (k / steps) * Math.PI);
    m.piece('plain', [at(half, a, 0.04), at(half + 0.45, a, 0.04), at(half + 0.45, b, 0.04), at(half, b, 0.04)], PAINTED[i % 3]);
  }
  for (const s of [-1, 1]) for (let r = 0; r < 12; r++) {
    const [from, to] = [r, r + 1].map((k) => low + ((spring - low) * k) / 12);
    const u = mid + s * (half + 0.2);
    m.piece('plain', [wall.at(u - 0.2, from, 0.04), wall.at(u + 0.2, from, 0.04), wall.at(u + 0.2, to, 0.04), wall.at(u - 0.2, to, 0.04)], PAINTED[(r + (s > 0 ? 1 : 0)) % 3]);
  }
  m.piece('plain', [[mid - half, low], [mid + half, low], ...Array.from({ length: 13 }, (_, i) => [mid + half * Math.cos((i / 12) * Math.PI), spring + half * Math.sin((i / 12) * Math.PI)])].map(([u, h]) => wall.at(u, h, 0.05)), 0x9fa6ad);
  // (each a band from side to side: heights over `low` at the same places)
  const band = (heights, colour, out) => heights.slice(1).forEach((b, i) => {
    const [u, v] = [i, i + 1].map((k) => mid - half + (2 * half * k) / (heights.length - 1));
    m.piece('plain', [wall.at(u, low, out), wall.at(v, low, out), wall.at(v, low + b, out), wall.at(u, low + heights[i], out)], colour);
  });
  band([5, 5.5, 5.2, 5.4, 5.9, 5.6, 5.8, 5.1, 4.7], 0xd9dcdc, 0.06);
  band([4.8, 5, 4.6, 4.9, 5.1, 5.2, 4.8, 4.6, 4.4], 0x62655f, 0.07);
  band([4, 3.4, 3, 2.9, 3.2, 3.6, 3.7, 3.5, 3.3], 0x77705c, 0.08);
  band([1.2, 1.4, 1.5, 1.4, 1.3, 1.5, 1.7, 1.6, 1.5], 0x8a7452, 0.09);
  // the dark panel with the words, behind the statue
  m.box(wall, mid - 2, BASE + 0.1, 4, 1.7, [0, 0.12], 0x2f3431);
}
// small windows on the side of the door, and a light one opposite
m.opening(walls[0], 2.8, BASE + 2.9, 0.35, 1.3, { frame: PLASTER });
m.opening(walls[0], 3.4, BASE + 2.9, 0.35, 1.3, { frame: PLASTER });
m.opening(walls[0], 3.1, BASE + 7.6, 0.6, 0.95, { frame: PLASTER });
m.opening(walls[2], 2.9, BASE + 6, 0.6, 1.2, { frame: PLASTER });

const cornice = (low, h, by) => {
  m.loft('plain', low(by * 0.3), h - 0.5, low(by), h - 0.2, CORNICE);
  m.loft('plain', low(by), h - 0.2, low(by), h, CORNICE, { top: true });
};
cornice(wider, TOP, 0.42);

// the first storey over it: square; the second: with eight sides
const second = 476;
const eaves = 479.5;
const square = (by) => wider(-0.45 + by);
m.loft('plain', square(0), TOP, square(0), second - 0.4, PLASTER);
for (const wall of m.walls(square(0), TOP, second)) {
  m.opening(wall, wall.length / 2, TOP + 1.1, 1.3, 1.8, { colour: RED, frame: CORNICE });
  m.box(wall, wall.length / 2 - 0.05, TOP + 1.1, 0.1, 1.8, [0.05, 0.12], PLASTER);
}
cornice(square, second, 0.35);
m.loft('plain', round(2.55, 8), second, round(2.55, 8), eaves, PLASTER);
for (const wall of m.walls(round(2.55, 8), second, eaves)) {
  m.opening(wall, wall.length / 2, second + 0.8, 1.15, 1.75, { colour: RED, frame: CORNICE, border: 0.12 });
  m.box(wall, wall.length / 2 - 0.04, second + 0.8, 0.08, 1.75, [0.05, 0.12], PLASTER);
}
m.loft('plain', round(2.6, 8), eaves - 0.35, round(3.15, 8), eaves, CORNICE);
// the dome, the lantern, the spire
const DOME = [[3.2, eaves], [3.1, 480.1], [2.75, 480.7], [2.2, 481.2], [1.5, 481.6], [1.05, 481.8]];
DOME.slice(1).forEach(([r, h], i) => m.loft('plain', round(DOME[i][0], 16), DOME[i][1], round(r, 16), h, SLATE));
m.loft('plain', round(1, 8), 481.7, round(1, 8), 483, LEAD);
for (const wall of m.walls(round(1, 8), 481.8, 483)) m.opening(wall, wall.length / 2, 481.95, 0.42, 0.9, { round: true });
m.loft('plain', round(1, 8), 482.95, round(1.35, 8), 483.1, LEAD);
m.loft('plain', round(1.35, 8), 483.1, round(0.6, 8), 483.8, SLATE);
m.loft('plain', round(0.6, 8), 483.8, round(0.2, 8), 486.4, SLATE);
m.loft('plain', round(0.2, 8), 486.4, [[0, 0]], 489.4, SLATE);

m.write({ id: 'tell-monument-tower', name: 'Tower of the Tell monument', ground: GROUND, sheet: '1192-11', year: 2025, notes: ['swissSURFACE3D of swisstopo, for the top of the spire', 'Openly licensed photos on Wikimedia Commons, to see the colours, the painting and the windows'] }, process.argv[2]);
