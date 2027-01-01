import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, HemisphereLight, Mesh, PerspectiveCamera, Plane, Scene, Vector3, Vector4, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { cutProjection, mirroredOf, REACH, WaterMirror, waterLevel, waterMirrorUniforms, type WaterWorld } from './water-mirror.ts';

/** A river along z, 40 m wide from x = 20 on, whose level is 100 m. */
const river = { waterAt: (x: number) => x > 20 && x < 60, groundHeight: (x: number) => (x > 20 && x < 60 ? 100 : 104) };

test('the level is that of the water in view', () => {
  assert.equal(waterLevel(0, 0, 1, 0, river), 100);
  assert.equal(waterLevel(0, 0, -1, 0, river), undefined, 'the river is behind');
  assert.equal(waterLevel(-REACH, 0, 1, 0, river), undefined, 'too far away');
});

test('the nearest water counts, not the lake behind it', () => {
  const both = { waterAt: (x: number) => (x > 10 && x < 40) || x > 70, groundHeight: (x: number) => (x > 70 ? 90 : 100) };
  assert.equal(waterLevel(0, 0, 1, 0, both), 100);
});

test('water that is not loaded gives no level', () => {
  assert.equal(waterLevel(0, 0, 1, 0, { waterAt: () => true, groundHeight: () => undefined }), undefined);
});

