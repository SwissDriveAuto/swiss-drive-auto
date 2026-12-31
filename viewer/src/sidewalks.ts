/**
 * Kerbs and raised pavements along the streets of a town, near the camera (street-life.ts draws them with the rest of
 * a street). The land cover says where a pavement is (`StreetGround.paved`), but only to a metre or two; here it gets
 * the sharp edge of a kerb beside the street, stands `KERB.height` above it, and slopes down to the ground at its outer
 * edge, so there is no step. A row of setts lies at the foot of the kerb and leads the rain away: the gutter.
 *
 * - **Along a street:** in pieces of about 3 m, on both sides, as wide as the ground is paved and free, at most 2.7 m.
 * - **Around a junction:** along the edge of its patch from one street to the next.
 * - **Drawn only:** a vehicle rolls over them, and nothing about them counts in a race.
 */
import { BufferAttribute, BufferGeometry, MeshLambertMaterial, type Texture } from 'three';
import { ROAD_SHOULDERS } from '../../tools/map/types.ts';
import { PAVEMENT_GLSL } from './ground-material.ts';
import { PHOTO_GLSL, photoLayer, photoScale, photoUniforms } from './photo-surfaces.ts';
import { RoadNetwork, type Segment } from './roadnet.ts';

/** A kerb stone's width and height above the street, m. */
export const KERB = { width: 0.16, height: 0.1 };
/** The gutter: its width, from the kerb to just beside the painted edge line, its height (the map draws a street 0.03 m above its line) and the length of its setts, m. */
const GUTTER = { width: 0.17, height: 0.04, sett: 0.2 };
/** The share of pavement from which a spot counts as paved. */
export const PAVED = 0.4;
/** Where the ground is asked for how wide a pavement is, from the edge of the street (its shoulder still counts as street), m, and how far it goes past the last good one. */
const PROBES = [0.9, 1.4, 1.9, 2.4];
const PAST = 0.3;
/** What must be free around such a place, m. */
const ROOM = 0.25;
/** A pavement between a street and a wall is at least so wide, m. */
const NARROW = 0.45;
/** The length of a piece, about, m. */
const PIECE = 3;

/** The land beside a street at a point: the paved share, and the distance to the nearest building or road, m. */
export interface StreetGround {
  paved: number;
  clear: number;
}

/** A point on the edge of a street. */
interface Edge {
  x: number;
  y: number;
  z: number;
  /** Away from the street: a step of one metre in plan. */
  nx: number;
  nz: number;
  /** How far along the street, m: the joints of the stones go by it. */
  along: number;
  /** The height of the street where the gutter begins. */
  inner: number;
}

/** One end of a piece. */
interface End extends Edge {
  /** How far the pavement goes out from the street, m (0: none), and the height of its outer edge. */
  wide: number;
  out: number;
}

/** A piece of kerb with the pavement behind it; (x, y, z): its middle. */
export interface Kerb {
  x: number;
  y: number;
  z: number;
  a: End;
  b: End;
}

export type WallFrom = (x: number, y: number, z: number, dx: number, dz: number, most: number) => number | undefined;

export interface KerbSource {
  roads: Pick<RoadNetwork, 'forEachNear' | 'junctionAt' | 'forEachJunction' | 'edgeOf' | 'surfaceOn'>;
  ground(x: number, z: number): StreetGround | undefined;
  /**
   * How far it is from a point to the first wall in a direction, as a multiple of it, at most `most`; undefined while the
   * buildings there are not known. `ground` takes a building as its box, which can reach over a street and its pavement.
   */
  wallFrom?: WallFrom | undefined;
  terrain(x: number, z: number): number | undefined;
}

/** The streets within `r` m of a place (without the tunnels under it), looked for when somebody asks. */
function streetsNear({ roads }: KerbSource, x: number, z: number, r: number): () => readonly Segment[] {
  let found: Segment[] | undefined;
  return () => {
    if (found) return found;
    const near: Segment[] = (found = []);
    roads.forEachNear(x, z, r, (s) => void (s.tunnel || near.push(s)));
    return near;
  };
}

