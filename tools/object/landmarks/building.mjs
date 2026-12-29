/**
 * Makes a landmark from the plain shapes of swissBUILDINGS3D (shapes/*.json, see extract.mjs): the shapes get colours and
 * materials, and openings, frames, merlons and corbels are put on their walls. It writes `model.glb` and `object.json`.
 *
 * The scripts measure as the map does: metres east and north of the origin of the shapes, and the height above the sea.
 * In the model x is east, y up and z south, so its front (+z) looks south and its heading is 180.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MakeNode, writeGlb } from '../write-glb.ts';
import { SLABS, STONE, TILES } from './textures.mjs';

const MODELS = path.resolve(import.meta.dirname, '../../../viewer/public/models/landmarks');
const KINDS = { stone: STONE, slabs: SLABS, tiles: TILES, plain: undefined };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** The parts of a triangle over and under a height. */
function cut(points, height) {
  const side = (up) => {
    const out = [];
    points.forEach((p, i) => {
      const q = points[(i + 1) % 3];
      const [a, b] = [up * (p[2] - height), up * (q[2] - height)];
      if (a >= 0) out.push(p);
      if (a * b < 0) out.push(mix(p, q, a / (a - b)));
    });
    return out.length < 3 ? [] : out.slice(2).map((p, i) => [out[0], out[i + 1], p]);
  };
  return { over: side(1), under: side(-1) };
}

/** A flat wall: `at(u, h, out)` is a point on it, u metres from its left end as one sees it from outside, at the height h, out metres in front. */
class Wall {
  constructor(from, normal, length, bottom, top) {
    Object.assign(this, { from, normal, length, bottom, top, along: [-normal[1], normal[0]] });
  }
  at(u, h, out = 0) {
    return [this.from[0] + this.along[0] * u + this.normal[0] * out, this.from[1] + this.along[1] * u + this.normal[1] * out, h];
  }
}

export class Landmark {
  /** `shapes`: the name of the file with the plain shapes; or the point (LV95) that is 0 / 0, for a landmark that replaces nothing. */
  constructor(shapes) {
    const { origin, bodies } = typeof shapes === 'string' ? JSON.parse(readFileSync(path.join(import.meta.dirname, 'shapes', `${shapes}.json`), 'utf8')) : { origin: shapes, bodies: {} };
    this.origin = origin;
    this.bodies = new Map(
      Object.entries(bodies).map(([id, polygons]) => [
        id,
        polygons.flatMap(([ring]) => {
          const points = [0, 3, 6].map((i) => [ring[i] / 100, ring[i + 1] / 100, ring[i + 2] / 100]);
          const n = cross(sub(points[1], points[0]), sub(points[2], points[0]));
          const area = Math.hypot(...n);
          return area < 1e-3 ? [] : [{ points, normal: n.map((v) => v / area) }];
        }),
      ]),
    );
    this.plain = new Map([...this.bodies].map(([id, faces]) => [id, faces.flatMap((f) => f.points)]));
    this.surfaces = new Map(Object.keys(KINDS).map((k) => [k, []]));
  }

  /** The faces of the bodies whose ids start with one of `ids`. */
  faces(...ids) {
    return [...this.bodies].filter(([id]) => ids.some((i) => id.startsWith(`ID_${i}`))).flatMap(([, faces]) => faces);
  }

  /** Moves corners of the shapes: `move` gives the new height of a corner. */
  reshape(ids, move) {
    for (const f of this.faces(...ids)) f.points = f.points.map((p) => [p[0], p[1], move(p)]);
  }

  /** One triangle, with a colour (0xRRGGBB); `uv`: where its corners lie in the picture, else the picture lies on it in its own size. */
  triangle(kind, points, colour, uv) {
    this.surfaces.get(kind).push({ points, colour, uv });
  }

  /** The part of a triangle between two heights. */
  slice(kind, points, from, to, colour) {
    for (const t of cut(points, from).over) for (const u of cut(t, to).under) this.triangle(kind, u, colour);
  }

  /** A convex flat piece, its corners against the clock from outside. */
  piece(kind, points, colour) {
    for (let i = 2; i < points.length; i++) this.triangle(kind, [points[0], points[i - 1], points[i]], colour);
  }

