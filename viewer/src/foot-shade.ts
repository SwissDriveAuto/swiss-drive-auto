/**
 * The soft shade on the ground at the foot of buildings. A wall hides up to half of the sky from what lies beside it, so
 * the ground there is darker; without it a house ends in a line and seems to float.
 *
 * - **Strips:** along the lower edge of every wall that stands on the ground lies a strip, wider at a higher wall. It
 *   follows the terrain, and at the corners of a house two strips meet in a line, so no spot gets dark twice. Where
 *   houses stand in a row, the strips run on from one front to the next. A wall that the data has twice (a building and
 *   a part of it) counts once.
 * - **In the sun** the light of the sky counts for little, so the shade is weaker on the sunny side of a house.
 * - **One mesh** (one draw call) with what is near the cameras, put together again when they have moved on. The strips of
 *   a building are worked out once, when the finest terrain around it is there, a few in each frame.
 *
 * It only darkens the picture that is there: nothing collides with it, and it writes no depth.
 */
import { AddEquation, BufferAttribute, BufferGeometry, CustomBlending, DynamicDrawUsage, Mesh, OneFactor, ShaderMaterial, SrcColorFactor, ZeroFactor, type Vector3 } from 'three';
import { BOX_STRIDE } from './building-plans.ts';
import type { Quality } from './graphics.ts';

/** How far around a camera walls have their shade, m; it fades out over the last part. */
export const FOOT_REACH: Record<Quality, number> = { lowest: 0, low: 0, medium: 70, high: 120 };
/** A camera that has moved this far gets a new mesh, m, and streaming asks for one at most this often, ms. */
const STEP = 15;
const PAUSE_MS = 250;

/** How far the shade of a wall reaches: this share of its height, and at least and at most so much, m. */
const WIDE = { share: 0.5, least: 1, most: 5.5 };
/** Where across a strip its corners lie, as shares of its width, and how high above the terrain, m: over the slope and the edge of a raised pavement. */
const ROWS = [0, 0.35, 1] as const;
const LIFT = [0.05, 0.1, 0.125] as const;
/** A strip follows the terrain in pieces of about this length, m. */
const PIECE = 5;
/** Shorter edges have no strip, m. */
const SHORT = 0.2;
/** A wall stands on the ground when its lower edge is not higher over it than this and its top not lower than that, m. */
const STANDS = { low: 0.3, top: 0.6 };
/** A wall is in the way of somebody when its lower edge is not higher over the feet than this and its top not lower than that, m. */
const WALKS = { under: 1.5, over: 0.4 };
/** The side of the squares in which the buildings of a tile are looked up, m. */
const SQUARE = 16;
/** From this angle on the outside of a corner is wide enough for two strips to meet on a line, radians; in a narrow one both darken it. */
const NARROW = 1.75;

/** The lower edge of a wall in plan, from a to b; the outside of the wall is where (nx, nz) points. */
export interface Foot {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  nx: number;
  nz: number;
  /** The height of the edge, and of the wall over it, m. */
  low: number;
  top: number;
}

/** The corners and triangles of walls; the outside of a triangle is where its corners run anticlockwise. */
export interface WallTriangles {
  position: ArrayLike<number>;
  index: ArrayLike<number>;
}

/** The lower edges of the walls in the triangles `[first, count]`. */
export function feetOf({ position: P, index: I }: WallTriangles, [first, count]: readonly [number, number]): Foot[] {
  const feet: Foot[] = [];
  for (let t = first * 3; t < (first + count) * 3; t += 3) {
    // (the triangles of a hidden building have no size)
    if (I[t] === I[t + 1]) continue;
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [I[t + k]! * 3, I[t + ((k + 1) % 3)]! * 3, I[t + ((k + 2) % 3)]! * 3];
      const low = Math.max(P[a + 1]!, P[b + 1]!);
      const top = P[c + 1]!;
      if (top < low + STANDS.low) continue;
      const [dx, dz] = [P[b]! - P[a]!, P[b + 2]! - P[a + 2]!];
      const length = Math.hypot(dx, dz);
      if (length < SHORT) continue;
      feet.push({ ax: P[a]!, az: P[a + 2]!, bx: P[b]!, bz: P[b + 2]!, nx: -dz / length, nz: dx / length, low, top });
    }
  }
  return feet;
}

/** A place in plan as one number, to 2 cm: the corners of neighbours in the map data are the same points. */
const placeKey = (x: number, z: number): number => Math.round(x * 50) * 67108864 + Math.round(z * 50);

