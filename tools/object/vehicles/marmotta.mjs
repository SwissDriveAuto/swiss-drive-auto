/**
 * Makes viewer/public/models/vehicles/marmotta/model.glb: the Marmotta, an invented small hatchback with a square 1980s look, black bumpers, four round
 * lamps and wide wheel arches. Not a copy of a real car, no brand, no logo.
 *
 *   node tools/object/vehicles/marmotta.mjs
 *
 * Metres, y up, the front looks to +z, the left side of the driver is +x. The shapes are functions of a few curves:
 * change a number and run it again, then look with `npm run object -- show viewer/public/models/vehicles/marmotta`.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, LatheGeometry, Matrix4, SphereGeometry, TorusGeometry, Vector2, Vector3 } from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MakeNode, writeGlb } from '../write-glb.ts';
import { at, skin } from '../../../viewer/src/bike-parts.ts';
import { curve } from '../../../viewer/src/car.ts';

const materials = {
  paint: { colour: 0xe0a01e },
  glass: { colour: 0x10171d, rough: 0.1 },
  headlight: { colour: 0xfff6d8 },
  taillight: { colour: 0x7a1010 },
  black: { colour: 0x1b1c1f },
  tyre: { colour: 0x131313 },
  rim: { colour: 0xc9ccd1, rough: 0.25 },
  amber: { colour: 0xe07a10 },
  white: { colour: 0xe9e7df, rough: 0.5 },
};

const v3 = (x, y, z) => new Vector3(x, y, z);
const AXLE = 1.25;
const RADIUS = 0.32;
const TRACK = 0.755;
const FRONT = 1.98;
const REAR = -1.96;
/** The wheel arches: their radius, and how far they stand out. */
const ARCH = 0.392;
const FLARE = 0.04;

const body = new MakeNode('body', v3(0, 0, 0));
/** Smooth surfaces, with hard edges where they turn by more than `angle` degrees. */
const creased = (g, angle = 28) => mergeVertices(toCreasedNormals(g, (angle * Math.PI) / 180), 1e-5);
/** The same on both sides. `draw(s)`: s is 1 for the left, -1 for the right. */
const both = (draw) => [1, -1].forEach(draw);

// ---------------------------------------------------------------- the lower body

const half = curve([[REAR, 0.72], [REAR + 0.05, 0.775], [REAR + 0.16, 0.812], [-AXLE, 0.84], [-0.4, 0.835], [0.5, 0.832], [AXLE, 0.825], [FRONT - 0.18, 0.79], [FRONT - 0.05, 0.755], [FRONT, 0.71]]);
/** The line under the windows, and along the bonnet to the nose. */
const belt = curve([[REAR, 0.87], [REAR + 0.04, 0.905], [-1.5, 0.925], [0, 0.905], [0.9, 0.885], [1.5, 0.82], [FRONT - 0.07, 0.755], [FRONT, 0.72]]);
const SILL = 0.21;
const under = curve([[REAR, 0.32], [REAR + 0.25, 0.25], [-1.6, SILL], [1.6, SILL], [FRONT - 0.2, 0.24], [FRONT, 0.28]]);

const smooth = (t) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
/** The lower edge of the side at z: the sill, or the arch over a wheel. */
function edge(z) {
  const d = Math.abs(Math.abs(z) - AXLE);
  return d < ARCH ? Math.max(under(z), RADIUS + Math.sqrt(ARCH * ARCH - d * d)) : under(z);
}
/** How far the side stands out over the wheels at (z, y). */
const flare = (z, y) => FLARE * (1 - smooth((Math.hypot(Math.abs(z) - AXLE, Math.max(0, y - RADIUS)) - ARCH - 0.02) / 0.1));

