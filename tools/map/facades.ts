/**
 * Facade attributes of a building's wall mesh (`tools/map/README.md` "Layout",
 * Facades; the format is in facade-style.ts): the wall triangles are grouped into facades (coplanar
 * triangles of the same vertical plane that touch along the wall), and every
 * vertex gets its position along its facade and above the building's lowest
 * wall point, the facade's length, the ground line under it, the shape of its
 * top edge and the building's style. The viewer draws windows, doors,
 * shutters, the plinth and the cornice from these in its shader, in
 * wall-local coordinates, so nothing slides across corners.
 *
 * swissBUILDINGS3D delivers walls as triangles, so a facade's outline is
 * recovered from them: per facade its top and bottom are sampled along u and
 * fitted by the model of facade-style.ts (top: eaves at both ends rising to a
 * ridge; bottom: a straight ground line), conservatively where the fit is poor
 * (no window may poke above the real top edge).
 */
import { distToSegment, pointInPolygon } from '../house/geometry.ts';
import type { Mesh } from '../house/mesh.ts';
import { packAirport, type AirportStyle } from './airport-style.ts';
import type { Vec2 } from '../house/types.ts';
import { hash32 } from './colours.ts';
import { chooseMaterial, CHURCH_WALL, CHURCH_WINDOW_SHARE, churchMaterial, CLOCK, clockRadius, FACADE_UNIT, facadeDetails, facadeTone, grandStoreyCode, materialCode, packStyle, storeyCode, type FacadeMaterial, type Rgb } from './facade-style.ts';

/** Facades shorter than this get no windows (the shader also needs room for margins). */
const MIN_LENGTH = 1.5;
/** Triangles whose normal is steeper than this (|n.y|) are not part of a facade. */
const MAX_TILT = 0.3;
/** Same plane: normals within about 18° (thin slivers have rough normals) and every corner within this distance of the plane, m. */
const PLANE_COS = 0.95;
const PLANE_OFFSET = 0.15;
/** Triangles of one plane closer than this along the wall belong to one facade, m. */
const GAP = 0.1;
/** Walls of a church lower than this do not count as a part of its facade, m: the foot of a tower lies in the plane of the wall beside it. */
const CHURCH_LOW = 3;
/** A wall of a church tower lies within this distance of the tower's outline, m (the outline can be that of the narrower top). */
const TOWER_REACH = 1;

export interface Facade {
  /** The facade's frame: horizontal unit direction along the wall, offset of u = 0. */
  dir: [number, number];
  u0: number;
  length: number;
  /** Top edge: eave, ridge position and height (above the building's lowest wall point). */
  eave: number;
  ridgeU: number;
  ridge: number;
  /** Ground line: its height at u = 0 and u = length; `fits` when the real bottom is within 0.3 m of the line. */
  bottom: [number, number];
  fits: boolean;
  /** Bottom profile samples [u, height] (used per vertex where the line does not fit). */
  profile: [number, number][];
  triangles: number[];
}

export interface FacadeResult {
  facades: Facade[];
  /** The building's lowest wall point, m. */
  base: number;
  /** Length-weighted median eave height above the base, m. */
  eave: number;
}

/** Height range of triangle (a, b, c) in (u, y) at u, or undefined when u is outside it. */
function spanAt(p: readonly [number, number][], u: number): [number, number] | undefined {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < 3; i++) {
    const a = p[i]!;
    const b = p[(i + 1) % 3]!;
    const [u0, u1] = a[0] <= b[0] ? [a, b] : [b, a];
    if (u < u0[0] - 1e-6 || u > u1[0] + 1e-6) continue;
    const y = u1[0] - u0[0] < 1e-6 ? Math.max(u0[1], u1[1]) : u0[1] + ((u - u0[0]) / (u1[0] - u0[0])) * (u1[1] - u0[1]);
    const y2 = u1[0] - u0[0] < 1e-6 ? Math.min(u0[1], u1[1]) : y;
    lo = Math.min(lo, y2);
    hi = Math.max(hi, y);
  }
  return hi >= lo ? [lo, hi] : undefined;
}