/** How a strip ends: the way that its edge takes for each metre away from the wall, and the wall whose strip it meets there. */
export interface Corner {
  x: number;
  z: number;
  next?: Foot;
}

/** How the strip of a foot ends at its corner (x, z): straight out, or along the line on which it meets the strip of the next wall around the outside. */
export function cornerOf(f: Foot, x: number, z: number, others: readonly Foot[]): Corner {
  const start = placeKey(f.ax, f.az) === placeKey(x, z);
  const length = Math.hypot(f.bx - f.ax, f.bz - f.az);
  const [ux, uz] = [((start ? 1 : -1) * (f.bx - f.ax)) / length, ((start ? 1 : -1) * (f.bz - f.az)) / length];
  // turning from this wall over its outside, the next one that starts here
  let next: Foot | undefined;
  let angle = Infinity;
  let [nextX, nextZ] = [0, 0];
  for (const o of others) {
    if (o === f) continue;
    const from = placeKey(o.ax, o.az) === placeKey(x, z);
    const l = Math.hypot(o.bx - o.ax, o.bz - o.az);
    const [ox, oz] = [((from ? 1 : -1) * (o.bx - o.ax)) / l, ((from ? 1 : -1) * (o.bz - o.az)) / l];
    let turn = Math.atan2(ox * f.nx + oz * f.nz, ox * ux + oz * uz);
    if (turn < 0.05) turn += 2 * Math.PI;
    // (of two walls on one line the higher one: it is the one with a strip)
    if (turn < angle - 0.001 || (turn < angle + 0.001 && o.top > next!.top)) [next, angle, nextX, nextZ] = [o, turn, ox, oz];
  }
  if (!next || angle < NARROW) return { x: f.nx, z: f.nz };
  // (the wall between two houses in a row has a house on this side)
  const [bx, bz] = [Math.sin(angle) * ux - Math.cos(angle) * f.nx, Math.sin(angle) * uz - Math.cos(angle) * f.nz];
  if (next.nx * bx + next.nz * bz <= 0 || Math.abs(next.nx * nextX + next.nz * nextZ) > 0.1) return { x: f.nx, z: f.nz };
  const share = 1 / Math.max(0.35, 1 + f.nx * next.nx + f.nz * next.nz);
  return { x: (f.nx + next.nx) * share, z: (f.nz + next.nz) * share, next };
}

/** How wide the strip of a wall is that is so high, m. */
const wideOf = (height: number): number => Math.min(WIDE.most, Math.max(WIDE.least, WIDE.share * height));

/** The strips of one building: places, for each corner (metres from the wall, width of the strip, outside x, z), and triangles. */
export interface Strips {
  position: Float32Array;
  foot: Float32Array;
  index: Uint32Array;
}

/** The line on which a foot lies and the side of its outside, as one number: walls that lie on each other have the same. */
const lineKey = (f: Foot): number => ((Math.round(f.nx * 40) + 40) * 128 + Math.round(f.nz * 40) + 40) * 67108864 + Math.round((f.nx * f.ax + f.nz * f.az) * 5);
/** Whether a wall stands on ground of this height. */
const stands = (f: Foot, ground: number): boolean => f.low <= ground + STANDS.low && f.top >= ground + STANDS.top;

function put(map: Map<number, Foot[]>, key: number, f: Foot): Foot[] {
  const list = map.get(key);
  if (!list) map.set(key, [f]);
  else list.push(f);
  return list ?? [f];
}

/** A piece of a foot that no higher wall lies on: how far along it begins and ends, m; and the walls that end it there. */
interface Span {
  from: number;
  to: number;
  before?: Foot;
  after?: Foot;
}

/** What is left of a foot beside the walls on its line that come first in `line` (the highest first) and stand on the ground there. */
export function spansOf(f: Foot, line: readonly Foot[], ground: number): Span[] {
  const length = Math.hypot(f.bx - f.ax, f.bz - f.az);
  const along = (x: number, z: number): number => ((x - f.ax) * (f.bx - f.ax) + (z - f.az) * (f.bz - f.az)) / length;
  let spans: Span[] = [{ from: 0, to: length }];
  for (const o of line) {
    if (o === f) break;
    if (!stands(o, ground)) continue;
    const [p, q] = [along(o.ax, o.az), along(o.bx, o.bz)].sort((a, b) => a - b) as [number, number];
    spans = spans.flatMap((s) => (q <= s.from || p >= s.to ? [s] : [{ ...s, to: p, after: o }, { ...s, from: q, before: o }].filter((x) => x.to - x.from > SHORT)));
  }
  return spans;
}

