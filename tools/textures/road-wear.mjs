/**
 * Makes viewer/public/textures/road-wear.jpg: what years of traffic leave on asphalt. Cracks, seams sealed with tar,
 * patches where someone dug, a trench, stains and tyre marks. The cracks and patches are drawn here; the marks and
 * the uneven tone come from a photograph of Poly Haven (CC0, CREDITS.md), which has to be downloaded first:
 *
 *   https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/aerial_asphalt_01/aerial_asphalt_01_diff_2k.jpg
 *
 *   node tools/textures/road-wear.mjs <folder with the download> [out.jpg]
 *
 * Four panels one below the other, each 8 m across the road and 16 m along it with 64 px per metre. Nothing but the
 * seam in the middle reaches the edge of a panel, so any panel can follow any other, also mirrored (road-material.ts
 * picks one for each stretch of road). Side by side, in grey: how open the cracks are | the tone (0.5: the road's own;
 * darker below, lighter above) | the tar.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { cellular, fbm, noise } from '../../viewer/src/procedural.ts';

const PX = 64;
const [ACROSS, ALONG] = [8, 16];
const [W, H] = [ACROSS * PX, ALONG * PX];
const QUALITY = 78;

let seed = 1;
/** The next of a fixed row of random numbers, `from` … `to`. */
const rnd = (from = 0, to = 1) => {
  seed = (seed * 48271) % 2147483647;
  return from + ((to - from) * seed) / 2147483647;
};
const step = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

class Panel {
  crack = new Float32Array(W * H);
  tone = new Float32Array(W * H);
  tar = new Float32Array(W * H);

  /** Every pixel within `reach` m of the piece a … b: its place, how far it is, and how far along (0 … 1). Metres, u from the middle. */
  near(a, b, reach, paint) {
    const x0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach + ACROSS / 2) * PX));
    const x1 = Math.min(W - 1, Math.ceil((Math.max(a[0], b[0]) + reach + ACROSS / 2) * PX));
    const y0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach) * PX));
    const y1 = Math.min(H - 1, Math.ceil((Math.max(a[1], b[1]) + reach) * PX));
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const length = dx * dx + dy * dy || 1;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const [px, py] = [(x + 0.5) / PX - ACROSS / 2, (y + 0.5) / PX];
        const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / length));
        const d = Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
        if (d < reach) paint(y * W + x, d, t, px, py);
      }
  }

  /** A line of `width(t)` m through `points` on one of the planes, `strength` 0 … 1. */
  line(plane, points, width, strength = 1) {
    points.slice(1).forEach((b, i) => {
      this.near(points[i], b, 0.12, (o, d, t) => {
        const w = width((i + t) / (points.length - 1), points[i][1] + t * (b[1] - points[i][1]));
        // (narrower than a pixel: paler)
        const cover = Math.max(0, Math.min(1, (w / 2 - d) * PX + 0.5)) * Math.min(1, w * PX);
        plane[o] = Math.max(plane[o], cover * strength);
      });
    });
  }

  /** A patch of new or old asphalt inside a rectangle with uneven sides: its tone, and the sealed edge. */
  patch(u0, v0, u1, v1, tone, sealed) {
    const uneven = (k) => 0.05 * (fbm(k * 0.13, 0.37, 8, 3, 77) - 0.5);
    for (let y = Math.floor((v0 - 0.2) * PX); y < (v1 + 0.2) * PX; y++)
      for (let x = Math.floor((u0 - 0.2 + ACROSS / 2) * PX); x < (u1 + 0.2 + ACROSS / 2) * PX; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const [u, v] = [(x + 0.5) / PX - ACROSS / 2, (y + 0.5) / PX];
        const inside = Math.min(u - u0 - uneven(v), u1 + uneven(v + 7) - u, v - v0 - uneven(u + 3), v1 + uneven(u + 11) - v);
        const o = y * W + x;
        const own = 0.75 + 0.5 * noise(u / 8, v / 8, 9, 5);
        this.tone[o] += (tone * own - this.tone[o] * 0.7) * step(-0.01, 0.01, inside);
        // (what was here before is gone under a patch)
        const over = step(0.02, 0.05, inside);
        this.crack[o] *= 1 - over;
        this.tar[o] *= 1 - over;
        const wide = sealed * (0.03 + 0.03 * noise(u / 8, v / 8, 40, 9));
        this.tar[o] = Math.max(this.tar[o], sealed ? step(wide, wide * 0.55, Math.abs(inside)) * (0.75 + 0.25 * noise(u / 8, v / 8, 24, 3)) : 0);
        if (!sealed) this.crack[o] = Math.max(this.crack[o], 0.8 * step(0.014, 0.004, Math.abs(inside)));
      }
  }

  /** The net of cracks of a tired road, within an ellipse. */
  net(u, v, ru, rv, size, strength) {
    for (let y = Math.floor((v - rv) * PX); y < (v + rv) * PX; y++)
      for (let x = Math.floor((u - ru + ACROSS / 2) * PX); x < (u + ru + ACROSS / 2) * PX; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const [pu, pv] = [(x + 0.5) / PX - ACROSS / 2, (y + 0.5) / PX];
        const away = Math.hypot((pu - u) / ru, (pv - v) / rv) + 0.5 * (fbm(pu / 8 + 0.5, pv / 16, 16, 3, 21) - 0.5);
        const c = cellular(pu / 16 + 0.5 + 0.004 * noise(pu / 8, pv / 8, 64, 2), pv / 16, Math.round(16 / size), 31);
        const open = step(0.09, 0.0, c.f2 - c.f1) * step(1, 0.45, away) * strength;
        const o = y * W + x;
        this.crack[o] = Math.max(this.crack[o], open);
        this.tone[o] -= 0.1 * step(1, 0.4, away);
      }
  }

  /** A soft dark stain, oil or a leak. */
  stain(u, v, ru, rv, depth) {
    this.near([u, v], [u, v], Math.max(ru, rv) * 1.4, (o, _d, _t, pu, pv) => {
      const away = Math.hypot((pu - u) / ru, (pv - v) / rv) + 0.7 * (fbm(pu / 8 + 0.5, pv / 16, 24, 3, 41) - 0.5);
      this.tone[o] -= depth * step(1, 0.15, away);
    });
  }

  /** The tone and the marks of the photograph, its corner at (x, y) px; it fades out towards the edges of the panel. */
  photo(picture, x0, y0, strength) {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const fade = step(0, 0.5, Math.min(x, W - 1 - x) / PX) * step(0, 0.7, Math.min(y, H - 1 - y) / PX);
        this.tone[y * W + x] += strength * fade * picture.at(x0 + (x * picture.px) / PX, y0 + (y * picture.px) / PX);
      }
  }
}