/** How far the ground is paved and free from a point on the edge of a street, m; `streets`: those around it. */
function wideAt({ ground, wallFrom, roads }: KerbSource, { x, y, z, nx, nz }: Edge, streets: () => readonly Segment[]): number {
  let wide = 0;
  let wall: number | undefined;
  const open = (d: number): boolean =>
    streets().every((s) => {
      const { t, distance } = RoadNetwork.project(s, x + nx * d, z + nz * d);
      return distance > roads.edgeOf(s, t);
    });
  for (const d of PROBES) {
    const g = ground(x + nx * d, z + nz * d);
    if (!g || g.paved < PAVED) break;
    if (g.clear < ROOM) {
      // something is near, or only the corner of a building's box: what matters are its walls and the other streets
      wall ??= wallFrom?.(x, y, z, nx, nz, PROBES.at(-1)! + ROOM) ?? 0;
      if (wall < d + ROOM) return wall >= NARROW && open(wall / 2) && open(wall) ? wall : wide;
      if (!open(d + PAST)) break;
    }
    wide = d + PAST;
  }
  return wide;
}

/** An end of a piece on the edge of a street, with a pavement `wide` m wide. */
function endOf(src: KerbSource, p: Edge, wide: number): End {
  const y = wide ? src.terrain(p.x + p.nx * wide, p.z + p.nz * wide) : undefined;
  return { ...p, wide, out: Math.min(Math.max(y ?? p.y, p.y - 0.4), p.y + 0.8) + 0.02 };
}
const pieceOf = (a: End, b: End): Kerb => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, a, b });
/** The land cover is coarse: the width of a pavement at a point between two others, evened out. */
const even = (before: number | undefined, wide: number, after: number | undefined): number => (wide && before && after ? (before + 2 * wide + after) / 4 : wide);

/** Whether (x, z) lies in a junction's patch (its middle, then its ring; x, y, z each). */
function inPatch(patch: ArrayLike<number>, x: number, z: number): boolean {
  let inside = false;
  const n = patch.length / 3 - 1;
  for (let k = 0, j = n - 1; k < n; j = k++) {
    const [ax, az, bx, bz] = [patch[3 + 3 * k]!, patch[5 + 3 * k]!, patch[3 + 3 * j]!, patch[5 + 3 * j]!];
    if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside;
  }
  return inside;
}

/** The kerbs on both sides of a street's segment, up to the junctions at its ends: the pieces whose middle is `wanted`. */
export function kerbsAlong(src: KerbSource, s: Segment, wanted: (x: number, z: number) => boolean): Kerb[] {
  const { roads } = src;
  const n = Math.max(1, Math.round(s.length / PIECE));
  const streets = streetsNear(src, (s.ax + s.bx) / 2, (s.az + s.bz) / 2, s.length / 2 + s.half + 5);
  const out: Kerb[] = [];
  for (const side of [1, -1]) {
    const at = (t: number): Edge => {
      const [mx, mz] = [side * (s.ma[0] + (s.mb[0] - s.ma[0]) * t), side * (s.ma[1] + (s.mb[1] - s.ma[1]) * t)];
      const u = roads.edgeOf(s, t);
      return { x: s.ax + (s.bx - s.ax) * t + mx * u, y: roads.surfaceOn(s, t, side * u), z: s.az + (s.bz - s.az) * t + mz * u, nx: mx, nz: mz, along: s.s0 + t * s.length, inner: roads.surfaceOn(s, t, side * (u - GUTTER.width)) };
    };
    // where its middle is in a junction the street is not drawn: the patch there can be narrower than the street
    const free = (t: number): boolean => {
      const p = at(t);
      return roads.junctionAt(p.x, p.z) === undefined && roads.junctionAt(s.ax + (s.bx - s.ax) * t, s.az + (s.bz - s.az) * t) === undefined;
    };
    /** Whether the street is there, and how wide its pavement is, after each piece. */
    const [opens, widths] = [new Map<number, boolean>(), new Map<number, number>()];
    const open = (i: number): boolean => opens.get(i) ?? (opens.set(i, free(i / n)), opens.get(i)!);
    const wide = (i: number): number | undefined => {
      if (i < 0 || i > n || !open(i)) return undefined;
      const known = widths.get(i);
      if (known !== undefined) return known;
      const w = wideAt(src, at(i / n), streets);
      widths.set(i, w);
      return w;
    };
    const end = (i: number): End => endOf(src, at(i / n), even(wide(i - 1), wide(i)!, wide(i + 1)));
    /** Where the edge of a junction crosses the piece from a place on the street to one on the junction. */
    const last = (on: number, off: number): End => {
      let [a, b] = [on / n, off / n];
      for (let k = 0; k < 9; k++) {
        const m = (a + b) / 2;
        if (free(m)) a = m;
        else b = m;
      }
      const p = at(a);
      return endOf(src, p, wideAt(src, p, streets));
    };
    for (let i = 0; i < n; i++) {
      const middle = at((i + 0.5) / n);
      if (!wanted(middle.x, middle.z) || (!open(i) && !open(i + 1))) continue;
      const a = open(i) ? end(i) : last(i + 1, i);
      const b = open(i + 1) ? end(i + 1) : last(i, i + 1);
      if (a.wide && b.wide) out.push(pieceOf(a, b));
    }
  }
  return out;
}