/** The section of the body at z, for the left side: from the floor in the middle, up the side, to the middle of the bonnet. */
function section(z) {
  const [w, top, low] = [half(z), belt(z), edge(z)];
  const crown = 0.03 + 0.012 * smooth((z - 0.9) / 0.3);
  const side = [[0.11, 0], [0.03, 0.015], [0.006, 0.05], [0, 0.12], [0, 0.4], [0.004, 0.62], [0.01, 0.8]].map(([inset, t]) => {
    const y = low + (top - 0.045 - low) * t;
    return [w - inset + (t < 0.75 ? flare(z, y) * (inset > 0.1 ? 0 : 1) : 0), y];
  });
  return [[0, low], ...side, [w - 0.016, top - 0.045], [w - 0.03, top - 0.02], [w - 0.055, top - 0.005], [w - 0.09, top], [w * 0.62, top + crown * 0.6], [w * 0.3, top + crown * 0.92], [0, top + crown]];
}
const stations = [...new Set([
  ...Array.from({ length: 27 }, (_, i) => REAR + ((FRONT - REAR) * i) / 26),
  ...[REAR + 0.02, REAR + 0.05, REAR + 0.1, FRONT - 0.02, FRONT - 0.05, FRONT - 0.1],
  // close together over the wheels, and twice at the ends of an arch, where the edge drops
  ...[-1, 1].flatMap((s) => [...Array.from({ length: 21 }, (_, i) => s * AXLE + Math.sin(((i / 20) * 2 - 1) * (Math.PI / 2)) * ARCH), s * AXLE - ARCH - 0.003, s * AXLE + ARCH + 0.003, s * AXLE - ARCH - 0.05, s * AXLE + ARCH + 0.05]),
].map((z) => +z.toFixed(4)))].filter((z) => z <= FRONT && z >= REAR).sort((a, b) => a - b);
const ring = (z) => {
  const left = section(z);
  return [...left.map(([x, y]) => v3(x, y, z)), ...left.slice(1, -1).reverse().map(([x, y]) => v3(-x, y, z))];
};
body.add('paint', creased(skin(stations.map(ring)), 32));

/** Where the side is at (z, y): x of its skin. */
function sideAt(z, y) {
  const s = section(z).slice(1);
  for (let i = 1; i < s.length; i++) if (s[i][1] >= y) return s[i - 1][0] + (s[i][0] - s[i - 1][0]) * ((y - s[i - 1][1]) / (s[i][1] - s[i - 1][1] || 1));
  return s.at(-1)[0];
}
/** A sheet of n × m corners, looking to the side where `out` points (x > 0 or by hand with `flip`). */
function sheet(n, m, point, flip = false) {
  const pos = [];
  const idx = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) pos.push(...point(i / n, j / m).toArray());
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const a = i * (m + 1) + j;
      const quad = [a, a + m + 1, a + 1, a + 1, a + m + 1, a + m + 2];
      idx.push(...(flip ? quad.toReversed() : quad));
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** A strip that lies on the side from (z0, y0) to (z1, y1): `wide` high or, when it stands, long. */
const onSide = (material, s, z0, y0, z1, y1, out = 0.003, n = 12, m = 3) =>
  body.add(material, sheet(n, m, (u, t) => {
    const [z, y] = [z0 + (z1 - z0) * u, y0 + (y1 - y0) * t];
    return v3(s * (sideAt(z, y) + out), y, z);
  }, s > 0));

both((s) => {
  // the door: its gaps, the handle; the filler cap; a black strip and a light line along the side
  for (const z of [0.72, -0.44]) onSide('black', s, z - 0.004, SILL + 0.06, z + 0.004, 0.875, 0.002, 1, 12);
  onSide('black', s, -0.44, SILL + 0.055, 0.72, SILL + 0.064, 0.002);
  body.add('black', new BoxGeometry(0.02, 0.035, 0.17), at(s * (sideAt(-0.28, 0.78) + 0.004), 0.785, -0.29));
  onSide('black', s, -AXLE + ARCH + 0.045, 0.45, AXLE - ARCH - 0.045, 0.53, 0.012, 14, 2);
  onSide('white', s, -AXLE + ARCH + 0.045, 0.532, AXLE - ARCH - 0.045, 0.546, 0.0125, 14, 1);
  // the lower edge of the sill
  body.add('black', new BoxGeometry(0.06, 0.085, 2 * (AXLE - ARCH) - 0.03), at(s * 0.805, SILL + 0.025, 0));
  // the black lips of the wheel arches
  for (const z of [-AXLE, AXLE]) {
    const lip = (r, x) => Array.from({ length: 17 }, (_, i) => { const a = -0.17 + (i / 16) * (Math.PI + 0.34); return v3(s * x, RADIUS + Math.sin(a) * r, z + Math.cos(a) * r); });
    const rows = [lip(ARCH - 0.012, 0.79), lip(ARCH - 0.012, 0.888), lip(ARCH + 0.012, 0.892), lip(ARCH + 0.038, 0.876), lip(ARCH + 0.04, 0.83)];
    body.add('black', creased(sheet(4, 16, (u, t) => rows[Math.round(u * 4)][Math.round(t * 16)], s > 0), 40));
    // the dark inside
    const inside = (x) => Array.from({ length: 20 }, (_, i) => { const a = -0.3 + (i / 19) * (Math.PI + 0.6); return v3(x, RADIUS + Math.sin(a) * (ARCH - 0.006), z + Math.cos(a) * (ARCH - 0.006)); });
    body.add('black', creased(skin([inside(s * 0.6 - 0.18), inside(s * 0.6 + 0.18)]), 40));
  }
});
body.add('black', new BoxGeometry(1.2, 0.2, 3.3), at(0, 0.3, 0));

