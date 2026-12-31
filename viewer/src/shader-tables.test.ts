import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { MeshLambertMaterial, ShaderLib, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import { createFacadeMaterials } from './facade-material.ts';
import { shaderTables } from './shader-tables.ts';
import { townLightsOn } from './town-lights.ts';

test('a table declares its uniform and has its values in a row', () => {
  const t = shaderTables({ SHARES: [0.5, 0.25], COLOURS: [[1, 0, 0.5], [0, 0.25, 1]] });
  assert.equal(t.glsl, 'uniform float SHARES[2];\nuniform vec3 COLOURS[2];\n');
  assert.deepEqual([...t.uniforms.SHARES!.value], [0.5, 0.25]);
  assert.deepEqual([...t.uniforms.COLOURS!.value], [1, 0, 0.5, 0, 0.25, 1]);
});

test('no shader makes an array of its own: Direct3D would copy it for every pixel', () => {
  const folder = import.meta.dirname;
  const made = /=\s*(?:[iu]?vec[234]|float|u?int|bool|mat[234])\s*\[(?:[^\]]|\$\{[^}]*\})*\]\s*\(/;
  // (the pattern finds what it looks for)
  assert.match('const vec3 A[4] = vec3[4](a, b, c, d);', made);
  assert.match('float a[${n}] = float[${n}](${list});', made);
  const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((f) => /\.ts$/.test(f) && !/\.test\.ts$|shader-tables\.ts$/.test(f));
  assert.ok(files.length > 100);
  for (const f of files) assert.ok(!made.test(readFileSync(join(folder, f), 'utf8')), `${f}: use shaderTables (shader-tables.ts) for the lists of a shader`);
});

test('the shaders of the buildings get the values of all their tables', () => {
  const compiled = (m: Material): WebGLProgramParametersWithUniforms => {
    const shader = { uniforms: {}, vertexShader: ShaderLib.lambert.vertexShader, fragmentShader: ShaderLib.lambert.fragmentShader } as unknown as WebGLProgramParametersWithUniforms;
    m.onBeforeCompile(shader, undefined as never);
    return shader;
  };
  const far = new MeshLambertMaterial();
  townLightsOn(far);
  const { walls, roofs, dispose } = createFacadeMaterials();
  const counts = [walls, roofs, far].map((m) => {
    const { fragmentShader, uniforms } = compiled(m);
    const tables = [...fragmentShader.matchAll(/uniform (float|vec3) (\w+)\[(\d+)\];/g)];
    for (const [, type, name, n] of tables) assert.equal((uniforms[name!]?.value as Float32Array | undefined)?.length, Number(n) * (type === 'vec3' ? 3 : 1), name);
    return tables.length;
  });
  assert.deepEqual(counts, [12, 0, 1]);
  dispose();
});
