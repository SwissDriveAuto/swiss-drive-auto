/**
 * The overhead lines of trams: a contact wire over every track that runs in a street, and beside it poles whose arms
 * hold it. The map knows only the tracks; where the poles stand is guessed here, as with the street lamps.
 *
 * - **Which tracks:** those that lie in streets for a good part (`isTram`). Which railways have a line the map does not say.
 * - **Poles:** every 30 m along the track, on the side where there is room nearer to it: beside the roads, not at a wall
 *   and not on another track. Where there is no such place, the wire goes on without one. A pole holds the wires of all
 *   tracks beside it.
 * - **Wires** are strips that turn towards the camera. They are never thinner than a part of a pixel, so they do not
 *   break up, and they fade out with the distance.
 * - **Drawn only:** a vehicle drives through a pole, and nothing changes in races.
 *
 * In the square tiles of the tracks (rail-tracks.ts), at most one made per call.
 */
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshLambertMaterial, MeshPhongMaterial, type Material } from 'three';
import { LastEyes, type Eye } from './eyes.ts';
import type { Quality } from './graphics.ts';
import { placeOn, RAIL_TOP, sinkAt, spanAt, type Place, type RailNet, type Track } from './rail-paths.ts';
import { nearestTo, TILE, trackTiles, type TrackTile } from './rail-tracks.ts';
import type { StreetGround } from './sidewalks.ts';
import { still } from './still.ts';

/** The contact wire over the top of the rails, m. */
export const WIRE = 5.5;
/** The distance between two poles along a track, m. */
const EVERY = 30;
/** Where a pole can stand: how far from the middle of its track, from an edge of a road or a wall, and from another track, m. */
const POLE = { nearest: 2, farthest: 9, step: 0.5, clear: 0.4, tracks: 1.9 } as const;
/** A track takes the pole of another one that is this near to where its own would stand, m. */
const SHARED = 14;
/** How far the lines are drawn, m. */
const REACH: Record<Quality, number> = { lowest: 0, low: 0, medium: 160, high: 260 };
const REFRESH = 16;
/** The land cover beside the tracks may still come: until it is looked at again, ms. */
const LATER = 400;
/** Galvanised steel, the brown of an insulator, and the foot of a pole. Linear. */
const COLOURS = { steel: [0.2, 0.215, 0.21], insulator: [0.1, 0.045, 0.03], foot: [0.13, 0.135, 0.13] } as const;

/** What is where beside the tracks. */
export interface LineSource {
  /** Undefined only while the land there is still to come: where nothing may stand there is no room (`clear` 0). */
  ground(x: number, z: number): StreetGround | undefined;
  terrain(x: number, z: number): number | undefined;
}

/** A pole: the place of the track beside it (as low as the track lies there), how far to the right of it the pole stands (below 0: to the left), and the height of the ground there, m. */
export interface Pole {
  at: Place;
  off: number;
  foot: number;
}

/** Whether a track is one of a tram: a good part of it lies in streets; a railway has only its level crossings there. */
export function isTram({ spans, length }: Pick<Track, 'spans' | 'length'>): boolean {
  let street = 0;
  for (const [from, to, kind] of spans) if (kind === 'street') street += to - from;
  return street > 60 && street > 0.25 * length;
}

/** Whether (x, z) lies within `reach` m of one of the pieces of track (x, z, x, z each). */
function onTrack(pieces: ArrayLike<number>, x: number, z: number, reach: number): boolean {
  for (let i = 0; i < pieces.length; i += 4) {
    const ax = pieces[i]!;
    const az = pieces[i + 1]!;
    const dx = pieces[i + 2]! - ax;
    const dz = pieces[i + 3]! - az;
    const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    if ((x - ax - dx * u) ** 2 + (z - az - dz * u) ** 2 < reach * reach) return true;
  }
  return false;
}

/** The pole of a track at `s` m along it: undefined where the land beside it is not known yet, null where there is no room for one. `pieces`: the tracks around. */
export function poleAt(track: Track, s: number, pieces: ArrayLike<number>, src: LineSource): Pole | null | undefined {
  if (spanAt(track.spans, s) === 'bridge') return null;
  const at = placeOn(track, s);
  at.y -= sinkAt(track.spans, s);
  for (let d = POLE.nearest; d <= POLE.farthest; d += POLE.step)
    for (const off of [d, -d]) {
      const [x, z] = [at.x - at.dz * off, at.z + at.dx * off];
      const g = src.ground(x, z);
      if (!g) return undefined;
      if (g.clear >= POLE.clear && !onTrack(pieces, x, z, POLE.tracks)) return { at, off, foot: src.terrain(x, z) ?? at.y };
    }
  return null;
}

