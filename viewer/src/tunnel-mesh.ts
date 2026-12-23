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
import { BOX_SLAB, BOX_WALL, collarOf, portalSection, roofAt, sectionOutline, tubeSection, wallTopOf, wingOf, type TubeSection, type TunnelPortal } from '../../tools/map/tunnels.ts';
import { HEADLIGHTS_GLSL, headlightUniforms, type NightUniforms } from './headlights.ts';
import type { RoadCentreline } from '../../tools/map/types.ts';

/** Lamps along the crown every this many metres. */
export const LAMP_SPACING = 12;
/** Segments of the arch. */
const ARCH = 10;
/** The floor lies this far under the deck (the road is drawn on it), m. */
const FLOOR = 0.05;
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

/** Left unit normal of the direction (dx, dz) in the world frame (x east, z south). */
const leftOf = (dx: number, dz: number): [number, number] => {
  const l = Math.hypot(dx, dz) || 1;
  return [dz / l, -dx / l];
};

type Station = { x: number; y: number; z: number; nx: number; nz: number; s: number };

const lerpStation = (a: Station, c: Station, t: number): Station => ({ x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t, z: a.z + (c.z - a.z) * t, nx: a.nx + (c.nx - a.nx) * t, nz: a.nz + (c.nz - a.nz) * t, s: a.s + (c.s - a.s) * t });

/** Halvings of a station interval where the walls are partly inside another tube (down to about a thirty-second of it). */
const REFINE_DEPTH = 5;

/**
 * Adds stations where a wall is only partly inside another tube between two
 * stations, so the part that stays is cut along the other tube's edge, not a
 * whole long quad kept or dropped: halves the interval until every wall point
 * is hidden at both ends and in the middle, or at none of them.
 */
function refineStations(ring: readonly (readonly [number, number])[], stations: Station[], hidden: (x: number, y: number, z: number) => boolean): Station[] {
  const hide = (st: Station): boolean[] => ring.map(([u, h]) => h >= 0 && hidden(st.x + st.nx * u, st.y + h, st.z + st.nz * u));
  const out: Station[] = stations.length ? [stations[0]!] : [];
  const between = (a: Station, ha: boolean[], c: Station, hc: boolean[], depth: number): void => {
    if (depth < REFINE_DEPTH) {
      const m = lerpStation(a, c, 0.5);
      const hm = hide(m);
      if (ring.some((_, k) => ha[k] !== hc[k] || ha[k] !== hm[k])) {
        between(a, ha, m, hm, depth + 1);
        between(m, hm, c, hc, depth + 1);
        return;
      }
    }
    out.push(c);
  };
  for (let i = 0; i + 1 < stations.length; i++) between(stations[i]!, hide(stations[i]!), stations[i + 1]!, hide(stations[i + 1]!), 0);
  return out;
}

/**
 * Sweeps the ring along stations (x, y, z, left offset (nx, nz), s) with the ring's quads between them.
 * `hidden`: a wall or vault point that is not drawn (inside another tube); a quad with all four corners hidden is left out.
 */
function sweep(b: Builder, sec: TubeSection, stationsIn: Station[], kind: number, hidden?: (x: number, y: number, z: number) => boolean): void {
  const ring = tubeRing(sec);
  sweepRing(b, ring, ringEdges(ring.length), stationsIn, kind, hidden);
  if (sec.rise > 0) return;
  const shell = shellRing(sec);
  sweepRing(b, shell, shell.slice(1).map((_, k) => [k + 1, k]), stationsIn, TUBE_KIND.shell, hidden);
}

function sweepRing(b: Builder, ring: readonly (readonly [number, number])[], edges: readonly (readonly [number, number])[], stationsIn: Station[], kind: number, hidden?: (x: number, y: number, z: number) => boolean): void {
  const stations = hidden ? refineStations(ring, stationsIn, hidden) : stationsIn;
  let prev: { ids: number[]; hide: boolean[]; at: (readonly [number, number, number])[] } | undefined;
  for (const st of stations) {
    const at = ring.map(([u, h]) => [st.x + st.nx * u, st.y + h, st.z + st.nz * u] as const);
    const ids = ring.map(([u, h], k) => b.vertex(at[k]![0], at[k]![1], at[k]![2], u, h, st.s, kind));
    // the floor and the skirts stay (under the road, level with the other tube's)
    const hide = ring.map(([, h], k) => h >= 0 && !!hidden?.(at[k]![0], at[k]![1], at[k]![2]));
    if (prev) {
      for (const [i, j] of edges) {
        // a quad is left out only where it lies inside the other tube all along: its corners and its middle (a long quad between two stations that each end inside a neighbour's tube is open in between)
        const corners = prev.hide[i] && hide[i] && hide[j] && prev.hide[j];
        const p0 = prev.at[i]!;
        const p1 = at[i]!;
        const p2 = at[j]!;
        const p3 = prev.at[j]!;
        const mid = hidden?.((p0[0] + p1[0] + p2[0] + p3[0]) / 4, (p0[1] + p1[1] + p2[1] + p3[1]) / 4, (p0[2] + p1[2] + p2[2] + p3[2]) / 4);
        if (!(corners && mid)) b.quad(prev.ids[i]!, ids[i]!, ids[j]!, prev.ids[j]!);
      }
    }
    prev = { ids, hide, at };
  }
}

