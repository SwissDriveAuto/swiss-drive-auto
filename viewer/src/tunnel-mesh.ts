/**
 * The look of the road tunnels: the tube along each tunnel line
 * of a road tile, and at each portal the collar that reaches out of the hill
 * and the head wall around the mouth (tools/map/tunnels.ts has the
 * cross-section and the portals).
 *
 * A low tunnel (a flat roof, tunnel-roofs.ts) is a concrete box: the same with
 * a flat roof, and around it the outside of its walls and its roof slab, which
 * the terrain's opening stays inside of, so the ground closes against it.
 *
 * The tube is the cross-section swept along the line: vertical walls and an
 * arch, closed by a floor just under the road, with a sloping skirt beyond
 * the walls' feet (seen from above through the terrain's opening at a
 * portal, never the sky). One unlit material draws it all, from a vertex
 * attribute `vtTube` (lateral offset u, height above the deck h, distance
 * along s, kind): concrete walls with a darker dirty base, a lamp every
 * LAMP_SPACING m along the crown and pools of their light on the walls, rock
 * on the outside; the head walls and collars in light concrete. No light
 * sources: the lamps are colour only, so the inside looks the same by night;
 * what one sees from outside darkens with the night and shows in the headlights.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial } from 'three';
import { BOX_SLAB, BOX_WALL, COLLAR_IN, collarOf, sectionOutline, wallTopOf, wingOf, type TubeSection, type TunnelPortal } from '../../tools/map/tunnels.ts';
import { HEADLIGHTS_GLSL, nightUniforms, type NightUniforms } from './headlights.ts';
import { distanceCell, fittingsAlong, SIGN, SIGN_COLUMNS } from './tunnel-fittings.ts';
import { ARCH, coversIn, drawnRoof, endWall, FLOOR, goesOn, insideCover, meet, mouthOf, pointAt, wallPieces, type Cover, type Station, type Tube, type WallPiece } from './tunnel-joints.ts';
import { signTexture } from './tunnel-signs.ts';

/** Lamps along the crown every this many metres. */
export const LAMP_SPACING = 12;
/** The skirt beyond each wall: how far out and down, m. */
const SKIRT_OUT = 1.6;
const SKIRT_DOWN = 0.6;
/** The walls of a low tunnel's box go this far down on the outside, m (a little further than the terrain's opening). */
const SHELL_DOWN = 1.6;

/** `vtTube.w`: what a vertex belongs to. `lined`: a tube with light walls and walkways. `exit` and `cabin` have metres on the panel in u and h, and `sign` (plus its cell of the texture) its share of it. */
export const TUBE_KIND = { tube: 0, collar: 1, headWall: 2, shell: 3, lined: 4, exit: 5, cabin: 6, sign: 8 } as const;

/** The walkways of a lined tube are level with the road's edge, as the wheels find them; the kerb is this wide and this much higher, m. */
const KERB = 0.2;
const KERB_UP = 0.012;

/** The closed ring of the cross-section as (u, h): the skirt and the floor's right end, up the right wall, over the arch, down the left wall, the left skirt; the floor closes it. u is left positive. */
export function tubeRing(sec: TubeSection): [number, number][] {
  const hw = sec.halfWidth;
  // under a box the skirt stays inside its walls
  const [out, down] = sec.rise === 0 ? [BOX_WALL, SHELL_DOWN] : [SKIRT_OUT, SKIRT_DOWN];
  return [[-hw - out, -down], [-hw, -FLOOR], ...sectionOutline(sec, ARCH), [hw, -FLOOR], [hw + out, -down]];
}

/** The kerb and the walkway on both sides of a road of a half width, from the road on, and their edges, which face up and to the road; none without room. */
function walkways(sec: TubeSection, road: number): { ring: [number, number][]; edges: [number, number][] } | undefined {
  if (road + 2 * KERB > sec.halfWidth) return undefined;
  const side: [number, number][] = [[road, 0], [road, KERB_UP], [road + KERB, KERB_UP], [road + KERB, 0], [sec.halfWidth, 0]];
  const n = side.length;
  return { ring: [...side.map(([u, h]): [number, number] => [-u, h]), ...side], edges: side.slice(1).flatMap((_, k): [number, number][] => [[k + 1, k], [n + k, n + k + 1]]) };
}

