/**
 * What the shaders of all trees near and far share (trees.ts, leafy-trees.ts, tree-impostors.ts): how many trees stand at a
 * distance and how large, their own variation of size and colour, their place, the wind, and how they fade.
 */
import type { Vector3, Vector4 } from 'three';
import { NEAR_GLSL } from './tree-near.ts';

/**
 * A 3D tree takes the place of its card between the 3D radius and this share of it. First the 3D tree comes in over the
 * whole card, then the card goes behind the whole tree: with both of them half there, one saw through the tree.
 */
export const BAND = 0.7;
/** So many times more trees than the cover needs have begun to grow, out to the radius of the budget; at twice the radius no more. */
export const EARLY = 1.67;
/** Each grows over this share of the density at its distance (and at twice the radius over the last number): slowly, so that nobody sees one come. */
export const GROWTH = [0.7, 0.2] as const;
/** The last trees to be planted stay small, also close by: those with a rank above 1 less this. */
export const SMALL = 0.2;

/** Uniforms shared by the 3D trees and the cards. */
export interface TreeUniforms {
  /** The camera of the view that is drawn (`TreeLayer.aim`). */
  vtTreeEye: { value: Vector3 };
  /** How the trees thin out with distance (`TreeBudget`): full, radius, card radius (0: none), falloff. */
  vtTreeBudget: { value: Vector4 };
  /** The 3D trees end here and the cards begin, m (`TreeBudget.solid`). */
  /** The 3D trees end here, m. */
  vtTreeSolidTo: { value: number };
  /** Nearer than this there are no cards any more, m. */
  vtTreeSolidFrom: { value: number };
  /** Trees cast shadows within this distance, fading out over its last fifth, m. */
  vtTreeShadow: { value: number };
  /** Seconds, for the wind. */
  vtTreeTime: { value: number };
  /** How much the lower trees beside the roads count (`roadsideSize`): 1 in a free drive, 0 in a race. */
  vtTreeLow: { value: number };
}

/** For the shadow pass: there the crowns do not swing, since what stands is not drawn into it again in every frame (sun-shadow.ts). */
export const calm = <U extends TreeUniforms>(u: U): U => ({ ...u, vtTreeTime: { value: 0 } });

export const DENSITY_GLSL = /* glsl */ `
uniform vec3 vtTreeEye;
uniform vec4 vtTreeBudget;
uniform float vtTreeSolidTo;
uniform float vtTreeSolidFrom;
uniform float vtTreeLow;
float vtTreeShare(float d) {
  float near = pow(vtTreeBudget.x / min(d, vtTreeBudget.y), 2.0);
  if (vtTreeBudget.z <= 0.0) return near * (1.0 - smoothstep(vtTreeSolidFrom, vtTreeSolidTo, d));
  float far = d <= vtTreeBudget.y ? near : near * pow(vtTreeBudget.y / d, vtTreeBudget.w);
  return far * (1.0 - smoothstep(vtTreeBudget.z * 0.8, vtTreeBudget.z, d));
}
// how much of its size the tree of a rank has at the distance d (treeGrowth in trees.ts)
float vtTreeGrowth(float d, float rank) {
  float t = clamp(d / vtTreeBudget.y - 1.0, 0.0, 1.0);
  float density = vtTreeShare(d) * mix(${EARLY.toFixed(2)}, 1.0, t);
  if (rank >= density) return 0.0;
  return clamp((1.0 - rank) * ${(1 / SMALL).toFixed(2)}, 0.0, 1.0) * clamp((1.0 - rank / density) / mix(${GROWTH[0].toFixed(2)}, ${GROWTH[1].toFixed(2)}, t), 0.0, 1.0);
}
// the remaining trees grow with distance: 1.4 × at the radius of the budget, then as their density falls (the canopy keeps its cover)
float vtTreeScale(float d) {
  float s = 1.0 + 0.4 * smoothstep(vtTreeBudget.x, vtTreeBudget.y, d);
  return d <= vtTreeBudget.y ? s : s * pow(d / vtTreeBudget.y, 0.5 * vtTreeBudget.w);
}
// how much of a 3D tree is there, and of its card: one of them is always whole (BAND)
float vtTreeSolid(float d) {
  return vtTreeBudget.z > 0.0 ? 1.0 - smoothstep(0.5 * (vtTreeSolidFrom + vtTreeSolidTo), vtTreeSolidTo, d) : 1.0;
}
float vtTreeCard(float d) {
  return smoothstep(vtTreeSolidFrom, 0.5 * (vtTreeSolidFrom + vtTreeSolidTo), d);
}
// the tree's own variation of size and colour, from its turn
vec3 vtTreeAxes(float r) {
  return vec3(0.88 + 0.24 * fract(r * 13.7), 0.82 + 0.36 * fract(r * 7.3), 0.88 + 0.24 * fract(r * 5.1));
}
vec3 vtTreeTint(float r) {
  float t = fract(r * 3.7);
  float l = 0.75 + 0.45 * fract(r * 11.3);
  return l * vec3(0.82 + 0.36 * t, 0.92 + 0.14 * fract(t * 5.3), 0.75 + 0.5 * fract(t * 2.1));
}
// bare wood varies less in colour than leaves do
vec3 vtBareTint(float r) {
  return mix(vec3(0.75 + 0.45 * fract(r * 11.3)), vtTreeTint(r), 0.35);
}
vec3 vtTurn(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}`;