/** The kerbs around a junction's patch (its middle, then its ring; x, y, z each), between the mouths of its streets. */
export function kerbsAround(src: KerbSource, patch: ArrayLike<number>): Kerb[] {
  const n = patch.length / 3 - 1;
  const p = (k: number): [number, number, number] => {
    const o = 3 * (1 + (((k % n) + n) % n));
    return [patch[o]!, patch[o + 1]!, patch[o + 2]!];
  };
  /** The unit vector out of the patch at the side from corner k to the next. */
  const outOf = (k: number): [number, number] => {
    const [ax, , az] = p(k);
    const [bx, , bz] = p(k + 1);
    const l = Math.hypot(bx - ax, bz - az) || 1;
    const [nx, nz] = [(bz - az) / l, -(bx - ax) / l];
    const sign = Math.sign(((ax + bx) / 2 - patch[0]!) * nx + ((az + bz) / 2 - patch[2]!) * nz) || 1;
    return [nx * sign, nz * sign];
  };
  /** The unit vector along the mouth of a street from one corner to the next; undefined where they are the same. */
  const across = (from: number, to: number): [number, number] | undefined => {
    const [ax, , az] = p(from);
    const [bx, , bz] = p(to);
    const l = Math.hypot(bx - ax, bz - az);
    return l < 0.5 ? undefined : [(bx - ax) / l, (bz - az) / l];
  };
  /** Whether a street goes on beyond that side. */
  const mouth = Array.from({ length: n }, (_, k) => {
    const [ax, , az] = p(k);
    const [bx, , bz] = p(k + 1);
    const [nx, nz] = outOf(k);
    const [x, z] = [(ax + bx) / 2 + nx * 0.2, (az + bz) / 2 + nz * 0.2];
    let on = Math.hypot(bx - ax, bz - az) < 0.05;
    src.roads.forEachNear(x, z, 0.5, (s) => {
      if (on || s.tunnel) return;
      // (a street that comes in here is drawn as the patch, not beside it)
      const at = RoadNetwork.project(s, x, z);
      on = at.distance < s.half + 0.3 && !inPatch(patch, at.x, at.z);
    });
    return on;
  });
  const start = mouth.indexOf(true);
  if (start < 0) return [];
  const streets = streetsNear(src, patch[0]!, patch[2]!, Math.max(...Array.from({ length: n }, (_, k) => Math.hypot(p(k)[0] - patch[0]!, p(k)[2] - patch[2]!))) + 5);
  const out: Kerb[] = [];
  for (let i = 1; i <= n; i++) {
    const first = start + i;
    if (mouth[first % n]) continue;
    let last = first;
    while (last + 1 < start + n && !mouth[(last + 1) % n]) last++;
    // the ring runs along the outside of the shoulder; the kerb stands at the edge of the road
    let along = 0;
    const points: Edge[] = [];
    for (let k = first; k <= last + 1; k++) {
      const [x, y, z] = p(k);
      const one = outOf(k > last ? k - 1 : k);
      const other = outOf(k === first ? k : k - 1);
      const [mx, mz] = [one[0] + other[0], one[1] + other[1]];
      const half = (mx * mx + mz * mz) / 2;
      // where a street begins, straight out of it, so that this kerb meets the one along the street (else mitred, but not far out of a sharp corner)
      const [nx, nz] = (k === first ? across(k - 1, k) : k > last ? across(k + 1, k) : undefined) ?? (half < 0.3 ? one : [mx / half, mz / half]);
      const at = { x: x - nx * ROAD_SHOULDERS.paved, y, z: z - nz * ROAD_SHOULDERS.paved, inner: y + (patch[1]! - y) * Math.min(1, GUTTER.width / Math.max(0.1, Math.hypot(patch[0]! - x, patch[2]! - z))) };
      const from = points.at(-1);
      const step = from ? Math.hypot(at.x - from.x, at.z - from.z) : 0;
      // (long sides in pieces, as along the streets)
      const parts = Math.max(1, Math.round(step / PIECE));
      for (let j = 1; from && j < parts; j++) {
        const t = j / parts;
        const n1 = outOf(k - 1);
        points.push({ x: from.x + (at.x - from.x) * t, y: from.y + (y - from.y) * t, z: from.z + (at.z - from.z) * t, nx: n1[0], nz: n1[1], along: along + step * t, inner: from.inner + (at.inner - from.inner) * t });
      }
      along += step;
      points.push({ ...at, nx, nz, along });
    }
    const widths = points.map((q) => wideAt(src, q, streets));
    const ends = points.map((q, j) => endOf(src, q, even(widths[j - 1], widths[j]!, widths[j + 1])));
    for (let j = 1; j < ends.length; j++) if (ends[j - 1]!.wide && ends[j]!.wide) out.push(pieceOf(ends[j - 1]!, ends[j]!));
    i += last - first;
  }
  return out;
}

