/**
 * The guardrails, concrete barriers, noise barriers and fences beside the roads
 * (tools/map/README.md, "Guardrails, fences and noise barriers"): one Lambert
 * material whose shader draws each kind (`BARRIER_CODES`) in metres along it
 * and over its road. The build makes closed bodies of a few triangles; what is
 * open in them (under the beam of a guardrail, between the wires of a fence)
 * is cut out here. That costs the early depth test, so the plain walls keep a
 * material of their own (wall-material.ts).
 */
import { MeshDepthMaterial, MeshLambertMaterial, RGBADepthPacking, type WebGLProgramParametersWithUniforms } from 'three';
import { BARRIER_CODES, WALL_ATTRIBUTE } from '../../tools/map/world/walls-format.ts';

const ATTRIBUTE = WALL_ATTRIBUTE.toLowerCase();
const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** The beam of a guardrail, over the road, m, and its posts: how far apart, and how wide. */
const BEAM = { low: 0.44, high: 0.75 } as const;
const POSTS = { every: 4, wide: 0.12 } as const;
/** A fence: its posts, and the distance of its wires, m. */
const FENCE = { every: 5, wide: 0.09, wire: 0.004, along: 0.3, up: 0.16 } as const;

const VERTEX_HEAD = /* glsl */ `#include <common>
attribute vec2 ${ATTRIBUTE};
varying vec4 vtBarrier;
varying float vtBarrierTop;`;
const VERTEX_BODY = /* glsl */ `#include <begin_vertex>
  vtBarrier = vec4(uv, ${ATTRIBUTE} * 255.0);
  vtBarrierTop = step(0.7, normal.y);`;

/** What of the body is there. `shadow`: what is thinner than a texel of the shadow map throws none. */
const FRAGMENT_HEAD = /* glsl */ `#include <common>
varying vec4 vtBarrier;
varying float vtBarrierTop;
/** How much of a pixel something covers that is \`wide\` and comes back \`every\` metres. */
float vtBars(float at, float every, float wide, float px) {
  float d = abs(fract(at / every) - 0.5) * every;
  return clamp((0.5 * wide + 0.5 * px - (0.5 * every - d)) / px, 0.0, 1.0) * min(1.0, wide / px);
}
/** The same place on the screen always answers the same: no flicker while the camera stands. */
float vtGrain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
bool vtOpen(bool shadow) {
  int kind = int(floor(vtBarrier.z + 0.5));
  if (vtBarrierTop > 0.5) return false;
  vec2 at = vtBarrier.xy;
  vec2 px = max(fwidth(at), vec2(0.0005));
  if (kind == ${BARRIER_CODES.guardrail}) {
    if (at.y > ${f(BEAM.low)}) return false;
    return vtBars(at.x, ${f(POSTS.every)}, ${f(POSTS.wide)}, px.x) < 0.5;
  }
  if (kind == ${BARRIER_CODES.fence}) {
    float high = vtBarrier.w / 255.0 * 8.0;
    float there = vtBars(at.x, ${f(FENCE.every)}, ${f(FENCE.wide)}, px.x);
    if (!shadow) {
      float wires = max(vtBars(at.x, ${f(FENCE.along)}, ${f(FENCE.wire)}, px.x), vtBars(at.y, ${f(FENCE.up)}, ${f(FENCE.wire)}, px.y));
      there = max(there, max(wires, vtBars(at.y - high + 0.02, 9.0, 0.02, px.y)));
    }
    return there <= vtGrain(gl_FragCoord.xy) * 0.98 + 0.01;
  }
  return false;
}`;

