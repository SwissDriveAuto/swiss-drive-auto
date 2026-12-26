/**
 * The light of the street lamps by night: a glow at every lamp's head and the
 * light on what stands around it, from the camera to as far as `LIGHT_REACH`,
 * where the lamps themselves are long too small to be drawn.
 *
 * - **Which lamps:** all that `lampsNear` (street-life.ts) says, the one place
 *   that knows where a lamp stands. They are asked for in squares of `CELL` m,
 *   the nearest first, a little per frame, and again when more of the map is
 *   loaded, so nothing depends on where the camera came from.
 * - **Placed lamps** (`setPlaced`) are those of the player's objects (object-scene.ts): they shine in the same way, and no rule takes one away.
 * - **Light on surfaces:** painted into two maps (lamp-light.ts), again when the
 *   camera has moved or something new is lit; with it what the lit windows
 *   throw on the ground before the houses (town-lights.ts).
 * - **Heads:** one instanced draw of small quads that add their light; from afar
 *   each is a point no smaller than a pixel, so a town's streets show as
 *   strings of lights.
 * - **Several views** (two people at one screen): each camera has a
 *   `StreetLights` of its own, since the shaders take the maps around one
 *   camera only. `aim` gives them those of the view that is drawn next, and
 *   shows its glows and no others.
 * - **By day** nothing is computed, painted or drawn.
 */
import { AdditiveBlending, BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, UniformsLib, UniformsUtils, Vector2, Vector3, Vector4 } from 'three';
import type { Quality } from './graphics.ts';
import { LightMap, type LampHead, type LampLightUniforms } from './lamp-light.ts';
import { LAMP_HEAD } from './street-furniture.ts';
import { keeps, lampsNear, type Lamp, type StreetSource } from './street-life.ts';
import type { Point3Like } from './tiles.ts';

/** How far the lamps shine, m: within the land cover that the trees load anyway (`TREE_BUDGETS`), which says where lamps stand. */
export const LIGHT_REACH: Record<Quality, number> = { lowest: 300, low: 600, medium: 900, high: 1200 };
/** The squares in which the lamps are looked up, m, and the time for it per frame, ms. */
const CELL = 150;
const LOOK_UP_MS = 0.6;
/** The maps are painted again when the camera has moved this far, m, and not more often than this, ms. */
const MOVED = { near: 25, far: 90 } as const;
const PAINT_MS = { near: 200, far: 500 } as const;
/** The time for painting per frame, ms: a map takes several frames. */
const PAINT_STEP_MS = 0.8;
/** The fine map gives way to the coarse one this far before its edge, m: the way of a fast car until the next one is painted. */
const MARGIN = 60;
/** Texels per side of the maps, and the metres of a texel in the fine one. */
const NEAR = { metres: 1.25, size: { lowest: 256, low: 320, medium: 384, high: 512 } } as const;
const FAR_SIZE = 512;
/** The windows' light on the ground of building tiles this near, m: as far as the largest fine map. */
export const SPILL_REACH = 330;

/** The light the windows of a building tile throw on the ground (`windowSpill`). */
export interface TileSpill {
  spill: Float32Array;
}

/** A lamp that the player placed: the place of its head in plan, how high that is above the ground at its post, and how it shines (`LampHead`). */
export interface PlacedLamp extends Omit<LampHead, 'y'> {
  post: readonly [x: number, z: number];
  up: number;
}

interface Cell {
  x: number;
  z: number;
  lamps: LampHead[];
  /** What was loaded when they were looked up (`StreetSource.version`). */
  version: number;
}

/** A map of the light and where it was last painted. */
interface Painted {
  map: LightMap;
  x: number;
  z: number;
  t: number;
  /** Something in it changed. */
  stale: boolean;
  /** The rest of the painting under way; calls `shown` when it is done. */
  job?: { steps: Generator<void>; shown?: () => void } | undefined;
}

const headOf = (l: Lamp): LampHead => ({ x: l.x + l.dx * LAMP_HEAD.out, y: l.y + LAMP_HEAD.up, z: l.z + l.dz * LAMP_HEAD.out, dx: l.dx, dz: l.dz });

