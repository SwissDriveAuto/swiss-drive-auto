import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, Vector3, Vector4, WebGLRenderTarget, type Frustum, type WebGLRenderer } from 'three';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import { still } from './still.ts';
import { AGE, CachedSunShadow, standsStill, STEPS } from './sun-shadow.ts';

/** A renderer that only writes down what it is told. */
function fake(error = 0) {
  const log: string[] = [];
  const made = new WeakMap<object, { __webglFramebuffer?: unknown }>();
  const of = (o: object) => made.get(o) ?? (made.set(o, {}), made.get(o)!);
  const gl = { READ_FRAMEBUFFER: 1, DEPTH_BUFFER_BIT: 2, NEAREST: 3, getError: () => (log.includes('copied') ? error : 0), blitFramebuffer: (...a: number[]) => log.push('copied', `copy ${a.slice(0, 8).join(' ')}`) };
  const renderer = {
    properties: { get: of },
    initRenderTarget: (t: object) => (of(t).__webglFramebuffer = {}),
    state: { setScissorTest: () => {}, bindFramebuffer: () => {} },
    getContext: () => gl,
    setRenderTarget: (t: WebGLRenderTarget) => log.push(`into ${t.viewport.x} ${t.viewport.y}`),
    clear: () => log.push('clear'),
  } as unknown as WebGLRenderer;
  /** As when the browser took the graphics card away for a while. */
  const lose = (t: object) => made.delete(t);
  return { renderer, log, lose };
}

function sun(renderer?: WebGLRenderer) {
  const light = new SunLight();
  light.position.set(0.5, 0.8, 0.3);
  const shadow = new CachedSunShadow(renderer);
  light.shadow = shadow;
  shadow.camera.far = 320;
  shadow.mapSize.set(64, 64);
  shadow.map = new WebGLRenderTarget(128, 64);
  light.updateMatrixWorld();
  const eye = new PerspectiveCamera(60, 16 / 9, 0.1, 4000);
  eye.position.set(100, 20, 50);
  const scene = new Scene();
  const box = (x: number, z: number, stands: boolean, size = 4): Mesh => {
    const mesh = new Mesh(new BoxGeometry(size, size, size), new MeshBasicMaterial());
    mesh.position.set(x, 20, z);
    scene.add(stands ? still(mesh) : mesh);
    return mesh;
  };
  /** What three.js does in a frame, and what is drawn in each of its passes. */
  const frame = (camera = eye): Mesh[][] => {
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const passes = shadow.getViewportCount();
    shadow.updateMatrices(light, camera);
    return Array.from({ length: passes }, (_, pass) => {
      shadow.getCamera(pass);
      shadow.getViewport(pass);
      const frustum: Frustum = shadow.getFrustum(pass);
      return (scene.children as Mesh[]).filter((o) => frustum.intersectsObject(o));
    });
  };
  /** Frames until nothing is renewed any more. */
  const settle = (camera = eye): void => {
    for (let i = 0; i < 2 * STEPS + 1; i++) frame(camera);
  };
  return { light, shadow, eye, scene, box, frame, settle };
}

test('what stands is drawn at once at first, then a part of it in each frame, and then not at all; what moves in every frame', () => {
  const { renderer, log } = fake();
  const { box, frame, shadow } = sun(renderer);
  const houses = Array.from({ length: 12 }, (_, i) => box(60 + 8 * i, 30, true));
  const car = box(100, 40, false);
  const steps: Mesh[] = [];
  for (let i = 0; i < 2 * STEPS; i++) {
    const [near, far, step] = frame();
    if (i < STEPS) assert.deepEqual(near, [...houses, car], `frame ${i}`);
    assert.deepEqual(far, [...houses, car], `frame ${i}`);
    assert.ok(step!.length > 0 && !step!.includes(car));
    if (i < STEPS) steps.push(...step!);
  }
  assert.deepEqual(new Set(steps), new Set(houses), 'each house in one of the steps');
  assert.equal(steps.length, houses.length);
  // (the car is so near that its shadow does not reach the far part)
  assert.deepEqual(frame(), [[car], [], []]);
  assert.equal(shadow.drawn.steps, 2 * STEPS);
  // the near half is copied in every frame, since the car drives over it; the far one only once
  log.length = 0;
  frame();
  assert.deepEqual(log.filter((l) => l.startsWith('copy')), ['copy 64 0 128 64 0 0 64 64']);
});

