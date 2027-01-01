/**
 * Makes viewer/public/textures/leaves.jpg: what the trees near the camera are made of (viewer/src/leafy-trees.ts), from
 * photographs of single leaves, sprigs and bark of ambientCG (CC0; links in CREDITS.md). Download the `1K-JPG` package
 * of each and unpack it into a folder of its own name first, for example
 *
 *   https://ambientcg.com/get?file=LeafSet024_1K-JPG.zip  →  <folder>/LeafSet024/LeafSet024_1K-JPG_Color.jpg
 *
 *   node tools/textures/leaves.mjs <folder>
 *
 * The leaves are cut out and put on the twigs of a branch that is drawn here, each turned, tilted and shaded by those
 * before it. The result is four pictures of 512 px, two by two:
 *
 *   a branch of oval leaves  |  a branch of maple leaves
 *   a fir branch             |  bark
 *
 * The game gives the colours, so the file holds four grey pictures of these four, again two by two (as those of
 * surfaces.mjs): how bright (0.5: the mean), the slope along u, the slope along v (both 0.5: flat), and what is covered.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';

/** The side of one picture, px, and how much finer it is drawn before it is brought to that size. */
const CELL = 512;
const OVER = 3;
const N = CELL * OVER;

const linear = Float32Array.from({ length: 256 }, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;

/** The same numbers in every run. */
function dice(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One map of a package: `value` of its bytes, in `channels` planes. */
function read(folder, id, map, channels, value) {
  const name = readdirSync(join(folder, id)).find((f) => f.endsWith(`_${map}.jpg`));
  if (!name) throw new Error(`${id}: no ${map}`);
  const { width, height, data } = jpeg.decode(readFileSync(join(folder, id, name)), { useTArray: true, maxMemoryUsageInMB: 1024 });
  const planes = Array.from({ length: channels }, (_, c) => Float32Array.from({ length: width * height }, (_, i) => value(data[i * 4 + c])));
  return { width, height, planes };
}

/**
 * The leaves of a package, each on its own: `light` (1: its mean), `u` and `v` (its slopes), `cover`, `scale` times
 * smaller than the photograph; `at(x, y)` turns a place along (0: the end of its stalk, 1: its tip) and across
 * (in the same measure) into one of the picture. `stalk`: the side where the stalks end.
 */
function cutOut(folder, id, { scale, stalk = 'bottom', least = 9000 }) {
  const cover = read(folder, id, 'Opacity', 1, (v) => v / 255);
  const colour = read(folder, id, 'Color', 3, (v) => linear[v]);
  const normal = read(folder, id, 'NormalGL', 3, (v) => v / 127.5 - 1);
  const { width, height } = cover;
  const [mask] = cover.planes;
  const seen = new Uint8Array(width * height);
  const leaves = [];
  for (let start = 0; start < mask.length; start++) {
    if (seen[start] || mask[start] < 0.5) continue;
    // one leaf: everything that hangs together
    const own = [];
    const next = [start];
    seen[start] = 1;
    while (next.length) {
      const i = next.pop();
      own.push(i);
      const [x, y] = [i % width, Math.floor(i / width)];
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const j = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || seen[j] || mask[j] < 0.5) continue;
        seen[j] = 1;
        next.push(j);
      }
    }
    if (own.length < least) continue;
    let [x0, y0, x1, y1] = [Infinity, Infinity, 0, 0];
    for (const i of own) {
      const [x, y] = [i % width, Math.floor(i / width)];
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
    const mine = new Set(own);
    const [w, h] = [Math.ceil((x1 - x0 + 1) / scale) + 2, Math.ceil((y1 - y0 + 1) / scale) + 2];
    const leaf = { w, h, light: new Float32Array(w * h), u: new Float32Array(w * h), v: new Float32Array(w * h), cover: new Float32Array(w * h) };
    let sum = 0;
    for (const i of mine) {
      const o = (Math.floor((Math.floor(i / width) - y0) / scale) + 1) * w + Math.floor(((i % width) - x0) / scale) + 1;
      const light = 0.2126 * colour.planes[0][i] + 0.7152 * colour.planes[1][i] + 0.0722 * colour.planes[2][i];
      const nz = Math.max(normal.planes[2][i], 0.4);
      leaf.light[o] += light;
      leaf.u[o] += normal.planes[0][i] / nz;
      leaf.v[o] += normal.planes[1][i] / nz;
      leaf.cover[o]++;
      sum += light;
    }
    const mean = sum / mine.size;
    for (let o = 0; o < w * h; o++) {
      const c = leaf.cover[o];
      if (!c) continue;
      leaf.light[o] /= c * mean;
      leaf.u[o] /= c;
      leaf.v[o] /= c;
      leaf.cover[o] = Math.min(1, c / (scale * scale));
    }
    // from the end of the stalk to the tip
    const end = (far) => {
      const line = own.filter((i) => (stalk === 'bottom' ? (far ? Math.floor(i / width) < y0 + 6 : Math.floor(i / width) > y1 - 6) : far ? i % width < x0 + 6 : i % width > x1 - 6));
      return [line.reduce((s, i) => s + (i % width), 0) / line.length, line.reduce((s, i) => s + Math.floor(i / width), 0) / line.length].map((v, k) => (v - [x0, y0][k]) / scale + 1);
    };
    const [foot, tip] = [end(false), end(true)];
    leaves.push({ ...leaf, foot, along: [tip[0] - foot[0], tip[1] - foot[1]] });
  }
  return leaves;
}

/** A picture while it is drawn: light (1: the mean), slopes along u and v (v down the picture), cover. */
const canvas = () => ({ light: new Float32Array(N * N), u: new Float32Array(N * N), v: new Float32Array(N * N), cover: new Float32Array(N * N) });

function sample(leaf, plane, x, y) {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  if (ix < 0 || iy < 0 || ix >= leaf.w - 1 || iy >= leaf.h - 1) return 0;
  const [tx, ty] = [x - ix, y - iy];
  const o = iy * leaf.w + ix;
  return mix(mix(plane[o], plane[o + 1], tx), mix(plane[o + leaf.w], plane[o + leaf.w + 1], tx), ty);
}

/**
 * Lays a leaf into the picture, over what is there: its foot at (x, y), `angle` from the upright (clockwise), `length`
 * and × `width` across, `light`, leaning by `lean` (slopes along and across), folded by `fold` along its middle.
 * What lies under it gets darker around it by `shadow`. Places and lengths are shares of the picture, y up.
 */
function lay(to, leaf, { x, y, angle, length, width = 1, light = 1, lean = [0, 0], fold = 0, shadow = 0.35, relief = 0.5 }) {
  const size = Math.hypot(...leaf.along);
  // the leaf's own frame in its photograph, and in the picture (x right, y down)
  const [ax, ay] = leaf.along.map((v) => v / size);
  const [dx, dy] = [Math.sin(angle), -Math.cos(angle)];
  const k = size / (length * N);
  const [fx, fy] = [x * N, (1 - y) * N];
  const place = (px, py) => {
    const [qx, qy] = [px - fx, py - fy];
    const along = (qx * dx + qy * dy) * k;
    const across = ((qx * -dy + qy * dx) * k) / width;
    return [leaf.foot[0] + ax * along - ay * across, leaf.foot[1] + ay * along + ax * across, across];
  };
  const reach = length * N * 1.1 + 8;
  const [x0, x1] = [Math.max(0, Math.floor(fx - reach)), Math.min(N - 1, Math.ceil(fx + reach))];
  const [y0, y1] = [Math.max(0, Math.floor(fy - reach)), Math.min(N - 1, Math.ceil(fy + reach))];
  const drop = 0.012 * N;
  for (let py = y0; py <= y1; py++)
    for (let px = x0; px <= x1; px++) {
      const o = py * N + px;
      if (shadow && to.cover[o] > 0) {
        // its shadow, a little below it and soft
        const [sx, sy] = place(px + 0.5 - 0.35 * drop, py + 0.5 - drop);
        const under = (sample(leaf, leaf.cover, sx, sy) + sample(leaf, leaf.cover, sx + 6, sy) + sample(leaf, leaf.cover, sx - 6, sy) + sample(leaf, leaf.cover, sx, sy + 6) + sample(leaf, leaf.cover, sx, sy - 6)) / 5;
        to.light[o] *= 1 - shadow * under;
      }
      const [lx, ly, across] = place(px + 0.5, py + 0.5);
      if (sample(leaf, leaf.cover, lx, ly) < 0.5) continue;
      const [u, v] = [sample(leaf, leaf.u, lx, ly) * relief, sample(leaf, leaf.v, lx, ly) * relief];
      // slopes: of the photograph (its v up), of the fold and of the lean, turned into the picture
      const s = (u * -ay - v * ax) / width + lean[1] + fold * clamp(across / 4, -1, 1);
      const t = u * ax - v * ay + lean[0];
      to.u[o] = t * dx - s * dy;
      to.v[o] = t * dy + s * dx;
      to.light[o] = light * sample(leaf, leaf.light, lx, ly) ** 0.8;
      to.cover[o] = 1;
    }
}

/** A piece of twig between two points, from radius `ra` to `rb`. */
function stroke(to, [ax, ay], [bx, by], ra, rb, light) {
  const [x0, y0, x1, y1] = [ax * N, (1 - ay) * N, bx * N, (1 - by) * N];
  const [dx, dy] = [x1 - x0, y1 - y0];
  const len2 = dx * dx + dy * dy || 1;
  const r = Math.max(ra, rb) * N + 1;
  for (let y = Math.max(0, Math.floor(Math.min(y0, y1) - r)); y <= Math.min(N - 1, Math.max(y0, y1) + r); y++)
    for (let x = Math.max(0, Math.floor(Math.min(x0, x1) - r)); x <= Math.min(N - 1, Math.max(x0, x1) + r); x++) {
      const t = clamp(((x + 0.5 - x0) * dx + (y + 0.5 - y0) * dy) / len2, 0, 1);
      const [qx, qy] = [x + 0.5 - x0 - t * dx, y + 0.5 - y0 - t * dy];
      const R = mix(ra, rb, t) * N;
      const q = Math.hypot(qx, qy) / R;
      if (q > 1) continue;
      const o = y * N + x;
      to.light[o] = light * (1 - 0.4 * q);
      to.u[o] = (0.9 * qx) / R;
      to.v[o] = (0.9 * qy) / R;
      to.cover[o] = 1;
    }
}

/** How far a place lies inside the round outline of a leafy branch, a share of the picture (its stem reaches out below). */
const inside = (x, y) => 0.482 - Math.hypot(x - 0.5, y - 0.51);

/** The twigs of a branch: a main one from the lower middle to the top, side twigs left and right, and those of the side twigs. */
function twigs(rnd, { side, second, spread, tip = 0.94 }) {
  const out = [];
  const grow = (x, y, angle, length, radius, level) => {
    const steps = Math.max(2, Math.round(length / 0.05));
    const step = length / steps;
    const line = [[x, y]];
    const bend = (rnd() - 0.5) * 0.5;
    let left = rnd() < 0.5;
    let since = 0;
    for (let i = 0; i < steps; i++) {
      angle += bend / steps + (rnd() - 0.5) * 0.12;
      const [nx, ny] = [x + Math.sin(angle) * step, y + Math.cos(angle) * step];
      // (it ends a leaf's length before the outline)
      if (inside(nx, ny) < 0.035 && level + i > 1) break;
      [x, y] = [nx, ny];
      line.push([x, y]);
      since += step;
      const t = (i + 1) / steps;
      const every = level === 0 ? side.every : second.every;
      if (level < 2 && since >= every && t < 0.93) {
        since = 0;
        left = !left;
        const long = level === 0 ? side.length * (0.45 + 0.55 * Math.sin(Math.PI * Math.min(1, 0.22 + 0.86 * t))) : second.length * (1 - 0.5 * t);
        grow(x, y, angle + (left ? -1 : 1) * spread * (0.8 + 0.4 * rnd()), long * (0.8 + 0.4 * rnd()), radius * 0.55, level + 1);
      }
    }
    if (line.length > 1) out.push({ line, radius, level });
  };
  grow(0.5, 0, (rnd() - 0.5) * 0.1, tip, 0.0085, 0);
  return out;
}

/** A branch full of leaves: three layers of twigs, the ones behind darker. */
function leafyBranch(leaves, { seed, size, every, layers = 3 }) {
  const rnd = dice(seed);
  const to = canvas();
  for (let l = 0; l < layers; l++) {
    const depth = (l + 1) / layers;
    const shade = mix(0.5, 1, depth ** 1.3);
    const all = twigs(rnd, { side: { every: 0.085, length: 0.44 }, second: { every: 0.09, length: 0.2 }, spread: 0.85, tip: 0.9 });
    for (const { line, radius } of all) for (let i = 1; i < line.length; i++) stroke(to, line[i - 1], line[i], radius * (1 - (0.6 * (i - 1)) / line.length), radius * (1 - (0.6 * i) / line.length), 0.4 * shade);
    // the leaves of all twigs, in any order
    const own = [];
    for (const { line, level } of all) {
      let left = false;
      let since = every * rnd();
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const angle = Math.atan2(b[0] - a[0], b[1] - a[1]);
        // (none on the lower part of the main twig)
        for (; since < length; since += every * (0.7 + 0.6 * rnd())) {
          const t = since / length;
          if (level === 0 && i < line.length * 0.25) continue;
          left = !left;
          own.push({ x: mix(a[0], b[0], t), y: mix(a[1], b[1], t), angle: angle + (left ? -1 : 1) * (0.55 + 0.7 * rnd()), length: size * (0.72 + 0.5 * rnd()) });
        }
        since -= length;
        if (i === line.length - 1) own.push({ x: b[0], y: b[1], angle: angle + 0.5 * (rnd() - 0.5), length: size * (0.85 + 0.3 * rnd()) });
      }
    }
    for (let i = own.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [own[i], own[j]] = [own[j], own[i]];
    }
    for (const o of own) {
      // the tips hang a little
      const angle = o.angle + 0.35 * Math.sin(o.angle);
      if (inside(o.x + Math.sin(angle) * o.length, o.y + Math.cos(angle) * o.length) < 0) continue;
      lay(to, leaves[Math.floor(rnd() * leaves.length)], { ...o, angle, width: 0.6 + 0.45 * rnd(), light: shade * (0.72 + 0.56 * rnd()), lean: [(rnd() - 0.5) * 0.9, (rnd() - 0.5) * 0.9], fold: 0.32 });
    }
  }
  return to;
}

