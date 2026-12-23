/**
 * The light of the night on surfaces: the headlights of the player's vehicle,
 * and lamps close by (rooms, tunnels, what must be found at night).
 *
 * The headlights are no light of the scene but a pattern computed in the
 * shader of what they fall on, from a few uniforms that all materials share.
 * A three.js spot light would reach the lit materials only (not the aerial
 * imagery), would cost every fragment something by day too, and would build
 * every shader again when it comes or goes; this is one skipped branch by day.
 *
 * - **Pattern:** a wide light close to the vehicle, for the verges and bends,
 *   and a narrow beam ahead whose reach grows with the speed (`headlightReach`).
 *   Two lamps cost as much as one: each point takes the light of the lamp on
 *   its side.
 * - **Limits:** the light throws no shadows, so it goes through what stands in it.
 */
import { MathUtils, Matrix3, Vector3, type Material } from 'three';
import type { VehicleKind } from './vehicle.ts';

/** Where the lamps sit on a vehicle, m from its ground point: ahead, up, and to each side of the middle. */
const LAMPS: Readonly<Record<VehicleKind, { ahead: number; height: number; side: number }>> = {
  car: { ahead: 2.1, height: 0.65, side: 0.58 },
  bike: { ahead: 0.75, height: 0.95, side: 0 },
};

/** How far the beam reaches, m: standing, and at `FAST` m/s (300 km/h), where the vehicle drives it in about six seconds. */
const REACH = { standing: 130, fast: 520 } as const;
const FAST = 300 / 3.6;

/** How quickly the reach follows the speed and the beam the slope of the road, 1/s: bumps do not shake the light far ahead. */
const REACH_RATE = 2;
const PITCH_RATE = 6;

/** The reach of the beam at a speed in m/s (forwards or backwards). */
export const headlightReach = (speed: number): number => MathUtils.lerp(REACH.standing, REACH.fast, Math.min(1, Math.abs(speed) / FAST));

/** The vehicle whose headlights are on. */
export interface HeadlightPose {
  kind: VehicleKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** The slope it drives on, rad (a wheelie does not lift the light). */
  pitch: number;
  /** m/s. */
  speed: number;
}

export const headlightUniforms = () => ({
  /** How far the light reaches, m; 0: no headlights. */
  vtHeadReach: { value: 0 },
  vtHeadPos: { value: new Vector3() },
  /** From the world to the lamps: right, up, ahead. */
  vtHeadFrame: { value: new Matrix3() },
  /** The lamps' distance from the middle, m. */
  vtHeadSide: { value: 0 },
  vtHeadColour: { value: new Vector3() },
});
export type HeadlightUniforms = ReturnType<typeof headlightUniforms>;

/** Moves the headlights with the vehicle. */
export class Headlights {
  readonly uniforms = headlightUniforms();
  private pitch = 0;
  private reach = 0;
  private readonly ahead = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();

  /** Per frame: `pose` and the light's colour, or undefined when the lights are off. */
  update(pose: HeadlightPose | undefined, colour: readonly number[] | undefined, dt: number): void {
    const u = this.uniforms;
    if (!pose || !colour) {
      u.vtHeadReach.value = this.reach = 0;
      return;
    }
    const reach = headlightReach(pose.speed);
    const fresh = this.reach === 0;
    this.reach = fresh ? reach : MathUtils.damp(this.reach, reach, REACH_RATE, dt);
    this.pitch = fresh ? pose.pitch : MathUtils.damp(this.pitch, pose.pitch, PITCH_RATE, dt);
    const { ahead, height, side } = LAMPS[pose.kind];
    const [s, c] = [Math.sin(pose.yaw), Math.cos(pose.yaw)];
    const [sp, cp] = [Math.sin(this.pitch), Math.cos(this.pitch)];
    this.ahead.set(-s * cp, sp, -c * cp);
    this.right.set(c, 0, -s);
    this.up.crossVectors(this.right, this.ahead);
    const { ahead: f, right: r, up } = this;
    u.vtHeadFrame.value.set(r.x, r.y, r.z, up.x, up.y, up.z, f.x, f.y, f.z);
    u.vtHeadPos.value.set(pose.x, pose.y, pose.z).addScaledVector(f, ahead).addScaledVector(up, height);
    u.vtHeadReach.value = this.reach;
    u.vtHeadSide.value = side;
    u.vtHeadColour.value.fromArray(colour);
  }
}