// ---------------------------------------------------------------- the cabin: a painted shell, with the windows on it

const ROOF = 1.345;
/** The outline of the cabin at height t (0 under the windows, 1 at the roof), going round from the middle of the windscreen over the left side. */
const front = (t) => 0.93 + (0.2 - 0.93) * Math.sign(t) * Math.abs(t) ** 0.97;
const back = (t) => -1.83 + (-1.5 + 1.83) * Math.sign(t) * Math.abs(t) ** 1.15;
const wide = (t) => 0.765 + (0.585 - 0.765) * Math.sign(t) * Math.abs(t) ** 1.12;
const heightAt = (t) => 0.885 + (ROOF - 0.885) * t;
/** A point of the outline: `part` front, side or back, and k from 0 to 1 along it (the middle of the front to the middle of the back). */
function outline(part, k, t, grow = 0) {
  const [f, b, w] = [front(t), back(t), wide(t)];
  const r = 0.075;
  const bow = 0.085;
  if (part === 'front') return v3(k * (w - r) , heightAt(t), f + grow + bow * (1 - (k * (w - r) / w) ** 2) - bow * (1 - ((w - r) / w) ** 2));
  if (part === 'back') return v3((1 - k) * (w - r), heightAt(t), b - grow - 0.05 * (1 - ((1 - k) * (w - r) / w) ** 2) + 0.05 * (1 - ((w - r) / w) ** 2));
  const bulge = 0.014 * Math.sin(Math.PI * k);
  return v3(w + bulge + grow, heightAt(t), f - r + (b - f + 2 * r) * k);
}
function cabinRing(t, grow = 0) {
  const left = [];
  for (let i = 0; i <= 6; i++) left.push(outline('front', i / 6, t, grow));
  const corner = (cx, cz, from) => { for (let i = 1; i < 4; i++) { const a = from + ((i / 4) * Math.PI) / 2; left.push(v3(cx + Math.sin(a) * (0.075 + grow), heightAt(t), cz + Math.cos(a) * (0.075 + grow))); } };
  corner(wide(t) - 0.075, front(t) - 0.075, 0);
  for (let i = 0; i <= 10; i++) left.push(outline('side', i / 10, t, grow));
  corner(wide(t) - 0.075, back(t) + 0.075, Math.PI / 2);
  for (let i = 0; i <= 6; i++) left.push(outline('back', i / 6, t, grow));
  return [...left, ...left.slice(1, -1).reverse().map((p) => v3(-p.x, p.y, p.z))];
}
const cabin = [-0.12, 0, 0.25, 0.5, 0.75, 0.94].map((t) => cabinRing(t));
// the roof: over the windows it turns in, then rises a little to its middle
const rim = cabinRing(1);
const middle = v3(0, 0, (front(1) + back(1)) / 2);
const roof = [[1.004, ROOF - 0.004], [0.985, ROOF + 0.014], [0.95, ROOF + 0.026], [0.8, ROOF + 0.04], [0.5, ROOF + 0.05], [0.02, ROOF + 0.055]].map(([k, y]) => rim.map((p) => v3(p.x * k, y, middle.z + (p.z - middle.z) * k)));
body.add('paint', creased(skin([...cabin, ...roof]), 38));