export const VERTEX_HEAD = /* glsl */ `
attribute vec4 vtTree;
attribute vec3 vtTree2;
attribute vec2 vtCell;
uniform float vtTreeShadow;
uniform float vtTreeTime;
attribute vec2 twig;
varying vec2 vtTwigUv;
varying float vtSolid;
varying float vtLeave;
${DENSITY_GLSL}${NEAR_GLSL}`;

// the instance's distance from the camera decides whether it is drawn and how big; trees grow in as they are included
export const VERTEX_BODY = /* glsl */ `
  float vtShown;
  float vtPart;
  float vtOther;
  vtTreeKind(vtTree.xz, vtCell.y, vtShown, vtPart, vtOther);
  // (drawn in another detail)
  if (vtPart <= 0.0) transformed = vec3(0.0);
  else {
    float vtR = vtTree2.x / 6.28318530718;
    float vtD = max(distance(vtTree.xz, vtTreeEye.xz), 1.0);
    float vtGrow = vtTreeGrowth(vtD, vtTree2.y);
    float vtSize = vtTree.w * vtGrow * vtTreeScale(vtD) * mix(1.0, vtTree2.z, vtTreeLow);
    transformed = vtTurn(transformed * vtTreeAxes(vtR) * vtSize, vtTree2.x) + vtTree.xyz - vec3(0.0, 0.3, 0.0);
    vtTwigUv = uv;
    if (uv.x > -0.5) {
      // a card of twigs turns towards the eye (in the shadow pass: the light)
      VT_FACING
      transformed += (vtSide * twig.x + vtAbove * twig.y) * vtSize;
    }
    VT_LEAF
    // the wind: the crown leans and swings, more the higher, close by only
    float vtLift = max(transformed.y - vtTree.y, 0.0);
    float vtGust = sin(vtTreeTime * 1.1 + vtTree.x * 0.05 + vtTree.z * 0.03) + 0.5 * sin(vtTreeTime * 2.3 + vtR * 40.0);
    transformed.xz += vec2(0.0011, 0.0006) * vtLift * vtLift * vtGust * smoothstep(400.0, 150.0, vtD);
    // the cell's fade in (its new ranks only) or out (negative: replaced, the dither inverted so both together cover once)
    vtSolid = vtPart * (vtTree2.y < vtShown ? 1.0 : abs(vtCell.x));
    vtLeave = abs(vtOther - (vtCell.x < 0.0 ? 1.0 : 0.0));
    VT_SHADOW
  }`;

export const FRAGMENT_HEAD = /* glsl */ `
varying vec2 vtTwigUv;
varying float vtSolid;
varying float vtLeave;`;

// dithered fade before the cards take over, and of cells fading in or out (interleaved gradient noise)
export const FRAGMENT_BODY = /* glsl */ `
  if (vtSolid < 0.999) {
    float vtNoise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (vtLeave > 0.5) vtNoise = 1.0 - vtNoise;
    if (vtNoise > vtSolid) discard;
  }`;

/** On the screen: the cards take over from the 3D trees; what they have taken is collapsed (no fragments). */
export const SCREEN_BODY = /* glsl */ `
    vtSolid *= vtTreeSolid(vtD);
    if (vtSolid <= 0.0) transformed = vec3(0.0);`;

/** In the shadow pass, also where cards stand on the screen: trees fade out over the last fifth of the shadow distance, and beyond it are collapsed. */
export const SHADOW_BODY = /* glsl */ `
    vtSolid *= smoothstep(vtTreeShadow, vtTreeShadow * 0.8, vtD);
    if (vtSolid <= 0.0) transformed = vec3(0.0);`;

// (mirrored: the shadow pass draws back faces)
export const FACING_LIGHT = /* glsl */ `
      vec3 vtSide = -vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vec3 vtAbove = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      // a little behind the card itself, so the cards do not draw straight edges of shadow on each other
      transformed -= vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) * 1.6;`;
