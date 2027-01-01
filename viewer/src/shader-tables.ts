/**
 * Lists of colours and numbers of which a shader picks one by its place, as
 * uniforms.
 *
 * Never write such a list as an array in GLSL (`const vec3 A[4] = vec3[4](…)`).
 * Browsers on Windows hand their shaders to Direct3D, which then copies the
 * whole list into memory of its own for every pixel, also where the pixel reads
 * nothing of it. The twelve lists of the walls took more time than all the rest
 * of a building (Intel Iris Xe). `shader-tables.test.ts` looks for arrays in all shaders.
 */
import type { IUniform } from 'three';

export interface ShaderTables {
  /** The declarations, for the head of a shader. */
  glsl: string;
  /** The values, for its `uniforms`. */
  uniforms: Record<string, IUniform<Float32Array>>;
}

/** Tables by their names in the shader: lists of numbers (`float`), or of three numbers each (`vec3`). */
export function shaderTables(lists: Readonly<Record<string, readonly number[] | readonly (readonly number[])[]>>): ShaderTables {
  const tables: ShaderTables = { glsl: '', uniforms: {} };
  for (const [name, list] of Object.entries(lists)) {
    tables.glsl += `uniform ${typeof list[0] === 'number' ? 'float' : 'vec3'} ${name}[${list.length}];\n`;
    tables.uniforms[name] = { value: new Float32Array((list as readonly (number | readonly number[])[]).flat()) };
  }
  return tables;
}
