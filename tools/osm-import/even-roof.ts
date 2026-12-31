/**
 * A roof that rises evenly from every wall of an outline, also of one with
 * wings, corners that point inwards and courtyards: the slopes meet in hips,
 * valleys and ridges. The walls move inwards together, all at the same speed;
 * what each one sweeps over is its slope (the outline's straight skeleton).
 *
 * On the way a wall can shrink to nothing, and a corner that points inwards
 * can meet a wall on the other side, which cuts the rest in two or joins the
 * way round a courtyard. The corners are linked in loops, so both are the same
 * step for one ring and for several. Pure: no files, no tags.
 */
import { signedArea } from '../lib/geometry.ts';

type P2 = readonly [number, number];
type P3 = [number, number, number];
type Ring = readonly (P2 | P3)[];

/** What lies nearer than this is one point, m. */
const EPS = 1e-3;

/** A wall on its way in: its direction, and the way of its two ends so far. */
interface Wall {
  dx: number;
  dy: number;
  left: P3[];
  right: P3[];
}

/** A corner of what is left, where `wall` begins and the wall of `prev` ends, and how it moves. */
interface Corner {
  x: number;
  y: number;
  vx: number;
  vy: number;
  wall: Wall;
  prev: Corner;
  next: Corner;
}

const put = (chain: P3[], p: P3): void => {
  const last = chain.at(-1);
  if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > EPS) chain.push(p);
};
const planArea = (r: readonly P3[]): number => signedArea(r.map(([x, y]) => [x, y] as const));

/**
 * The points are written in whole centimetres later. Edges of a face that are nearer to each other than this, m, can
 * cross then, and a face that crosses itself is cut into triangles that lie outside it.
 */
const SPIKE = 0.02;
/** What is flat on a roof is wider than twice this, m: a narrower strip closes to a ridge, a little above the cut. */
const STRIP = 0.1;

const cm = (v: number): number => Math.round(v * 100) / 100;

/**
 * Takes out the points where the edge of a face runs along a ridge and back beside itself. What such a spike covers, at
 * most `SPIKE` wide, is given back as faces of its own, so that no slit stays open.
 */
function unspike(ring: P3[]): P3[][] {
  const out: P3[][] = [];
  for (let i = 0; ring.length > 2 && i < ring.length; ) {
    const [a, b, c] = [ring.at(i - 1)!, ring[i]!, ring[(i + 1) % ring.length]!];
    const [ux, uy, vx, vy] = [a[0] - b[0], a[1] - b[1], c[0] - b[0], c[1] - b[1]];
    const [u, v] = [Math.hypot(ux, uy), Math.hypot(vx, vy)];
    // how far the nearer neighbour lies from the line to the other one
    const off = Math.abs(ux * vy - uy * vx) / Math.max(u, v, EPS);
    if (Math.min(u, v) > EPS && (ux * vx + uy * vy <= 0 || off > SPIKE)) i++;
    else {
      // (in whole centimetres too, it has to be a triangle that faces up)
      const own = [a, b, c];
      if (Math.min(planArea(own), planArea(own.map(([x, y, z]): P3 => [cm(x), cm(y), z]))) > 1e-3) out.push(own);
      ring.splice(i, 1);
      // (the point before can be a tip now)
      i = Math.max(0, i - 2);
    }
  }
  return out;
}

/**
 * The faces of the roof, each with its rings, seen from above counter-clockwise.
 * `rings`: the outline counter-clockwise and its courtyards clockwise, without
 * points on straight walls. It starts at the height `z`, rises by `pitch` per
 * metre and is cut off flat after `rise` m, or a little above where only a
 * narrow strip is left. Undefined when it does not come out right: then its
 * faces would not cover the outline once.
 */
