/**
 * The lights of the airports by night (tools/map/README.md "Airports"): one instanced draw of small quads that add their
 * light, like the heads of the street lamps (street-lights.ts), but in the colour of each light, and brightest for who
 * looks into its beam. No light falls on the ground. By day nothing is computed or drawn; the lamps themselves are
 * objects (mapped-airports.ts).
 */
import { AdditiveBlending, BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, UniformsLib, UniformsUtils, Vector2, Vector4 } from 'three';
import type { LightColour, MapObject } from '../../tools/map/world/objects-format.ts';
import type { Quality } from './graphics.ts';
import type { Point3Like } from './tiles.ts';

/** How far they shine, m: within what is loaded of the map (1500 m). */
const REACH: Readonly<Record<Quality, number>> = { lowest: 600, low: 900, medium: 1200, high: 1450 };
/** The height of a lamp over the ground, m, and of one in the paving. */
const HEIGHT = { raised: 0.4, inset: 0.05 } as const;
/** Time to look up the heights of their places, per frame, ms. */
const PLACE_MS = 0.4;
/** As they are on the screen. */
const TINTS: Readonly<Record<LightColour, readonly [number, number, number]>> = { white: [1, 0.93, 0.78], green: [0.1, 1, 0.45], red: [1, 0.12, 0.06], blue: [0.28, 0.46, 1], yellow: [1, 0.7, 0.1] };

export interface LightGround {
  terrainHeightAt(x: number, z: number): number | undefined;
  readonly drawnVersion: number;
}

/** The places of the lights of an object: x, y, z of each that has ground under it. */
function placesOf({ x, z, paths, raised }: MapObject, ground: LightGround): number[] {
  const up = raised ? HEIGHT.raised : HEIGHT.inset;
  return (paths ?? []).flatMap((p) =>
    p.flatMap((px, i): number[] => {
      if (i % 2) return [];
      const [wx, wz] = [x + px, z + p[i + 1]!];
      const y = ground.terrainHeightAt(wx, wz);
      return y === undefined ? [] : [wx, y + up, wz];
    }),
  );
}

export class AirportLights {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly reach = { value: 0 };
  private objects: readonly MapObject[] = [];
  private readonly places = new Map<MapObject, readonly number[]>();
  /** What is still to be looked up. */
  private queue: MapObject[] = [];
  private changed = false;
  private seen = -1;

