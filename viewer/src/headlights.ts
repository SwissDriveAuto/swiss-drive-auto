/**
 * The light of the night on surfaces: the headlights and the rear lights of
 * the players' vehicles, the street lamps (lamp-light.ts), and lamps close by
 * (rooms, tunnels, what must be found at night).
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
 *   its side. Behind the vehicle the rear lights give a red glow, stronger while it brakes.
 * - **Several people:** each vehicle has its own lights, and they fall on the one road that everybody sees.
 * - **Limits:** the light throws no shadows, so it goes through what stands in it.
 */
import { Color, MathUtils, Matrix4, MeshBasicMaterial, Vector3, type Material } from 'three';
import { LAMP_LIGHT_GLSL, lampLightUniforms, type LampLightUniforms } from './lamp-light.ts';
import type { VehicleKind } from './vehicle.ts';

/** Where the lamps sit on a vehicle, m from its ground point: ahead, up, and to each side of the middle, and how far behind that point the rear light is. */
const LAMPS: Readonly<Record<VehicleKind, { ahead: number; height: number; side: number; rear: number }>> = {
  car: { ahead: 2.1, height: 0.65, side: 0.58, rear: 2.2 },
  bike: { ahead: 0.75, height: 0.95, side: 0, rear: 0.95 },
  // (a racing kart has no light: one small lamp on its nose, or nobody could drive it at night)
  kart: { ahead: 0.86, height: 0.26, side: 0, rear: 0.86 },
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
  braking?: boolean;
}

/** How many vehicles can have their lights on: one for each person at the screen. */
export const MAX_HEADLIGHTS = 2;

/**
 * The lights of each vehicle in one matrix (no array of uniforms: three.js sends those again for every material, but a
 * single one only when it changed). Its upper 3 × 3 turns from the world to the lamps (right, up, ahead), the last row
 * has their place, and the last column how far the light reaches (0: no headlights), the lamps' distance from the
 * middle, and how far behind them the rear lights are, m.
 */
export const headlightUniforms = () => ({
  vtHead0: { value: noLights() },
  vtHead1: { value: noLights() },
  vtHeadColour: { value: new Vector3() },
  /** The rear lights' colour of each vehicle. */
  vtTail0: { value: new Vector3() },
  vtTail1: { value: new Vector3() },
});
const noLights = () => new Matrix4().multiplyScalar(0);
/** Where the numbers of the last column are in `Matrix4.elements`. */
export const HEAD = { reach: 12, side: 13, back: 14 } as const;
export type HeadlightUniforms = ReturnType<typeof headlightUniforms>;

/** Moves the headlights with the vehicles. */
export class Headlights {
  readonly uniforms = headlightUniforms();
  private readonly heads = [this.uniforms.vtHead0.value, this.uniforms.vtHead1.value];
  private readonly tails = [this.uniforms.vtTail0.value, this.uniforms.vtTail1.value];
  private readonly pitch = [0, 0];
  private readonly reach = [0, 0];
  private readonly ahead = new Vector3();
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly at = new Vector3();

  /** Per frame: the vehicles (undefined: it has no lights now) and the light's colour, or undefined when the lights are off; `tail`: the rear lights' colour. */
  update(poses: readonly (HeadlightPose | undefined)[], colour: readonly number[] | undefined, dt: number, tail: readonly number[] = [0, 0, 0]): void {
    for (let i = 0; i < MAX_HEADLIGHTS; i++) this.place(i, colour && poses[i], dt, tail);
    if (colour) this.uniforms.vtHeadColour.value.fromArray(colour);
  }

