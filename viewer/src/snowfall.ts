/**
 * Falling snow around the camera (the light look "snowing"): one instanced
 * mesh of flakes in a box that moves with the view. The flakes stand still in
 * the world apart from their fall and the wind: the shader wraps each one
 * round the box, so the camera's own movement brings them towards the driver,
 * and nothing is done per flake on the CPU. Each flake is drawn from where it
 * is to where it was a moment ago as seen from the camera, so at speed they
 * become short streaks; they turn fainter with the speed, so the road stays
 * readable.
 *
 * At night the flakes are dark but for those in the headlights and under the street lamps.
 *
 * Several cameras: the flakes fall once for all (`step`), and the box goes to each camera before it is drawn (`aim`).
 *
 * No flakes show inside the `shelters` (tunnels, the house), wherever the
 * camera is: from inside one sees the snow fall outside.
 */
import { Color, InstancedBufferAttribute, InstancedBufferGeometry, BufferAttribute, MathUtils, Mesh, ShaderMaterial, SRGBColorSpace, Vector2, Vector3, Vector4, type Camera } from 'three';
import type { OpeningBox } from '../../tools/map/tunnels.ts';
import type { Quality } from './graphics.ts';
import { HEADLIGHTS_GLSL, nightUniforms, type NightUniforms } from './headlights.ts';
import { LAMP_LIGHT_GLSL } from './lamp-light.ts';
import type { LightLook } from './light-looks.ts';
import { boxDistance, MAX_BOXES, openingUniforms, OPENINGS_GLSL, setOpenings } from './tunnels.ts';

/** The covered places within r of (x, z), the nearest first. */
export type Shelters = (x: number, z: number, r: number) => readonly OpeningBox[];

/** The box of flakes: its width and depth, and its height, m. */
const WIDTH = 36;
const HEIGHT = 20;
/** The box lies this far ahead of the camera along the view, m: few flakes are wasted behind it. */
const AHEAD = 13;
/** Shelters this near the middle of the box can hold flakes, m. */
export const SNOW_REACH = Math.ceil(Math.hypot(WIDTH, WIDTH) / 2);

/** How many flakes fall, by quality. */
export const FLAKES: Readonly<Record<Quality, number>> = { lowest: 500, low: 900, medium: 6000, high: 10000 };

/** How the flakes move, m/s: they sink, and drift with the wind that moves the clouds (lighting.ts). */
const FALL = new Vector3(1.6, -1.5, 0.7);
/** A flake's streak is its way past the camera in this time, s … */
const EXPOSURE = 0.012;
/** … at most this long, m. */
const MAX_STREAK = 1.2;
/** From this speed on, m/s, the flakes are at their faintest (300 km/h). */
const FAST = 83;
/** A camera that moves faster than this was put somewhere else, m/s. */
const JUMP = 1000;

/** The part of `v` within one period `size`, 0 … 1 (also for negative numbers). */
export const wrap = (v: number, size: number): number => MathUtils.euclideanModulo(v / size, 1);

/**
 * The shelters the shader tests, at most MAX_BOXES: where there are more,
 * those with a part in front of the eye, the nearest to it first (its flakes
 * are the largest).
 */
export function sheltersInView(boxes: readonly OpeningBox[], eye: Vector3, ahead: Vector3): readonly OpeningBox[] {
  if (boxes.length <= MAX_BOXES) return boxes;
  const inFront = ([x, z, dx, dz, long, wide, y, grade, below, above]: OpeningBox): boolean => {
    // the farthest corner along the view
    const centre = (x - eye.x) * ahead.x + (z - eye.z) * ahead.z + (y - eye.y) * ahead.y;
    const reach = Math.abs(dx * ahead.x + dz * ahead.z + grade * ahead.y) * long + Math.abs(dx * ahead.z - dz * ahead.x) * wide + Math.max(above * ahead.y, -below * ahead.y);
    return centre + reach > 0;
  };
  return boxes
    .filter(inFront)
    .sort((a, b) => boxDistance(a, eye.x, eye.z) - boxDistance(b, eye.x, eye.z))
    .slice(0, MAX_BOXES);
}