/** Groups the wall triangles of one building into facades and fits their outlines; heights count from `floor`, else from the walls' lowest point. What is lower than `low` does not count at the ends of a facade. */
export function findFacades(walls: Mesh, floor?: number, low = 0): FacadeResult {
  const P = walls.positions;
  const N = walls.normals;
  const I = walls.indices;
  let base = floor ?? Infinity;
  if (floor === undefined) for (let i = 1; i < P.length; i += 3) base = Math.min(base, P[i]!);
  // planes are found around the building's first vertex (far from the origin a small error of a sliver's normal would move its plane by metres)
  const cx = P[0] ?? 0;
  const cz = P[2] ?? 0;
  const tris: { t: number; nx: number; nz: number; area: number }[] = [];
  for (let t = 0; t < I.length / 3; t++) {
    const [a, b, c] = [I[t * 3]! * 3, I[t * 3 + 1]! * 3, I[t * 3 + 2]! * 3];
    const ux = P[b]! - P[a]!;
    const uy = P[b + 1]! - P[a + 1]!;
    const uz = P[b + 2]! - P[a + 2]!;
    const vx = P[c]! - P[a]!;
    const vy = P[c + 1]! - P[a + 1]!;
    const vz = P[c + 2]! - P[a + 2]!;
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    const h = Math.hypot(N[a]!, N[a + 2]!);
    if (Math.abs(N[a + 1]!) > MAX_TILT || h < 1e-6 || area < 1e-4) continue;
    tris.push({ t, nx: N[a]! / h, nz: N[a + 2]! / h, area });
  }
  // the largest triangles define the planes; a triangle joins a plane facing about the same way with all its corners on it
  tris.sort((p, q) => q.area - p.area);
  const planes: { nx: number; nz: number; d: number; tris: number[] }[] = [];
  const off = (i: number, nx: number, nz: number) => (P[i]! - cx) * nx + (P[i + 2]! - cz) * nz;
  for (const x of tris) {
    const corners = [I[x.t * 3]! * 3, I[x.t * 3 + 1]! * 3, I[x.t * 3 + 2]! * 3];
    const plane = planes.find((p) => p.nx * x.nx + p.nz * x.nz > PLANE_COS && corners.every((i) => Math.abs(off(i, p.nx, p.nz) - p.d) < PLANE_OFFSET));
    if (plane) plane.tris.push(x.t);
    else planes.push({ nx: x.nx, nz: x.nz, d: off(corners[0]!, x.nx, x.nz), tris: [x.t] });
  }
  const facades: Facade[] = [];
  for (const plane of planes) {
    // along the wall: the normal turned a quarter to the left (seen from outside, u grows to the right)
    const dir: [number, number] = [-plane.nz, plane.nx];
    const tri = plane.tris.map((t) => {
      const pts = [0, 1, 2].map((k) => {
        const i = I[t * 3 + k]! * 3;
        return [P[i]! * dir[0] + P[i + 2]! * dir[1], P[i + 1]! - base] as [number, number];
      });
      return { t, pts, lo: Math.min(...pts.map((p) => p[0])), hi: Math.max(...pts.map((p) => p[0])) };
    });
    tri.sort((a, b) => a.lo - b.lo);
    // split where the triangles leave a gap along the wall
    let group: typeof tri = [];
    let end = -Infinity;
    const flush = () => {
      if (group.length) facades.push(fitFacade(dir, group, low));
      group = [];
    };
    for (const x of tri) {
      if (x.lo > end + GAP) flush();
      group.push(x);
      end = Math.max(end, x.hi);
    }
    flush();
  }
  // the building's eave: the length-weighted median of its facades' eaves
  const real = facades.filter((f) => f.length >= MIN_LENGTH).sort((a, b) => a.eave - b.eave);
  const total = real.reduce((s, f) => s + f.length, 0);
  let acc = 0;
  let eave = real[0]?.eave ?? 0;
  for (const f of real) {
    acc += f.length;
    eave = f.eave;
    if (acc >= total / 2) break;
  }
  return { facades, base, eave };
}