/** Whether (x, y, z) lies inside the tube of `sec` along `stations` (by a margin), between its ends. */
function insideTube(sec: TubeSection, stations: readonly Station[], x: number, y: number, z: number): boolean {
  const m = 0.05;
  for (let i = 0; i + 1 < stations.length; i++) {
    const a = stations[i]!;
    const c = stations[i + 1]!;
    const dx = c.x - a.x;
    const dz = c.z - a.z;
    const l2 = dx * dx + dz * dz;
    if (l2 === 0) continue;
    const t = ((x - a.x) * dx + (z - a.z) * dz) / l2;
    if (t < 0 || t > 1) continue;
    const l = Math.sqrt(l2);
    const u = ((x - a.x) * dz - (z - a.z) * dx) / l;
    if (Math.abs(u) > sec.halfWidth - m) continue;
    const h = y - (a.y + (c.y - a.y) * t);
    if (h > -m && h < roofAt(sec, u) - m) return true;
  }
  return false;
}

/** The stations of a centreline: its points (y is the deck with a profile), left offsets mitred at bends (at most twice), the files' end offsets where given. */
function stationsOf(line: RoadCentreline): Station[] {
  const p = line.points;
  const n = p.length / 3;
  if (n < 2) return [];
  const normals = Array.from({ length: n - 1 }, (_, i) => leftOf(p[i * 3 + 3]! - p[i * 3]!, p[i * 3 + 5]! - p[i * 3 + 2]!));
  let s = 0;
  return Array.from({ length: n }, (_, i) => {
    if (i > 0) s += Math.hypot(p[i * 3]! - p[i * 3 - 3]!, p[i * 3 + 2]! - p[i * 3 - 1]!);
    let o: [number, number];
    const given = i === 0 ? line.endOffsets?.[0] : i === n - 1 ? line.endOffsets?.[1] : undefined;
    if (given) o = [given[0], given[1]];
    else if (i === 0) o = normals[0]!;
    else if (i === n - 1) o = normals[n - 2]!;
    else {
      const a = normals[i - 1]!;
      const c = normals[i]!;
      const mx = a[0] + c[0];
      const mz = a[1] + c[1];
      const l = Math.hypot(mx, mz);
      const k = l < 1e-9 ? 1 : 1 / Math.max((mx * c[0] + mz * c[1]) / l, 0.5);
      o = l < 1e-9 ? c : [(mx / l) * k, (mz / l) * k];
    }
    return { x: p[i * 3]!, y: p[i * 3 + 1]!, z: p[i * 3 + 2]!, nx: o[0], nz: o[1], s };
  });
}

/** Tube ends closer than this, in plan and in height, are one place (a node of the road network), m. */
const JOINT_PLAN = 0.3;
const JOINT_HEIGHT = 0.5;

/**
 * Where a wider tube ends against a narrower one (tunnel lines of different
 * width meet at a node: two carriageway stubs and the line they lead into),
 * the step between the two is closed: a ring of quads from the wide tube's
 * wall and vault to the narrow one's, facing into the wide tube, so the rock
 * behind the step does not show.
 */