/** A branch of a fir: sprigs left and right of the main twig, shorter towards its tip, those behind darker. */
function firBranch(sprigs, seed) {
  const rnd = dice(seed);
  const to = canvas();
  const at = (y) => 0.5 + 0.018 * Math.sin(y * 5 + 1);
  for (const [shade, every, long] of [[0.5, 0.05, 1.12], [0.78, 0.055, 1.05], [1, 0.062, 0.95]]) {
    for (let i = 1; i <= 20; i++) stroke(to, [at((i - 1) / 21), (i - 1) / 21], [at(i / 21), i / 21], 0.011 * (1.1 - i / 21), 0.011 * (1.05 - i / 21), 0.35 * shade);
    let left = rnd() < 0.5;
    const own = [];
    for (let y = 0.02 + 0.04 * rnd(); y < 0.9; y += every * (0.75 + 0.5 * rnd())) {
      left = !left;
      // widest at a third of its length
      const wide = y < 0.3 ? mix(0.3, 0.44, y / 0.3) : mix(0.44, 0.1, (y - 0.3) / 0.62);
      own.push({ x: at(y), y, angle: (left ? -1 : 1) * mix(1.12, 0.6, y) * (0.85 + 0.3 * rnd()), length: wide * long * (0.8 + 0.35 * rnd()) });
    }
    own.push({ x: at(0.84), y: 0.84, angle: (rnd() - 0.5) * 0.3, length: 0.15 });
    for (const o of own) {
      const reach = Math.min(1, 0.485 / Math.max(1e-3, Math.abs(Math.sin(o.angle)) * o.length + Math.abs(o.x - 0.5)), (0.985 - o.y) / Math.max(1e-3, Math.cos(o.angle) * o.length));
      lay(to, sprigs[Math.floor(rnd() * sprigs.length)], { ...o, length: o.length * reach, width: 0.85 + 0.3 * rnd(), light: shade * (0.8 + 0.4 * rnd()), lean: [0.1 + 0.3 * rnd(), (rnd() - 0.5) * 0.6], shadow: 0.3, relief: 0.8 });
    }
  }
  return to;
}