  /** The shapes themselves: `look(face)` gives `{ kind, colour }`, or `{ split: height, over, under }`, or undefined for a face that nobody sees. The undersides at the bottom of a body are left out. */
  shapes(ids, look) {
    for (const [id] of this.bodies) {
      if (!ids.some((i) => id.startsWith(`ID_${i}`))) continue;
      const faces = this.bodies.get(id);
      for (const f of faces) {
        const heights = f.points.map((p) => p[2]);
        const flat = Math.abs(f.normal[2]) > 0.99;
        // (a flat piece with nothing of its body under it is its bottom)
        const middle = [0, 1].map((k) => (f.points[0][k] + f.points[1][k] + f.points[2][k]) / 3);
        if (flat && !faces.some((g) => Math.abs(g.normal[2]) < 0.2 && Math.min(...g.points.map((p) => p[2])) < heights[0] - 0.3 && g.points.some((p) => Math.hypot(p[0] - middle[0], p[1] - middle[1]) < 40))) continue;
        const l = look({ ...f, middle, low: Math.min(...heights), high: Math.max(...heights), wall: Math.abs(f.normal[2]) < 0.2, up: f.normal[2] >= 0.2 });
        if (!l) continue;
        if (l.split === undefined) this.triangle(l.kind, f.points, l.colour);
        else {
          const { over, under } = cut(f.points, l.split);
          for (const t of over) this.triangle(l.over.kind, t, l.over.colour);
          for (const t of under) this.triangle(l.under.kind, t, l.under.colour);
        }
      }
    }
  }

  /** The flat wall of a body that looks to `azimuth` (degrees from north) and is nearest to a point; walls beside each other in one plane are one. */
  wall(id, azimuth, near) {
    const a = (azimuth * Math.PI) / 180;
    const look = [Math.sin(a), Math.cos(a)];
    const planes = [];
    for (const f of this.faces(id)) {
      if (Math.abs(f.normal[2]) > 0.05 || f.normal[0] * look[0] + f.normal[1] * look[1] < 0.9985) continue;
      const d = f.normal[0] * f.points[0][0] + f.normal[1] * f.points[0][1];
      const plane = planes.find((p) => Math.abs(p.d - d) < 0.2 && p.normal[0] * f.normal[0] + p.normal[1] * f.normal[1] > 0.9999);
      if (plane) plane.points.push(...f.points);
      else planes.push({ d, normal: f.normal, points: [...f.points] });
    }
    const walls = planes.map(({ normal, points }) => {
      const n = [normal[0] / Math.hypot(normal[0], normal[1]), normal[1] / Math.hypot(normal[0], normal[1])];
      const along = points.map((p) => -n[1] * p[0] + n[0] * p[1]);
      const heights = points.map((p) => p[2]);
      const left = points[along.indexOf(Math.min(...along))];
      return new Wall(left, n, Math.max(...along) - Math.min(...along), Math.min(...heights), Math.max(...heights));
    });
    const size = (w) => w.length * (w.top - w.bottom);
    const distance = (w) => Math.hypot(...[0, 1].map((k) => w.at(w.length / 2, 0)[k] - near[k]));
    const best = walls.filter((w) => w.length > 0.5).sort((p, q) => (near ? distance(p) - distance(q) : size(q) - size(p)))[0];
    if (!best) throw new Error(`${id}: no wall that looks to ${azimuth}`);
    return best;
  }