const VERTEX = /* glsl */ `
attribute vec4 seed;
uniform vec3 vtOffset;
uniform vec3 vtStreak;
uniform float vtSway;
uniform vec2 vtScreen;
uniform vec3 vtColour;
varying vec3 vtAt;
varying float vtAlpha;
varying vec3 vtLit;
${OPENINGS_GLSL}
${HEADLIGHTS_GLSL}
${LAMP_LIGHT_GLSL}
void main() {
  vec3 q = fract(seed.xyz + vtOffset);
  vec3 p = (q - 0.5) * vec3(${WIDTH}.0, ${HEIGHT}.0, ${WIDTH}.0);
  float turn = vtSway * (1.0 + floor(seed.w * 3.0)) + seed.w * 40.0;
  p += vec3(sin(turn), 0.0, cos(turn)) * 0.22;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vtAt = vec3(0.0);
  vtAlpha = 0.0;
  vtLit = vtColour;
  vec3 a = (modelViewMatrix * vec4(p, 1.0)).xyz;
  float near = -a.z;
  vec3 at0 = (modelMatrix * vec4(p, 1.0)).xyz;
  if (near < 0.4 || vtInOpening(at0)) return;
  // (display values, like the colour)
  if (VT_HEADS_ON) vtLit += 0.6 * sqrt(vtHeadBeam(at0));
  if (vtStreetLight.r > 0.0) vtLit += 0.7 * sqrt(vtStreetLit(at0, vec3(0.0, 1.0, 0.0)));
  vtLit = min(vtLit, 1.0);
  // where it was a moment ago, in front of the eye
  vec3 b = a - (viewMatrix * vec4(vtStreak, 0.0)).xyz;
  if (b.z > -0.4) b = mix(a, b, (near - 0.4) / max(near + b.z, 1e-4));
  // faint at the sides of the box, where the flakes wrap round, and right before the eye
  vec3 side = min(q, 1.0 - q);
  float alpha = smoothstep(0.0, 0.12, min(side.x, min(side.y, side.z))) * smoothstep(0.8, 3.0, near);
  vec4 ca = projectionMatrix * vec4(a, 1.0);
  vec4 cb = projectionMatrix * vec4(b, 1.0);
  // in pixels
  vec2 sa = ca.xy / ca.w * vtScreen;
  vec2 sb = cb.xy / cb.w * vtScreen;
  float r = (0.011 + 0.012 * seed.w) * projectionMatrix[1][1] / near * vtScreen.y;
  // a flake smaller than a pixel is drawn as one, fainter
  float shown = max(r, 0.9);
  alpha *= min(1.0, r / shown);
  vec2 d = sb - sa;
  float len = length(d);
  d = len > 0.01 ? d / len : vec2(0.0, 1.0);
  // the same light spread over a longer streak
  alpha *= sqrt(shown / (shown + 0.5 * len));
  vec2 at = mix(sa, sb, position.y) + (d * (position.y * 2.0 - 1.0) + vec2(d.y, -d.x) * position.x) * shown;
  vec4 c = position.y > 0.5 ? cb : ca;
  gl_Position = vec4(at / vtScreen, c.z / c.w, 1.0);
  vtAt = vec3(position.x, position.y * (len / shown + 2.0) - 1.0, len / shown);
  vtAlpha = alpha;
}`;

const FRAGMENT = /* glsl */ `
uniform float vtOpacity;
varying vec3 vtAt;
varying float vtAlpha;
varying vec3 vtLit;
void main() {
  // a capsule with soft edges
  float d = length(vec2(vtAt.x, vtAt.y - clamp(vtAt.y, 0.0, vtAt.z)));
  float alpha = (1.0 - smoothstep(0.35, 1.0, d)) * vtAlpha * vtOpacity;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(vtLit, alpha);
}`;

function flakeGeometry(count: number): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  g.setAttribute('seed', new InstancedBufferAttribute(seeds, 4));
  return g;
}

/** What the flakes remember of one camera: the streaks follow its speed. */
export class SnowView {
  readonly before = new Vector3();
  readonly velocity = new Vector3();
  /** Which snowfall it has seen: it starts again from rest in a new one. */
  fall = 0;
}

