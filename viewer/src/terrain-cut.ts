/**
 * The terrain cut under the house: a material patch that discards the
 * fragments inside a convex outline, so a slope never pokes through the
 * ground floor. All patched materials share the outline, so the cut follows a
 * house that the player moves without building a shader again. The collision
 * side of the cut is the world package's (`WorldStreamer.cutTerrain`).
 */
import { Vector2, type Material } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';

/** Most corners of a terrain cut outline (the fragment test has a fixed size). */
export const MAX_CUT_CORNERS = 32;

export class TerrainCut {
  private readonly uniforms = { vtCut: { value: Array.from({ length: MAX_CUT_CORNERS }, () => new Vector2()) }, vtCutCount: { value: 0 } };

  /** Cuts inside the convex ring `outline` (world x, z) from now on. */
  set(outline: readonly Vec2[]): void {
    this.uniforms.vtCutCount.value = Math.min(outline.length, MAX_CUT_CORNERS);
    outline.slice(0, MAX_CUT_CORNERS).forEach(([x, z], i) => this.uniforms.vtCut.value[i]!.set(x, z));
  }

  /** Makes `material` discard the fragments inside the outline. */
  patch(material: Material): void {
    // after any earlier patch of the material (the game look's ground)
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey;
    const uniforms = this.uniforms;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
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
  return vtCutCount > 0;
}`,
        )
        .replace('void main() {', 'void main() {\n  if (vtInsideCut(vtCutXZ)) discard;');
    };
    material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-terrain-cut`;
    material.needsUpdate = true;
  }
}
