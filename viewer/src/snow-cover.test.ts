import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BufferAttribute, BufferGeometry, MeshLambertMaterial, MeshPhongMaterial, ShaderLib, type Material, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { bridgeMesh } from './bridge-mesh.ts';
import { RIM, snowOn, snowRims } from './snow-cover.ts';

const shape = (corners: number[], index?: number[]): BufferGeometry => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(corners), 3));
  if (index) g.setIndex(index);
  return g;
};

test('the rim follows the outer edges of a roof, not the edge its triangles share', () => {
  // a flat roof 10 × 6 m of two triangles
  const rims = snowRims(shape([0, 5, 0, 0, 5, 6, 10, 5, 6, 0, 5, 0, 10, 5, 6, 10, 5, 0]))!;
  const cm = (corner: number) => [...rims.array.slice(corner * 4, corner * 4 + 4)];
  // edges: west (outer), south (outer), the diagonal (shared); w says the distances are there
  assert.deepEqual(cm(0), [0, 600, 65535, 0]);
  assert.deepEqual(cm(1), [0, 0, 65535, 0]);
  assert.deepEqual(cm(2), [1000, 0, 65535, 0]);
  // the other triangle: the diagonal, east, north
  assert.deepEqual(cm(3), [65535, 1000, 0, 0]);
  // the middle of the first triangle lies as far from the edges as it should
  const middle = [0, 1].map((k) => (cm(0)[k]! + cm(1)[k]! + cm(2)[k]!) / 3);
  assert.ok(Math.abs(middle[0]! - 1000 / 3) < 1 && Math.abs(middle[1]! - 200) < 1);
});

test('a roof whose triangles share corners, or one without area, does not break the rims', () => {
  assert.equal(snowRims(shape([0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 0, 0], [0, 1, 2, 0, 2, 3])), undefined);
  assert.ok(snowRims(shape([1, 1, 1, 1, 1, 1, 1, 1, 1]))!.array.every(Number.isFinite));
});

test('a bridge has snow on its rails, not on its deck', () => {
  const p = (x: number, z: number, nx: number) => ({ x, y: 10, z, nx, nz: 0 });
  const [a, b, c, d] = [p(-3, 0, -1), p(3, 0, 1), p(3, 20, 1), p(-3, 20, -1)];
  const mesh = bridgeMesh({ slabs: [[a, b, c, d]], rails: [{ a, b: d }] } as Parameters<typeof bridgeMesh>[0], true);
  const [y, rim] = [mesh.geometry.getAttribute('position'), mesh.geometry.getAttribute(RIM)];
  assert.equal(rim.count, y.count);
  for (let i = 0; i < y.count; i++) if (Math.abs(y.getY(i) - 9.96) < 1e-3) assert.equal(rim.getX(i), 0, 'the deck');
  assert.ok(Array.from({ length: y.count }, (_, i) => i).some((i) => y.getY(i) > 10.9 && rim.getX(i) === 1), 'the top rail');
});

test('the snow comes before the light of both kinds of material and keeps earlier patches', () => {
  const compile = (m: Material, lib: { vertexShader: string; fragmentShader: string }) => {
    const shader = { uniforms: {}, ...lib } as WebGLProgramParametersWithUniforms;
    m.onBeforeCompile(shader, {} as WebGLRenderer);
    return shader;
  };
  for (const [make, lib, light] of [
    [() => new MeshLambertMaterial(), ShaderLib.lambert, '#include <lights_lambert_fragment>'],
    [() => new MeshPhongMaterial(), ShaderLib.phong, '#include <lights_phong_fragment>'],
  ] as const) {
    const m = make();
    let before = 0;
    m.onBeforeCompile = () => void before++;
    const snow = { value: 1 };
    snowOn(m, { rims: true, snow });
    const shader = compile(m, lib);
    assert.equal(before, 1);
    assert.equal(shader.uniforms.vtSnow, snow);
    const at = shader.fragmentShader.indexOf('if (vtSnow > 0.0)');
    assert.ok(at > 0 && at < shader.fragmentShader.indexOf(light));
    assert.ok(shader.vertexShader.includes(`attribute vec4 ${RIM}`));
    const plain = make();
    snowOn(plain);
    assert.notEqual(m.customProgramCacheKey(), plain.customProgramCacheKey());
  }
});