/** The place on a track beside the pole at (x, z), looked for around `s`; `off`: how far to the right of it the pole stands. Undefined where the track ends before it. */
function beside(track: Track, s: number, x: number, z: number): { at: Place; off: number } | undefined {
  let best = Infinity;
  let at = placeOn(track, s);
  for (let d = Math.max(0, s - 2 * SHARED); d <= Math.min(track.length, s + 2 * SHARED); d += 0.5) {
    const p = placeOn(track, d);
    const away = Math.hypot(x - p.x, z - p.z);
    if (away < best) {
      best = away;
      at = p;
      at.y -= sinkAt(track.spans, d);
    }
  }
  return Math.abs(at.dx * (x - at.x) + at.dz * (z - at.z)) < 0.5 ? { at, off: -at.dz * (x - at.x) + at.dx * (z - at.z) } : undefined;
}

type Point = readonly [number, number, number];

/** Collects tubes; positions from the corner of the tile. */
class Tubes {
  readonly pos: number[] = [];
  readonly normal: number[] = [];
  readonly color: number[] = [];
  readonly index: number[] = [];

  /** From `a` (radius `ra`) to `b` (radius `rb`), closed at `b`. */
  add(a: Point, b: Point, ra: number, rb: number, sides: number, rgb: readonly [number, number, number]): void {
    const [x, y, z] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(x, y, z) || 1;
    const t = [x / len, y / len, z / len] as const;
    // two directions across it
    const up = Math.abs(t[1]) > 0.9 ? ([1, 0, 0] as const) : ([0, 1, 0] as const);
    const u = [t[1] * up[2] - t[2] * up[1], t[2] * up[0] - t[0] * up[2], t[0] * up[1] - t[1] * up[0]] as const;
    const k = 1 / (Math.hypot(...u) || 1);
    const p = [u[0] * k, u[1] * k, u[2] * k] as const;
    const q = [t[1] * p[2] - t[2] * p[1], t[2] * p[0] - t[0] * p[2], t[0] * p[1] - t[1] * p[0]] as const;
    const n = this.pos.length / 3;
    for (const [end, r] of [[a, ra], [b, rb]] as const)
      for (let i = 0; i < sides; i++) {
        const w = (2 * Math.PI * i) / sides;
        const [c, s] = [Math.cos(w), Math.sin(w)];
        const o = [c * p[0] + s * q[0], c * p[1] + s * q[1], c * p[2] + s * q[2]] as const;
        this.pos.push(end[0] + o[0] * r, end[1] + o[1] * r, end[2] + o[2] * r);
        this.normal.push(...o);
        this.color.push(...rgb);
      }
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.index.push(n + i, n + j, n + sides + j, n + i, n + sides + j, n + sides + i);
    }
    const top = this.pos.length / 3;
    this.pos.push(...b);
    this.normal.push(...t);
    this.color.push(...rgb);
    for (let i = 0; i < sides; i++) this.index.push(n + sides + i, n + sides + ((i + 1) % sides), top);
  }
}

/** Collects wires: `along` has the direction of the wire and, with the sign of the strip's side, its radius. */
class Wires {
  readonly pos: number[] = [];
  readonly along: number[] = [];
  readonly index: number[] = [];

  add(a: Point, b: Point, r: number): void {
    const [x, y, z] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(x, y, z);
    if (len < 1e-3) return;
    const n = this.pos.length / 3;
    for (const end of [a, b])
      for (const side of [-r, r]) {
        this.pos.push(...end);
        this.along.push(x / len, y / len, z / len, side);
      }
    // (the shader turns a strip so that this side looks at the camera)
    this.index.push(n, n + 3, n + 1, n, n + 2, n + 3);
  }
}

