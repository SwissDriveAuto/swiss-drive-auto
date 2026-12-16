/**
 * The terrain cut under the house: a material patch that discards the
 * fragments inside a convex outline, so a slope never pokes through the
 * ground floor. The collision side of the cut is the world package's
 * (`WorldStreamer.cutTerrain`).
 */
import { Vector2, type Material } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';

/** Most corners of a terrain cut outline (the fragment test has a fixed size). */
export const MAX_CUT_CORNERS = 32;

/** Makes `material` discard the fragments inside the convex ring `outline` (world x, z). */
export function discardInside(material: Material, outline: readonly Vec2[]): void {
  const corners = Array.from({ length: MAX_CUT_CORNERS }, (_, i) => new Vector2(...(outline[Math.min(i, outline.length - 1)] ?? [0, 0])));
  // after any earlier patch of the material (the game look's ground)
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    shader.uniforms.vtCut = { value: corners };
    shader.uniforms.vtCutCount = { value: outline.length };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vtCutXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvtCutXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec2 vtCutXZ;
uniform vec2 vtCut[${MAX_CUT_CORNERS}];
uniform int vtCutCount;
bool vtInsideCut(vec2 p) {
  for (int i = 0; i < ${MAX_CUT_CORNERS}; i++) {
    if (i >= vtCutCount) break;
    vec2 a = vtCut[i];
    vec2 b = vtCut[i + 1 < vtCutCount ? i + 1 : 0];
    if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) < 0.0) return false;
  }
  return true;
}`,
      )
      .replace('void main() {', 'void main() {\n  if (vtInsideCut(vtCutXZ)) discard;');
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-terrain-cut`;
  material.needsUpdate = true;
}
