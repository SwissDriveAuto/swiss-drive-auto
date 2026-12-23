/**
 * The look of the road tunnels (spec v0.24): the tube along each tunnel line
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
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { BOX_SLAB, BOX_WALL, COLLAR_IN, collarOf, sectionOutline, wallTopOf, wingOf, type TubeSection, type TunnelPortal } from '../../tools/map/tunnels.ts';
import { HEADLIGHTS_GLSL, nightUniforms, type NightUniforms } from './headlights.ts';
import { ARCH, coversIn, drawnRoof, endWall, FLOOR, goesOn, insideCover, meet, mouthOf, wallPieces, type Cover, type Station, type Tube, type WallPiece } from './tunnel-joints.ts';

/** Lamps along the crown every this many metres. */
export const LAMP_SPACING = 12;
/** The skirt beyond each wall: how far out and down, m. */
const SKIRT_OUT = 1.6;
const SKIRT_DOWN = 0.6;
/** The walls of a low tunnel's box go this far down on the outside, m (a little further than the terrain's opening). */
const SHELL_DOWN = 1.6;

/** `vtTube.w`: what a vertex belongs to. */
export const TUBE_KIND = { tube: 0, collar: 1, headWall: 2, shell: 3 } as const;

/** The closed ring of the cross-section as (u, h): the skirt and the floor's right end, up the right wall, over the arch, down the left wall, the left skirt; the floor closes it. u is left positive. */
export function tubeRing(sec: TubeSection): [number, number][] {
  const hw = sec.halfWidth;
  // under a box the skirt stays inside its walls
  const [out, down] = sec.rise === 0 ? [BOX_WALL, SHELL_DOWN] : [SKIRT_OUT, SKIRT_DOWN];
  return [[-hw - out, -down], [-hw, -FLOOR], ...sectionOutline(sec, ARCH), [hw, -FLOOR], [hw + out, -down]];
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
function* sweep(b: Builder, sec: TubeSection, stations: Station[], kind: number, others: readonly Cover[] = []): Steps {
  const ring = tubeRing(sec);
  yield* sweepRing(b, ring, ringEdges(ring.length), stations, kind, others);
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
    yield* sweep(b, t.sec, t.stations, TUBE_KIND.tube, others);
    for (const k of [0, 1] as const) if (goesOn(t, k, collars)) drawWalls(b, endWall(t, k, others), t.stations[k ? t.stations.length - 1 : 0]!, TUBE_KIND.tube);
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
${HEADLIGHTS_GLSL}`;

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
    if (kind > 2.5) {
      // the outside of a low tunnel's box: weathered concrete
      col = vec3(0.34, 0.33, 0.31);
    } else if (kind > 1.5) {
      // the head wall: light concrete with courses
      col = vec3(0.62, 0.60, 0.56) * (0.92 + 0.08 * step(0.5, fract(h / 0.9)));
    } else if (!gl_FrontFacing) {
      // the outside: rock, or concrete for the collar out of the hill
      col = kind > 0.5 ? vec3(0.55, 0.53, 0.50) : vec3(0.33, 0.31, 0.28) * (0.85 + 0.15 * fract(sin(dot(floor(vec2(s, h) * 0.7), vec2(12.9898, 78.233))) * 43758.5453));
    } else if (h < 0.0) {
      col = vec3(0.13, 0.13, 0.13) * (0.7 + 0.5 * pool);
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
    bool inside = kind < 1.5 && gl_FrontFacing;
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
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, night);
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