/** The outside of a low tunnel's box, from the foot of its left wall over the roof slab to the right one. The steps in the walls are the inside's floor and roof: what stands in another tunnel's tube is not drawn. */
function shellRing(sec: TubeSection): [number, number][] {
  const w = sec.halfWidth + BOX_WALL;
  const side = [-SHELL_DOWN, 0, sec.height - 0.06, sec.height + BOX_SLAB];
  return [...side.map((h): [number, number] => [-w, h]), ...side.reverse().map((h): [number, number] => [w, h])];
}

/** Ring edges that are not drawn: the skirts' outer ends do not join across the floor (the last point to the first). */
const ringEdges = (n: number): [number, number][] => Array.from({ length: n - 1 }, (_, k) => [k, k + 1] as [number, number]).concat([[n - 2, 1]]);

class Builder {
  readonly pos: number[] = [];
  readonly tube: number[] = [];
  readonly index: number[] = [];
  vertex(x: number, y: number, z: number, u: number, h: number, s: number, kind: number): number {
    this.pos.push(x, y, z);
    this.tube.push(u, h, s, kind);
    return this.pos.length / 3 - 1;
  }
  /** Quad a-b-c-d (b and c one station on), facing the side the ring winds around (the inside). */
  quad(a: number, b: number, c: number, d: number): void {
    this.index.push(a, c, b, a, d, c);
  }
  /** Quad a-b-c-d wound so that it faces the point (px, py, pz). */
  quadToward(a: number, b: number, c: number, d: number, px: number, py: number, pz: number): void {
    const P = (i: number) => [this.pos[i * 3]!, this.pos[i * 3 + 1]!, this.pos[i * 3 + 2]!] as const;
    const [A, B, C, D] = [P(a), P(b), P(c), P(d)];
    // the normal of the quad's two diagonals, and the quad's centre
    const e1 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const e2 = [D[0] - B[0], D[1] - B[1], D[2] - B[2]];
    const nx = e1[1]! * e2[2]! - e1[2]! * e2[1]!;
    const ny = e1[2]! * e2[0]! - e1[0]! * e2[2]!;
    const nz = e1[0]! * e2[1]! - e1[1]! * e2[0]!;
    const qx = (A[0] + B[0] + C[0] + D[0]) / 4;
    const qy = (A[1] + B[1] + C[1] + D[1]) / 4;
    const qz = (A[2] + B[2] + C[2] + D[2]) / 4;
    // quad(a, b, c, d) indexes (a, c, b), (a, d, c): the front face is on the side of the normal of (a, c, b), the reverse of e1 × e2
    const facing = -(nx * (px - qx) + ny * (py - qy) + nz * (pz - qz));
    if (facing >= 0) this.quad(a, b, c, d);
    else this.quad(a, d, c, b);
  }
  geometry(): BufferGeometry | undefined {
    if (!this.index.length) return undefined;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('vtTube', new BufferAttribute(new Float32Array(this.tube), 4));
    g.setIndex(this.pos.length / 3 > 65535 ? new BufferAttribute(new Uint32Array(this.index), 1) : new BufferAttribute(new Uint16Array(this.index), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

const lerpStation = (a: Station, c: Station, t: number): Station => ({ x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t, z: a.z + (c.z - a.z) * t, nx: a.nx + (c.nx - a.nx) * t, nz: a.nz + (c.nz - a.nz) * t, s: a.s + (c.s - a.s) * t });

/** Where another bore opens a wall, the wall is looked at in cells of about this size, m (along, across). */
const CELL_S = 2;
const CELL_U = 1.2;
/** ... halved at most this often along the other bore's edge. */
const CUT_DEPTH = 5;

/** Work that is done in small steps, so it can be spread over frames. */
type Steps<T = void> = Generator<undefined, T>;
const finish = <T>(steps: Steps<T>): T => {
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
};

type P3 = readonly [number, number, number];

/**
 * Sweeps the ring along stations (x, y, z, left offset (nx, nz), s) with the ring's quads between them.
 * What of its walls and vault lies in `others`, the bores beside it, is not drawn: they are cut along the other bore's edge.
 */
function* sweep(b: Builder, sec: TubeSection, stations: Station[], kind: number, others: readonly Cover[] = [], road = Infinity): Steps {
  const ring = tubeRing(sec);
  yield* sweepRing(b, ring, ringEdges(ring.length), stations, kind, others);
  const walks = walkways(sec, road);
  if (walks) yield* sweepRing(b, walks.ring, walks.edges, stations, kind, others);
  if (sec.rise > 0) return;
  const shell = shellRing(sec);
  yield* sweepRing(b, shell, shell.slice(1).map((_, k) => [k + 1, k]), stations, TUBE_KIND.shell, others);
}

function* sweepRing(b: Builder, ring: readonly (readonly [number, number])[], edges: readonly (readonly [number, number])[], stations: Station[], kind: number, others: readonly Cover[] = []): Steps {
  let prev: { st: Station; ids: number[] } | undefined;
  const [u0, u1] = [Math.min(...ring.map(([u]) => u)) - 0.1, Math.max(...ring.map(([u]) => u)) + 0.1];
  for (const st of stations) {
    const ids = ring.map(([u, h]) => b.vertex(st.x + st.nx * u, st.y + h, st.z + st.nz * u, u, h, st.s, kind));
    if (prev) {
      const a = prev.st;
      const boundsAt = (t0: number, t1: number) => boundsOf([lerpStation(a, st, t0), lerpStation(a, st, t1)].flatMap((q) => [u0, u1].map((u) => ({ x: q.x + q.nx * u, z: q.z + q.nz * u }))));
      const near = others.length ? coversIn(others, boundsAt(0, 1)) : others;
      // what can be in the wall piece by piece along it: on a long wall most of it is clear of the other bores
      const n = near.length ? Math.max(1, Math.ceil((st.s - a.s) / CELL_S)) : 0;
      const along = Array.from({ length: n }, (_, i) => coversIn(near, boundsAt(i / n, (i + 1) / n)));
      const hidden = (t: number, x: number, y: number, z: number) => {
        const covers = along[Math.min(n - 1, Math.floor(t * n))]!;
        return covers.length > 0 && insideCover(covers, x, y, z);
      };
      for (const [i, j] of edges) {
        const whole = () => b.quad(prev!.ids[i]!, ids[i]!, ids[j]!, prev!.ids[j]!);
        // the floor and the skirts stay (under the road, level with the other tube's)
        if (!near.length || ring[i]![1] < 0 || ring[j]![1] < 0) whole();
        else {
          cutQuad(b, a, st, ring[i]!, ring[j]!, kind, n, hidden, whole);
          yield;
        }
      }
    }
    prev = { st, ids };
  }
}

const boundsOf = (ps: readonly { x: number; z: number }[]) => ({ minX: Math.min(...ps.map((p) => p.x)), maxX: Math.max(...ps.map((p) => p.x)), minZ: Math.min(...ps.map((p) => p.z)), maxZ: Math.max(...ps.map((p) => p.z)) });

/** Draws the part of a wall's quad (between two stations, in `n` pieces, and two points of the ring) that is not `hidden` (asked with how far along it a point is, 0 … 1); `whole` draws all of it. */
function cutQuad(b: Builder, a: Station, c: Station, p: readonly [number, number], q: readonly [number, number], kind: number, n: number, hidden: (t: number, x: number, y: number, z: number) => boolean, whole: () => void): void {
  const m = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / CELL_U));
  /** The point at (t along, r across), each 0 … 1. */
  const at = (t: number, r: number) => {
    const st = lerpStation(a, c, t);
    const u = p[0] + (q[0] - p[0]) * r;
    const h = p[1] + (q[1] - p[1]) * r;
    return { pos: [st.x + st.nx * u, st.y + h, st.z + st.nz * u] as P3, u, h, s: st.s };
  };
  const hide = (t: number, r: number) => hidden(t, ...at(t, r).pos);
  const grid = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, k) => hide(i / n, k / m)));
  const flat = grid.flat();
  if (!flat.includes(true)) return whole();
  if (!flat.includes(false)) return;
  const vertex = ([t, r]: readonly [number, number]) => {
    const v = at(t, r);
    return b.vertex(...v.pos, v.u, v.h, v.s, kind);
  };
  /** The other bore's edge between a drawn point and a hidden one. */
  const edge = (drawn: readonly [number, number], hiddenAt: readonly [number, number]): [number, number] => {
    let [lo, hi] = [0, 1];
    const between = (k: number): [number, number] => [drawn[0] + (hiddenAt[0] - drawn[0]) * k, drawn[1] + (hiddenAt[1] - drawn[1]) * k];
    for (let i = 0; i < 8; i++) {
      const k = (lo + hi) / 2;
      if (hide(...between(k))) hi = k;
      else lo = k;
    }
    return between(lo);
  };
  /** The drawn part of a cell from its corners; halved where that is not true inside it. */
  const cell = (t: number, r: number, dt: number, dr: number, hid: readonly boolean[], depth: number): void => {
    // in the order of quad()
    const corners: [number, number][] = [[t, r], [t + dt, r], [t + dt, r + dr], [t, r + dr]];
    const mid = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5], [0.5, 0.5]].map(([x, y]) => hide(t + dt * x!, r + dr * y!));
    const all = [...hid, ...mid];
    if (!all.includes(false)) return;
    const out: [number, number][] = [];
    corners.forEach((P, v) => {
      const w = (v + 1) % 4;
      if (!hid[v]) out.push(P);
      if (hid[v] !== hid[w]) out.push(hid[v] ? edge(corners[w]!, P) : edge(P, corners[w]!));
    });
    if (depth > 0 && all.includes(true)) {
      const inside = (x: number, y: number) => out.length > 2 && out.every((P, v) => {
        const Q = out[(v + 1) % out.length]!;
        return ((Q[0] - P[0]) / dt) * ((y - P[1]) / dr) - ((Q[1] - P[1]) / dr) * ((x - P[0]) / dt) >= -0.02;
      });
      const wrong = [0.25, 0.75].some((x) => [0.25, 0.75].some((y) => hide(t + dt * x, r + dr * y) === inside(t + dt * x, r + dr * y)));
      if (wrong) {
        const [h, k] = [dt / 2, dr / 2];
        cell(t, r, h, k, [hid[0]!, mid[0]!, mid[4]!, mid[3]!], depth - 1);
        cell(t + h, r, h, k, [mid[0]!, hid[1]!, mid[1]!, mid[4]!], depth - 1);
        cell(t + h, r + k, h, k, [mid[4]!, mid[1]!, hid[2]!, mid[2]!], depth - 1);
        cell(t, r + k, h, k, [mid[3]!, mid[4]!, mid[2]!, hid[3]!], depth - 1);
        return;
      }
    }
    const ids = out.map(vertex);
    for (let v = 1; v + 1 < ids.length; v++) b.index.push(ids[0]!, ids[v + 1]!, ids[v]!);
  };
  for (let i = 0; i < n; ) {
    const drawnAll = (k: number) => !grid[k]!.includes(true);
    let e = i;
    while (e < n && drawnAll(e) && drawnAll(e + 1)) e++;
    if (e > i) {
      b.quad(vertex([i / n, 0]), vertex([e / n, 0]), vertex([e / n, 1]), vertex([i / n, 1]));
      i = e;
      continue;
    }
    for (let k = 0; k < m; k++) cell(i / n, k / m, 1 / n, 1 / m, [grid[i]![k]!, grid[i + 1]![k]!, grid[i + 1]![k + 1]!, grid[i]![k + 1]!], CUT_DEPTH);
    i++;
  }
}