test('it is drawn at once again after a jump, and renewed after a while and when the camera goes on', () => {
  const { renderer } = fake();
  const { eye, box, frame, settle, shadow } = sun(renderer);
  box(100, 30, true);
  settle();
  const { steps, whole } = shadow.drawn;
  for (let i = 0; i < Math.max(...AGE) + 2 * STEPS; i++) frame();
  assert.ok(shadow.drawn.steps >= steps + 3 * STEPS, `${shadow.drawn.steps - steps} steps`);
  // walking and driving, also round a corner: never at once
  for (let i = 0; i < 300; i++) {
    eye.position.x += 0.6 * Math.cos(i / 40);
    eye.position.z += 0.6 * Math.sin(i / 40);
    eye.rotation.y -= 0.05;
    frame();
  }
  assert.equal(shadow.drawn.whole, whole);
  // the view gets wider with the speed: neither
  for (let i = 0; i < 100; i++) {
    eye.fov += 0.15;
    eye.updateProjectionMatrix();
    frame();
  }
  assert.equal(shadow.drawn.whole, whole);
  eye.position.x += 300;
  frame();
  assert.equal(shadow.drawn.whole, whole + 2);
  settle();
  const after = shadow.drawn.whole;
  frame();
  assert.equal(shadow.drawn.whole, after);
  // another size of the map, or a sun that has moved
  shadow.map = new WebGLRenderTarget(128, 64);
  frame();
  assert.equal(shadow.drawn.whole, after + 2);
});

test('everything in view lies inside both cascades, whichever way one looks and goes', () => {
  const { renderer } = fake();
  const { eye, box, frame, shadow } = sun(renderer);
  box(100, 30, true);
  const p = new Vector4();
  const w = new Vector3();
  for (let i = 0; i < 200; i++) {
    eye.position.x += 0.8;
    eye.position.y += Math.sin(i / 20) / 4;
    eye.rotation.set(0.6 * Math.sin(i / 9), i / 7, 0);
    frame();
    for (const [half, depths] of [[0, [1, 30, 82]], [1, [76, 200, 319]]] as const)
      for (const [u, v] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]] as const)
        for (const d of depths) {
          const t = Math.tan((30 * Math.PI) / 180) * d;
          w.set(u * t * eye.aspect, v * t, -d).applyMatrix4(eye.matrixWorld);
          p.set(w.x, w.y, w.z, 1).applyMatrix4(shadow.getMatrix(half));
          assert.ok(p.x >= half / 2 && p.x <= half / 2 + 0.5 && p.y >= 0 && p.y <= 1 && p.z >= 0 && p.z <= 1, `frame ${i}, half ${half}, ${d} m: ${p.toArray().join(' ')}`);
        }
  }
  assert.ok(shadow.drawn.whole <= 4 * STEPS && shadow.drawn.left > 100, JSON.stringify(shadow.drawn));
});

test('a second person at the screen does not disturb what is kept, and gets it when the first is gone', () => {
  const { renderer } = fake();
  const { eye, box, frame, settle, shadow } = sun(renderer);
  box(100, 30, true);
  const other = eye.clone();
  other.position.x += 900;
  settle();
  const { whole } = shadow.drawn;
  for (let i = 0; i < 10; i++) {
    frame(eye);
    frame(other);
  }
  assert.equal(shadow.drawn.whole, whole + 20, 'the second one is drawn at once');
  for (let i = 0; i < 8 + 2 * STEPS; i++) frame(other);
  const then = shadow.drawn.whole;
  frame(other);
  assert.equal(shadow.drawn.whole, then);
});