/** A window with round corners on a part of the cabin, from k0 to k1 and t0 to t1; its black seal lies under it. */
function pane(part, k0, k1, t0, t1, s, radius = 0.16, slope = [0, 0]) {
  for (const [material, more, out] of [['black', 1, 0.004], ['glass', 0, 0.008]]) {
    const [ek, et] = [0.011 * more / (part === 'side' ? 1.6 : 0.7), 0.035 * more];
    const n = 14;
    const g = sheet(n, 6, (u, v) => {
      // more corners near the ends, where the edge is round
      const c = 0.5 - 0.5 * Math.cos(Math.PI * u);
      const near = Math.min(c, 1 - c) / 0.1;
      const cut = near < 1 ? radius * (1 - Math.sqrt(1 - (1 - near) ** 2)) : 0;
      const k = k0 - ek + (k1 - k0 + 2 * ek) * c;
      const [low, high] = [t0 - et + slope[0] * c, t1 + et + slope[1] * c];
      const p = outline(part, Math.abs(k), low + (high - low) * (cut + (1 - 2 * cut) * v), out);
      return v3(p.x * (k < 0 ? -1 : 1) * s, p.y, p.z);
    }, s < 0);
    body.add(material, g);
  }
}
pane('front', -0.98, 0.98, 0.07, 0.9, 1, 0.08);
both((s) => {
  pane('side', 0.035, 0.475, 0.09, 0.88, s, 0.13);
  pane('side', 0.515, 0.86, 0.09, 0.88, s, 0.13);
});
// (the back is counted from the side to the middle, so both halves are one sheet from -1 to 1)
{
  for (const [material, more, out] of [['black', 1, 0.004], ['glass', 0, 0.008]]) {
    body.add(material, sheet(16, 6, (u, v) => {
      const c = 0.5 - 0.5 * Math.cos(Math.PI * u);
      const near = Math.min(c, 1 - c) / 0.08;
      const cut = near < 1 ? 0.1 * (1 - Math.sqrt(1 - (1 - near) ** 2)) : 0;
      const x = (c * 2 - 1) * (0.93 + 0.03 * more);
      const t = 0.17 - 0.035 * more + (0.72 + 0.07 * more) * (cut + (1 - 2 * cut) * v);
      const p = outline('back', 1 - Math.abs(x), t, out);
      return v3(p.x * Math.sign(x || 1), p.y, p.z);
    }, true));
  }
}
// a small wing over the back window
{
  const wing = (x) => {
    const lift = -0.01 * (x / 0.55) ** 2;
    return [[-1.4, 1.36], [-1.5, 1.375], [-1.62, 1.368], [-1.635, 1.355], [-1.62, 1.345], [-1.42, 1.325]].map(([z, y]) => v3(x, y + lift, z));
  };
  body.add('black', creased(skin([-0.55, -0.52, -0.3, 0, 0.3, 0.52, 0.55].map((x, i) => wing(x).map((p) => (i % 6 ? p : p.setZ(-1.47 + (p.z + 1.47) * 0.7))))), 40));
}
// wipers, mirrors, aerial
for (const x of [-0.02, 0.5]) body.add('black', new BoxGeometry(0.52, 0.012, 0.014), at(x - 0.12, 0.935, 0.945 - Math.abs(x - 0.12) * 0.06, -0.6, 0.06, 0.05));
both((s) => {
  const shell = (x, k) => Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return v3(s * x, 0.975 + Math.sin(a) * 0.058 * k, 0.66 + Math.cos(a) * 0.045 * k); });
  body.add('black', creased(skin([shell(0.8, 0.7), shell(0.82, 1), shell(0.955, 1), shell(0.975, 0.7)]), 50));
  body.add('black', new BoxGeometry(0.1, 0.035, 0.05), at(s * 0.775, 0.93, 0.66));
  body.add('glass', new BoxGeometry(0.13, 0.085, 0.004), at(s * 0.888, 0.975, 0.614));
});
body.add('black', new CylinderGeometry(0.0025, 0.004, 0.42, 5), at(-0.42, 1.55 - 0.19, -0.02, -0.75));

// ---------------------------------------------------------------- the bonnet

