/**
 * The walls beside the roads (walls.ts; tools/map/README.md, "Walls"): one
 * Lambert material for all of them, whose shader draws what each is made of
 * (`WALL_LOOKS`) in metres along the wall and in height, with two small
 * procedural textures:
 *
 * - **rubble:** flat stones of all sizes with dark joints, some moss,
 * - **ashlar:** cut stones in rows, with slabs on the top,
 * - **concrete:** panels with joints, the holes of the formwork ties, and
 *   streaks that the rain has left.
 *
 * Each wall has its own tint. Close by the stones turn the normal, so they
 * catch the sun; with distance everything fades into its average colour.
 */
import { MeshLambertMaterial, type DataTexture } from 'three';
import { WALL_ATTRIBUTE, WALL_LOOKS } from '../../tools/map/world/walls-format.ts';
import { byte, cellular, fbm, hash, tilingTexture } from './procedural.ts';

/** The name of the attribute as three.js loads it. */
const ATTRIBUTE = WALL_ATTRIBUTE.toLowerCase();
/** The side of the textures, px, and what they cover, m. */
const TEXELS = 256;
const METRES = 2.56;

/** The stones: R their shade, G how far they stand out of the joints, B what differs from stone to stone, A soft noise. */
function stoneTexture(stone: (u: number, v: number) => { edge: number; id: number }, rough: number, seed: number, anisotropy: number): DataTexture {
  const n = TEXELS;
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const [u, v] = [(i + 0.5) / n, (j + 0.5) / n];
      const { edge, id } = stone(u, v);
      const grain = fbm(u, v, 32, 3, seed);
      const out = Math.min(1, edge);
      const o = (j * n + i) * 4;
      data[o] = byte((0.62 + 0.38 * id) * (0.8 + 0.4 * grain) * (0.55 + 0.45 * out));
      data[o + 1] = byte(out * (1 - rough + rough * grain));
      data[o + 2] = byte(id);
      data[o + 3] = byte(fbm(u, v, 4, 4, seed + 9));
    }
  return tilingTexture(data, n, anisotropy);
}

/** Flat stones about 32 cm long and 16 cm high. */
const rubble = (u: number, v: number): { edge: number; id: number } => {
  const c = cellular(u + 0.012 * fbm(u, v, 16, 2, 3), v + 0.01 * fbm(u, v, 16, 2, 4), 8, 17, 16);
  return { edge: (c.f2 - c.f1) / 0.11, id: c.id };
};

/** Rows of 32 cm with stones of 40 to 80 cm, set off from row to row. */
const ROWS = 8;
const STONES = 4;
const ashlar = (u: number, v: number): { edge: number; id: number } => {
  const row = Math.floor(v * ROWS);
  const x = (u + hash(row, 1, 23)) * STONES;
  const joint = (i: number): number => i + 0.45 * (hash(((i % STONES) + STONES) % STONES, row, 29) - 0.5);
  let i = Math.floor(x);
  if (x < joint(i)) i--;
  else if (x >= joint(i + 1)) i++;
  const across = Math.min(x - joint(i), joint(i + 1) - x) * (METRES / STONES);
  const up = Math.min(v * ROWS - row, row + 1 - v * ROWS) * (METRES / ROWS);
  return { edge: Math.min(across, up) / 0.022, id: hash(((i % STONES) + STONES) % STONES, row, 31) };
};

const VERTEX_HEAD = /* glsl */ `#include <common>
attribute vec2 ${ATTRIBUTE};
varying vec4 vtWall;
varying float vtWallTop;`;
const VERTEX_BODY = /* glsl */ `#include <begin_vertex>
  vtWall = vec4(uv, ${ATTRIBUTE} * 255.0);
  vtWallTop = step(0.7, normal.y);`;

const FRAGMENT_HEAD = /* glsl */ `#include <common>
varying vec4 vtWall;
varying float vtWallTop;
uniform sampler2D vtRubble;
uniform sampler2D vtAshlar;
/** How far the face stands out, m, for the light on it. */
float vtWallOut = 0.0;
float vtWallNear = 0.0;`;

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