  /** The walls between the corners (east, north; against the clock from above) of an outline. */
  walls(corners, bottom, top) {
    return corners.map((a, i) => {
      const b = corners[(i + 1) % corners.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return new Wall(a, [(b[1] - a[1]) / length, (a[0] - b[0]) / length], length, bottom, top);
    });
  }

  /** The mantle from one outline up to another one with as many corners (or to a point), against the clock from above; `ends`: also its flat top and bottom. */
  loft(kind, low, from, high, to, colour, { top = false, bottom = false } = {}) {
    const up = (list, h) => list.map((p) => [p[0], p[1], h]);
    const [a, b] = [up(low, from), up(high, to)];
    a.forEach((p, i) => {
      const j = (i + 1) % a.length;
      if (b.length === 1) this.triangle(kind, [p, a[j], b[0]], colour);
      else this.piece(kind, [p, a[j], b[j], b[i]], colour);
    });
    if (top && b.length > 2) this.piece(kind, b, colour);
    if (bottom) this.piece(kind, [...a].reverse(), colour);
  }

  /** Cut stone on a wall: courses of blocks, whose colours `colour(u, h, course, block)` gives (undefined: no block there, `u` and `h` are its middle). */
  courses(wall, from, to, height, length, colour, { out = 0, kind = 'plain' } = {}) {
    const rows = Math.max(1, Math.round((to - from) / height));
    const columns = Math.max(1, Math.round(wall.length / length));
    const [h, w] = [(to - from) / rows, wall.length / columns];
    for (let r = 0; r < rows; r++) {
      // every second course starts with half a block
      const edges = r % 2 ? [0, ...Array.from({ length: columns }, (_, i) => (i + 0.5) * w), wall.length] : Array.from({ length: columns + 1 }, (_, i) => i * w);
      for (let i = 0; i + 1 < edges.length; i++) {
        const [u, v, low] = [edges[i], edges[i + 1], from + r * h];
        const c = colour((u + v) / 2, low + h / 2, r, i);
        if (c !== undefined) this.piece(kind, [wall.at(u, low, out), wall.at(v, low, out), wall.at(v, low + h, out), wall.at(u, low + h, out)], c);
      }
    }
  }

  /** A box on a wall, from `out[0]` to `out[1]` metres in front of it. */
  box(wall, u, h, width, height, out, colour, kind = 'plain') {
    this.block(kind, [[u, h], [u + width, h], [u + width, h + height], [u, h + height]].map(([a, b]) => [wall.at(a, b, out[0]), wall.at(a, b, out[1])]), colour);
  }

  /** A shape pulled out of a wall: pairs of a point at the back and at the front, against the clock from outside; convex, or with a notch at the top. */
  block(kind, pairs, colour, fans = [pairs]) {
    for (const fan of fans) {
      this.piece(kind, fan.map((p) => p[1]), colour);
      if (kind === 'stone') this.piece(kind, fan.map((p) => p[0]).reverse(), colour);
    }
    pairs.forEach(([back, front], i) => {
      const [back2, front2] = pairs[(i + 1) % pairs.length];
      this.piece(kind, [front, back, back2, front2], colour);
    });
  }

  /** The outline of an opening, against the clock: a rectangle, or with a round top whose crown is at `height`. */
  outline(u, h, width, height, round, grow = 0) {
    const [l, r, b] = [u - width / 2 - grow, u + width / 2 + grow, h - (round ? 0 : grow)];
    if (!round) return [[l, b], [r, b], [r, h + height + grow], [l, h + height + grow]];
    const radius = (r - l) / 2;
    const spring = h + height + grow - radius;
    const steps = 6;
    return [[l, b], [r, b], ...Array.from({ length: steps + 1 }, (_, i) => [u + radius * Math.cos((i / steps) * Math.PI), spring + radius * Math.sin((i / steps) * Math.PI)])];
  }

  /** An opening: a dark piece on the wall, u and h at the middle of its foot; `frame`: a border around it of that colour. */
  opening(wall, u, h, width, height, { round = false, colour = 0x24221f, frame, border = 0.18, out = 0.05 } = {}) {
    if (frame !== undefined) this.piece('plain', this.outline(u, h, width, height, round, border).map(([a, b]) => wall.at(a, b, out)), frame);
    this.piece('plain', this.outline(u, h, width, height, round).map(([a, b]) => wall.at(a, b, out + (frame === undefined ? 0 : 0.03))), colour);
  }

  /** Merlons along the top of a wall: `swallow` with the two points of Lombard castles, `deep` metres deep. Their tops are at `height` over the crest. */
  merlons(wall, { height, width = 1.25, gap = 0.95, depth = 0.45, swallow = true, deep = 0.4, colour, from = 0, to = wall.length, crest = () => wall.top }) {
    const count = Math.max(1, Math.round((to - from + gap) / (width + gap)));
    const step = (to - from + gap) / count;
    const w = step - gap;
    const notch = swallow ? Math.min(deep, height * 0.42) : 0;
    for (let i = 0; i < count; i++) {
      const u = from + i * step;
      const foot = crest(u + w / 2) - 0.08;
      const top = foot + 0.08 + height;
      const pair = ([a, b]) => [wall.at(a, b, -depth), wall.at(a, b, 0)];
      const [a, b, c, d, e] = [[u, foot], [u + w, foot], [u + w, top], [u + w / 2, top - notch], [u, top]].map(pair);
      if (swallow) this.block('stone', [a, b, c, d, e], colour, [[a, b, d], [b, c, d], [a, d, e]]);
      else this.block('stone', [a, b, c, e], colour);
    }
  }

  /** The height of the top edge of a wall of these bodies at u, from the corners of the shapes. */
  crest(ids, wall) {
    const tops = new Map();
    for (const f of this.faces(...ids))
      for (const p of f.points) {
        const [x, y] = [p[0] - wall.from[0], p[1] - wall.from[1]];
        const u = x * wall.along[0] + y * wall.along[1];
        if (Math.abs(x * wall.normal[0] + y * wall.normal[1]) > 0.1 || u < -0.05 || u > wall.length + 0.05) continue;
        const k = u.toFixed(1);
        tops.set(k, Math.max(tops.get(k) ?? -Infinity, p[2]));
      }
    const line = [...tops].map(([u, h]) => [Number(u), h]).filter(([, h]) => h > wall.bottom + 1).sort((a, b) => a[0] - b[0]);
    return (u) => {
      const i = line.findIndex((p) => p[0] >= u);
      if (i <= 0) return line[i < 0 ? line.length - 1 : 0][1];
      const [a, b] = [line[i - 1], line[i]];
      return a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]);
    };
  }

  /** Small brackets under a part of a wall that hangs over. */
  corbels(wall, h, { spacing = 0.95, width = 0.32, height = 0.75, depth = 0.55, colour, from = 0.3, to = wall.length - 0.3 }) {
    for (let u = from; u <= to; u += spacing) {
      const pair = (a, out) => [wall.at(a, h, out), wall.at(a, h - height, 0)];
      const [l, r] = [u - width / 2, u + width / 2];
      // (a wedge: the front goes back to the wall)
      this.piece('stone', [pair(l, depth)[0], pair(l, 0)[1], pair(r, 0)[1], pair(r, depth)[0]], colour);
      this.piece('stone', [wall.at(l, h, 0), wall.at(l, h - height, 0), wall.at(l, h, depth)], colour);
      this.piece('stone', [wall.at(r, h, depth), wall.at(r, h - height, 0), wall.at(r, h, 0)], colour);
    }
  }

  /**
   * The parapets of a body: the thin strips (at most `widest` metres) on top of its walls. Each is a line of points
   * [east, north, height] along the outer edge, from left to right as one sees it from outside. `free`: nothing is behind
   * it, not even a walk; then the list has both of its sides. The edges of wider tops are not in the list.
   */
  parapets(id, widest = 1.1) {
    const faces = this.faces(id);
    const tops = faces.filter((f) => f.normal[2] > 0.5);
    /** The highest surface over a point. */
    const height = (x, y) =>
      tops.reduce((best, { points: [a, b, c] }) => {
        const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        const [s, t] = [((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / d, ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / d];
        return Math.abs(d) < 1e-9 || s < -1e-3 || t < -1e-3 || s + t > 1.001 ? best : Math.max(best, s * a[2] + t * b[2] + (1 - s - t) * c[2]);
      }, -Infinity);
    const key = (p) => p.map((v) => v.toFixed(2)).join();
    const edges = new Set(tops.flatMap((f) => f.points.map((p, i) => [p, f.points[(i + 1) % 3]].map(key).sort().join('|'))));
    const lines = [];
    for (const f of faces) {
      if (Math.abs(f.normal[2]) > 0.1) continue;
      f.points.forEach((p, i) => {
        const q = f.points[(i + 1) % 3];
        const other = f.points[(i + 2) % 3];
        const middle = mix(p, q, 0.5);
        if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.15 || other[2] > Math.min(p[2], q[2]) - 0.2 || !edges.has([p, q].map(key).sort().join('|'))) return;
        const over = (out) => height(middle[0] + f.normal[0] * out, middle[1] + f.normal[1] * out);
        let width = 0.05;
        while (width <= widest && Math.abs(over(-width) - middle[2]) < 0.45) width += 0.1;
        const [behind, front] = [over(-width - 0.25), over(0.4)];
        if (width > widest || behind > middle[2] - 0.7 || front > middle[2] - 0.7 || front > behind) return;
        const right = (q[0] - p[0]) * -f.normal[1] + (q[1] - p[1]) * f.normal[0] > 0;
        lines.push({ points: right ? [p, q] : [q, p], free: behind === -Infinity });
      });
    }
    for (let joined = true; joined; ) {
      joined = false;
      for (const a of lines) {
        const b = lines.find((l) => l !== a && l.free === a.free && Math.hypot(...sub(l.points[0], a.points.at(-1))) < 0.3);
        if (!b) continue;
        a.points.push(...b.points.slice(1));
        lines.splice(lines.indexOf(b), 1);
        joined = true;
        break;
      }
    }
    return lines;
  }

  /** Takes `drop` metres off the top of a body along lines of `parapets` (the strip behind them is at most `widest` wide), but not off the corners that `keep` names. */
  lower(id, lines, drop, { widest = 1.1, keep = () => false } = {}) {
    const near = (p) =>
      lines.some(({ points }) =>
        points.slice(1).some((b, i) => {
          const a = points[i];
          const along = [b[0] - a[0], b[1] - a[1]];
          const length = Math.hypot(...along);
          const [u, out] = [((p[0] - a[0]) * along[0] + (p[1] - a[1]) * along[1]) / length, ((p[0] - a[0]) * along[1] - (p[1] - a[1]) * along[0]) / length];
          return u > -0.9 && u < length + 0.9 && out < 0.06 && out > -widest && Math.abs(p[2] - mix(a, b, Math.min(1, Math.max(0, u / length)))[2]) < 0.35;
        }),
      );
    this.reshape([id], (p) => (!keep(p) && near(p) ? p[2] - drop : p[2]));
  }

  /**
   * The top of a wall that hangs over, along a line of `parapets`: a band of stone from `under` metres under the line up to
   * it, `out` metres in front of the wall and `back` metres behind the line, with brackets below (`undefined` options for the usual ones, `false` for none). It gives the line of its front, for the merlons.
   */
  overhang(points, { out = 0.42, back = 0, under = 1.3, colour, brackets = {} }) {
    const closed = Math.hypot(...sub(points[0], points.at(-1))) < 0.3;
    const normals = points.slice(1).map((q, i) => {
      const [x, y] = [q[0] - points[i][0], q[1] - points[i][1]];
      return [y / Math.hypot(x, y), -x / Math.hypot(x, y)];
    });
    const shift = (d) =>
      points.map((p, i) => {
        const a = normals[i - 1] ?? (closed ? normals.at(-1) : normals[0]);
        const b = normals[i] ?? (closed ? normals[0] : normals.at(-1));
        const k = d / Math.max(0.5, 1 + a[0] * b[0] + a[1] * b[1]);
        return [p[0] + (a[0] + b[0]) * k, p[1] + (a[1] + b[1]) * k, p[2]];
      });
    const [front, rear] = [shift(out), shift(-back)];
    const low = (p) => [p[0], p[1], p[2] - under];
    normals.forEach((n, i) => {
      const j = i + 1;
      this.piece('stone', [low(front[i]), low(front[j]), front[j], front[i]], colour);
      this.piece('stone', [front[i], front[j], rear[j], rear[i]], colour);
      this.piece('stone', [low(rear[i]), low(rear[j]), low(front[j]), low(front[i])], colour);
      if (back) this.piece('stone', [low(rear[j]), low(rear[i]), rear[i], rear[j]], colour);
      const length = Math.hypot(points[j][0] - points[i][0], points[j][1] - points[i][1]);
      const wall = new Wall(points[i], n, length, 0, 0);
      const { spacing = 1.1, height = 0.8, width = 0.36 } = brackets ?? {};
      const count = brackets ? Math.max(1, Math.round(length / spacing)) : 0;
      for (let k = 0; k < count; k++) {
        const u = ((k + 0.5) * length) / count;
        this.corbels(wall, mix(points[i], points[j], u / length)[2] - under, { height, width, depth: out, colour, from: u, to: u });
      }
    });
    if (!closed) {
      this.piece('stone', [low(rear[0]), low(front[0]), front[0], rear[0]], colour);
      this.piece('stone', [low(front.at(-1)), low(rear.at(-1)), rear.at(-1), front.at(-1)], colour);
    }
    return front;
  }

  /** Merlons along a line of points; a round line gets them all around, and each side of a corner starts with one. */
  battlements(points, options) {
    const { width = 1.25, gap = 0.95, depth = 0.45 } = options;
    const parts = [[points[0]]];
    points.slice(1).forEach((p, i) => {
      parts.at(-1).push(p);
      const [a, c] = [points[i], points[i + 2]];
      if (!c) return;
      const turn = Math.abs(Math.atan2((p[0] - a[0]) * (c[1] - p[1]) - (p[1] - a[1]) * (c[0] - p[0]), (p[0] - a[0]) * (c[0] - p[0]) + (p[1] - a[1]) * (c[1] - p[1])));
      if (turn > 0.7) parts.push([p]);
    });
    parts.forEach((part, k) => {
      const closed = parts.length === 1 && Math.hypot(...sub(part[0], part.at(-1))) < 1;
      const ends = [0];
      part.slice(1).forEach((p, i) => ends.push(ends[i] + Math.hypot(p[0] - part[i][0], p[1] - part[i][1])));
      const at = (s) => {
        const i = Math.max(1, ends.findIndex((e) => e >= s - 1e-6));
        return mix(part[i - 1], part[i], (s - ends[i - 1]) / (ends[i] - ends[i - 1]));
      };
      // (the merlon before the corner already fills it)
      const start = k ? depth : 0;
      const length = ends.at(-1) - start;
      if (length < width * 0.7) return;
      const count = Math.max(1, Math.round((length + (closed ? 0 : gap)) / (width + gap)));
      const step = (length + (closed ? 0 : gap)) / count;
      const w = Math.min(step - gap, length);
      for (let i = 0; i < count; i++) {
        const [a, b] = [at(start + i * step), at(Math.min(ends.at(-1), start + i * step + w))];
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const wall = new Wall(a, [(b[1] - a[1]) / long, (a[0] - b[0]) / long], long, 0, 0);
        const foot = Math.min(a[2], b[2]);
        this.merlons(wall, { ...options, height: options.height + Math.abs(a[2] - b[2]) / 2, width: long, gap: 0, crest: () => foot });
      }
    });
  }

  /** A border of flat stones around an opening that is really open: u and h at the middle of its foot. */
  arch(wall, u, h, width, height, colour, { border = 0.3, out = 0.05, round = true } = {}) {
    const [inner, outer] = [0, border].map((grow) => this.outline(u, h, width, height, round, grow).map(([a, b]) => wall.at(a, b, out)));
    if (!round) outer[0][2] = outer[1][2] = h;
    for (let i = 1; i < inner.length; i++) {
      const j = (i + 1) % inner.length;
      this.piece('plain', [outer[i], outer[j], inner[j], inner[i]], colour);
    }
  }

  /**
   * Writes the two files. `ground`: the height (LN02) that is 0 in the model; what lies deeper is its foot. The origin is
   * the middle of what stands there, as the standard asks. A landmark that replaces nothing says where its front looks
   * (`heading`; north here is its back) and what is solid (`collision`, or a
   * function that makes it from the origin of the model). `clears`: what is gone from the map. `reality`: for a building
   * that is made up or gone. `materials`: its own kinds of surface, as in KINDS, with more of a `MakeMaterial`.
   */
  write({ id, name, ground, sheet, year = 2024, notes = [], heading = 180, collision = 'replaced', clears, reality, materials: own = {} }, folder = path.join(MODELS, id)) {
    const all = [...this.surfaces.values()].flat().flatMap((t) => t.points);
    const box = (points) => [0, 1, 2].map((k) => points.reduce(([lo, hi], p) => [Math.min(lo, p[k]), Math.max(hi, p[k])], [Infinity, -Infinity]));
    const height = box(all)[2][1] - ground;
    const base = box(all.filter((p) => p[2] <= ground + height * 0.05));
    const middle = [0, 1].map((k) => Math.round((base[k][0] + base[k][1]) / 2));
    const node = new MakeNode('landmark', new Vector3());
    const materials = {};
    for (const [kind, triangles] of this.surfaces) {
      if (!triangles.length) continue;
      const { metres = 1, image, ...look } = own[kind] ?? KINDS[kind] ?? {};
      materials[kind] = { colour: 0xffffff, rough: 1, ...look, ...(image ? { image: image() } : {}) };
      const position = new Float32Array(triangles.length * 9);
      const colour = new Uint8Array(triangles.length * 12).fill(255);
      const uv = new Float32Array(triangles.length * 6);
      triangles.forEach(({ points, colour: c, uv: own }, t) => {
        const n = cross(sub(points[1], points[0]), sub(points[2], points[0]));
        const flat = Math.hypot(n[0], n[1]);
        // across and up the surface
        const across = flat > 1e-6 * Math.hypot(...n) ? [-n[1] / flat, n[0] / flat, 0] : [1, 0, 0];
        const up = cross(n, across).map((v) => v / Math.hypot(...n));
        points.forEach((p, i) => {
          position.set([p[0] - middle[0], p[2] - ground, middle[1] - p[1]].map((v) => Math.round(v * 1000) / 1000), (t * 3 + i) * 3);
          // (the file wants light, not the numbers of a colour picker)
          colour.set([16, 8, 0].map((s) => Math.round(255 * (((c >> s) & 255) / 255) ** 2.2)), (t * 3 + i) * 4);
          if (image) uv.set(own?.[i] ?? [(p[0] * across[0] + p[1] * across[1]) / metres, -(p[0] * up[0] + p[1] * up[1] + p[2] * up[2]) / metres], (t * 3 + i) * 2);
        });
      });
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(position, 3));
      g.setAttribute('color', new BufferAttribute(colour, 4, true));
      if (image) g.setAttribute('uv', new BufferAttribute(uv, 2));
      // (only corners of one flat surface may be one corner, or its light would be round)
      const side = new Float32Array(triangles.length * 9);
      triangles.forEach(({ points }, t) => {
        const n = cross(sub(points[1], points[0]), sub(points[2], points[0]));
        for (let i = 0; i < 3; i++) side.set(n.map((v) => Math.round((v / Math.hypot(...n)) * 100) / 100), (t * 3 + i) * 3);
      });
      g.setAttribute('side', new BufferAttribute(side, 3));
      const merged = mergeVertices(g, 1e-3);
      merged.deleteAttribute('side');
      node.surface(kind, merged);
    }
    const size = box(all);
    const [width, length] = [size[0][1] - size[0][0], size[1][1] - size[1][0]];
    const round = (v) => Math.round(v * 100) / 100;
    const place = (p) => [round(this.origin[0] + p[0]), round(this.origin[1] + p[1])];
    // (what stands turned in the map was made in its own frame)
    const turn = ((heading - 180) * Math.PI) / 180;
    const turned = [middle[0] * Math.cos(turn) + middle[1] * Math.sin(turn), middle[1] * Math.cos(turn) - middle[0] * Math.sin(turn)];
    const object = {
      format: 'yourmap-object',
      version: 1,
      id,
      kind: 'landmark',
      name,
      size: { width: round(width), length: round(length), height: round(height) },
      author: 'Your Map, Your Rules',
      licence: 'CC-BY-4.0',
      sources: [
        ...(sheet ? [{ use: 'model', title: `swissBUILDINGS3D 3.0, sheet ${sheet}, ${year} (the shapes)`, author: '© swisstopo', url: 'https://www.swisstopo.admin.ch/en/landscape-model-swissbuildings3d-3-0', licence: 'LicenseRef-swisstopo' }] : []),
        ...notes.map((title) => ({ use: 'measure', title })),
      ],
      real: !reality || reality.outside === 'real',
      place: {
        map: 'lv95',
        at: place(turned),
        heading,
        height: round(ground),
        ...(this.plain.size ? { replaces: [...this.plain].map(([number, points]) => {
          const [e, n] = box(points);
          return { id: number, at: place([(e[0] + e[1]) / 2, (n[0] + n[1]) / 2]), size: [round(e[1] - e[0]), round(n[1] - n[0])] };
        }) } : {}),
        ...(clears ? { clears } : {}),
      },
      collision: typeof collision === 'function' ? collision(middle) : collision,
      ...(reality ? { reality } : {}),
    };
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'model.glb'), writeGlb([node], materials, `${id}.mjs`));
    writeFileSync(path.join(folder, 'object.json'), `${JSON.stringify(object, undefined, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]')}\n`);
    console.log(`${id}: ${[...this.surfaces].map(([k, t]) => `${k} ${t.length}`).join(', ')} triangles`);
  }
}