/** A square of bark from the photograph: its broad light and dark patches stay. */
function bark(folder, id) {
  const colour = read(folder, id, 'Color', 3, (v) => linear[v]);
  const normal = read(folder, id, 'NormalGL', 3, (v) => v / 127.5 - 1);
  const { width } = colour;
  const to = canvas();
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = Math.floor((y * width) / N) * width + Math.floor((x * width) / N);
      const o = y * N + x;
      const nz = Math.max(normal.planes[2][i], 0.35);
      to.light[o] = 0.2126 * colour.planes[0][i] + 0.7152 * colour.planes[1][i] + 0.0722 * colour.planes[2][i];
      to.u[o] = normal.planes[0][i] / nz;
      to.v[o] = -normal.planes[1][i] / nz;
      to.cover[o] = 1;
    }
  return to;
}

/** A drawn picture at its size: planes of 0 … 1 (light: 0.5 is the mean of what is covered; the gaps hold what is around them). */
export function planesOf(from) {
  const light = new Float32Array(CELL * CELL);
  const [u, v, cover] = [light.slice(), light.slice(), light.slice()];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      if (!from.cover[i]) continue;
      const o = Math.floor(y / OVER) * CELL + Math.floor(x / OVER);
      light[o] += from.light[i];
      u[o] += from.u[i];
      v[o] += from.v[i];
      cover[o]++;
    }
  let [sum, n] = [0, 0];
  for (let o = 0; o < light.length; o++) {
    sum += light[o];
    n += cover[o];
  }
  const mean = sum / n;
  for (let o = 0; o < light.length; o++) {
    const c = cover[o];
    light[o] = c ? light[o] / c / mean / 2 : 0.42;
    u[o] = c ? 0.5 + 0.5 * clamp(u[o] / c, -1, 1) : 0.5;
    v[o] = c ? 0.5 + 0.5 * clamp(v[o] / c, -1, 1) : 0.5;
    cover[o] = c / (OVER * OVER);
  }
  return [light, u, v, cover];
}

