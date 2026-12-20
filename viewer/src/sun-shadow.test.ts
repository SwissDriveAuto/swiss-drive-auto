import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Matrix4, PerspectiveCamera, Vector3, Vector4, WebGLRenderTarget } from 'three';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import { CachedSunShadow, FAR_AGE } from './sun-shadow.ts';

function sun(): { light: SunLight; shadow: CachedSunShadow; eye: PerspectiveCamera; frame: () => void } {
  const light = new SunLight();
  light.position.set(0.5, 0.8, 0.3);
  const shadow = new CachedSunShadow();
  light.shadow = shadow;
  shadow.camera.near = 0.5;
  shadow.camera.far = 400;
  shadow.map = new WebGLRenderTarget(64, 64);
  light.updateMatrixWorld();
  const eye = new PerspectiveCamera(60, 16 / 9, 0.1, 4000);
  eye.position.set(100, 20, 50);
  const frame = (): void => {
    eye.updateMatrixWorld();
    shadow.updateMatrices(light, eye);
  };
  return { light, shadow, eye, frame };
}

test('the far shadows are kept while the view stays, and drawn again when it moves on, changes or they get old', () => {
  const { shadow, eye, frame } = sun();
  frame();
  assert.deepEqual(shadow.drawn, { far: 1, kept: 0 });
  const kept = shadow.getMatrix(1).clone();
  // a step forward: the same map, the same matrix, and nothing drawn into the far half
  eye.position.x += 0.5;
  frame();
  assert.deepEqual(shadow.drawn, { far: 1, kept: 1 });
  assert.deepEqual(shadow.getMatrix(1), kept);
  assert.ok(!shadow.getFrustum(1).containsPoint(new Vector3(100, 20, 0)));
  assert.equal(shadow.map!.scissorTest, true);
  // far away: drawn again
  eye.position.x += 300;
  frame();
  assert.equal(shadow.drawn.far, 2);
  assert.notDeepEqual(shadow.getMatrix(1), kept);
  assert.equal(shadow.map!.scissorTest, false);
  // a new map (the quality changed)
  shadow.map = new WebGLRenderTarget(64, 64);
  frame();
  assert.equal(shadow.drawn.far, 3);
  // and after some frames in any case
  for (let i = 0; i < FAR_AGE; i++) frame();
  assert.equal(shadow.drawn.far, 4);
});

test('everything in view lies inside the kept far shadows', () => {
  const { shadow, eye, frame } = sun();
  const m = new Matrix4();
  const p = new Vector4();
  for (let i = 0; i < 60; i++) {
    eye.position.x += 0.8;
    eye.rotation.y += 0.004;
    frame();
    m.copy(shadow.getMatrix(1));
    for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]] as const)
      for (const d of [150, 300, 395]) {
        const t = Math.tan((30 * Math.PI) / 180) * d;
        const w = new Vector3(u * t * eye.aspect, v * t, -d).applyMatrix4(eye.matrixWorld);
        p.set(w.x, w.y, w.z, 1).applyMatrix4(m);
        // the far cascade is the right half of the map
        assert.ok(p.x >= 0.5 - 1e-6 && p.x <= 1 + 1e-6 && p.y >= -1e-6 && p.y <= 1 + 1e-6, `frame ${i}: ${p.x} ${p.y}`);
        assert.ok(p.z >= -1e-6 && p.z <= 1 + 1e-6, `frame ${i}: depth ${p.z}`);
      }
  }
  assert.ok(shadow.drawn.kept > shadow.drawn.far);
});