/** The feet of the buildings of a tile, read when a building near them is asked for, and their strips once the ground beside them is known. */
export class TileFeet {
  private readonly walls: WallTriangles;
  private readonly buildings: readonly (readonly [number, number])[];
  private readonly boxes: ArrayLike<number>;
  private readonly feet: (Foot[] | undefined)[];
  /** The buildings whose neighbours are read, too. */
  private readonly whole = new Set<number>();
  private readonly corners = new Map<number, Foot[]>();
  private readonly lines = new Map<number, Foot[]>();
  private readonly strips: (Strips | undefined)[];
  /** The buildings by the squares of `SQUARE` m into which their boxes reach, once somebody asks for one by its place. */
  private squares: Map<number, number[]> | undefined;

  /** `buildings`: the triangles of each, `[first, count]`; `boxes`: their boxes (building-plans.ts `buildingBoxes`). */
  constructor(walls: WallTriangles, buildings: readonly (readonly [number, number])[], boxes: ArrayLike<number>) {
    this.walls = walls;
    this.buildings = buildings;
    this.boxes = boxes;
    this.feet = Array.from({ length: buildings.length });
    this.strips = Array.from({ length: buildings.length });
  }

  /** The feet of building `i`; those of every building that touches it are known then, too. */
  private read(i: number): Foot[] {
    if (this.whole.has(i)) return this.feet[i]!;
    this.whole.add(i);
    const [b, o] = [this.boxes, i * BOX_STRIDE];
    for (let j = 0; j < this.buildings.length; j++) {
      const p = j * BOX_STRIDE;
      if (this.feet[j] || b[p]! > b[o + 3]! + 0.1 || b[p + 3]! < b[o]! - 0.1 || b[p + 2]! > b[o + 5]! + 0.1 || b[p + 5]! < b[o + 2]! - 0.1) continue;
      const feet = (this.feet[j] = feetOf(this.walls, this.buildings[j]!));
      for (const f of feet) {
        put(this.corners, placeKey(f.ax, f.az), f);
        put(this.corners, placeKey(f.bx, f.bz), f);
        const line = put(this.lines, lineKey(f), f);
        if (line.length > 1) line.sort((x, y) => y.top - x.top);
      }
    }
    return (this.feet[i] ??= []);
  }

  /**
   * How far it is from (x, z) to the first wall in the direction (dx, dz), as a multiple of it, at most `most`: of the walls
   * that one meets when one walks there at height `y`.
   */
  wallFrom(x: number, y: number, z: number, dx: number, dz: number, most: number): number {
    let first = most;
    for (const i of this.boxedNear(x, z, x + dx * most, z + dz * most)) {
      for (const f of this.read(i)) {
        if (f.low > y + WALKS.under || f.top < y + WALKS.over) continue;
        const [ex, ez] = [f.bx - f.ax, f.bz - f.az];
        const cross = dx * ez - dz * ex;
        if (Math.abs(cross) < 1e-9) continue;
        const t = ((f.ax - x) * ez - (f.az - z) * ex) / cross;
        const s = ((f.ax - x) * dz - (f.az - z) * dx) / cross;
        if (t >= 0 && t < first && s >= 0 && s <= 1) first = t;
      }
    }
    return first;
  }