/** Draws pieces of wall across a bore, facing into it. `at`: what they stand on, for the look (the deck's height there, and where u is 0). */
function drawWalls(b: Builder, walls: readonly WallPiece[], at: { x: number; y: number; z: number; nx: number; nz: number; s: number }, kind: number): void {
  const l2 = at.nx * at.nx + at.nz * at.nz;
  for (const w of walls) {
    const v = (x: number, y: number, z: number) => b.vertex(x, y, z, ((x - at.x) * at.nx + (z - at.z) * at.nz) / l2, y - at.y, at.s, kind);
    b.quadToward(
      v(w.x0, w.low[0], w.z0), v(w.x1, w.low[1], w.z1), v(w.x1, w.high[1], w.z1), v(w.x0, w.high[0], w.z0),
      (w.x0 + w.x1) / 2 + w.nx * 5, (w.low[0] + w.high[0]) / 2, (w.z0 + w.z1) / 2 + w.nz * 5,
    );
  }
}

/** A flat panel seen from the side that (nx, nz) points to: its middle, its half width, its lower and upper edge, and what its corners say (left below, right below, right above, left above). */
function panel(b: Builder, at: readonly [number, number], n: readonly [number, number], half: number, y0: number, y1: number, corners: readonly (readonly [number, number])[], kind: number): void {
  // to the right for who looks at it
  const [rx, rz] = [n[1], -n[0]];
  const v = (side: number, y: number, c: readonly [number, number]) => b.vertex(at[0] + rx * half * side, y, at[1] + rz * half * side, c[0], c[1], 0, kind);
  b.quadToward(v(-1, y0, corners[0]!), v(1, y0, corners[1]!), v(1, y1, corners[2]!), v(-1, y1, corners[3]!), at[0] + n[0], (y0 + y1) / 2, at[1] + n[1]);
}