function fitFacade(dir: [number, number], group: { t: number; pts: [number, number][]; lo: number; hi: number }[], low: number): Facade {
  let u0 = Math.min(...group.map((g) => g.lo));
  const u1 = Math.max(...group.map((g) => g.hi));
  let length = u1 - u0;
  const n = Math.max(2, Math.min(160, Math.ceil(length / 0.25) + 1));
  let samples: { u: number; top: number; bottom: number }[] = [];
  for (let k = 0; k < n; k++) {
    // just inside the ends, so a vertical edge counts once
    const u = u0 + Math.min(length - 0.01, Math.max(0.01, (k / (n - 1)) * length));
    let top = -Infinity;
    let bottom = Infinity;
    for (const g of group) {
      if (u < g.lo - 1e-6 || u > g.hi + 1e-6) continue;
      const s = spanAt(g.pts, u);
      if (!s) continue;
      top = Math.max(top, s[1]);
      bottom = Math.min(bottom, s[0]);
    }
    if (top > -Infinity) samples.push({ u: u - u0, top, bottom });
  }
  if (low) {
    // the widest stretch that is high enough
    let best: typeof samples = [];
    for (let from = 0, k = 0; k <= samples.length; k++) {
      if (k < samples.length && samples[k]!.top - samples[k]!.bottom >= low) continue;
      if (k - from > best.length) best = samples.slice(from, k);
      from = k + 1;
    }
    if (best.length > 1 && best.length < samples.length) {
      const start = best[0]!.u;
      u0 += start;
      length = best[best.length - 1]!.u - start;
      samples = best.map((s) => ({ ...s, u: s.u - start }));
    }
  }
  const triangles = group.map((g) => g.t);
  if (samples.length < 2 || length < MIN_LENGTH) return { dir, u0, length, eave: 0, ridgeU: 0, ridge: 0, bottom: [0, 0], fits: false, profile: [], triangles };
  const first = samples[0]!;
  const last = samples[samples.length - 1]!;
  let ridge = Math.max(...samples.map((s) => s.top));
  const peak = samples.filter((s) => s.top >= ridge - 0.05);
  let ridgeU = (peak[0]!.u + peak[peak.length - 1]!.u) / 2;
  let eave = Math.min(first.top, last.top);
  const model = (u: number) => (u <= ridgeU ? eave + (ridge - eave) * (ridgeU > 0 ? u / ridgeU : 1) : eave + (ridge - eave) * (length > ridgeU ? (length - u) / (length - ridgeU) : 1));
  if (samples.some((s) => model(s.u) > s.top + 0.1)) {
    // a stepped or irregular top: flat at its lowest point (windows stay below it)
    eave = ridge = Math.min(...samples.map((s) => s.top));
    ridgeU = length / 2;
  }
  const b0 = first.bottom;
  const b1 = last.bottom;
  const line = (u: number) => b0 + ((b1 - b0) * u) / length;
  const fits = samples.every((s) => Math.abs(s.bottom - line(s.u)) < 0.3);
  return { dir, u0, length, eave, ridgeU, ridge, bottom: [b0, b1], fits, profile: samples.map((s) => [s.u, s.bottom]), triangles };
}

/** The bottom of a facade at u: its ground line, or its sampled profile where the line does not fit. */
function groundAt(f: Facade, u: number): number {
  if (f.fits) return f.bottom[0] + ((f.bottom[1] - f.bottom[0]) * u) / f.length;
  const p = f.profile;
  if (!p.length) return 0;
  if (u <= p[0]![0]) return p[0]![1];
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1]!;
    const b = p[i]!;
    if (u <= b[0]) return a[1] + ((b[1] - a[1]) * (u - a[0])) / Math.max(1e-6, b[0] - a[0]);
  }
  return p[p.length - 1]![1];
}

/** The plan area of the smallest axis-aligned-to-its-longest-wall rectangle around the walls, m² (a cheap footprint size). */
function planArea(walls: Mesh, facades: readonly Facade[]): number {
  const longest = facades.reduce<Facade | undefined>((a, f) => (!a || f.length > a.length ? f : a), undefined);
  const d = longest?.dir ?? [1, 0];
  const P = walls.positions;
  let a0 = Infinity;
  let a1 = -Infinity;
  let b0 = Infinity;
  let b1 = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    const a = P[i]! * d[0] + P[i + 2]! * d[1];
    const b = -P[i]! * d[1] + P[i + 2]! * d[0];
    a0 = Math.min(a0, a);
    a1 = Math.max(a1, a);
    b0 = Math.min(b0, b);
    b1 = Math.max(b1, b);
  }
  return Number.isFinite(a0) ? (a1 - a0) * (b1 - b0) : 0;
}