/** The poles and the wires of a tile; undefined while the land beside its tracks is not known. `pieces`: the tracks in it and around it. */
export function lineGeometry(t: TrackTile, pieces: ArrayLike<number>, src: LineSource): { poles?: BufferGeometry; wires?: BufferGeometry } | undefined {
  const [tubes, wires] = [new Tubes(), new Wires()];
  const [ox, oz] = [t.x * TILE, t.z * TILE];
  const over = (track: Track, d: number): Point => {
    const p = placeOn(track, d);
    return [p.x - ox, p.y - sinkAt(track.spans, d) + RAIL_TOP + WIRE, p.z - oz];
  };
  /** The poles so far. */
  const stands: { x: number; z: number }[] = [];
  for (const { track, from, to } of t.parts) {
    wires.add(over(track, from), over(track, to), 0.006);
    for (let s = Math.ceil(from / EVERY) * EVERY; s < to; s += EVERY) {
      const here = placeOn(track, s);
      const stand = stands.find((p) => Math.hypot(p.x - here.x, p.z - here.z) < SHARED);
      const shared = stand && beside(track, s, stand.x, stand.z);
      // (the end of a track at a pole of another one needs none)
      if (stand && !shared) continue;
      let { at, off } = shared ?? { at: here, off: Infinity };
      if (Math.abs(off) > POLE.farthest + 1) {
        const pole = poleAt(track, s, pieces, src);
        if (pole === undefined) return undefined;
        if (pole === null) continue;
        ({ at, off } = pole);
        const [x, z] = [at.x - at.dz * off, at.z + at.dx * off];
        const top = at.y + RAIL_TOP + WIRE + 1.7;
        tubes.add([x - ox, Math.min(pole.foot, at.y) - 0.3, z - oz], [x - ox, pole.foot + 0.35, z - oz], 0.17, 0.17, 8, COLOURS.foot);
        tubes.add([x - ox, pole.foot + 0.3, z - oz], [x - ox, top, z - oz], 0.12, 0.07, 8, COLOURS.steel);
        stands.push({ x, z });
      }
      const wire = at.y + RAIL_TOP + WIRE;
      const side = (o: number, y: number): Point => [at.x - at.dz * o - ox, y, at.z + at.dx * o - oz];
      const beyond = -0.35 * Math.sign(off);
      // the arm over the track, held by a rod from the top of the pole
      const arm = (k: number): Point => side(off + (beyond - off) * k, wire + 0.5 + 0.12 * k);
      const near = Math.min(0.3, 0.45 / Math.abs(off));
      tubes.add(arm(0), arm(near), 0.05, 0.05, 6, COLOURS.insulator);
      tubes.add(arm(near), arm(1), 0.03, 0.025, 5, COLOURS.steel);
      wires.add(side(off, wire + 1.55), arm(0.7), 0.012);
      // what the wire hangs on
      const over1 = side(0, wire);
      for (const o of [-0.3, 0.3]) wires.add(arm((off + o * Math.sign(off)) / (off - beyond)), over1, 0.006);
    }
  }
  const out: { poles?: BufferGeometry; wires?: BufferGeometry } = {};
  if (tubes.index.length) {
    const g = (out.poles = new BufferGeometry());
    g.setAttribute('position', new BufferAttribute(new Float32Array(tubes.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(tubes.normal), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(tubes.color), 3));
    g.setIndex(tubes.index);
  }
  if (wires.index.length) {
    const g = (out.wires = new BufferGeometry());
    g.setAttribute('position', new BufferAttribute(new Float32Array(wires.pos), 3));
    // (looking to the side: no snow lies on a wire)
    g.setAttribute('normal', new BufferAttribute(new Float32Array(wires.pos.map((_, i) => (i % 3 ? 0 : 1))), 3));
    g.setAttribute('vtAlong', new BufferAttribute(new Float32Array(wires.along), 4));
    g.setIndex(wires.index);
  }
  return out;
}

/** The material of the wires; `far`: from where they are gone, m. */
function wireMaterial(far: { value: number }): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ color: 0x1b1c1e, transparent: true, depthWrite: false, name: 'overhead-wires' });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.vtWireFar = far;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 vtAlong;\nvarying vec3 vtWire;').replace(
      '#include <begin_vertex>',
      /* glsl */ `#include <begin_vertex>
      {
        // a strip across the line of sight, some pixels wide
        vec3 eye = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
        float away = length(eye);
        float r = abs(vtAlong.w);
        float wide = r + 0.003 * away;
        vec3 side = cross(vtAlong.xyz, eye);
        transformed += side * (sign(vtAlong.w) * wide / max(length(side), 1e-4));
        vtWire = vec3(sign(vtAlong.w) * wide, r, away);
      }`,
    );
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float vtWireFar;\nvarying vec3 vtWire;').replace(
      '#include <color_fragment>',
      /* glsl */ `#include <color_fragment>
      {
        // the share of the pixel that the wire covers, never less than of one a third of a pixel thick
        float px = max(fwidth(vtWire.x), 1e-5);
        float r = max(vtWire.y, 0.17 * px);
        float cover = clamp((min(vtWire.x + 0.5 * px, r) - max(vtWire.x - 0.5 * px, -r)) / px, 0.0, 1.0);
        diffuseColor.a *= cover * (1.0 - smoothstep(0.5 * vtWireFar, vtWireFar, vtWire.z));
      }`,
    );
  };
  m.customProgramCacheKey = () => 'vt-overhead-wires';
  return m;
}