/** Whether two looks at a square found the same lamps. */
const same = (a: readonly LampHead[], b: readonly LampHead[]): boolean => a.length === b.length && a.every((l, i) => l.x === b[i]!.x && l.z === b[i]!.z && l.round === b[i]!.round && Math.abs(l.y - b[i]!.y) < 0.05);

/** How far a square of `CELL` m with the middle (c.x, c.z) is from a point, at least. */
const away = (c: { x: number; z: number }, eye: Point3Like): number => Math.hypot(Math.max(0, Math.abs(c.x - eye.x) - CELL / 2), Math.max(0, Math.abs(c.z - eye.z) - CELL / 2));

export class StreetLights {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly light: LampLightUniforms;
  private readonly cells = new Map<string, Cell>();
  /** The squares still to look up, the nearest last, and for what they were listed. */
  private queue: { key: string; x: number; z: number }[] = [];
  private listed = { version: -1, x: Infinity, z: 0, t: -Infinity };
  private near: Painted | undefined;
  private far: Painted | undefined;
  private quality: Quality | undefined;
  /** How far the maps reach, m (`vtLightReach`); 0: no lamp shines. */
  private readonly reach = new Vector2();
  private spills: readonly TileSpill[] = [];
  private share = 1;
  private placed: readonly PlacedLamp[] = [];
  /** Those of them that are near, on the terrain as it is loaded. */
  private placedHeads: readonly LampHead[] = [];
  /** Of the scene in the map, which `keeps` goes by. */
  private origin: StreetSource['origin'];

  /** `light`: the game's uniforms, which its materials read. */
  constructor(light: LampLightUniforms) {
    this.light = light;
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = 0;
    const screen = new Vector2(1, 1);
    const material = new ShaderMaterial({
      uniforms: { ...UniformsUtils.clone(UniformsLib.fog), vtStreetLight: light.vtStreetLight, vtLightReach: light.vtLightReach, vtScreen: { value: screen } },
      vertexShader: GLOW_VERTEX,
      fragmentShader: GLOW_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: true,
      toneMapped: false,
    });
    this.mesh = new Mesh(g, material);
    this.mesh.name = 'lamp-glow';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // after the sky, which is drawn last of all that is solid
    this.mesh.renderOrder = 1001;
    const viewport = new Vector4();
    this.mesh.onBeforeRender = (renderer) => {
      renderer.getCurrentViewport(viewport);
      screen.set(viewport.z, viewport.w).multiplyScalar(0.5);
    };
  }

  /** How many lamps shine in the view that `aim` set. */
  get count(): number {
    return this.mesh.visible ? this.mesh.geometry.instanceCount : 0;
  }

  /** The share of the lamps that are there (obstacles.ts). */
  setShare(share: number): void {
    if (share === this.share) return;
    this.share = share;
    this.changed();
  }

  /** What the windows light on the ground, of the building tiles near the camera; the same array while nothing changed. */
  setSpills(spills: readonly TileSpill[]): void {
    if (spills === this.spills) return;
    this.spills = spills;
    if (this.near) this.near.stale = true;
  }

  /** The lamps that the player placed; the same list while they did not change. */
  setPlaced(lamps: readonly PlacedLamp[]): void {
    if (lamps === this.placed) return;
    this.placed = lamps;
    this.listed.version = -1;
  }

  private changed(): void {
    for (const p of [this.near, this.far]) if (p) p.stale = true;
  }