/** Share of a roof mesh's area that is flat (normal within about 8° of up). */
export function flatRoofShare(roofs: Mesh | undefined): number {
  if (!roofs) return 1;
  const P = roofs.positions;
  const N = roofs.normals;
  const I = roofs.indices;
  let flat = 0;
  let all = 0;
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t]! * 3, I[t + 1]! * 3, I[t + 2]! * 3];
    const ux = P[b]! - P[a]!;
    const uy = P[b + 1]! - P[a + 1]!;
    const uz = P[b + 2]! - P[a + 2]!;
    const vx = P[c]! - P[a]!;
    const vy = P[c + 1]! - P[a + 1]!;
    const vz = P[c + 2]! - P[a + 2]!;
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    all += area;
    if (N[a + 1]! > 0.99) flat += area;
  }
  return all > 0 ? flat / all : 1;
}

/** Looks of their own for single walls of a building, after its facades are found; `middleOf` gives the middle of one in the plan, LV95. */
export type FacadeLook = (found: { facades: readonly Facade[]; middleOf: (f: Facade) => readonly [number, number] }) => (f: Facade) => AirportStyle | undefined;

export interface BuildingFacades {
  material: FacadeMaterial;
  /** The packed style written to the walls. */
  style: number;
  /** The average facade tone from afar (sRGB), for the far box. */
  tone: Rgb;
  facades: number;
  /** Walls with a clock. */
  clocks: number;
}

/** The walls of a church tower: those that lie wholly along the tower's outline `ring` (world x, z) and are the highest there. A wall that runs on beyond the tower is not one: nobody knows where on it the tower stands. */
function towerWalls(walls: Mesh, facades: readonly Facade[], ring: readonly Vec2[]): Facade[] {
  const P = walls.positions;
  const along = facades.filter(
    (f) =>
      f.length >= MIN_LENGTH &&
      f.triangles.every((t) =>
        [0, 1, 2].every((k) => {
          const i = walls.indices[t * 3 + k]! * 3;
          const p: Vec2 = [P[i]!, P[i + 2]!];
          return pointInPolygon(p, ring) || ring.some((a, j) => distToSegment(p, a, ring[(j + 1) % ring.length]!).dist < TOWER_REACH);
        }),
      ),
  );
  const top = Math.max(...along.map((f) => f.eave));
  return along.filter((f) => f.eave > top - 0.5);
}

/** Whether the whole clock has room on a tower's wall, free of the roofs beside it. */
const roomForClock = (f: Facade): boolean => f.length >= 2 && f.eave - Math.max(...f.profile.map((p) => p[1])) >= CLOCK.above + 2 * clockRadius(f.length) + CLOCK.below;

/**
 * Writes the facade attributes (`_FACADE`, `_FACADE_SHAPE`) of a building's
 * wall mesh and returns its style. `plaster` is its wall colour, `roof` its
 * sampled roof colour (sRGB) if any; `known` its material where the source says it,
 * `floor` the height of its ground floor (of the mesh's frame): the storeys count
 * from there, and what the walls reach below it is a plain plinth. `church` makes it a
 * church or chapel with towers at these outlines (world x, z), with a clock or without.
 * `airport`: the walls that have the look of an airport, and the origin of the mesh; the
 * tone from afar stays that of the building without them. `grand`: the storeys of a representative
 * building, which gets tall windows, pilasters and a cornice (a church stays one).
 * `wallColour` indicates the source supplied the wall colour.
 */