const COLOUR = /* glsl */ `#include <color_fragment>
  if (vtOpen(false)) discard;
  {
    int kind = int(floor(vtBarrier.z + 0.5));
    vec2 at = vtBarrier.xy;
    float own = vtBarrier.w / 255.0;
    vec2 px = max(fwidth(at), vec2(0.001));
    vec3 c;
    if (kind == ${BARRIER_CODES.guardrail}) {
      c = vec3(0.40, 0.42, 0.43);
      // the posts are darker, and so is the groove between the two waves
      if (vtBarrierTop < 0.5) {
        float v = (at.y - ${f(BEAM.low)}) / ${f(BEAM.high - BEAM.low)};
        c *= v < 0.0 ? 0.6 : 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.16, abs(v - 0.5))) * (1.0 - smoothstep(0.05, 0.3, px.y));
        // the beams overlap at every post
        if (v > 0.0) c *= 1.0 - 0.3 * vtBars(at.x + 0.2, ${f(POSTS.every)}, 0.02, px.x);
      }
    } else if (kind == ${BARRIER_CODES.concrete}) {
      c = mix(vec3(0.40, 0.395, 0.37), vec3(0.47, 0.46, 0.44), own);
      c *= 1.0 - 0.45 * vtBars(at.x, 6.0, 0.03, px.x);
      // dirt from the road
      if (vtBarrierTop < 0.5) c *= 0.72 + 0.28 * smoothstep(0.0, 0.45, at.y);
    } else if (kind == ${BARRIER_CODES.noise}) {
      // aluminium, painted green or grey, or wood; between steel posts, on a foot of concrete
      vec3 panel = own < 0.4 ? vec3(0.30, 0.35, 0.29) : own < 0.7 ? vec3(0.40, 0.41, 0.40) : vec3(0.33, 0.25, 0.17);
      c = panel * (0.94 + 0.12 * fract(floor(at.x / 4.0) * 0.618 + own));
      if (vtBarrierTop < 0.5) {
        c *= 1.0 - 0.35 * vtBars(at.y, 0.25, 0.03, px.y);
        c = mix(c, vec3(0.27, 0.28, 0.28), vtBars(at.x, 4.0, 0.16, px.x));
        c = mix(vec3(0.39, 0.385, 0.36), c, smoothstep(0.5 - px.y, 0.5 + px.y, at.y));
      }
    } else c = vec3(0.24, 0.25, 0.24);
    diffuseColor.rgb = c;
  }`;

// the two waves of the beam turn towards the sky and the ground
const NORMAL = /* glsl */ `#include <normal_fragment_maps>
  if (vtBarrierTop < 0.5 && vtBarrier.z < ${f(BARRIER_CODES.guardrail + 0.5)} && vtBarrier.y > ${f(BEAM.low)}) {
    float v = (vtBarrier.y - ${f(BEAM.low)}) / ${f(BEAM.high - BEAM.low)};
    float fine = 1.0 - smoothstep(0.03, 0.12, fwidth(vtBarrier.y));
    normal = normalize(normal + (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz * (0.9 * fine * cos(v * 12.56637)));
  }`;

function patch(shader: WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', VERTEX_HEAD).replace('#include <begin_vertex>', VERTEX_BODY);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', FRAGMENT_HEAD);
}

export interface BarrierMaterial {
  readonly material: MeshLambertMaterial;
  /** For the shadow (`Mesh.customDepthMaterial`): the same openings. */
  readonly depth: MeshDepthMaterial;
  dispose(): void;
}

/** The material of the barriers; the caller adds the snow and the light of the world, as for the walls. */
export function createBarrierMaterial(): BarrierMaterial {
  const material = new MeshLambertMaterial({ color: 0xffffff });
  material.onBeforeCompile = (shader) => {
    patch(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', COLOUR).replace('#include <normal_fragment_maps>', NORMAL);
  };
  material.customProgramCacheKey = () => 'vt-barriers';
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  depth.onBeforeCompile = (shader) => {
    // (the depth shader has a normal only for displacement maps, and no uv: the attributes are declared by three.js for every program)
    patch(shader);
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n  if (vtOpen(true)) discard;');
  };
  depth.customProgramCacheKey = () => 'vt-barriers-depth';
  return {
    material,
    depth,
    dispose: () => {
      material.dispose();
      depth.dispose();
    },
  };
}