/** Four pictures of four planes each as one grey picture. */
export function sheetOf(cells) {
  const side = 4 * CELL;
  const data = Buffer.alloc(side * side * 4, 255);
  cells.forEach((planes, c) =>
    planes.forEach((plane, k) => {
      const [left, top] = [(2 * (k & 1) + (c & 1)) * CELL, (2 * (k >> 1) + (c >> 1)) * CELL];
      for (let y = 0; y < CELL; y++)
        for (let x = 0; x < CELL; x++) {
          const o = ((top + y) * side + left + x) * 4;
          data[o] = data[o + 1] = data[o + 2] = clamp(Math.round(plane[y * CELL + x] * 255), 0, 255);
        }
    }),
  );
  return { width: side, height: side, data };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, out] = process.argv.slice(2);
  if (!folder) throw new Error('usage: node tools/textures/leaves.mjs <folder with the downloads> [file]');
  const oval = [...cutOut(folder, 'LeafSet024', { scale: 3 }), ...cutOut(folder, 'LeafSet014', { scale: 4 })];
  const maple = cutOut(folder, 'LeafSet010', { scale: 3 });
  const sprigs = cutOut(folder, 'LeafSet019', { scale: 1.5, stalk: 'right' });
  const cells = [leafyBranch(oval, { seed: 11, size: 0.053, every: 0.0225 }), leafyBranch(maple, { seed: 23, size: 0.076, every: 0.032 }), firBranch(sprigs, 31), bark(folder, 'Bark001')].map(planesOf);
  cells.forEach(([, , , cover], i) => console.log(['oval leaves', 'maple leaves', 'fir', 'bark'][i], `${Math.round((100 * cover.reduce((s, v) => s + v, 0)) / cover.length)} % covered`));
  const file = out ?? fileURLToPath(new URL('../../viewer/public/textures/leaves.jpg', import.meta.url));
  mkdirSync(join(file, '..'), { recursive: true });
  const { data } = jpeg.encode(sheetOf(cells), 80);
  writeFileSync(file, data);
  console.log(`${file}  ${Math.round(data.length / 1024)} kB`);
}