export function addFacades(id: string, walls: Mesh, roofs: Mesh | undefined, plaster: Rgb, roof?: Rgb, known?: FacadeMaterial, floor?: number, church?: { towers: readonly (readonly Vec2[])[]; clock: boolean }, airport?: { look: FacadeLook; origin: { e0: number; n0: number } }, { grand, wallColour }: { grand?: number | undefined; wallColour?: boolean } = {}): BuildingFacades {
  const { facades, base, eave } = findFacades(walls, floor, church ? CHURCH_LOW : 0);
  const h = hash32(`facade:${id}`);
  const seed = h & 255;
  const r = ((h >>> 8) & 0xffff) / 65536;
  const material = known ?? (church ? churchMaterial(base, r) : undefined) ?? chooseMaterial({ area: planArea(walls, facades), eave, flatRoof: flatRoofShare(roofs), altitude: base, roof }, r);
  const style = packStyle(materialCode(material), church ? CHURCH_WALL.plain : grand ? grandStoreyCode(eave, grand) : storeyCode(eave), seed);
  const tower = new Set(church?.towers.flatMap((ring) => towerWalls(walls, facades, ring)));
  const clocks = new Set(church?.clock ? [...tower].filter(roomForClock) : []);
  const count = walls.positions.length / 3;
  const a = new Array<number>(count * 4).fill(0);
  const s = new Array<number>(count * 4).fill(0);
  const q = (m: number) => Math.round(m / FACADE_UNIT);
  const P = walls.positions;
  const I = walls.indices;
  const done = new Uint8Array(count);
  const lookOf = airport?.look({
    facades,
    middleOf: (f) => {
      const at = f.triangles.map((t) => I[t * 3]! * 3).reduce((m, i) => [m[0]! + P[i]! / f.triangles.length, m[1]! + P[i + 2]! / f.triangles.length], [0, 0]);
      // (the middle along the wall, in its plane)
      const off = f.u0 + f.length / 2 - (at[0]! * f.dir[0] + at[1]! * f.dir[1]);
      return [airport.origin.e0 + at[0]! + off * f.dir[0], airport.origin.n0 - at[1]! - off * f.dir[1]];
    },
  });
  for (const f of facades) {
    const real = f.length >= MIN_LENGTH && f.eave > 0;
    const airportLook = lookOf?.(f);
    const code = airportLook ? packAirport(airportLook, seed) : clocks.has(f) ? packStyle(materialCode(material), CHURCH_WALL.clock, seed) : tower.has(f) ? packStyle(materialCode(material), CHURCH_WALL.tower, seed) : style;
    // (a church's windows stand in one row, so an uneven ground line is level at its lowest point)
    const level = church && !f.fits && f.profile.length ? Math.min(...f.profile.map((p) => p[1])) : undefined;
    for (const t of f.triangles)
      for (let k = 0; k < 3; k++) {
        const v = I[t * 3 + k]!;
        if (done[v]) continue;
        done[v] = 1;
        const u = P[v * 3]! * f.dir[0] + P[v * 3 + 2]! * f.dir[1] - f.u0;
        const o = v * 4;
        a[o] = q(u);
        a[o + 1] = q(P[v * 3 + 1]! - base);
        a[o + 2] = q(real ? (level ?? groundAt(f, u)) : 0);
        a[o + 3] = church || (grand && !airportLook) ? -Math.max(1, real ? q(f.length) : 0) : real ? q(f.length) : 0;
        s[o] = q(f.eave);
        s[o + 1] = q(f.ridgeU);
        s[o + 2] = q(f.ridge);
        s[o + 3] = code;
      }
  }
  // vertices of triangles in no facade (sloped bits): no windows, but the building's style and height
  for (let v = 0; v < count; v++) {
    if (done[v]) continue;
    a[v * 4 + 1] = q(P[v * 3 + 1]! - base);
    if (church || grand) a[v * 4 + 3] = -1;
    s[v * 4 + 3] = style;
  }
  walls.attributes._FACADE = { size: 4, type: 'int16', values: a };
  walls.attributes._FACADE_SHAPE = { size: 4, type: 'int16', values: s };
  if (grand || wallColour) {
    const [flags, height] = facadeDetails(eave, church ? undefined : grand, wallColour);
    const values = new Array<number>(count * 2);
    for (let i = 0; i < values.length; i += 2) {
      values[i] = flags;
      values[i + 1] = height;
    }
    walls.attributes._FACADE_LOOK = { size: 2, type: 'int16', values };
  }
  return { material, style, tone: facadeTone(material, seed, plaster, church && CHURCH_WINDOW_SHARE, wallColour), facades: facades.filter((f) => f.length >= MIN_LENGTH).length, clocks: clocks.size };
}

/** Gives walls that are no facade (the posts and edges of an open roof) the style of their building, without windows: `style` as `addFacades` gives it, else plain plaster. */
export function plainWalls(id: string, walls: Mesh, style = packStyle(materialCode('plaster'), 0, hash32(`facade:${id}`) & 255)): void {
  const base = walls.bounds().min[1];
  walls.attributes._FACADE = { size: 4, type: 'int16', values: [] };
  walls.attributes._FACADE_SHAPE = { size: 4, type: 'int16', values: [] };
  for (let i = 1; i < walls.positions.length; i += 3) {
    walls.attributes._FACADE.values.push(0, Math.round((walls.positions[i]! - base) / FACADE_UNIT), 0, 0);
    walls.attributes._FACADE_SHAPE.values.push(0, 0, 0, style);
  }
}