/** What fittings stand on, m: in front of the wall. */
const OFF_WALL = 0.03;
/** An emergency exit and a cabin: half their width and their height, m. */
const EXIT_PANEL = [1.5, 2.9] as const;
const CABIN_PANEL = [0.6, 2.3] as const;
/** The side of a cell of a sign, m, and its lower edge over the walkway. */
const SIGN_SIZE = 0.5;
const SIGN_UP = 1.1;
/** The lit signs across the walkway, over a vehicle and a walker. */
const CROSS_UP = 2.95;

const SQUARE = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
const MIRRORED = [[1, 0], [0, 0], [0, 1], [1, 1]] as const;

/** Draws the emergency exits, the cabins and the signs of a tube (tunnel-fittings.ts), where its wall is not open to another one. */
function fit(b: Builder, t: Tube, ends: readonly [boolean, boolean], others: readonly Cover[]): void {
  const hw = t.sec.halfWidth;
  const length = t.stations.at(-1)!.s - t.past[1] - t.stations[0]!.s - t.past[0];
  const f = fittingsAlong(length, [ends[0] ? 'mouth' : 'on', ends[1] ? 'mouth' : 'on']);
  /** A place at the wall on one side (left 1, right −1), `reach` m of it free on both sides. */
  const place = (s: number, side: 1 | -1, reach: number) => {
    const p = pointAt(t, 0, Math.max(0, Math.min(length, s)));
    const l = Math.hypot(p.nx, p.nz) || 1;
    const [nx, nz] = [(p.nx / l) * side, (p.nz / l) * side];
    const at = (off: number): [number, number] => [p.x + nx * (hw - off), p.z + nz * (hw - off)];
    // along the line
    const [dx, dz] = [-p.nz / l, p.nx / l];
    const free = [-reach, 0, reach].every((q) => !insideCover(others, p.x + nx * hw + dx * q, p.y + 1.5, p.z + nz * hw + dz * q));
    return free ? { at, y: p.y, into: [-nx, -nz] as const, d: [dx, dz] as const } : undefined;
  };
  /** A lit sign across the walkway, for both directions. */
  const across = (q: NonNullable<ReturnType<typeof place>>, cell: number) => {
    for (const k of [1, -1]) panel(b, q.at(OFF_WALL + SIGN_SIZE / 2), [q.d[0] * k, q.d[1] * k], SIGN_SIZE / 2, q.y + CROSS_UP, q.y + CROSS_UP + SIGN_SIZE, SQUARE, TUBE_KIND.sign + cell);
  };
  const board = (s: number, side: 1 | -1, [half, high]: readonly [number, number], kind: number, cell: number) => {
    const q = place(s, side, half + 0.3);
    if (!q) return;
    panel(b, q.at(OFF_WALL), q.into, half, q.y, q.y + high, [[-half, 0], [half, 0], [half, high], [-half, high]], kind);
    across(q, cell);
  };
  for (const s of f.exits) {
    board(s, t.fitted!.oneWay ? 1 : -1, EXIT_PANEL, TUBE_KIND.exit, SIGN.man);
    for (const side of [1, -1] as const) board(s + 4, side, CABIN_PANEL, TUBE_KIND.cabin, SIGN.sos);
  }
  for (const s of f.cabins) for (const side of [1, -1] as const) board(s - 1, side, CABIN_PANEL, TUBE_KIND.cabin, SIGN.sos);
  for (const { s, back, on } of f.signs)
    for (const side of [1, -1] as const) {
      const q = place(s - 4, side, 3 * SIGN_SIZE);
      if (!q) continue;
      // for who looks at the left wall the line goes on to the right
      const [left, right] = side > 0 ? [back, on] : [on, back];
      const cells = [[SIGN.arrow, MIRRORED], [distanceCell(left), SQUARE], [SIGN.man, SQUARE], [distanceCell(right), SQUARE], [SIGN.arrow, SQUARE]] as const;
      const [rx, rz] = [q.into[1], -q.into[0]];
      const [x, z] = q.at(OFF_WALL);
      cells.forEach(([cell, corners], i) => panel(b, [x + rx * (i - 2) * SIGN_SIZE, z + rz * (i - 2) * SIGN_SIZE], q.into, SIGN_SIZE / 2, q.y + SIGN_UP, q.y + SIGN_UP + SIGN_SIZE, corners, TUBE_KIND.sign + cell));
    }
}