function closeJoints(b: Builder, tubes: readonly { sec: TubeSection; stations: Station[] }[]): void {
  const edges: [number, number][] = [];
  const outline = tubeRing({ halfWidth: 1, wallHeight: 1, rise: 1, height: 2 }).length - 4; // the wall and vault points, between the skirts and the floor
  for (let k = 0; k + 1 < outline; k++) edges.push([k + 2, k + 3]);
  for (const t of tubes) {
    const n = t.stations.length;
    // each end with the station next to it: the wide tube's body lies that way
    for (const [end, next] of [[t.stations[0], t.stations[1]], [t.stations[n - 1], t.stations[n - 2]]] as const) {
      if (!end || !next) continue;
      for (const o of tubes) {
        if (o === t || o.sec.halfWidth >= t.sec.halfWidth - 0.05) continue;
        for (const oend of [o.stations[0], o.stations[o.stations.length - 1]]) {
          if (!oend || Math.hypot(oend.x - end.x, oend.z - end.z) > JOINT_PLAN || Math.abs(oend.y - end.y) > JOINT_HEIGHT) continue;
          const wide = tubeRing(t.sec);
          const narrow = tubeRing(o.sec);
          const w = wide.map(([u, h]) => b.vertex(end.x + end.nx * u, end.y + h, end.z + end.nz * u, u, h, end.s, TUBE_KIND.tube));
          const nr = narrow.map(([u, h]) => b.vertex(oend.x + oend.nx * u, oend.y + h, oend.z + oend.nz * u, u, h, oend.s, TUBE_KIND.tube));
          // the front face looks into the wide tube: a point 5 m along it from the end, mid height
          const dx = next.x - end.x;
          const dz = next.z - end.z;
          const dl = Math.hypot(dx, dz) || 1;
          for (const [i, j] of edges) b.quadToward(w[i]!, w[j]!, nr[j]!, nr[i]!, end.x + (dx / dl) * 5, end.y + t.sec.wallHeight / 2, end.z + (dz / dl) * 5);
        }
      }
    }
  }
}

/**
 * The tubes of a road tile's tunnel lines as one geometry, or undefined
 * without any. `covered`: points that another structure encloses (the collar
 * of a merged mouth), where the walls are not drawn either.
 */
export function tubeGeometry(lines: readonly RoadCentreline[], covered?: (x: number, y: number, z: number) => boolean): BufferGeometry | undefined {
  const b = new Builder();
  const tubes = lines.filter((l) => l.tunnel).map((l) => ({ sec: tubeSection(l.width, l.shoulder ?? 0, l.tunnel!.roof), stations: stationsOf(l) }));
  // two tunnel lines in one bore (a carriageway each): the walls of one inside the other are not drawn, so the two read as one wide tunnel
  for (const t of tubes) sweep(b, t.sec, t.stations, TUBE_KIND.tube, (x, y, z) => !!covered?.(x, y, z) || tubes.some((o) => o !== t && insideTube(o.sec, o.stations, x, y, z)));
  closeJoints(b, tubes);
  return b.geometry();
}

/** A portal's collar (the tube from the head wall to the portal) and its head wall around the mouth. */
export function portalGeometry(portals: readonly TunnelPortal[]): BufferGeometry | undefined {
  const b = new Builder();
  for (const p of portals) {
    if (p.closed) continue;
    const sec = portalSection(p);
    const collar = collarOf(p);
    const wing = wingOf(p);
    const [nx, nz] = leftOf(p.dx, p.dz);
    const at = (a: number) => ({ x: p.x + p.dx * a, y: p.y + p.grade * a, z: p.z + p.dz * a, nx, nz, s: a });
    sweep(b, sec, [at(-collar), at(0.3 + (p.reach ?? 0))], TUBE_KIND.collar);
    // the head wall: a plane at the collar's outer end, pillars beside the mouth and the wall over the arch
    const w = at(-collar);
    const top = sec.height + wallTopOf(p);
    const v = (u: number, h: number) => b.vertex(w.x + nx * u, w.y + h, w.z + nz * u, u, h, 0, TUBE_KIND.headWall);
    const hw = sec.halfWidth;
    const rect = (u0: number, u1: number, h0: number, h1: number) => b.quad(v(u0, h0), v(u1, h0), v(u1, h1), v(u0, h1));
    rect(-hw - wing, -hw, -1.5, top);
    rect(hw, hw + wing, -1.5, top);
    // a sill under the floor's edge, where the ground in front lies a little lower (the sky would show there)
    rect(-hw, hw, -1.5, -FLOOR);
    const arch = sectionOutline(sec, ARCH).slice(1, -1);
    for (let k = 0; k + 1 < arch.length; k++) {
      const [u0, h0] = arch[k]!;
      const [u1, h1] = arch[k + 1]!;
      b.quad(v(u0, h0), v(u1, h1), v(u1, top), v(u0, top));
    }
    // its coping: a slab on top, 0.6 m deep into the hill
    const back = at(-collar + 0.6);
    const c = (u: number, q: typeof w) => b.vertex(q.x + nx * u, q.y + top, q.z + nz * u, u, top, 0, TUBE_KIND.headWall);
    b.quad(c(-hw - wing, w), c(hw + wing, w), c(hw + wing, back), c(-hw - wing, back));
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
export function tunnelMaterial(night: NightUniforms = { ...headlightUniforms(), vtUnlit: { value: new Vector3(1, 1, 1) } }): MeshBasicMaterial {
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
