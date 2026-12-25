/**
 * The light of the street lamps, and of the windows on the ground before
 * them, on everything that stands or lies in it: street, pavement, snow,
 * walls, cars, trees and falling flakes.
 *
 * A town has far too many lamps for lights of the scene. Their light is
 * painted into a map seen from above (`LightMap`), once per place, and the
 * shader of every material reads it with one texture lookup, however many
 * lamps there are. Each texel holds how much light arrives, and from where: the
 * mean way to the lamps and their height, so walls are lit from the
 * right side and nothing above a lamp or in a tunnel under it is.
 *
 * - **Windows** have a map of their own, near the camera only: how much of their
 *   light falls on the ground there, and the ground's height.
 * - **Two maps** around the camera: a fine one, and a coarse one as far as the
 *   lamps are placed (street-lights.ts); the second takes over smoothly.
 * - **Still:** a texel stays on its place on the ground when the map moves with
 *   the camera, so the light does not swim.
 * - **By day** the light is black, one skipped branch per material.
 */
import { ClampToEdgeWrapping, DataTexture, HalfFloatType, LinearFilter, NoColorSpace, RGBAFormat, RGFormat, Vector2, Vector3, Vector4, type Texture } from 'three';

/** A place where light comes from: a lamp's head. */
export interface LampHead {
  x: number;
  y: number;
  z: number;
  /** Unit vector in plan from the post over the street. */
  dx: number;
  dz: number;
  /** It lights the ground alike on all sides, this far, m; undefined: as over a street (`POOL`). */
  round?: number | undefined;
}

/** Light from the windows of a wall, per piece (`SPILL_STRIDE` numbers): the wall's foot from (x0, z0) to (x1, z1), the ground's height, the way out of the wall, and how strong. */
export const SPILL_STRIDE = 8;

/** How far a lamp lights the ground along the street, across it and behind its post, m. */
const POOL = { along: 20, across: 14, behind: 9 } as const;
/** How far the windows light the ground before a wall, m. */
const SPILL_WIDTH = 5;

export const lampLightUniforms = () => ({
  /** The lamps' colour, × their pattern; black by day. */
  vtStreetLight: { value: new Vector3() },
  /** How far from the camera the fine map and the coarse one reach, m (0: no light). */
  vtLightReach: { value: new Vector2() },
  vtLightNear: { value: darkness as Texture },
  vtLightFar: { value: darkness as Texture },
  /** The windows' light on the ground, on the place of the fine map, and its colour. */
  vtLightWindows: { value: darkness as Texture },
  vtWindowLight: { value: new Vector3() },
  /** A map's corner (x, z), 1 / its side, and the height its heights count from. */
  vtLightNearAt: { value: new Vector4() },
  vtLightFarAt: { value: new Vector4() },
});
export type LampLightUniforms = ReturnType<typeof lampLightUniforms>;

/** What the shaders read before a map is painted. */
const darkness = new DataTexture(new Uint16Array(4), 1, 1, RGBAFormat, HalfFloatType);
darkness.needsUpdate = true;