const depthAt = (camera: PerspectiveCamera, p: Vector3) => {
  const v = new Vector4(p.x, p.y, p.z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
  return v.z / v.w;
};

for (const reversed of [false, true])
  test(`the cut puts the nearest depth on the water${reversed ? ' (reversed depth)' : ''}`, () => {
    const camera = new PerspectiveCamera(60, 1.6, 0.3, 300);
    (camera as unknown as { _reversedDepth: boolean })._reversedDepth = reversed;
    camera.position.set(0, -5, 0);
    camera.lookAt(0, -2, -20);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const before = camera.projectionMatrix.clone();
    cutProjection(camera.projectionMatrix, new Plane(new Vector3(0, 1, 0), 0).applyMatrix4(camera.matrixWorldInverse), reversed);
    const near = reversed ? 1 : -1;
    assert.ok(Math.abs(depthAt(camera, new Vector3(3, 0, -40)) - near) < 1e-3, 'on the water');
    const [under, over] = [depthAt(camera, new Vector3(3, -1, -40)), depthAt(camera, new Vector3(3, 9, -40))];
    assert.ok(reversed ? under > 1 && over < 1 && over > 0 : under < -1 && over > -1 && over < 1, `${under} ${over}`);
    // where things are in the picture stays the same
    for (const i of [0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15]) assert.equal(camera.projectionMatrix.elements[i], before.elements[i]);
  });

/** A renderer that only notes what it is asked for. */
function fake() {
  const drawn: { names: string[]; eye: Vector3; target: unknown; shadows: boolean }[] = [];
  const state = { target: null as unknown, alpha: 1 };
  const renderer = {
    shadowMap: { autoUpdate: true },
    info: { autoReset: true },
    getRenderTarget: () => state.target,
    setRenderTarget: (t: unknown) => void (state.target = t),
    getClearAlpha: () => state.alpha,
    setClearAlpha: (a: number) => void (state.alpha = a),
    render: (scene: Scene, camera: PerspectiveCamera) => void drawn.push({ names: scene.children.map((c) => c.name), eye: camera.position.clone(), target: state.target, shadows: renderer.shadowMap.autoUpdate }),
  };
  return { drawn, state, renderer: renderer as unknown as WebGLRenderer };
}

const named = <T extends { name: string }>(o: T, name: string): T => Object.assign(o, { name });

function setup() {
  const f = fake();
  const scene = new Scene();
  const [house, other] = [named(new Group(), 'house'), named(new Mesh(), 'other')];
  scene.add(named(new HemisphereLight(), 'light'), other);
  const uniforms = waterMirrorUniforms();
  const mirror = new WaterMirror(f.renderer, scene, uniforms);
  mirror.wanted = true;
  mirror.level = 'high';
  const camera = new PerspectiveCamera(60, 1.6, 0.1, 5000);
  camera.position.set(0, 106, 0);
  camera.lookAt(30, 103, 0);
  const world: WaterWorld = { ...river, mirrored: () => [house] };
  return { ...f, scene, uniforms, mirror, camera, world, other };
}

test('only the lights and what stands at the water are drawn, by an eye below it', () => {
  const { drawn, state, renderer, scene, uniforms, mirror, camera, world, other } = setup();
  mirror.draw(camera, world);
  assert.deepEqual(drawn[0]!.names, ['light', 'house']);
  assert.deepEqual(drawn[0]!.eye.toArray().map(Math.round), [0, 94, 0]);
  assert.equal(drawn[0]!.shadows, false, 'the shadows of the last frame serve');
  assert.ok(mirror.shows && uniforms.vtMirrorEye.value.w === 1);
  // all is as before
  assert.ok(scene.children.includes(other) && renderer.shadowMap.autoUpdate);
  assert.deepEqual([state.target, state.alpha], [null, 1]);
});

test('the ground, the buildings, the bridges and the layers without tiles are mirrored, as far as they are drawn and near', () => {
  const thing = (name: string, visible = true): Group => Object.assign(named(new Group(), name), { visible });
  const box = { minX: 0, maxX: 500, minY: 0, maxY: 50, minZ: 0, maxZ: 500 };
  const tiles = [
    { kind: 'terrain', box, object: thing('ground') },
    { kind: 'terrain', box, object: thing('ground of another level', false) },
    { kind: 'terrain', box: { ...box, minX: 500, maxX: 1000 }, object: thing('ground behind it') },
    { kind: 'terrain', box: { ...box, minX: 1000, maxX: 1500 }, object: thing('far ground') },
    { kind: 'buildings', box, object: thing('houses') },
    { kind: 'roads', box, object: thing('roads'), bridge: { meshes: [thing('bridge')] } },
    { kind: 'roads', box, object: thing('roads without a bridge') },
    { kind: 'roads', box, object: thing('hidden roads', false), bridge: { meshes: [thing('hidden bridge')] } },
    { kind: 'walls', box, object: thing('walls') },
    { kind: 'buildings', box },
  ];
  const list = mirroredOf(tiles, [thing('trees near'), thing('trees far'), undefined, thing('landmarks', false)], 300, 100, 320);
  assert.deepEqual(list.map((o) => o.name), ['trees near', 'trees far', 'ground', 'ground behind it', 'houses', 'bridge']);
});

test('switched off, or at a level without it, the pictures are given back', () => {
  const { uniforms, mirror, camera, world } = setup();
  let gone = 0;
  const picture = (): void => {
    mirror.draw(camera, world, true);
    for (const p of (mirror as unknown as { pictures: WebGLRenderTarget[] }).pictures) p.addEventListener('dispose', () => gone++);
  };
  picture();
  // (on the split screen it only rests)
  mirror.none();
  mirror.draw(camera, undefined);
  assert.equal(gone, 0);
  mirror.wanted = false;
  mirror.draw(camera, world);
  assert.equal(gone, 2);
  assert.equal(uniforms.vtMirrorEye.value.w, 0);
  mirror.wanted = true;
  picture();
  assert.ok(mirror.shows);
  mirror.level = undefined;
  mirror.draw(camera, world);
  assert.equal(gone, 4);
});

test('a point on the water is found at its own place in the picture', () => {
  const { uniforms, mirror, camera, world } = setup();
  mirror.draw(camera, world);
  const v = new Vector4(30, 100, 0, 1).applyMatrix4(uniforms.vtMirrorAt.value);
  const [x, y] = [v.x / v.w, v.y / v.w];
  assert.ok(Math.abs(x - 0.5) < 1e-6 && y > 0 && y < 1, `${x} ${y}`);
});

test('a picture is kept for two frames, and the ground never reads the one that is being drawn', () => {
  const { drawn, uniforms, mirror, camera, world } = setup();
  for (let i = 0; i < 6; i++) mirror.draw(camera, world);
  assert.equal(drawn.length, 3);
  assert.notEqual(drawn[0]!.target, drawn[1]!.target);
  assert.equal(drawn[0]!.target, drawn[2]!.target);
  assert.equal((drawn[2]!.target as { texture: unknown }).texture, uniforms.vtMirrorPic.value);
});

test('nothing is drawn without the setting, without water, below it and high above it', () => {
  const { drawn, mirror, camera, world } = setup();
  mirror.wanted = false;
  mirror.draw(camera, world);
  mirror.wanted = true;
  mirror.level = undefined;
  mirror.draw(camera, world);
  mirror.level = 'high';
  mirror.draw(camera, { ...world, waterAt: () => false }, true);
  for (const y of [100.1, 400]) {
    camera.position.y = y;
    mirror.draw(camera, world, true);
  }
  assert.equal(drawn.length, 0);
  assert.equal(mirror.shows, false);
});