const COLOUR = /* glsl */ `#include <color_fragment>
  {
    vec2 at = vtWall.xy;
    int look = int(floor(vtWall.z + 0.5));
    float own = vtWall.w / 255.0;
    float px = max(max(fwidth(at.x), fwidth(at.y)), 0.001);
    vtWallNear = 1.0 - smoothstep(0.03, 0.15, px);
    vec2 uv = at * ${f(1 / METRES)} + vec2(own * 7.3, 0.0);
    vec4 stone = look == ${WALL_LOOKS.ashlar} ? texture2D(vtAshlar, uv) : texture2D(vtRubble, uv);
    // broad patches, and streaks down the wall
    float patches = texture2D(vtRubble, at * 0.061 + own * 3.1).a;
    float streaks = texture2D(vtRubble, vec2(at.x * 0.23, at.y * 0.021) + own).a;
    vec3 c;
    if (look == ${WALL_LOOKS.concrete}) {
      c = mix(vec3(0.30, 0.295, 0.275), vec3(0.42, 0.41, 0.385), own);
      c *= 0.94 + 0.12 * stone.a;
      // panels of 2.5 m by 1.25 m with ties
      vec2 panel = vec2(2.5, 1.25);
      vec2 q = abs(fract(at / panel) - 0.5) * panel;
      vec2 edge = 0.5 * panel - q;
      float joint = 1.0 - smoothstep(0.006, 0.006 + max(px, 0.006), min(edge.x, edge.y));
      float tie = 1.0 - smoothstep(0.012, 0.012 + max(px, 0.004), length(vec2(edge.x - 0.35, edge.y - 0.3)));
      c *= 1.0 - (0.28 * joint + 0.3 * tie) * vtWallNear;
      c *= 0.72 + 0.42 * smoothstep(0.25, 0.75, streaks);
    } else {
      vec3 grey = look == ${WALL_LOOKS.ashlar} ? vec3(0.44, 0.425, 0.39) : vec3(0.37, 0.355, 0.325);
      vec3 warm = look == ${WALL_LOOKS.ashlar} ? vec3(0.47, 0.42, 0.34) : vec3(0.36, 0.31, 0.25);
      c = mix(grey, warm, clamp(own * 0.7 + (stone.b - 0.5) * 0.7, 0.0, 1.0));
      c *= stone.r * 1.25;
      vtWallOut = stone.g * 0.02;
      if (look == ${WALL_LOOKS.ashlar} && vtWallTop > 0.5) {
        // the top: smooth slabs (the two sides of a wall are not measured from the same end, so no joints)
        c = mix(grey, warm, own) * (0.8 + 0.25 * stone.a);
        vtWallOut = 0.0;
      }
      // moss in the damp patches, first in the joints
      float moss = smoothstep(0.52, 0.72, patches + 0.12 * (0.6 - stone.g)) * (look == ${WALL_LOOKS.ashlar} ? 0.3 : 0.6);
      c = mix(c, vec3(0.10, 0.125, 0.055) * (0.6 + 0.8 * stone.r), moss);
      c *= 0.85 + 0.3 * streaks;
    }
    c *= 0.86 + 0.28 * patches;
    diffuseColor.rgb = c;
  }`;

// (the surface's slope from the screen's derivatives, as the bump maps of three.js)
const NORMAL = /* glsl */ `#include <normal_fragment_maps>
  {
    // (derivatives inside a branch on a pixel are undefined)
    vec3 sx = dFdx(-vViewPosition);
    vec3 sy = dFdy(-vViewPosition);
    vec2 slope = vec2(dFdx(vtWallOut), dFdy(vtWallOut));
    vec3 r1 = cross(sy, normal);
    vec3 r2 = cross(normal, sx);
    float det = dot(sx, r1);
    if (vtWallNear > 0.0 && abs(det) > 1e-12) normal = normalize(abs(det) * normal - vtWallNear * sign(det) * (slope.x * r1 + slope.y * r2));
  }`;

export interface WallMaterial {
  readonly material: MeshLambertMaterial;
  dispose(): void;
}

/** The material of the walls; the caller adds the snow and the light of the world (`Graphics.snowOn`, `fadeAtEdge`). */
export function createWallMaterial(anisotropy = 1): WallMaterial {
  const textures = { vtRubble: { value: stoneTexture(rubble, 0.45, 5, anisotropy) }, vtAshlar: { value: stoneTexture(ashlar, 0.3, 6, anisotropy) } };
  const material = new MeshLambertMaterial({ color: 0xffffff });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, textures);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', VERTEX_HEAD).replace('#include <begin_vertex>', VERTEX_BODY);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', FRAGMENT_HEAD).replace('#include <color_fragment>', COLOUR).replace('#include <normal_fragment_maps>', NORMAL);
  };
  material.customProgramCacheKey = () => 'vt-walls';
  return {
    material,
    dispose: () => {
      material.dispose();
      for (const t of Object.values(textures)) t.value.dispose();
    },
  };
}