/** `vtStreetLit(p, n)`: the lamps' light at the world position `p` on a surface with the normal `n`, to multiply with its colour. */
export const LAMP_LIGHT_GLSL = /* glsl */ `
uniform vec3 vtStreetLight;
uniform vec2 vtLightReach;
uniform sampler2D vtLightNear;
uniform sampler2D vtLightFar;
uniform sampler2D vtLightWindows;
uniform vec3 vtWindowLight;
uniform vec4 vtLightNearAt;
uniform vec4 vtLightFarAt;
float vtLampsAt(sampler2D map, vec4 at, vec3 p, vec3 n) {
  vec4 s = textureLod(map, (p.xz - at.xy) * at.z, 0.0);
  if (s.r < 0.002) return 0.0;
  vec3 to = vec3(s.g, s.a, s.b) / s.r;
  to.y += at.w - p.y;
  // nothing above the lamps, and not what lies deep under the street
  float level = smoothstep(0.0, 1.2, to.y) * smoothstep(14.0, 10.5, to.y);
  float facing = dot(n, normalize(to));
  // (many lamps close together dazzle nobody)
  return min(s.r, 2.5) * level * smoothstep(-0.15, 0.1, facing) * (0.35 + 0.65 * max(facing, 0.0));
}
float vtWindowsAt(vec3 p, vec3 n) {
  vec2 s = textureLod(vtLightWindows, (p.xz - vtLightNearAt.xy) * vtLightNearAt.z, 0.0).rg;
  if (s.r < 0.002) return 0.0;
  float up = p.y - vtLightNearAt.w - s.g / s.r;
  return s.r * smoothstep(-3.0, -1.0, up) * smoothstep(2.6, 0.4, up) * (0.3 + 0.7 * max(n.y, 0.0));
}
vec3 vtStreetLit(vec3 p, vec3 n) {
  if (vtStreetLight.r <= 0.0) return vec3(0.0);
  float d = distance(p.xz, cameraPosition.xz);
  if (d >= vtLightReach.y) return vec3(0.0);
  float far = smoothstep(0.75 * vtLightReach.x, vtLightReach.x, d);
  float light = 0.0;
  float windows = 0.0;
  if (far < 1.0) {
    light = (1.0 - far) * vtLampsAt(vtLightNear, vtLightNearAt, p, n);
    windows = (1.0 - far) * vtWindowsAt(p, n);
  }
  if (far > 0.0) light += far * vtLampsAt(vtLightFar, vtLightFarAt, p, n);
  return vtStreetLight * (light * (1.0 - smoothstep(0.8 * vtLightReach.y, vtLightReach.y, d))) + vtWindowLight * (0.55 * windows);
}`;

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** How bright the ground is at (along, out) from the point under a lamp's head, 0 … 1: wide along the street, short behind the post. */
export function poolLight(along: number, out: number): number {
  const u = along / POOL.along;
  const v = out / (out < 0 ? POOL.behind : POOL.across);
  const r2 = u * u + v * v;
  if (r2 >= 1) return 0;
  const edge = 1 - r2;
  return (edge * edge) / (1 + 2.2 * r2);
}

/** How bright the ground is `d` m before a lit wall, 0 … 1 (and a little behind it, where nobody sees it, so the light does not fade towards the wall). */
export const spillLight = (d: number): number => (d < -1.5 || d >= SPILL_WIDTH ? 0 : (0.45 + 0.55 * smooth(d / 1.2)) * (1 - smooth(d / SPILL_WIDTH)));

/** Numbers to compute with, and as half floats (16 bits) for the GPU: the only ones that every WebGL 2 device filters. */
class Halves {
  readonly full: Float32Array<ArrayBuffer>;
  readonly half: Uint16Array<ArrayBuffer>;
  private readonly bits: Uint32Array;
  constructor(count: number) {
    this.full = new Float32Array(count);
    this.half = new Uint16Array(count);
    this.bits = new Uint32Array(this.full.buffer);
  }
  /** Fills the half floats, a part at each step. */
  *convert(): Generator<void> {
    const { bits, half } = this;
    for (let i = 0; i < bits.length; i++) {
      if (i % 32768 === 0) yield;
      const b = bits[i]!;
      const e = (b >>> 23) & 255;
      half[i] = e <= 112 ? 0 : e >= 143 ? ((b >>> 16) & 0x8000) | 0x7bff : ((b >>> 16) & 0x8000) | ((e - 112) << 10) | ((b >>> 13) & 0x3ff);
    }
  }
}

function halfTexture(data: Uint16Array<ArrayBuffer>, size: number, format: typeof RGBAFormat | typeof RGFormat): DataTexture {
  const t = new DataTexture(data, size, size, format, HalfFloatType);
  t.magFilter = t.minFilter = LinearFilter;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.colorSpace = NoColorSpace;
  t.generateMipmaps = false;
  return t;
}

/** One map of the light around a place. */
export class LightMap {
  readonly texture: DataTexture;
  /** Per texel the windows' light on the ground, and × the ground's height. */
  readonly windows: DataTexture | undefined;
  /** Texels per side, and the metres of one. */
  readonly size: number;
  readonly metres: number;
  /** Corner (x, z), 1 / side, base height: for the shader. */
  readonly at = new Vector4();
  /** Per texel: the light; × the way to the lamp in x and z; × its height. */
  private readonly sum: Halves;
  private readonly spill: Halves | undefined;