export class Snowfall {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly openings = openingUniforms();
  private readonly uniforms;
  private opacity = 1;
  /** How far the flakes have drifted, m, each coordinate within one period. */
  private readonly drift = new Vector3();
  private readonly eye = new Vector3();
  private readonly ahead = new Vector3();
  /** Counts the times that it began to snow. */
  private fall = 1;

  /** `night`: the lights that the flakes show at night. */
  constructor(night: NightUniforms = nightUniforms()) {
    this.uniforms = {
      vtOffset: { value: new Vector3() },
      vtStreak: { value: new Vector3() },
      vtSway: { value: 0 },
      /** Half the viewport, pixels. */
      vtScreen: { value: new Vector2(1, 1) },
      vtColour: { value: new Color() },
      vtOpacity: { value: 1 },
      ...this.openings,
      ...night,
    };
    const material = new ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, fog: false, toneMapped: false });
    this.mesh = new Mesh(flakeGeometry(FLAKES.high), material);
    this.mesh.name = 'snowfall';
    this.mesh.frustumCulled = false;
    // after everything else that is transparent (the roads, the race's columns)
    this.mesh.renderOrder = 900;
    const viewport = new Vector4();
    this.mesh.onBeforeRender = (renderer) => {
      // (in a headset one eye's part of the buffer)
      renderer.getCurrentViewport(viewport);
      this.uniforms.vtScreen.value.set(viewport.z, viewport.w).multiplyScalar(0.5);
    };
  }

  /** The flakes of a light look (none: they are gone), as many as the quality allows. */
  show(flakes: LightLook['flakes'], quality: Quality): void {
    this.mesh.visible = !!flakes;
    if (!flakes) {
      this.fall++;
      return;
    }
    // (the shader writes display values, like the sky's)
    this.uniforms.vtColour.value.set(flakes.colour).convertLinearToSRGB();
    this.opacity = flakes.opacity;
    this.mesh.geometry.instanceCount = FLAKES[quality];
  }

  /** Once per frame: the flakes fall. Without a step (`dt` 0, a pause) they hang in the air. */
  step(dt: number): void {
    const { drift, uniforms: u } = this;
    drift.addScaledVector(FALL, dt);
    drift.set(wrap(drift.x, WIDTH) * WIDTH, wrap(drift.y, HEIGHT) * HEIGHT, wrap(drift.z, WIDTH) * WIDTH);
    u.vtSway.value = (u.vtSway.value + dt * 0.9) % (2 * Math.PI);
  }

  /** Before `camera` is drawn: moves the box there. `dt`: the step of this frame (without one the streaks stay). */
  aim(view: SnowView, camera: Camera, dt: number, shelters: Shelters): void {
    const { before, velocity } = view;
    const fresh = view.fall !== this.fall;
    camera.getWorldPosition(this.eye);
    if (fresh) velocity.set(0, 0, 0);
    else if (dt > 0) {
      this.ahead.subVectors(this.eye, before).divideScalar(dt);
      if (this.ahead.length() > JUMP) velocity.set(0, 0, 0);
      else velocity.lerp(this.ahead, 1 - Math.exp(-dt * 12));
    }
    if (dt > 0 || fresh) before.copy(this.eye);
    view.fall = this.fall;

    const at = this.mesh.position;
    camera.getWorldDirection(this.ahead);
    at.copy(this.eye).addScaledVector(this.ahead, AHEAD);
    this.mesh.updateMatrixWorld();

    const u = this.uniforms;
    u.vtOffset.value.set(wrap(this.drift.x - at.x, WIDTH), wrap(this.drift.y - at.y, HEIGHT), wrap(this.drift.z - at.z, WIDTH));
    u.vtStreak.value.subVectors(FALL, velocity).multiplyScalar(EXPOSURE).clampLength(0, MAX_STREAK);
    u.vtOpacity.value = this.opacity * MathUtils.lerp(1, 0.5, Math.min(1, velocity.length() / FAST));
    setOpenings(this.openings, sheltersInView(shelters(at.x, at.z, SNOW_REACH), this.eye, this.ahead));
  }
}