/**
 * The tubes of a road tile's tunnel lines as one geometry, or undefined
 * without any. Where tubes meet, or a mouth's collar (`collars`) encloses
 * them, they are one space (tunnel-joints.ts): what of a tube's walls lies
 * inside another is not drawn, and a tube's end is closed only where nothing
 * goes on behind it.
 */
export const tubeGeometry = (tubes: readonly Tube[], collars: readonly Cover[] = []): BufferGeometry | undefined => finish(tubeSteps(tubes, collars));

/** The same in steps. */
export function* tubeSteps(tubes: readonly Tube[], collars: readonly Cover[] = []): Steps<BufferGeometry | undefined> {
  const b = new Builder();
  for (const t of tubes) {
    const others = [...tubes.filter((o) => o !== t && meet(o.box, t.box)).map((o) => o.cover), ...collars];
    const kind = t.fitted ? TUBE_KIND.lined : TUBE_KIND.tube;
    yield* sweep(b, t.sec, t.stations, kind, others, t.fitted?.road);
    for (const k of [0, 1] as const) if (goesOn(t, k, collars)) drawWalls(b, endWall(t, k, others), t.stations[k ? t.stations.length - 1 : 0]!, TUBE_KIND.tube);
    if (!t.fitted) continue;
    // (a mouth's collar encloses the tube's end)
    const mouth = (k: 0 | 1) => !t.joint[k] && goesOn(t, k, collars);
    fit(b, t, [mouth(0), mouth(1)], others);
    yield;
  }
  return b.geometry();
}