/** A crack from a to b that wanders off by about `wild` of its length. */
function wander(a, b, wild, depth = 7) {
  if (!depth) return [a, b];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const off = rnd(-wild, wild);
  const m = [(a[0] + b[0]) / 2 - dy * off, (a[1] + b[1]) / 2 + dx * off];
  return [...wander(a, m, wild * 0.85, depth - 1), ...wander(m, b, wild * 0.85, depth - 1).slice(1)];
}
/** Its width: none at both ends, uneven between. */
const tapered = (width) => (t) => width * Math.min(1, 6 * t, 6 * (1 - t)) * (0.55 + 0.9 * noise(t, 0.3, 24, 5));

/** The photograph as an even tone, about −1 … 1, that repeats, without its grain: the asphalt has its own (surfaces.mjs), much finer. */
function readPhoto(file) {
  const { width: n, data } = jpeg.decode(readFileSync(file), { useTArray: true, maxMemoryUsageInMB: 1024 });
  let light = new Float32Array(n * n);
  let sum = 0;
  for (let i = 0; i < n * n; i++) sum += light[i] = data[i * 4] * 0.3 + data[i * 4 + 1] * 0.6 + data[i * 4 + 2] * 0.1;
  const mean = sum / (n * n);
  const wrap = (i) => ((i % n) + n) % n;
  // (the mean of 9 px each way, twice: about 10 cm)
  for (const [along, across] of [[1, n], [n, 1], [1, n], [n, 1]]) {
    const to = new Float32Array(n * n);
    for (let line = 0; line < n; line++) {
      let row = 0;
      for (let i = -4; i <= 4; i++) row += light[line * across + wrap(i) * along];
      for (let i = 0; i < n; i++) {
        to[line * across + i * along] = row / 9;
        row += light[line * across + wrap(i + 5) * along] - light[line * across + wrap(i - 4) * along];
      }
    }
    light = to;
  }
  return {
    px: n / 30,
    at(x, y) {
      const [ix, iy] = [Math.floor(x), Math.floor(y)];
      const [tx, ty] = [x - ix, y - iy];
      const v = (i, j) => light[wrap(iy + j) * n + wrap(ix + i)];
      return ((v(0, 0) * (1 - tx) + v(1, 0) * tx) * (1 - ty) + (v(0, 1) * (1 - tx) + v(1, 1) * tx) * ty) / mean - 1;
    },
  };
}