export function evenRoof(rings: readonly (readonly P2[])[], z: number, pitch: number, rise: number): P3[][][] | undefined {
  const corners = new Set<Corner>();
  const faces: P3[][][] = [];
  const most = rise / pitch;
  let t = 0;

  const at = (c: Corner): P3 => [c.x, c.y, z + t * pitch];
  /** The way of a corner between its two walls. */
  const aim = (c: Corner): void => {
    const [u, v] = [c.prev.wall, c.wall];
    const cross = u.dx * v.dy - u.dy * v.dx;
    [c.vx, c.vy] = Math.abs(cross) < 1e-7 ? [-v.dy, v.dx] : [(v.dx - u.dx) / cross, (v.dy - u.dy) / cross];
  };
  /** A wall ends between `a` and `b`. */
  const close = (w: Wall, a: P3, b: P3): void => {
    put(w.left, a);
    put(w.right, b);
    const ring: P3[] = [];
    for (const p of [...w.left.slice(0, 1), ...w.right, ...w.left.slice(1).reverse()]) put(ring, p);
    while (ring.length > 1 && Math.hypot(ring[0]![0] - ring.at(-1)![0], ring[0]![1] - ring.at(-1)![1]) <= EPS) ring.pop();
    faces.push(...unspike(ring).map((spike) => [spike]));
    if (ring.length > 2 && Math.abs(planArea(ring)) > 1e-3) faces.push([ring]);
  };
  const link = (a: Corner, b: Corner): void => {
    a.next = b;
    b.prev = a;
  };
  /** The wall that begins at `c` has shrunk to nothing. */
  const drop = (c: Corner): void => {
    const [p, n] = [c.prev, c.next];
    close(c.wall, at(c), at(n));
    put(p.wall.right, at(c));
    put(n.wall.left, at(n));
    link(p, n);
    corners.delete(c);
    aim(n);
  };
  /** Two walls lie on each other from the corner `c` on: a ridge. The shorter one ends. */
  const fold = (c: Corner): void => {
    const [p, n] = [c.prev, c.next];
    const [before, after] = [Math.hypot(c.x - p.x, c.y - p.y), Math.hypot(n.x - c.x, n.y - c.y)];
    const tip = at(c);
    if (before < after) {
      close(p.wall, at(p), tip);
      put(c.wall.left, tip);
      [c.x, c.y] = [p.x, p.y];
      put(c.wall.left, at(c));
      put(p.prev.wall.right, at(p));
      link(p.prev, c);
      corners.delete(p);
      aim(c);
    } else {
      close(c.wall, tip, at(n));
      put(p.wall.right, tip);
      put(p.wall.right, at(n));
      put(n.wall.left, at(n));
      link(p, n);
      corners.delete(c);
      aim(n);
    }
  };
  /** The corner `r` met the wall that begins at `j`. */
  const split = (r: Corner, j: Corner): void => {
    const [p, n, w] = [r.prev, j.next, j.wall];
    const here = at(r);
    close(w, at(j), at(n));
    j.wall = { dx: w.dx, dy: w.dy, left: [at(j)], right: [here] };
    const q: Corner = { ...r, wall: { dx: w.dx, dy: w.dy, left: [here], right: [at(n)] } };
    put(p.wall.right, here);
    put(r.wall.left, here);
    corners.add(q);
    link(p, q);
    link(q, n);
    link(j, r);
    aim(r);
    aim(q);
  };
  /** Takes away what is no longer there. */
  const settle = (): void => {
    for (let again = true; again; ) {
      again = false;
      for (const c of corners) {
        const { wall, prev, next } = c;
        if (next === prev) {
          // two walls on each other: the last ridge
          close(wall, at(c), at(next));
          if (next !== c) close(next.wall, at(next), at(c));
          corners.delete(c);
          corners.delete(next);
        } else if ((next.x - c.x) * wall.dx + (next.y - c.y) * wall.dy < EPS) drop(c);
        else if (prev.wall.dx * wall.dx + prev.wall.dy * wall.dy < -0.999999) fold(c);
        else continue;
        again = true;
      }
    }
  };

  let count = 0;
  for (const ring of rings) {
    const loop = ring.map((a, i): Corner => {
      const b = ring[(i + 1) % ring.length]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const c = { x: a[0], y: a[1], vx: 0, vy: 0, wall: { dx: (b[0] - a[0]) / l, dy: (b[1] - a[1]) / l, left: [[...a, z] as P3], right: [[...b, z] as P3] } } as Corner;
      return c;
    });
    loop.forEach((c, i) => link(c, loop[(i + 1) % loop.length]!));
    for (const c of loop) {
      corners.add(c);
      aim(c);
    }
    count += loop.length;
  }

  settle();
  for (let k = 0; corners.size && t < most + 1; k++) {
    if (k > 8 * count + 20) return undefined;
    const cut = Math.max(0, most - t);
    let wait = cut + STRIP;
    let met: [Corner, Corner] | undefined;
    for (const c of corners) {
      const { wall: w, next: n } = c;
      const rate = (n.vx - c.vx) * w.dx + (n.vy - c.vy) * w.dy;
      if (rate < -1e-9) wait = Math.min(wait, Math.max(0, -((n.x - c.x) * w.dx + (n.y - c.y) * w.dy) / rate));
    }
    for (const r of corners) {
      const [u, v] = [r.prev.wall, r.wall];
      if (u.dx * v.dy - u.dy * v.dx > -1e-6) continue;
      for (const j of corners) {
        if (j === r || j === r.prev) continue;
        const { wall: w, next: n } = j;
        // how far the corner is in front of the wall, and how fast they come together
        const off = (r.y - j.y) * w.dx - (r.x - j.x) * w.dy;
        const rate = r.vy * w.dx - r.vx * w.dy - 1;
        if (rate > -1e-9 || off < -EPS) continue;
        const dt = Math.max(0, -off / rate);
        if (dt > wait || (dt === wait && met)) continue;
        const [x, y] = [j.x + j.vx * dt, j.y + j.vy * dt];
        const along = (r.x + r.vx * dt - x) * w.dx + (r.y + r.vy * dt - y) * w.dy;
        const length = (n.x + n.vx * dt - x) * w.dx + (n.y + n.vy * dt - y) * w.dy;
        if (along < -EPS || along > length + EPS) continue;
        wait = dt;
        met = [r, j];
      }
    }
    if (!Number.isFinite(wait)) return undefined;
    // nothing closes before the cut, or soon after it
    const last = wait >= cut + STRIP;
    if (last) wait = cut;
    t += wait;
    for (const c of corners) {
      c.x += c.vx * wait;
      c.y += c.vy * wait;
    }
    if (last) break;
    if (met) split(...met);
    settle();
  }

  // the rest is flat
  const tops: P3[][] = [];
  while (corners.size) {
    const [first] = corners;
    const ring: P3[] = [];
    let c = first!;
    do {
      close(c.wall, at(c), at(c.next));
      ring.push(at(c));
      corners.delete(c);
      c = c.next;
    } while (c !== first);
    tops.push(ring);
  }
  const outer = tops.filter((r) => planArea(r) > 0).map((r) => [r]);
  for (const hole of tops) {
    if (planArea(hole) > 0) continue;
    const round = outer.find(([r]) => ringWithin(hole, [r!]));
    if (!round) return undefined;
    round.push(hole);
  }
  faces.push(...outer);

  const covered = faces.reduce((s, f) => s + f.reduce((a, r) => a + planArea(r), 0), 0);
  const plan = rings.reduce((s, r) => s + signedArea(r), 0);
  const right = Math.abs(covered - plan) < 0.1 + 0.002 * plan && faces.every((f) =>
    planArea(f[0]!) > 0 && f.flat(2).every(Number.isFinite) && f.every((r) => ringWithin(r, rings)) &&
    // A face can enclose an entire courtyard without any edge crossing its wall.
    rings.slice(1).every((hole) => hole.every((p) => ringSide(p, f[0]!) !== 1 || f.slice(1).some((r) => ringSide(p, r) >= 0))));
  return right ? faces : undefined;
}