  /** Per frame at night: `aim` shows it. */
  update(eye: Point3Like, quality: Quality, src: StreetSource, now: number): void {
    this.origin = src.origin;
    const reach = LIGHT_REACH[quality];
    if (quality !== this.quality || !this.near || !this.far) {
      this.near?.map.dispose();
      this.far?.map.dispose();
      const fresh = { x: Infinity, z: 0, t: -Infinity, stale: true };
      this.near = { map: new LightMap(NEAR.size[quality], NEAR.metres, true), ...fresh };
      this.far = { map: new LightMap(FAR_SIZE, (2 * (reach + MOVED.far)) / (FAR_SIZE - 4)), ...fresh };
      this.quality = quality;
      this.listed.version = -1;
    }
    this.lookUp(eye, reach + MOVED.far, src, now);
    const { near, far } = this;
    const half = (NEAR.size[quality] / 2 - 2) * NEAR.metres;
    const first = !Number.isFinite(near.x) || !Number.isFinite(far.x);
    if (due(near, eye, 'near', now))
      near.job = {
        steps: near.map.painting(eye.x, eye.y, eye.z, this.heads(eye, half * Math.SQRT2 + 20), this.spills.map((s) => s.spill)),
      };
    if (due(far, eye, 'far', now)) {
      const heads = this.heads(eye, reach + MOVED.far);
      const from = new Vector3().copy(eye);
      far.job = {
        steps: far.map.painting(eye.x, eye.y, eye.z, heads),
        shown: () => this.place(from, heads),
      };
    }
    // new maps at once, later ones a little per frame
    const until = first ? Infinity : performance.now() + PAINT_STEP_MS;
    for (const p of [near, far]) work(p, until);
    this.reach.set(half - MARGIN, reach);
  }

  /** `on`: the view of this camera is drawn next, so the shaders take its light and its glows show; else the glows are hidden. */
  aim(on: boolean): void {
    const { near, far, light, reach } = this;
    this.mesh.visible = on && reach.y > 0 && this.mesh.geometry.instanceCount > 0;
    if (!on) return;
    light.vtLightReach.value.copy(reach);
    if (!near || !far) return;
    // (a map says where it lies once it is painted)
    light.vtLightNear.value = near.map.texture;
    if (near.map.windows) light.vtLightWindows.value = near.map.windows;
    light.vtLightNearAt.value.copy(near.map.at);
    light.vtLightFar.value = far.map.texture;
    light.vtLightFarAt.value.copy(far.map.at);
  }

  /** No lamp shines (day, or a ground look without streets' lamps). */
  off(): void {
    this.reach.set(0, 0);
    this.mesh.visible = false;
    this.light.vtLightReach.value.set(0, 0);
  }