  /** The buildings whose boxes meet the box from one place to another. */
  private boxedNear(ax: number, az: number, bx: number, bz: number): Set<number> {
    const b = this.boxes;
    const square = (v: number): number => Math.floor(v / SQUARE);
    const each = (minX: number, minZ: number, maxX: number, maxZ: number, visit: (key: number) => void): void => {
      for (let i = square(minX); i <= square(maxX); i++) for (let j = square(minZ); j <= square(maxZ); j++) visit(i * 67108864 + j);
    };
    if (!this.squares) {
      const squares = (this.squares = new Map<number, number[]>());
      for (let i = 0; i < this.buildings.length; i++) {
        const o = i * BOX_STRIDE;
        each(b[o]!, b[o + 2]!, b[o + 3]!, b[o + 5]!, (key) => void (squares.get(key)?.push(i) ?? squares.set(key, [i])));
      }
    }
    const found = new Set<number>();
    const [minX, minZ, maxX, maxZ] = [Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz)];
    each(minX, minZ, maxX, maxZ, (key) => {
      for (const i of this.squares!.get(key) ?? []) {
        const o = i * BOX_STRIDE;
        if (b[o]! <= maxX && b[o + 3]! >= minX && b[o + 2]! <= maxZ && b[o + 5]! >= minZ) found.add(i);
      }
    });
    return found;
  }

  /**
   * Puts the strips of the buildings within `reach` of one of `eyes` into `out`, and works out new ones until `end`
   * (performance.now()); false: there was no time for all. A building whose ground is not loaded is left out and not
   * waited for: it may never come, and when it does, all of them are asked for again.
   */
  near(eyes: readonly { x: number; z: number }[], reach: number, end: number, heightAt: (x: number, z: number) => number | undefined, out: Strips[]): boolean {
    const b = this.boxes;
    let whole = true;
    for (let i = 0; i < this.buildings.length; i++) {
      const o = i * BOX_STRIDE;
      if (!eyes.some((e) => Math.hypot(Math.max(b[o]! - e.x, 0, e.x - b[o + 3]!), Math.max(b[o + 2]! - e.z, 0, e.z - b[o + 5]!)) <= reach)) continue;
      const late = performance.now() >= end;
      const strips = this.strips[i] ?? (late ? undefined : this.make(i, heightAt));
      if (strips) out.push(strips);
      else if (late) whole = false;
    }
    return whole;
  }

  /** Works out the strips of building `i`; undefined while `heightAt` does not know the terrain there. */
  make(i: number, heightAt: (x: number, z: number) => number | undefined): Strips | undefined {
    const made = this.strips[i];
    if (made) return made;
    const position: number[] = [];
    const foot: number[] = [];
    const index: number[] = [];
    for (const f of this.read(i)) {
      const ground = heightAt((f.ax + f.bx) / 2 + 0.1 * f.nx, (f.az + f.bz) / 2 + 0.1 * f.nz);
      if (ground === undefined) return undefined;
      if (!stands(f, ground)) continue;
      const length = Math.hypot(f.bx - f.ax, f.bz - f.az);
      // where two strips meet, both are as wide as their mean
      const own = wideOf(f.top - ground);
      const wideAt = ({ next }: Corner): number => (next ? (own + wideOf(next.top - ground)) / 2 : own);
      for (const s of spansOf(f, this.lines.get(lineKey(f))!, ground)) {
        const cut = (next: Foot): Corner => ({ x: f.nx, z: f.nz, next });
        const from = s.before ? cut(s.before) : cornerOf(f, f.ax, f.az, this.corners.get(placeKey(f.ax, f.az))!);
        const to = s.after ? cut(s.after) : cornerOf(f, f.bx, f.bz, this.corners.get(placeKey(f.bx, f.bz))!);
        const pieces = Math.max(1, Math.round((s.to - s.from) / PIECE));
        for (let k = 0; k <= pieces; k++) {
          const end = k === 0 ? from : k === pieces ? to : undefined;
          const [ox, oz] = end ? [end.x, end.z] : [f.nx, f.nz];
          const wide = end ? wideAt(end) : own;
          const share = (s.from + ((s.to - s.from) * k) / pieces) / length;
          for (let r = 0; r < ROWS.length; r++) {
            const away = ROWS[r]! * wide;
            const x = f.ax + (f.bx - f.ax) * share + ox * away;
            const z = f.az + (f.bz - f.az) * share + oz * away;
            const y = heightAt(x, z);
            if (y === undefined) return undefined;
            position.push(x, y + LIFT[r]!, z);
            foot.push(away, wide, f.nx, f.nz);
          }
          if (k === pieces) break;
          const o = position.length / 3 - ROWS.length;
          for (let r = 0; r < ROWS.length - 1; r++) index.push(o + r, o + r + 1, o + r + ROWS.length, o + r + ROWS.length, o + r + 1, o + r + 1 + ROWS.length);
        }
      }
    }
    return (this.strips[i] = { position: Float32Array.from(position), foot: Float32Array.from(foot), index: Uint32Array.from(index) });
  }
}

const VERTEX = /* glsl */ `
attribute vec4 vtFoot;
uniform vec3 vtSunDir;
uniform float vtDirectSun;
uniform float vtReach;
varying vec2 vtAway;
varying float vtDark;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
  vtAway = vtFoot.xy;
  float sunny = vtDirectSun * smoothstep(-0.05, 0.3, dot(vtFoot.zw, vtSunDir.xz));
  vtDark = mix(1.0, 0.55, sunny) * (1.0 - smoothstep(0.6 * vtReach, vtReach, distance(world.xyz, cameraPosition)));
}`;

const FRAGMENT = /* glsl */ `
varying vec2 vtAway;
varying float vtDark;
void main() {
  // dark in the crease, then a long soft end
  float left = 1.0 - clamp(vtAway.x / vtAway.y, 0.0, 1.0);
  float shade = vtDark * left * (0.18 * exp(-5.0 * vtAway.x) + 0.38 * left);
  gl_FragColor = vec4(vec3(1.0 - shade), 1.0);
}`;