const top = (x, z) => { const s = section(z).slice(-4); const a = Math.abs(x); for (let i = 1; i < 4; i++) if (a >= s[i][0]) return s[i][1] + (s[i - 1][1] - s[i][1]) * ((a - s[i][0]) / (s[i - 1][0] - s[i][0])); return s[3][1]; };
const onTop = (material, x0, z0, x1, z1, out, n = 8, m = 8) => body.add(material, sheet(n, m, (u, t) => { const [x, z] = [x0 + (x1 - x0) * u, z0 + (z1 - z0) * t]; return v3(x, top(x, z) + out, z); }, true));
// its gaps, and two vents
onTop('black', -0.7, 1.0, 0.7, 1.008, 0.0025, 14, 1);
both((s) => {
  onTop('black', s * 0.7 - 0.004, 1.0, s * 0.7 + 0.004, 1.9, 0.0025, 1, 12);
  for (let i = 0; i < 4; i++) onTop('black', s * 0.3 - 0.11, 1.16 + i * 0.045, s * 0.3 + 0.11, 1.184 + i * 0.045, 0.004, 4, 1);
});

// ---------------------------------------------------------------- the front and the back

/** A bumper: a bar with round corners round one end. `s`: 1 in front, -1 behind. */
function bumper(s, end) {
  const inner = AXLE + ARCH + 0.045;
  const loop = (w, z, y) => {
    const r = 0.14;
    const pts = [v3(w, y, s * inner)];
    for (let i = 0; i <= 6; i++) { const a = ((i / 6) * Math.PI) / 2; pts.push(v3(w - r + Math.cos(a) * r, y, s * (z - r + Math.sin(a) * r))); }
    const mid = [0.45, 0.2].map((k) => v3(w * k, y, s * (z + 0.022 * (1 - k * k))));
    const left = [...pts, ...mid];
    return [...left, v3(0, y, s * (z + 0.022)), ...left.toReversed().map((p) => v3(-p.x, p.y, p.z))];
  };
  body.add('black', creased(skin([[0.81, end - 0.05, 0.21], [0.845, end - 0.012, 0.235], [0.865, end + 0.012, 0.3], [0.87, end + 0.022, 0.4], [0.87, end + 0.022, 0.47], [0.855, end + 0.006, 0.495], [0.78, end - 0.08, 0.5]].map(([w, z, y]) => loop(w, z, y))), 35));
  body.add('white', skin([[0.8745, end + 0.0265, 0.43], [0.8745, end + 0.0265, 0.443]].map(([w, z, y]) => loop(w, z, y))));
}
bumper(1, FRONT);
bumper(-1, -REAR);

// the grille with its bars, and four round lamps in it
{
  const z = FRONT;
  const plate = (w, y0, y1, r, d) => Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; const [c, s] = [Math.cos(a), Math.sin(a)]; return v3(Math.sign(c) * (w - r) + c * r, (y0 + y1) / 2 + Math.sign(s) * ((y1 - y0) / 2 - r) + s * r, d); });
  body.add('black', creased(skin([plate(0.7, 0.485, 0.7, 0.03, z - 0.05), plate(0.7, 0.485, 0.7, 0.03, z + 0.006), plate(0.69, 0.495, 0.69, 0.025, z + 0.014)]), 30));
  body.add('paint', new BoxGeometry(1.33, 0.008, 0.008), at(0, 0.678, z + 0.014)).add('paint', new BoxGeometry(1.33, 0.008, 0.008), at(0, 0.508, z + 0.014));
  for (let i = 0; i < 5; i++) body.add('tyre', new BoxGeometry(0.56, 0.007, 0.014), at(0, 0.535 + i * 0.029, z + 0.016));
  both((s) => {
    for (const [x, r] of [[0.56, 0.08], [0.375, 0.063]]) {
      body.add('rim', new TorusGeometry(r, 0.0085, 6, 28), at(s * x, 0.593, z + 0.016));
      body.add('headlight', new SphereGeometry(1, 20, 6, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), at(s * x, 0.593, z + 0.012, 0, 0, 0, r - 0.004, r - 0.004, 0.022));
    }
    // turn signals in the bumper, and a pair of long lamps under it
    body.add('amber', new BoxGeometry(0.15, 0.045, 0.02), at(s * 0.6, 0.365, z + 0.021, 0, s * 0.045));
    onSide('amber', s, 1.72, 0.6, 1.8, 0.635, 0.004, 2, 1);
  });
  body.add('tyre', new BoxGeometry(0.7, 0.06, 0.02), at(0, 0.3, z + 0.018));
}
// the back: a flat panel with the lamps, a blank plate, a lip and the exhaust
{
  const z = REAR;
  body.add('black', new BoxGeometry(1.32, 0.17, 0.02), at(0, 0.68, z - 0.002));
  both((s) => {
    body.add('taillight', new BoxGeometry(0.21, 0.145, 0.03), at(s * 0.555, 0.68, z - 0.006));
    body.add('amber', new BoxGeometry(0.055, 0.145, 0.028), at(s * 0.417, 0.68, z - 0.005));
    body.add('white', new BoxGeometry(0.04, 0.145, 0.028), at(s * 0.366, 0.68, z - 0.005));
    for (const y of [0.644, 0.68, 0.716]) body.add('black', new BoxGeometry(0.32, 0.005, 0.004), at(s * 0.5, y, z - 0.0215));
  });
  body.add('tyre', new BoxGeometry(0.46, 0.12, 0.006), at(0, 0.68, z - 0.013));
  body.add('black', new BoxGeometry(0.16, 0.022, 0.03), at(0, 0.785, z - 0.004));
  for (const x of [0.4, 0.475]) body.add('rim', new CylinderGeometry(0.029, 0.029, 0.16, 14, 1, true).rotateX(Math.PI / 2), at(x, 0.235, z - 0.0)).add('tyre', new CylinderGeometry(0.0285, 0.0285, 0.15, 14).rotateX(Math.PI / 2), at(x, 0.235, z + 0.002));
}