/** 1 inside, 0 within EPS of the boundary, -1 outside. */
function ringSide(p: P2 | P3, ring: Ring): number {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i]!, ring[j]!];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const [x, y] = [p[0] - a[0], p[1] - a[1]];
    const length = Math.hypot(dx, dy);
    const along = x * dx + y * dy;
    if (length > 0 && Math.abs(x * dy - y * dx) <= EPS * length && along >= -EPS * length && along <= length * (length + EPS)) return 0;
    if (a[1] > p[1] !== b[1] > p[1] && x < dx * y / dy) odd = !odd;
  }
  return odd ? 1 : -1;
}

/** Every edge stays in the polygon, including its boundary. Between wall intersections one midpoint suffices. */
function ringWithin(ring: Ring, [outer, ...holes]: readonly Ring[]): boolean {
  if (!outer) return false;
  const covered = (p: P2 | P3): boolean => ringSide(p, outer) >= 0 && holes.every((h) => ringSide(p, h) <= 0);
  if (!ring.every(covered)) return false;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const length = Math.hypot(dx, dy);
    const cuts = [0, 1];
    for (const wall of [outer, ...holes])
      for (let j = 0; j < wall.length; j++) {
        const [c, d] = [wall[j]!, wall[(j + 1) % wall.length]!];
        const [wx, wy] = [d[0] - c[0], d[1] - c[1]];
        const det = dx * wy - dy * wx;
        if (Math.abs(det) < 1e-10) continue;
        const [x, y] = [c[0] - a[0], c[1] - a[1]];
        const along = (x * dy - y * dx) / det;
        const t = (x * wy - y * wx) / det;
        if (t > 0 && t < 1 && along >= -1e-9 && along <= 1 + 1e-9) cuts.push(t);
      }
    cuts.sort((x, y) => x - y);
    for (let j = 1; j < cuts.length; j++) {
      const [from, to] = [cuts[j - 1]!, cuts[j]!];
      const mid = (from + to) / 2;
      if ((to - from) * length > EPS && !covered([a[0] + dx * mid, a[1] + dy * mid])) return false;
    }
  }
  return true;
}