/**
 * A portal's collar (the tube from the head wall to the portal) and its head
 * wall around the mouth, without what lies inside another bore (`others`: the
 * tubes and the other mouths' collars there), and without the part of its head
 * wall that stands in the way into another mouth (`lanes`).
 */
export const portalGeometry = (portals: readonly TunnelPortal[], others: (p: TunnelPortal) => readonly Cover[] = () => [], lanes: (p: TunnelPortal) => readonly Cover[] = () => []): BufferGeometry | undefined => finish(portalSteps(portals, others, lanes));

/** The same in steps. */
export function* portalSteps(portals: readonly TunnelPortal[], others: (p: TunnelPortal) => readonly Cover[], lanes: (p: TunnelPortal) => readonly Cover[]): Steps<BufferGeometry | undefined> {
  const b = new Builder();
  for (const p of portals) {
    if (p.closed) continue;
    const covers = others(p);
    const { sec, at, inner } = mouthOf(p, covers);
    const collar = collarOf(p);
    const wing = wingOf(p);
    const end = at(COLLAR_IN + (p.reach ?? 0));
    yield* sweep(b, sec, [at(-collar), end], TUBE_KIND.collar, covers);
    drawWalls(b, inner, end, TUBE_KIND.tube);
    // the head wall: a plane at the collar's outer end, pillars beside the mouth and the wall over the arch
    const w = at(-collar);
    const top = w.y + sec.height + wallTopOf(p);
    const hw = sec.halfWidth;
    const roof = drawnRoof(sec);
    const own: Cover = (x, z) => {
      const u = (x - w.x) * w.nx + (z - w.z) * w.nz;
      return Math.abs(u) > hw ? undefined : [w.y - FLOOR, w.y + roof(u)];
    };
    const wall = wallPieces(w, [p.dx, p.dz], -hw - wing, hw + wing, () => w.y - 1.5, () => top, [own, ...covers, ...lanes(p)], sec);
    drawWalls(b, wall, w, TUBE_KIND.headWall);
    // its coping: a slab on top, 0.6 m deep into the hill
    const back = at(-collar + 0.6);
    const c = (u: number, q: typeof w) => b.vertex(q.x + q.nx * u, top, q.z + q.nz * u, u, top - w.y, 0, TUBE_KIND.headWall);
    b.quad(c(-hw - wing, w), c(hw + wing, w), c(hw + wing, back), c(-hw - wing, back));
    yield;
  }
  return b.geometry();
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 vtTube;
varying vec4 vtT;
varying vec3 vtAt;`;

const FRAGMENT_HEAD = /* glsl */ `
varying vec4 vtT;
varying vec3 vtAt;
uniform vec3 vtUnlit;
uniform sampler2D vtSigns;
${HEADLIGHTS_GLSL}
// an emergency exit: a lit green surround, a grey door with a window and a bar; p in metres from the foot of its middle
vec3 vtExit(vec2 p) {
  float x = abs(p.x);
  vec3 col = vec3(0.0, 0.30, 0.13) * (0.75 + 0.25 * smoothstep(2.9, 1.0, p.y));
  // the light around the door
  col = mix(col, vec3(0.25, 1.0, 0.55), 1.0 - smoothstep(0.03, 0.06, abs(max(x - 0.85, p.y - 2.45))));
  if (x < 0.65 && p.y < 2.15) {
    col = vec3(0.46, 0.48, 0.47);
    if (x < 0.18 && p.y > 1.35 && p.y < 1.85) col = vec3(0.75, 0.85, 0.78);
    if (x < 0.5 && abs(p.y - 1.05) < 0.035) col = vec3(0.08);
    if (x > 0.61 || p.y > 2.11) col = vec3(0.10, 0.12, 0.11);
  }
  return col;
}
// a cabin with an emergency phone: an orange frame, the lit room behind glass, the phone and the extinguisher
vec3 vtCabin(vec2 p) {
  float x = abs(p.x);
  if (x > 0.5 || p.y > 2.15 || p.y < 0.12) return vec3(0.85, 0.24, 0.02);
  if (abs(p.x) < 0.025 && p.y < 1.95) return vec3(0.2);
  vec3 col = vec3(0.72, 0.75, 0.70) * (0.75 + 0.25 * smoothstep(0.1, 2.0, p.y));
  if (abs(p.x + 0.25) < 0.11 && abs(p.y - 1.4) < 0.17) col = vec3(0.85, 0.24, 0.02);
  if (abs(p.x - 0.25) < 0.08 && p.y > 0.35 && p.y < 0.9) col = vec3(0.55, 0.02, 0.02);
  return col;
}`;

const FRAGMENT_BODY = /* glsl */ `
  {
    float u = vtT.x;
    float h = vtT.y;
    float s = vtT.z;
    float kind = floor(vtT.w + 0.5);
    // distance to the nearest lamp along the tube, and its light on the walls
    float lampD = abs(mod(s, ${LAMP_SPACING.toFixed(1)}) - ${(LAMP_SPACING / 2).toFixed(1)});
    float pool = 1.0 - smoothstep(0.0, ${(LAMP_SPACING / 2).toFixed(1)}, lampD);
    vec3 col;
    bool lined = abs(kind - 4.0) < 0.5;
    if (kind > 7.5) {
      if (!gl_FrontFacing) discard;
      float cell = kind - 8.0;
      vec2 at = vec2(mod(cell, ${SIGN_COLUMNS.toFixed(1)}), floor(cell / ${SIGN_COLUMNS.toFixed(1)} + 0.01));
      vec2 uv = (at + vec2(0.0, 1.0) + vec2(1.0, -1.0) * clamp(vec2(u, h), 0.01, 0.99)) / ${SIGN_COLUMNS.toFixed(1)};
      col = texture2D(vtSigns, uv).rgb;
    } else if (kind > 4.5) {
      if (!gl_FrontFacing) discard;
      col = kind > 5.5 ? vtCabin(vec2(u, h)) : vtExit(vec2(u, h));
    } else if (kind > 2.5 && !lined) {
      // the outside of a low tunnel's box: weathered concrete
      col = vec3(0.34, 0.33, 0.31);
    } else if (kind > 1.5 && !lined) {
      // the head wall: light concrete with courses
      col = vec3(0.62, 0.60, 0.56) * (0.92 + 0.08 * step(0.5, fract(h / 0.9)));
    } else if (!gl_FrontFacing) {
      // the outside: rock, or concrete for the collar out of the hill
      col = kind > 0.5 && !lined ? vec3(0.55, 0.53, 0.50) : vec3(0.33, 0.31, 0.28) * (0.85 + 0.15 * fract(sin(dot(floor(vec2(s, h) * 0.7), vec2(12.9898, 78.233))) * 43758.5453));
    } else if (h < 0.0) {
      col = vec3(0.13, 0.13, 0.13) * (0.7 + 0.5 * pool);
    } else if (lined && h < 0.02) {
      // the kerb, with a guide light every 25 m, and the walkway behind it
      col = h > 0.008 ? vec3(0.52, 0.51, 0.48) : vec3(0.27, 0.27, 0.26);
      col *= 0.5 + 0.5 * pool;
      if (h > 0.008) col = mix(col, vec3(1.0, 0.97, 0.85) * 1.3, 1.0 - smoothstep(0.08, 0.14, abs(mod(s, 25.0) - 12.5)));
    } else if (lined) {
      // light panels up to 3 m, dirtier near the walkway; bare concrete over them
      float panels = 1.0 - smoothstep(2.98, 3.02, h);
      col = mix(vec3(0.24, 0.235, 0.225), vec3(0.62, 0.62, 0.59) * mix(0.6, 1.0, smoothstep(0.0, 0.9, h)), panels);
      col *= 0.5 + 0.45 * pool;
      // their joints every 3 m, and the rail along their top
      float w = max(fwidth(s), 1e-4);
      col *= 1.0 - 0.3 * panels * clamp((0.02 + 0.5 * w - abs(mod(s, 3.0) - 1.5) ) / w, 0.0, 1.0) * min(1.0, 0.04 / w);
      col *= 1.0 - 0.5 * (1.0 - smoothstep(0.04, 0.07, abs(h - 3.02)));
      float lamp = (1.0 - smoothstep(0.3, 0.45, abs(u))) * (1.0 - smoothstep(0.9, 1.1, lampD)) * step(3.5, h);
      col = mix(col, vec3(1.0, 0.95, 0.82) * 1.6, lamp);
    } else {
      // concrete walls and vault, dirtier near the road, lit in pools under the lamps
      col = vec3(0.40, 0.39, 0.37);
      col *= mix(0.55, 1.0, smoothstep(0.6, 1.3, h));
      col *= 0.4 + 0.5 * pool;
      // panel joints every 6 m
      col *= 1.0 - 0.25 * (1.0 - smoothstep(0.0, 0.06, abs(mod(s, 6.0) - 3.0) - 2.94));
      // the lamp: a bright strip on the crown
      float lamp = (1.0 - smoothstep(0.3, 0.45, abs(u))) * (1.0 - smoothstep(0.9, 1.1, lampD)) * step(2.0, h);
      col = mix(col, vec3(1.0, 0.88, 0.62) * 1.6, lamp);
    }
    bool inside = (kind < 1.5 || kind > 3.5) && gl_FrontFacing;
    diffuseColor.rgb = inside ? col : col * vtUnlit;
    if (vtHeadReach > 0.0) {
      vec3 n = normalize(cross(dFdx(vtAt), dFdy(vtAt)));
      n *= dot(n, cameraPosition - vtAt) < 0.0 ? -1.0 : 1.0;
      // (inside, the lamps outshine most of it)
      diffuseColor.rgb += col * vtHeadlights(vtAt, n) * (inside ? 0.3 : 1.0);
    }
  }`;

/** The one material of the tubes, collars and head walls (unlit, both sides, in the fog). */
export function tunnelMaterial(night: NightUniforms = nightUniforms()): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ color: 0xffffff, side: DoubleSide });
  m.name = 'tunnel';
  const signs = signTexture();
  m.addEventListener('dispose', () => signs.dispose());
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, night, { vtSigns: { value: signs } });
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERTEX_HEAD}`).replace('#include <begin_vertex>', '#include <begin_vertex>\n  vtT = vtTube;\n  vtAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`).replace('#include <color_fragment>', `#include <color_fragment>${FRAGMENT_BODY}`);
  };
  m.customProgramCacheKey = () => 'vt-tunnel';
  return m;
}

/** A mesh of tunnel geometry: casts the sun's shadow (the road and the car inside are in the dark), never culled by a stale box. */
export function tunnelMesh(geometry: BufferGeometry, material: MeshBasicMaterial, name: string): Mesh {
  const m = new Mesh(geometry, material);
  m.name = name;
  m.castShadow = true;
  m.receiveShadow = false;
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  return m;
}