// ---------------------------------------------------------------- the wheels

/** A round shape about the axle from (radius, x) pairs; x points outwards. */
const turned = (pairs, segments) => creased(new LatheGeometry(pairs.map(([r, x]) => new Vector2(r, x)), segments).rotateZ(-Math.PI / 2), 35);
function wheel(name, s, z) {
  const node = new MakeNode(name, v3(s * TRACK, RADIUS, z));
  const put = (material, g, m = new Matrix4()) => node.add(material, g, m.clone().premultiply(new Matrix4().makeRotationY(s > 0 ? 0 : Math.PI)).premultiply(at(s * TRACK, RADIUS, z)));
  const R = RADIUS;
  put('tyre', turned([[0.215, -0.095], [0.25, -0.1], [R - 0.03, -0.1], [R - 0.008, -0.086], [R, -0.06], [R, 0.06], [R - 0.008, 0.086], [R - 0.03, 0.1], [0.25, 0.1], [0.215, 0.092]], 36));
  // the rim: a bright lip, a dark drum behind, eight broad spokes and a cap
  put('rim', turned([[0.19, 0.03], [0.2, 0.07], [0.205, 0.094], [0.222, 0.099], [0.226, 0.09]], 36));
  put('black', turned([[0.001, 0.02], [0.2, 0.02], [0.206, 0.05]], 28));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const row = (r, w, x, d) => [[-w, x - d], [-w * 0.7, x], [w * 0.7, x], [w, x - d]].map(([t, h]) => v3(h, Math.cos(a) * r - Math.sin(a) * t, Math.sin(a) * r + Math.cos(a) * t));
    put('rim', creased(skin([row(0.03, 0.026, 0.074, 0.03), row(0.1, 0.027, 0.07, 0.03), row(0.17, 0.036, 0.062, 0.03), row(0.205, 0.05, 0.072, 0.03)]), 25));
  }
  put('rim', turned([[0.001, 0.09], [0.035, 0.088], [0.045, 0.08], [0.05, 0.05]], 20));
  put('black', turned([[0.001, 0.0925], [0.022, 0.0915], [0.024, 0.085]], 14));
  return node;
}

const nodes = [body, wheel('wheel-front-left', 1, AXLE), wheel('wheel-front-right', -1, AXLE), wheel('wheel-rear-left', 1, -AXLE), wheel('wheel-rear-right', -1, -AXLE), new MakeNode('seat', v3(0.36, 0.5, -0.1))];
writeFileSync(process.argv[2] ?? fileURLToPath(new URL('../../../viewer/public/models/vehicles/marmotta/model.glb', import.meta.url)), writeGlb(nodes, materials, 'marmotta.mjs'));