export class OverheadLines {
  readonly root = new Group();
  private readonly tiles = new Map<string, TrackTile>();
  /** How many tracks of the net were looked at. */
  private known = 0;
  private readonly shown = new Map<TrackTile, Group>();
  private readonly far = { value: 0 };
  private readonly poleMat = new MeshPhongMaterial({ vertexColors: true, specular: 0x202020, shininess: 30, name: 'overhead-poles' });
  private readonly wireMat = wireMaterial(this.far);
  private readonly last = new LastEyes();
  /** When to look for tiles again although nobody moved, ms: at once while there are more to make, else when the land beside one may have come. */
  private again = Infinity;
  /** The tiles whose land was not known, and when to try each again, ms. */
  private readonly later = new WeakMap<TrackTile, number>();

  /** `adopt` gives a material the light, the haze and the snow of the world. */
  constructor(adopt: (m: Material) => void) {
    this.root.name = 'overhead-lines';
    still(this.root);
    for (const m of [this.poleMat, this.wireMat]) adopt(m);
  }

  /** Takes the tracks that came to the net since the last call. */
  grow(net: RailNet): void {
    trackTiles({ tracks: net.tracks.slice(this.known).filter(isTram) }, this.tiles);
    this.known = net.tracks.length;
    this.last.forget();
  }

  get count(): { tiles: number; shown: number } {
    return { tiles: this.tiles.size, shown: this.shown.size };
  }

  /** Makes and drops tiles around the cameras, at most one made per call; `on`: whether there are any. */
  update(eyes: readonly Eye[], quality: Quality, src: LineSource, on = true): void {
    if (!this.tiles.size) return;
    const reach = on ? REACH[quality] : 0;
    const now = performance.now();
    if (this.far.value === reach && !this.last.moved(eyes, REFRESH) && now < this.again) return;
    this.last.take(eyes);
    this.far.value = reach;
    for (const t of [...this.shown.keys()]) if (!reach || nearestTo(t, eyes) > reach + 60) this.drop(t);
    let next: TrackTile | undefined;
    let best = Infinity;
    this.again = Infinity;
    const r = Math.ceil(reach / TILE);
    if (reach)
      for (const eye of eyes) {
        const [cx, cz] = [Math.floor(eye.x / TILE), Math.floor(eye.z / TILE)];
        for (let x = cx - r; x <= cx + r; x++)
          for (let z = cz - r; z <= cz + r; z++) {
            const t = this.tiles.get(`${x},${z}`);
            if (!t || (this.shown.has(t) && !t.stale)) continue;
            const d = nearestTo(t, eyes);
            if (d > reach) continue;
            // (one that waits for its land does not hold up the others)
            const wait = this.later.get(t) ?? 0;
            if (wait > now) this.again = Math.min(this.again, wait);
            else if (d < best) [next, best] = [t, d];
          }
      }
    if (!next) return;
    this.again = now;
    if (!this.make(next, src)) this.later.set(next, now + LATER);
  }

  /** Whether the lines of the tile stand now (the land beside its tracks is known). */
  private make(t: TrackTile, src: LineSource): boolean {
    const pieces: number[] = [];
    for (let x = t.x - 1; x <= t.x + 1; x++)
      for (let z = t.z - 1; z <= t.z + 1; z++)
        for (const { track, from, to } of this.tiles.get(`${x},${z}`)?.parts ?? []) {
          const [a, b] = [placeOn(track, from), placeOn(track, to)];
          pieces.push(a.x, a.z, b.x, b.z);
        }
    const g = lineGeometry(t, pieces, src);
    if (!g) return false;
    this.drop(t);
    delete t.stale;
    const group = still(new Group());
    for (const [shape, material] of [[g.poles, this.poleMat], [g.wires, this.wireMat]] as const) {
      if (!shape) continue;
      const mesh = new Mesh(shape, material);
      mesh.position.set(t.x * TILE, 0, t.z * TILE);
      mesh.receiveShadow = mesh.castShadow = material === this.poleMat;
      group.add(still(mesh));
    }
    this.root.add(group);
    this.shown.set(t, group);
    return true;
  }

  private drop(t: TrackTile): void {
    const group = this.shown.get(t);
    if (!group) return;
    this.root.remove(group);
    for (const m of group.children) (m as Mesh).geometry.dispose();
    this.shown.delete(t);
  }

  dispose(): void {
    for (const t of [...this.shown.keys()]) this.drop(t);
    this.poleMat.dispose();
    this.wireMat.dispose();
  }
}