  private place(i: number, pose: HeadlightPose | undefined, dt: number, tail: readonly number[]): void {
    const head = this.heads[i]!;
    if (!pose) {
      head.elements[HEAD.reach] = this.reach[i] = 0;
      return;
    }
    const reach = headlightReach(pose.speed);
    const fresh = this.reach[i] === 0;
    this.reach[i] = fresh ? reach : MathUtils.damp(this.reach[i]!, reach, REACH_RATE, dt);
    this.pitch[i] = fresh ? pose.pitch : MathUtils.damp(this.pitch[i]!, pose.pitch, PITCH_RATE, dt);
    const { ahead, height, side, rear } = LAMPS[pose.kind];
    const [s, c] = [Math.sin(pose.yaw), Math.cos(pose.yaw)];
    const [sp, cp] = [Math.sin(this.pitch[i]!), Math.cos(this.pitch[i]!)];
    this.ahead.set(-s * cp, sp, -c * cp);
    this.right.set(c, 0, -s);
    this.up.crossVectors(this.right, this.ahead);
    const { ahead: f, right: r, up } = this;
    const at = this.at.set(pose.x, pose.y, pose.z).addScaledVector(f, ahead).addScaledVector(up, height);
    // prettier-ignore
    head.set(
      r.x, r.y, r.z, this.reach[i]!,
      up.x, up.y, up.z, side,
      f.x, f.y, f.z, ahead + rear,
      at.x, at.y, at.z, 0,
    );
    this.tails[i]!.fromArray(tail).multiplyScalar(pose.braking ? 2.2 : 1);
  }
}

/**
 * `vtHeadBeam(p)`: the headlights' light at the world position `p`;
 * `vtHeadlights(p, n)`: what a surface there with the normal `n` gives back,
 * × its colour; `VT_HEADS_ON`: a vehicle has its lights on. The road lies almost along the beam: a surface seen edge on
 * still gets a part, or nothing would show far ahead.
 */
export const HEADLIGHTS_GLSL = /* glsl */ `
#define VT_HEADS_ON (vtHead0[3].x > 0.0 || vtHead1[3].x > 0.0)
uniform mat4 vtHead0;
uniform mat4 vtHead1;
uniform vec3 vtHeadColour;
uniform vec3 vtTail0;
uniform vec3 vtTail1;
vec3 vtHeadBeamOf(mat4 head, vec3 tail, vec3 p) {
  float reach = head[3].x;
  vec3 q = mat3(head) * (p - vec3(head[0].w, head[1].w, head[2].w));
  float d = length(q);
  if (q.z < 0.02) {
    float back = -q.z - head[3].z;
    if (back < 0.0 || back > 7.0) return vec3(0.0);
    float aside = q.x / (0.9 + 0.4 * back);
    float end = 1.0 - back / 7.0;
    return tail * (exp(-aside * aside - 0.4 * max(q.y, 0.0)) * end * end * smoothstep(-0.2, 1.4, back) / (1.0 + 0.15 * back * back));
  }
  if (d > reach) return vec3(0.0);
  // the lamp on this side, softly from one to the other
  float a = (sqrt(q.x * q.x + 0.05) - head[3].y) / q.z;
  float b = q.y / q.z;
  // (little light above the height of the lamps: it would only light the crowns and the haze)
  float above = max(b + 0.02, 0.0);
  float wide = exp(-1.7 * a * a - 25.0 * above * above) * 2.4 / (1.0 + d * d * 0.003);
  float r = d / reach;
  float off = b + 0.012;
  float beam = exp(-45.0 * a * a - 90.0 * off * off) * 2.8 / (1.0 + 4.0 * r * r);
  float end = 1.0 - r * r;
  return vtHeadColour * ((wide + beam) * end * end * smoothstep(0.02, 0.4, q.z));
}
vec3 vtHeadBeam(vec3 p) {
  vec3 light = vec3(0.0);
  if (vtHead0[3].x > 0.0) light += vtHeadBeamOf(vtHead0, vtTail0, p);
  if (vtHead1[3].x > 0.0) light += vtHeadBeamOf(vtHead1, vtTail1, p);
  return light;
}
vec3 vtHeadlightsOf(mat4 head, vec3 tail, vec3 p, vec3 n) {
  if (head[3].x <= 0.0) return vec3(0.0);
  vec3 light = vtHeadBeamOf(head, tail, p);
  if (light.r <= 0.0) return light;
  float to = dot(n, normalize(vec3(head[0].w, head[1].w, head[2].w) - p));
  return light * smoothstep(-0.12, 0.0, to) * (0.45 + 0.4 * max(to, 0.0));
}
vec3 vtHeadlights(vec3 p, vec3 n) {
  return vtHeadlightsOf(vtHead0, vtTail0, p, n) + vtHeadlightsOf(vtHead1, vtTail1, p, n);
}`;

/** The uniforms of the night, shared by every material of one game. */
export interface NightUniforms extends HeadlightUniforms, LampLightUniforms {
  /** The light on unlit surfaces; (1, 1, 1) by day. */
  vtUnlit: { value: Vector3 };
}