function panels(photo) {
  const list = Array.from({ length: 4 }, () => new Panel());
  const [quiet, dug, tired, trench] = list;
  // (pieces of the photograph with marks of tyres and without)
  quiet.photo(photo, 150, 1250, 1);
  dug.photo(photo, 1500, 60, 1);
  tired.photo(photo, 620, 200, 1);
  trench.photo(photo, 40, 600, 1);

  // a crack across the road, sealed in part, and a short one
  const across = wander([-3.7, 5.2], [3.6, 6.1], 0.1);
  quiet.line(quiet.crack, across, tapered(0.014));
  quiet.line(quiet.tar, across.slice(20, 92), tapered(0.07), 0.9);
  quiet.line(quiet.crack, wander([1.2, 11.5], [3.3, 12.6], 0.16), tapered(0.01), 0.8);
  quiet.stain(-1.7, 10.5, 0.35, 1.6, 0.16);

  // two patches, one over the other's corner
  dug.line(dug.crack, wander([-3.5, 13.2], [0.4, 12.4], 0.12), tapered(0.013));
  dug.patch(0.7, 2.6, 2.9, 5.4, -0.34, 1);
  dug.patch(-3.2, 7.6, -1.5, 9.1, 0.2, 0);
  dug.patch(-2.2, 8.3, -0.6, 11.2, -0.26, 1);
  dug.stain(1.8, 9.4, 0.3, 1.2, 0.14);

  // a tired road: nets in the wheel tracks, a long crack beside them
  const long = wander([2.7, 1.1], [2.3, 14.8], 0.05);
  tired.line(tired.crack, long, tapered(0.016));
  tired.line(tired.tar, long.slice(48, 110), tapered(0.075), 0.85);
  tired.net(-2.6, 5.5, 0.75, 2.6, 0.16, 0.8);
  tired.net(1.1, 11.6, 0.6, 1.7, 0.14, 0.7);
  tired.line(tired.crack, wander([-3.6, 10.2], [1.9, 9.3], 0.13), tapered(0.013));
  tired.patch(-1.2, 13.1, 0.1, 14.3, -0.3, 1);

  // a trench along the road, filled again
  trench.patch(-2.35, 1.4, -1.65, 14.5, -0.24, 1);
  trench.patch(-1.8, 6.4, 1.7, 7.2, -0.28, 1);
  trench.line(trench.crack, wander([0.9, 9.8], [3.5, 11.6], 0.14), tapered(0.012));
  trench.stain(1.7, 4.0, 0.35, 1.5, 0.15);

  for (const p of list) {
    // the seam between the lanes, which goes on into the next panel (not sealed: the tar would lie over the middle line)
    const wave = (v) => 0.03 * Math.sin((2 * Math.PI * v) / ALONG) + 0.012 * Math.sin((10 * Math.PI * v) / ALONG);
    const seam = Array.from({ length: 129 }, (_, i) => [wave((i * ALONG) / 128), (i * ALONG) / 128]);
    p.line(p.crack, seam, () => 0.007, 0.6);
  }
  return list;
}

const [folder, out = fileURLToPath(new URL('../../viewer/public/textures/road-wear.jpg', import.meta.url))] = process.argv.slice(2);
if (!folder) throw new Error('usage: node tools/textures/road-wear.mjs <folder with the download> [out.jpg]');
const all = panels(readPhoto(join(folder, 'aerial_asphalt_01_diff_2k.jpg')));
const data = Buffer.alloc(3 * W * H * all.length * 4, 255);
all.forEach((p, k) => {
  [p.crack, p.tone.map((v) => 0.5 + v), p.tar].forEach((plane, c) => {
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const o = ((k * H + y) * 3 * W + c * W + x) * 4;
        data[o] = data[o + 1] = data[o + 2] = Math.max(0, Math.min(255, Math.round(plane[y * W + x] * 255)));
      }
  });
});
const picture = jpeg.encode({ width: 3 * W, height: H * all.length, data }, QUALITY).data;
writeFileSync(out, picture);
console.log(`${out}  ${3 * W} × ${H * all.length} px, ${Math.round(picture.length / 1024)} kB`);