/** The outline of a kerb across the street at one end: how far out, how high above the street, whether kerb stone (0), slabs (1) or gutter (2), and where it looks (out, up). */
const OUTLINE = (e: End): [number, number, number, number, number][] => [
  [-GUTTER.width, e.inner - e.y + GUTTER.height, 2, 0, 1],
  [0, GUTTER.height, 2, 0, 1],
  [0, -0.08, 0, -1, 0.05],
  [0, KERB.height - 0.02, 0, -0.95, 0.3],
  [0.02, KERB.height, 0, -0.35, 0.94],
  [KERB.width, KERB.height, 0, 0, 1],
  [KERB.width, KERB.height - 0.005, 1, 0, 1],
  [Math.max(e.wide, KERB.width), e.out - e.y, 1, 0, 1],
];
const POINTS = 8;
/** Which of them are joined by a face. */
const FACES = [0, 2, 3, 4, 6];

/**
 * All pieces as one shape. `vtKerb`: how far out of the street, how far along it, stone (1), slabs (2) or gutter (3), below
 * 0 where the pavement is on the left as seen from above along the street, and the street's bearing (radians from east to south).
 */
export function kerbShape(kerbs: readonly Kerb[]): BufferGeometry {
  const count = kerbs.length * 2 * POINTS;
  const position = new Float32Array(count * 3);
  const normal = new Int8Array(count * 4);
  const own = new Float32Array(count * 4);
  const index = new Uint32Array(kerbs.length * FACES.length * 6);
  let i = 0;
  kerbs.forEach(({ a, b }, k) => {
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const [dx, dz] = [(b.x - a.x) / length, (b.z - a.z) / length];
    const bearing = Math.atan2(dz, dx);
    const turned = a.nz * dx - a.nx * dz < 0;
    for (const e of [a, b]) {
      // (in a bend the way out is longer than 1, the light needs only where it points)
      const [outX, outZ] = [e.nx, e.nz].map((v) => (120 * v) / (Math.hypot(e.nx, e.nz) || 1)) as [number, number];
      for (const [u, up, slab, nOut, nUp] of OUTLINE(e)) {
        const [x, z] = [e.x + e.nx * u, e.z + e.nz * u];
        position.set([x, e.y + up, z], i * 3);
        // (the stones lie square to the piece, also where its ends are cut askew in a bend)
        const along = a.along + (x - a.x) * dx + (z - a.z) * dz;
        const across = Math.abs((x - a.x) * dz - (z - a.z) * dx);
        normal.set([outX * nOut, nUp * 120, outZ * nOut], i * 4);
        own.set([slab === 2 ? u : slab ? across : u + Math.min(0, up - KERB.height), along, (turned ? -1 : 1) * (1 + slab), bearing], i * 4);
        i++;
      }
    }
    const o = k * 2 * POINTS;
    FACES.forEach((f, j) => {
      const [p, q, r, s] = [o + f, o + f + 1, o + f + 1 + POINTS, o + f + POINTS];
      index.set(turned ? [p, r, q, p, s, r] : [p, q, r, p, r, s], (k * FACES.length + j) * 6);
    });
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('normal', new BufferAttribute(normal, 4, true));
  g.setAttribute('vtKerb', new BufferAttribute(own, 4));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

const COLOUR = /* glsl */ `#include <color_fragment>
  {
    float dist = length(vtKerbAt - cameraPosition);
    float gutter = step(2.5, abs(vtKerbOwn.z));
    float slabs = step(1.5, abs(vtKerbOwn.z)) - gutter;
    vec2 at = vtKerbOwn.yx;
    vec4 photo = vtPhotoAt(mix(${photoLayer('asphalt')}, ${photoLayer('slabs')}, slabs), at * mix(1.1, ${photoScale('slabs')}, slabs));
    float macro = texture2D(vtDetB, vtKerbAt.xz * (1.0 / 730.0)).b;
    // the stones of the kerb: a metre each, their edge worn, dirt where the street meets them
    float stone = fract(sin(floor(at.x) * 12.9898) * 43758.5453);
    float px = max(fwidth(at.x), 0.004);
    float joint = (1.0 - smoothstep(0.004, 0.004 + px, 0.5 - abs(fract(at.x) - 0.5))) * smoothstep(0.12, 0.03, px);
    vec3 kerb = vec3(0.30, 0.295, 0.28) * (0.88 + 0.24 * stone) * mix(1.0, 0.45 + 0.55 * photo.x, vtPhotoOn) * (1.0 - 0.5 * joint);
    kerb *= mix(0.55, 1.0, smoothstep(-0.085, -0.03, at.y)) * (1.0 + 0.12 * smoothstep(0.03, 0.0, abs(at.y)));
    // the setts of the gutter: each a little different, with sand and dirt in the joints and along the foot of the kerb
    vec2 sett = vec2(at.x / ${GUTTER.sett.toFixed(2)}, at.y / ${GUTTER.width.toFixed(2)} + 1.0);
    float one = fract(sin(floor(sett.x) * 78.233) * 43758.5453);
    vec2 rim = (0.5 - abs(vec2(fract(sett.x), sett.y) - 0.5)) * vec2(${GUTTER.sett.toFixed(2)}, ${GUTTER.width.toFixed(2)});
    float gap = smoothstep(0.016 + px, 0.004, min(rim.x, rim.y)) * smoothstep(0.1, 0.02, px);
    vec3 row = vec3(0.225, 0.22, 0.21) * (0.78 + 0.44 * one) * mix(1.0, 0.45 + 0.55 * photo.x, vtPhotoOn) * (0.9 + 0.2 * macro);
    row = mix(row, vec3(0.075, 0.07, 0.06), 0.75 * gap);
    row *= mix(0.62, 1.0, smoothstep(0.0, -0.06, at.y));
    diffuseColor.rgb = mix(mix(kerb, row, gutter), vtPavement(at, dist, photo, macro, 0.5), slabs);
    float bearing = vtKerbOwn.w;
    vec2 relief = photo.yz * vtPhotoOn * (0.8 - 0.4 * (1.0 - slabs));
    vtKerbSlope = vec2(cos(bearing), sin(bearing)) * relief.x + sign(vtKerbOwn.z) * vec2(-sin(bearing), cos(bearing)) * relief.y;
  }`;

/** The material of kerbs and pavements; `detail`: the ground's noise (`GroundLook.detailB`), once it is there. */
export function kerbMaterial(detail: { value: Texture | null }): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ name: 'kerbs', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, photoUniforms(), { vtDetB: detail });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 vtKerb;\nvarying vec4 vtKerbOwn;\nvarying vec3 vtKerbAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vtKerbOwn = vtKerb;\n  vtKerbAt = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vtKerbOwn;\nvarying vec3 vtKerbAt;\nuniform sampler2D vtDetB;\nvec2 vtKerbSlope = vec2(0.0);\n${PHOTO_GLSL}\n${PAVEMENT_GLSL}`)
      .replace('#include <color_fragment>', COLOUR)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = normalize(normal + (viewMatrix * vec4(vtKerbSlope.x, 0.0, vtKerbSlope.y, 0.0)).xyz);');
  };
  m.customProgramCacheKey = () => 'vt-kerbs';
  return m;
}