  /** Looks up the lamps of the squares within `reach` that are new or may have changed, for a moment. */
  private lookUp(eye: Point3Like, reach: number, src: StreetSource, now: number): void {
    const l = this.listed;
    const version = src.version();
    const moved = Math.hypot(eye.x - l.x, eye.z - l.z) > CELL / 2;
    if (moved || (version !== l.version && now - l.t > 700)) {
      this.listed = { version, x: eye.x, z: eye.z, t: now };
      for (const [key, c] of this.cells) if (away(c, eye) > reach + CELL) this.cells.delete(key);
      this.queue = [];
      const r = Math.ceil(reach / CELL) + 1;
      const [ex, ez] = [Math.floor(eye.x / CELL), Math.floor(eye.z / CELL)];
      // only the squares not looked up yet in the map as it is now: a look that a move of the camera put off comes again
      for (let i = ex - r; i <= ex + r; i++)
        for (let j = ez - r; j <= ez + r; j++) {
          const cell = { key: `${i},${j}`, x: (i + 0.5) * CELL, z: (j + 0.5) * CELL };
          if (away(cell, eye) <= reach && this.cells.get(cell.key)?.version !== version) this.queue.push(cell);
        }
      this.queue.sort((a, b) => away(b, eye) - away(a, eye));
      const placed = this.placed.flatMap((l): LampHead[] => {
        const ground = Math.hypot(l.x - eye.x, l.z - eye.z) < reach + CELL ? src.terrain(...l.post) : undefined;
        return ground === undefined ? [] : [{ x: l.x, y: ground + l.up, z: l.z, dx: l.dx, dz: l.dz, round: l.round }];
      });
      if (!same(this.placedHeads, placed)) this.changed();
      this.placedHeads = placed;
    }
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < LOOK_UP_MS) {
      const { key, x, z } = this.queue.pop()!;
      const inside = (px: number, pz: number): boolean => Math.floor(px / CELL) === Math.floor(x / CELL) && Math.floor(pz / CELL) === Math.floor(z / CELL);
      const lamps = lampsNear(src, x, z, CELL / 2, inside).map(headOf);
      const before = this.cells.get(key)?.lamps ?? [];
      this.cells.set(key, { x, z, lamps, version });
      if (!same(before, lamps)) this.changed();
    }
  }

  private heads(eye: Point3Like, reach: number): LampHead[] {
    const out: LampHead[] = [];
    for (const c of this.cells.values()) if (away(c, eye) <= reach) for (const l of c.lamps) if (keeps(l, this.share, this.origin)) out.push(l);
    for (const l of this.placedHeads) if (Math.hypot(l.x - eye.x, l.z - eye.z) <= reach) out.push(l);
    return out;
  }

  /** Puts the glows at the lamps' heads. */
  private place(eye: Point3Like, heads: readonly LampHead[]): void {
    const g = this.mesh.geometry;
    let at = g.getAttribute('at') as InstancedBufferAttribute | undefined;
    if (!at || at.count < heads.length) {
      // (three.js keeps the buffers of the attributes it knew: they go with the geometry's)
      g.dispose();
      at = new InstancedBufferAttribute(new Float32Array(Math.max(256, Math.ceil(heads.length * 1.5)) * 3), 3).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
      g.setAttribute('at', at);
    }
    // near the camera's place, so the numbers stay small and exact
    heads.forEach((h, i) => at.setXYZ(i, h.x - eye.x, h.y - eye.y, h.z - eye.z));
    at.needsUpdate = true;
    g.instanceCount = heads.length;
    this.mesh.position.copy(eye);
    this.mesh.updateMatrixWorld();
  }

  dispose(): void {
    this.off();
    this.near?.map.dispose();
    this.far?.map.dispose();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** Goes on with the painting of a map until the time is up. */
function work(p: Painted, until: number): void {
  while (p.job && performance.now() < until) {
    if (!p.job.steps.next().done) continue;
    p.job.shown?.();
    p.job = undefined;
  }
}

/** Whether a map must be painted again now; if so, it counts as painted here. */
function due(p: Painted, eye: Point3Like, kind: keyof typeof MOVED, now: number): boolean {
  if (p.job || !(p.stale || Math.hypot(eye.x - p.x, eye.z - p.z) > MOVED[kind]) || now - p.t < PAINT_MS[kind]) return false;
  Object.assign(p, { x: eye.x, z: eye.z, t: now, stale: false });
  return true;
}

const GLOW_VERTEX = /* glsl */ `
attribute vec3 at;
uniform vec2 vtScreen;
uniform vec2 vtLightReach;
varying vec2 vtQ;
varying float vtGlow;
varying float vtCore;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(at, 1.0);
  float d = length(mvPosition.xyz);
  vtQ = position.xy;
  // the haze around the lamp, and no less than a few pixels
  float pixels = projectionMatrix[1][1] * vtScreen.y / max(-mvPosition.z, 0.1);
  float r = max(2.2, 2.8 / pixels);
  // (a point the size of a pixel or two shines for the whole lamp, fainter with the distance)
  float far = smoothstep(60.0, 350.0, d);
  vtCore = far;
  vtGlow = mix(0.6, mix(1.0, 0.45, smoothstep(300.0, 1200.0, d)), far) * (1.0 - smoothstep(0.8, 1.0, d / vtLightReach.y));
  // in front of its own housing
  mvPosition.xyz *= 1.0 - min(0.4, 0.2 * d) / max(d, 0.1);
  mvPosition.xy += position.xy * r;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const GLOW_FRAGMENT = /* glsl */ `
uniform vec3 vtStreetLight;
varying vec2 vtQ;
varying float vtGlow;
varying float vtCore;
#include <fog_pars_fragment>
void main() {
  float d2 = dot(vtQ, vtQ);
  if (d2 >= 1.0) discard;
  float edge = 1.0 - d2;
  float light = edge * edge * mix(0.3 * exp(-d2 * 3.0) + 0.7 * exp(-d2 * 40.0), exp(-d2 * 3.0), vtCore) * vtGlow;
  // (display values: the lamp's colour, whiter in the middle)
  gl_FragColor = vec4(mix(sqrt(vtStreetLight), vec3(1.0, 0.95, 0.85), 0.5 * exp(-d2 * 9.0)) * light, 1.0);
  // the haze takes light away and adds none of its own here
  vec3 lit = gl_FragColor.rgb;
  #include <fog_fragment>
  #ifdef USE_FOG
    gl_FragColor.rgb = lit * (1.0 - fogFactor);
  #endif
}`;