  /** `windows`: with a map of the windows' light. */
  constructor(size: number, metres: number, windows = false) {
    this.size = size;
    this.metres = metres;
    this.sum = new Halves(size * size * 4);
    this.texture = halfTexture(this.sum.half, size, RGBAFormat);
    if (!windows) return;
    this.spill = new Halves(size * size * 2);
    this.windows = halfTexture(this.spill.half, size, RGFormat);
  }

  /** Paints the light of `heads` and of the walls' windows (`spills`) around (x, z), heights counted from `y`, at once. */
  paint(x: number, y: number, z: number, heads: Iterable<LampHead>, spills: Iterable<Float32Array> = []): void {
    for (const _ of this.painting(x, y, z, heads, spills));
  }

  /** `paint` in short steps, to spread over several frames; the shaders see the map as it was until the last one. */
  *painting(x: number, y: number, z: number, heads: Iterable<LampHead>, spills: Iterable<Float32Array> = []): Generator<void> {
    const { size, metres: m } = this;
    const sum = this.sum.full.fill(0);
    const lit = this.spill?.full.fill(0);
    // whole texels, so each stays on its place
    const x0 = (Math.floor(x / m) - size / 2) * m;
    const z0 = (Math.floor(z / m) - size / 2) * m;
    // the outermost texels stay dark: beyond the map they go on
    const clamp = (v: number): number => Math.max(1, Math.min(size - 2, v));
    /** Calls `fn` for the texels of a box in plan. */
    const each = (minX: number, maxX: number, minZ: number, maxZ: number, fn: (texel: number, px: number, pz: number) => void): void => {
      if (maxX < x0 || minX > x0 + size * m || maxZ < z0 || minZ > z0 + size * m) return;
      const [i0, i1, j0, j1] = [clamp(Math.floor((minX - x0) / m)), clamp(Math.floor((maxX - x0) / m)), clamp(Math.floor((minZ - z0) / m)), clamp(Math.floor((maxZ - z0) / m))];
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * size + i, x0 + (i + 0.5) * m, z0 + (j + 0.5) * m);
    };
    // where two walls meet, the brighter one counts
    if (lit) for (const s of spills)
      for (let k = 0; k < s.length; k += SPILL_STRIDE) {
        if (k % (32 * SPILL_STRIDE) === 0) yield;
        const ax = s[k]!;
        const az = s[k + 1]!;
        const bx = s[k + 2]!;
        const bz = s[k + 3]!;
        const ground = s[k + 4]!;
        const nx = s[k + 5]!;
        const nz = s[k + 6]!;
        const strength = s[k + 7]!;
        const r = SPILL_WIDTH;
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 0.01) continue;
        const ux = (bx - ax) / length;
        const uz = (bz - az) / length;
        each(Math.min(ax, bx) - r, Math.max(ax, bx) + r, Math.min(az, bz) - r, Math.max(az, bz) + r, (texel, px, pz) => {
          const d = (px - ax) * nx + (pz - az) * nz;
          const t = (px - ax) * ux + (pz - az) * uz;
          const beside = Math.max(-t, t - length, 0);
          const w = strength * spillLight(d) * (1 - smooth(beside / 2.5));
          if (w <= lit[texel * 2]!) return;
          lit[texel * 2] = w;
          lit[texel * 2 + 1] = w * (ground - y);
        });
      }
    let n = 0;
    for (const h of heads) {
      if (n++ % 4 === 0) yield;
      const r = POOL.along;
      each(h.x - r, h.x + r, h.z - r, h.z + r, (texel, px, pz) => {
        const ex = px - h.x;
        const ez = pz - h.z;
        const w = h.round ? poolLight((Math.hypot(ex, ez) * POOL.along) / h.round, 0) : poolLight(-ex * h.dz + ez * h.dx, ex * h.dx + ez * h.dz);
        if (!w) return;
        const o = texel * 4;
        sum[o]! += w;
        sum[o + 1]! -= w * ex;
        sum[o + 2]! -= w * ez;
        sum[o + 3]! += w * (h.y - y);
      });
    }
    yield* this.sum.convert();
    if (this.spill) yield* this.spill.convert();
    this.at.set(x0, z0, 1 / (size * m), y);
    this.texture.needsUpdate = true;
    if (this.windows) this.windows.needsUpdate = true;
  }

  dispose(): void {
    this.texture.dispose();
    this.windows?.dispose();
  }
}