/** By day: no light of its own anywhere. */
export const nightUniforms = (): NightUniforms => ({ ...headlightUniforms(), ...lampLightUniforms(), vtUnlit: { value: new Vector3(1, 1, 1) } });

/** The rear light of a vehicle's model: unlit, brighter while it brakes, and shining by night. */
export class TailLight {
  readonly material: MeshBasicMaterial;
  private readonly colours: { off: Color; braking: Color };
  private readonly nightOnly: boolean;
  private night = false;
  private braking = false;
  private opacity = 1;

  /** Its colours by day; without them it shows at night only. */
  constructor(off?: number, braking = off) {
    this.nightOnly = off === undefined;
    this.colours = { off: new Color(off), braking: new Color(braking) };
    this.material = new MeshBasicMaterial({ color: this.colours.off });
    this.material.visible = !this.nightOnly;
  }

  set(state: { night?: boolean; braking?: boolean }): void {
    const { night = this.night, braking = this.braking } = state;
    if (night === this.night && braking === this.braking) return;
    const m = this.material;
    // a ghost's is tinted and see-through by day
    if (night && !this.night) {
      this.opacity = m.opacity;
      if (!this.braking) this.colours.off.copy(m.color);
    }
    this.night = night;
    this.braking = braking;
    m.visible = night || !this.nightOnly;
    m.opacity = night ? 1 : this.opacity;
    if (night && braking) m.color.setRGB(2.5, 0.09, 0.06);
    else if (night) m.color.setRGB(1.3, 0.035, 0.025);
    else m.color.copy(braking ? this.colours.braking : this.colours.off);
    // (a lamp is brighter than what the sun shines on)
    if (braking && !night) m.color.multiplyScalar(2.2);
  }
}

/** What the lights close by do to one group of materials. */
export interface LampUniforms {
  /** Their light, × the material's colour. */
  light: { value: Vector3 };
  /** The share of the headlights and of the street's light that reaches the group. */
  beam: { value: number };
  street: { value: number };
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
    Object.assign(shader.uniforms, uniforms, lamps ? { vtLamps: lamps.light, vtLampsBeam: lamps.beam, vtLampsStreet: lamps.street } : {});
    // the place and the direction in the world, from the view's (every built-in lit material has them)
    const at = 'cameraPosition - (vec4(vViewPosition, 0.0) * viewMatrix).xyz';
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${HEADLIGHTS_GLSL}${LAMP_LIGHT_GLSL}\nuniform vec3 vtUnlit;${lamps ? '\nuniform vec3 vtLamps;\nuniform float vtLampsBeam;\nuniform float vtLampsStreet;' : ''}`);
    if (unlit) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `outgoingLight *= vtUnlit;
  if (VT_HEADS_ON || vtStreetLight.r > 0.0) {
    // (these have no normals: the shape's own)
    vec3 vtFace = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
    vtFace *= dot(vtFace, vViewPosition) < 0.0 ? -1.0 : 1.0;
    vtFace = (vec4(vtFace, 0.0) * viewMatrix).xyz;
    outgoingLight += diffuseColor.rgb * (vtHeadlights(${at}, vtFace) + vtStreetLit(${at}, vtFace));
  }
#include <opaque_fragment>`,
      );
    } else {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <aomap_fragment>',
        `// (a material that is partly under ground says where: road-material.ts)
#ifndef VT_OPEN
#define VT_OPEN 1.0
#endif
  if (VT_HEADS_ON || vtStreetLight.r > 0.0) {
    vec3 vtFace = (vec4(normal, 0.0) * viewMatrix).xyz;
    vec3 vtFrom = ${at};
    reflectedLight.directDiffuse += diffuseColor.rgb * (vtHeadlights(vtFrom, vtFace)${lamps ? ' * vtLampsBeam' : ''} + vtStreetLit(vtFrom, vtFace) * VT_OPEN${lamps ? ' * vtLampsStreet' : ''});
  }
${lamps ? '  reflectedLight.indirectDiffuse += diffuseColor.rgb * vtLamps * (0.8 + 0.2 * (vec4(normal, 0.0) * viewMatrix).y);\n' : ''}#include <aomap_fragment>`,
      );
    }
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-night${unlit ? '-unlit' : lamps ? '-lamps' : ''}`;
  material.needsUpdate = true;
}