  constructor() {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.instanceCount = 0;
    const screen = new Vector2(1, 1);
    const material = new ShaderMaterial({
      uniforms: { ...UniformsUtils.clone(UniformsLib.fog), vtReach: this.reach, vtScreen: { value: screen } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: true,
      toneMapped: false,
    });
    this.mesh = new Mesh(g, material);
    this.mesh.name = 'airport-lights';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // with the heads of the street lamps: after the sky
    this.mesh.renderOrder = 1001;
    const viewport = new Vector4();
    this.mesh.onBeforeRender = (renderer) => {
      renderer.getCurrentViewport(viewport);
      screen.set(viewport.z, viewport.w).multiplyScalar(0.5);
    };
  }

  /** How many shine. */
  get count(): number {
    return this.mesh.visible ? this.mesh.geometry.instanceCount : 0;
  }

  /** What the map has, when it changed. */
  setObjects(all: readonly MapObject[]): void {
    this.objects = all.filter((o) => o.kind === 'airport-lights' && o.colour && o.colour in TINTS);
    const now = new Set(this.objects);
    for (const o of this.places.keys())
      if (!now.has(o)) {
        this.places.delete(o);
        this.changed = true;
      }
    this.queue = this.objects.filter((o) => !this.places.has(o));
  }

  /** Per frame at night. `eye`: where the numbers count from; the lights of all airports shine, in every view. */
  update(eye: Point3Like, quality: Quality, ground: LightGround): void {
    this.reach.value = REACH[quality];
    // other terrain is drawn: its heights differ a little (a look under way is finished first)
    if (!this.queue.length && ground.drawnVersion !== this.seen) {
      this.seen = ground.drawnVersion;
      this.queue = [...this.objects];
    }
    const until = performance.now() + PLACE_MS;
    while (this.queue.length && performance.now() < until) {
      const o = this.queue.pop()!;
      const [places, had] = [placesOf(o, ground), this.places.get(o)];
      if (had && had.length === places.length && had.every((v, i) => Math.abs(v - places[i]!) < 0.05)) continue;
      this.places.set(o, places);
      this.changed = true;
    }
    if (this.changed && !this.queue.length) this.write(eye);
    this.mesh.visible = this.mesh.geometry.instanceCount > 0;
  }

  /** By day. */
  off(): void {
    this.mesh.visible = false;
  }

  private write(eye: Point3Like): void {
    this.changed = false;
    const g = this.mesh.geometry;
    const n = [...this.places.values()].reduce((s, p) => s + p.length / 3, 0);
    if ((g.getAttribute('at')?.count ?? 0) < n) {
      // (three.js keeps the buffers of the attributes it knew: they go with the geometry's)
      g.dispose();
      for (const [name, size] of [['at', 3], ['tint', 3], ['beam', 2]] as const) g.setAttribute(name, new InstancedBufferAttribute(new Float32Array(Math.max(256, Math.ceil(n * 1.3)) * size), size).setUsage(DynamicDrawUsage));
    }
    g.instanceCount = n;
    if (!n) return;
    const [at, tint, beam] = ['at', 'tint', 'beam'].map((name) => g.getAttribute(name) as InstancedBufferAttribute) as [InstancedBufferAttribute, InstancedBufferAttribute, InstancedBufferAttribute];
    let i = 0;
    for (const [{ colour, heading }, places] of this.places) {
      const rgb = TINTS[colour!];
      const to = heading === undefined ? ([0, 0] as const) : ([Math.sin(heading), -Math.cos(heading)] as const);
      for (let k = 0; k < places.length; k += 3, i++) {
        // near the camera's place, so the numbers stay small and exact
        at.setXYZ(i, places[k]! - eye.x, places[k + 1]! - eye.y, places[k + 2]! - eye.z);
        tint.setXYZ(i, ...rgb);
        beam.setXY(i, ...to);
      }
    }
    for (const a of [at, tint, beam]) a.needsUpdate = true;
    this.mesh.position.copy(eye);
    this.mesh.updateMatrixWorld();
  }

  dispose(): void {
    this.off();
    this.places.clear();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const VERTEX = /* glsl */ `
attribute vec3 at;
attribute vec3 tint;
attribute vec2 beam;
uniform vec2 vtScreen;
uniform float vtReach;
varying vec2 vtQ;
varying vec3 vtTint;
varying float vtCore;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(at, 1.0);
  float d = length(mvPosition.xyz);
  vtQ = position.xy;
  // small, and no less than a few pixels
  float pixels = projectionMatrix[1][1] * vtScreen.y / max(-mvPosition.z, 0.1);
  float r = max(0.45, 3.0 / pixels);
  vtCore = smoothstep(15.0, 120.0, d);
  float glow = mix(0.75, mix(0.95, 0.45, smoothstep(250.0, 1200.0, d)), vtCore) * (1.0 - smoothstep(0.75, 1.0, d / vtReach));
  // from behind its beam a lamp is dark
  if (dot(beam, beam) > 0.5) {
    vec2 to = cameraPosition.xz - (modelMatrix * vec4(at, 1.0)).xz;
    glow *= smoothstep(-0.05, 0.4, dot(beam, to) / max(length(to), 0.1));
  }
  vtTint = tint * glow;
  // in front of its own lamp, and of the ground far away, which is drawn with fewer triangles
  mvPosition.xyz *= 1.0 - max(min(0.15, 0.2 * d), 0.004 * d) / max(d, 0.1);
  mvPosition.xy += position.xy * r;
  gl_Position = glow > 0.004 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0);
  #include <fog_vertex>
}`;

const FRAGMENT = /* glsl */ `
varying vec2 vtQ;
varying vec3 vtTint;
varying float vtCore;
#include <fog_pars_fragment>
void main() {
  float d2 = dot(vtQ, vtQ);
  if (d2 >= 1.0) discard;
  float edge = 1.0 - d2;
  float light = edge * edge * mix(0.35 * exp(-d2 * 3.0) + 0.65 * exp(-d2 * 30.0), exp(-d2 * 2.5), vtCore);
  // (display values: whiter in the middle near the camera)
  vec3 lit = (vtTint + 0.35 * max(vtTint.r, max(vtTint.g, vtTint.b)) * exp(-d2 * 30.0) * (1.0 - vtCore)) * light;
  gl_FragColor = vec4(lit, 1.0);
  // the haze takes light away and adds none of its own here
  #include <fog_fragment>
  #ifdef USE_FOG
    gl_FragColor.rgb = lit * (1.0 - fogFactor);
  #endif
}`;