test('nor does a second person high up, whose shadows reach farther; the first one never sees those', () => {
  const { renderer } = fake();
  const { eye, box, frame, settle, shadow } = sun(renderer);
  const house = box(100, 30, true);
  const car = box(100, 40, false);
  const other = eye.clone();
  other.position.y += 90;
  const both = (): Mesh[][][] => [[eye, 320], [other, 640]].map(([camera, reach]) => {
    shadow.camera.far = reach as number;
    return frame(camera as PerspectiveCamera);
  });
  settle();
  const { whole } = shadow.drawn;
  for (let i = 0; i < 60; i++) {
    const [low, high] = both();
    assert.deepEqual([low![0], high![0], high![1]], [[car], [house, car], [house, car]], `round ${i}`);
  }
  assert.equal(shadow.drawn.whole, whole + 120);
  // alone, and up and down through the steps in which the shadows reach farther: at once at each step, then kept
  for (const reach of [320, 381, 453, 381]) {
    shadow.camera.far = reach;
    settle();
    const { whole: then } = shadow.drawn;
    frame();
    assert.equal(shadow.drawn.whole, then, `${reach} m`);
  }
});

test('what stands and was moved by hand is drawn again at once, or in the next steps', () => {
  const { renderer } = fake();
  const { box, frame, settle, shadow } = sun(renderer);
  const house = box(100, 30, true);
  settle();
  shadow.renew(true);
  const { whole, steps } = shadow.drawn;
  assert.deepEqual(frame().slice(0, 2), [[house], [house]]);
  assert.equal(shadow.drawn.whole, whole + 2);
  settle();
  const after = { ...shadow.drawn };
  // the near part, once more since it moved again meanwhile, and then the far one
  shadow.renew();
  for (let i = 0; i < STEPS; i++) frame();
  shadow.renew();
  for (let i = 0; i < 3 * STEPS + 2; i++) frame();
  assert.equal(shadow.drawn.whole, after.whole);
  assert.equal(shadow.drawn.steps, after.steps + 3 * STEPS);
  assert.ok(after.steps > steps);
});

test('without shadows no memory is kept, and with them again all is drawn once more', () => {
  const { renderer } = fake();
  const { box, frame, settle, shadow } = sun(renderer);
  const house = box(100, 30, true);
  settle();
  const gone: string[] = [];
  const { target } = (shadow as unknown as { store: { target: WebGLRenderTarget } }).store;
  shadow.map!.addEventListener('dispose', () => gone.push('map'));
  target.addEventListener('dispose', () => gone.push('kept'));
  target.depthTexture!.addEventListener('dispose', () => gone.push('its depth'));
  shadow.free();
  assert.deepEqual(gone.sort(), ['its depth', 'kept', 'map']);
  assert.equal(shadow.map, null);
  shadow.map = new WebGLRenderTarget(128, 64);
  assert.deepEqual(frame().slice(0, 2), [[house], [house]]);
  settle();
  assert.deepEqual(frame(), [[], [], []]);
});

test('without a renderer, or on a graphics card that cannot copy, everything is drawn in every frame', () => {
  const plain = sun();
  const house = plain.box(100, 30, true);
  for (let i = 0; i < 20; i++) assert.deepEqual(plain.frame(), [[house], [house]]);
  const { renderer, log } = fake(1282);
  const s = sun(renderer);
  const other = s.box(100, 30, true);
  for (let i = 0; i < 40; i++) s.frame();
  assert.equal(log.filter((l) => l === 'copied').length, 1);
  assert.deepEqual(s.frame(), [[other], [other]]);
});

test('what was kept is gone with the graphics card, and drawn again', () => {
  const { renderer, lose } = fake();
  const { box, frame, settle, shadow } = sun(renderer);
  box(100, 30, true);
  settle();
  const { whole } = shadow.drawn;
  frame();
  assert.equal(shadow.drawn.whole, whole);
  lose((shadow as unknown as { store: { target: object } }).store.target);
  frame();
  assert.equal(shadow.drawn.whole, whole + 2);
  shadow.dispose();
});

test('a thing stands when it and all that it is in do; the scene does not count', () => {
  const scene = new Scene();
  const [group, thing] = [new Group(), new Group()];
  scene.add(group.add(thing));
  assert.equal(standsStill(still(thing)), false);
  still(group);
  assert.equal(standsStill(thing), true);
  thing.matrixAutoUpdate = true;
  assert.equal(standsStill(thing), false);
});