/** What the shade takes from the light of the world (`Graphics.sunlight`). */
export interface FootLight {
  vtSunDir: { value: Vector3 };
  vtDirectSun: { value: number };
}

/** Where the strips come from. */
export interface FootSource {
  /** Another number when buildings came, went or were hidden, or when more terrain is there. */
  version(): number;
  /** Puts the strips of the buildings within `reach` of one of the cameras into `out`, and works out new ones until `end` (performance.now()); false: there was no time for all. */
  strips(eyes: readonly { x: number; z: number }[], reach: number, end: number, out: Strips[]): boolean;
}

/** The mesh of the shade around the cameras. */
export class FootShade {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  /** The switch in the settings. */
  on = true;
  /** Whether every strip near the cameras is there. */
  private whole = false;
  private version = -1;
  private reach = 0;
  private next = 0;
  private readonly eyes: { x: number; z: number }[] = [];
  private readonly found: Strips[] = [];

  constructor(light: FootLight) {
    const material = new ShaderMaterial({
      uniforms: { vtSunDir: light.vtSunDir, vtDirectSun: light.vtDirectSun, vtReach: { value: 1 } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      // the picture times the shade
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: ZeroFactor,
      blendDst: SrcColorFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
      toneMapped: false,
      fog: false,
    });
    this.mesh = new Mesh(new BufferGeometry(), material);
    this.mesh.name = 'foot-shade';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // over the streets and their markings, under everything else that is see-through
    this.mesh.renderOrder = 0.7;
  }

  /** Whether strips near the cameras are still to come. */
  get waiting(): boolean {
    return this.on && this.reach > 0 && !this.whole;
  }

  /** Puts the mesh together again when a camera has moved on or something was loaded. `ms`: the time for new strips; `hurry`: without a pause (while the picture is covered). */
  update(eyes: readonly { x: number; z: number }[], quality: Quality, source: FootSource, ms: number, hurry = false): void {
    const reach = this.on ? FOOT_REACH[quality] : 0;
    if (!reach) {
      if (this.reach) this.clear();
      return;
    }
    const now = performance.now();
    const version = source.version();
    const moved = eyes.length !== this.eyes.length || eyes.some((e, i) => Math.hypot(e.x - this.eyes[i]!.x, e.z - this.eyes[i]!.z) > STEP);
    if (reach === this.reach && !moved && this.whole && version === this.version) return;
    if (reach === this.reach && !hurry && now < this.next) return;
    this.reach = reach;
    this.version = version;
    this.next = now + PAUSE_MS;
    this.eyes.length = 0;
    for (const { x, z } of eyes) this.eyes.push({ x, z });
    this.found.length = 0;
    this.whole = source.strips(this.eyes, reach + STEP, now + ms, this.found);
    this.fill(this.found);
    this.mesh.material.uniforms['vtReach']!.value = reach;
  }

  private clear(): void {
    this.reach = 0;
    this.whole = false;
    this.mesh.visible = false;
    this.found.length = 0;
  }

  /** Writes the strips into the buffers of the mesh, larger ones when they do not fit. */
  private fill(strips: readonly Strips[]): void {
    let [corners, places] = [0, 0];
    for (const s of strips) {
      corners += s.position.length / 3;
      places += s.index.length;
    }
    const g = this.mesh.geometry;
    if (!g.index || g.getAttribute('position').count < corners || g.index.count < places) {
      g.dispose();
      const of = (n: number, size: number): BufferAttribute => new BufferAttribute(new Float32Array(n * size), size).setUsage(DynamicDrawUsage);
      g.setAttribute('position', of(Math.ceil(corners * 1.5), 3));
      g.setAttribute('vtFoot', of(Math.ceil(corners * 1.5), 4));
      g.setIndex(new BufferAttribute(new Uint32Array(Math.ceil(places * 1.5)), 1).setUsage(DynamicDrawUsage));
    }
    const [position, foot, index] = [g.getAttribute('position') as BufferAttribute, g.getAttribute('vtFoot') as BufferAttribute, g.index!];
    let [v, i] = [0, 0];
    for (const s of strips) {
      position.array.set(s.position, v * 3);
      foot.array.set(s.foot, v * 4);
      for (let k = 0; k < s.index.length; k++) index.array[i++] = s.index[k]! + v;
      v += s.position.length / 3;
    }
    for (const [a, n] of [[position, v * 3], [foot, v * 4], [index, i]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n);
      a.needsUpdate = true;
    }
    g.setDrawRange(0, i);
    this.mesh.visible = i > 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
  }
}