/**
 * `vtHeadBeam(p)`: the headlights' light at the world position `p`;
 * `vtHeadlights(p, n)`: what a surface there with the normal `n` gives back,
 * × its colour. The road lies almost along the beam: a surface seen edge on
 * still gets a part, or nothing would show far ahead.
 */
export const HEADLIGHTS_GLSL = /* glsl */ `
uniform float vtHeadReach;
uniform vec3 vtHeadPos;
uniform mat3 vtHeadFrame;
uniform float vtHeadSide;
uniform vec3 vtHeadColour;
vec3 vtHeadBeam(vec3 p) {
  vec3 q = vtHeadFrame * (p - vtHeadPos);
  float d = length(q);
  if (q.z < 0.02 || d > vtHeadReach) return vec3(0.0);
  // the lamp on this side, softly from one to the other
  float a = (sqrt(q.x * q.x + 0.05) - vtHeadSide) / q.z;
  float b = q.y / q.z;
  // (little light above the height of the lamps: it would only light the crowns and the haze)
  float above = max(b + 0.02, 0.0);
  float wide = exp(-1.7 * a * a - 25.0 * above * above) * 2.4 / (1.0 + d * d * 0.003);
  float r = d / vtHeadReach;
  float off = b + 0.012;
  float beam = exp(-45.0 * a * a - 90.0 * off * off) * 2.8 / (1.0 + 4.0 * r * r);
  float end = 1.0 - r * r;
  return vtHeadColour * ((wide + beam) * end * end * smoothstep(0.02, 0.4, q.z));
}
vec3 vtHeadlights(vec3 p, vec3 n) {
  if (vtHeadReach <= 0.0) return vec3(0.0);
  vec3 light = vtHeadBeam(p);
  if (light.r <= 0.0) return light;
  float to = dot(n, normalize(vtHeadPos - p));
  return light * smoothstep(-0.12, 0.0, to) * (0.45 + 0.4 * max(to, 0.0));
}`;

/** The uniforms of the night, shared by every material of one game. */
export interface NightUniforms extends HeadlightUniforms {
  /** The light on unlit surfaces; (1, 1, 1) by day. */
  vtUnlit: { value: Vector3 };
}

/** What the lights close by do to one group of materials. */
export interface LampUniforms {
  /** Their light, × the material's colour. */
  light: { value: Vector3 };
  /** The share of the headlights that reaches the group. */
  beam: { value: number };
}

/**
 * Lets the night's own lights fall on a built-in material that takes light
 * (Lambert, Phong, Standard), after what else patches it. `lamps`: a light
 * close by that this material alone gets, × its colour. `unlit`: the material
 * shows its colour itself (the photo materials of lighting.ts): it takes the
 * night's light as a factor.
 */
export function lightAtNight(material: Material, uniforms: NightUniforms, opts: { lamps?: LampUniforms | undefined; unlit?: boolean } = {}): void {
  const { lamps, unlit = false } = opts;
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms, lamps ? { vtLamps: lamps.light, vtLampsBeam: lamps.beam } : {});
    // the place and the direction in the world, from the view's (every built-in lit material has them)
    const at = 'cameraPosition - (vec4(vViewPosition, 0.0) * viewMatrix).xyz';
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${HEADLIGHTS_GLSL}\nuniform vec3 vtUnlit;${lamps ? '\nuniform vec3 vtLamps;\nuniform float vtLampsBeam;' : ''}`);
    if (unlit) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `outgoingLight *= vtUnlit;
  if (vtHeadReach > 0.0) {
    // (these have no normals: the shape's own)
    vec3 vtFace = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
    vtFace *= dot(vtFace, vViewPosition) < 0.0 ? -1.0 : 1.0;
    outgoingLight += diffuseColor.rgb * vtHeadlights(${at}, (vec4(vtFace, 0.0) * viewMatrix).xyz);
  }
#include <opaque_fragment>`,
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `if (vtHeadReach > 0.0) reflectedLight.directDiffuse += diffuseColor.rgb * vtHeadlights(${at}, (vec4(normal, 0.0) * viewMatrix).xyz)${lamps ? ' * vtLampsBeam' : ''};
${lamps ? '  reflectedLight.indirectDiffuse += diffuseColor.rgb * vtLamps * (0.8 + 0.2 * (vec4(normal, 0.0) * viewMatrix).y);\n' : ''}#include <aomap_fragment>`,
      );
    }
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-night${unlit ? '-unlit' : lamps ? '-lamps' : ''}`;
  material.needsUpdate = true;
}
