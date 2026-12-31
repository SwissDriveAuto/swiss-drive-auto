import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, Group, MeshBasicMaterial, OrthographicCamera, type InstancedBufferGeometry, type Mesh } from 'three';
import { CLOSE, LOD_BAND, LOD_DISTANCE, MIDDLE, NearTrees, STEP, TWIG_DISTANCE, type Stand } from './tree-near.ts';

const BOX = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
const look = { geometry: [0, 1, 2].map(() => new BoxGeometry()), material: new MeshBasicMaterial(), depth: new MeshBasicMaterial() };

/** A tree every `gap` m, sorted by rank as a cell has them. */
function wood(gap: number, fade: [number, number] = [1, 0]): Stand<'fir'> {
  const trees: number[][] = [];
  for (let x = BOX.minX; x < BOX.maxX; x += gap) for (let z = BOX.minZ; z < BOX.maxZ; z += gap) trees.push([x, 7, z, 1, 0.5, ((x * 31 + z * 17) % 100 + 100) / 200, 1]);
  trees.sort((a, b) => a[5]! - b[5]!);
  return { box: BOX, planted: { fir: new Float32Array(trees.flat()) }, fade: new Float32Array(fade) };
}

const all = { plain: false, shadows: true, look: () => look, below: (list: Float32Array) => list.length / 7, rank: () => 2 };

function near() {
  const root = new Group();
  const trees = new NearTrees(root, ['fir']);
  const listOf = (name: string): number[][] => {
    const mesh = root.children.find((m) => m.name === `trees-near/fir/${name}`) as Mesh | undefined;
    if (!mesh?.visible) return [];
    const geo = mesh.geometry as InstancedBufferGeometry;
    const data = (geo.getAttribute('vtTree') as unknown as { data: { array: Float32Array } }).data.array;
    return Array.from({ length: geo.instanceCount }, (_, i) => [...data.subarray(i * 9, i * 9 + 9)]);
  };
  const mesh = (name: string) => root.children.find((m) => m.name === `trees-near/fir/${name}`) as Mesh;
  return { trees, listOf, mesh };
}
const far = ([x, , z]: number[], eye: { x: number; z: number }) => Math.hypot(x! - eye.x, z! - eye.z);

test('every tree near the camera is drawn once, with twigs or simpler by its own distance, the nearest first', () => {
  const { trees, listOf } = near();
  const eye = { x: 3, z: -20 };
  const stand = wood(12);
  trees.update([eye], () => [stand], 'a', all);
  const [close, middle] = [listOf('close'), listOf('middle')];
  assert.ok(close.every((t) => far(t, eye) < TWIG_DISTANCE && t[8] === CLOSE));
  assert.ok(middle.every((t) => far(t, eye) >= TWIG_DISTANCE - LOD_BAND[0] && far(t, eye) < LOD_DISTANCE && t[8] === MIDDLE));
  const places = (list: number[][]) => list.map(([x, , z]) => `${x} ${z}`);
  const want = Array.from({ length: stand.planted.fir.length / 7 }, (_, i) => [...stand.planted.fir.subarray(i * 7, i * 7 + 3)]).filter((t) => far(t, eye) < LOD_DISTANCE);
  assert.deepEqual([...new Set([...places(close), ...places(middle)])].sort(), places(want).sort());
  // (only where one shape takes over from the other a tree has both)
  const twice = close.filter((t) => far(t, eye) >= TWIG_DISTANCE - LOD_BAND[0]);
  assert.equal(close.length + middle.length, want.length + twice.length);
  for (const list of [close, middle]) for (let i = 1; i < list.length; i++) assert.ok(Math.floor(far(list[i]!, eye) / 10) >= Math.floor(far(list[i - 1]!, eye) / 10));
  assert.deepEqual(trees.counts, { fir: { close: close.length, middle: middle.length } });
  trees.clear();
  assert.deepEqual(listOf('close'), []);
});

test('they are gathered again after a few metres, after a change of what stands there, and while some fade', () => {
  const { trees } = near();
  const stand = wood(40);
  const at = (x: number, version = 'a') => trees.update([{ x, z: 0 }], () => [stand], version, all);
  assert.equal(at(0), true);
  assert.equal(at(STEP * 0.9), false);
  assert.equal(at(STEP * 1.1), true);
  assert.equal(at(STEP * 1.1, 'b'), true);
  assert.equal(at(STEP * 1.1, 'b'), false);
  stand.fade.set([0.5, 0.25]);
  assert.equal(at(STEP * 1.1, 'c'), true);
  assert.equal(at(STEP * 1.1, 'c'), true, 'fades');
  stand.fade.set([1, 0]);
  assert.equal(at(STEP * 1.1, 'c'), true, 'the last step of the fade');
  assert.equal(at(STEP * 1.1, 'c'), false);
});

test('without twigs all of them are the simpler shape; the fade of their cell goes with them; the list grows', () => {
  const { trees, listOf } = near();
  trees.update([{ x: 0, z: 0 }], () => [wood(40, [-0.5, 0.25])], 'a', { ...all, plain: true });
  assert.deepEqual(listOf('close'), []);
  const few = listOf('middle');
  assert.ok(few.length > 100 && few.every((t) => t[7] === -0.5 && t[8] === MIDDLE + 0.25));
  assert.equal(trees.uniforms.vtTreeLods.value.x, 0);
  trees.update([{ x: 0, z: 0 }], () => [wood(9)], 'b', { ...all, plain: true });
  assert.ok(listOf('middle').length > few.length * 10);
});

test('two people: each tree in the detail for the nearer of them', () => {
  const { trees, listOf } = near();
  const eyes = [{ x: -300, z: 0 }, { x: 300, z: 0 }];
  trees.update(eyes, () => [wood(20)], 'a', all);
  assert.ok(listOf('close').every((t) => Math.min(far(t, eyes[0]!), far(t, eyes[1]!)) < TWIG_DISTANCE));
  assert.equal(new Set(listOf('close').map((t) => t[0]! > 0)).size, 2);
  assert.deepEqual(trees.uniforms.vtTreeNear.value.map((v) => v.x), [-300, 300, 1e9, 1e9]);
});

test('the near part of the shadow map takes only the trees that can throw a shadow into it', () => {
  const { trees, mesh } = near();
  trees.update([{ x: 0, z: 0 }], () => [wood(12)], 'a', all);
  const m = mesh('middle');
  const geo = m.geometry as InstancedBufferGeometry;
  const count = geo.instanceCount;
  const during = (reach: number) => {
    const args = [undefined, undefined, undefined, new OrthographicCamera(-reach, reach)] as unknown as Parameters<Mesh['onBeforeShadow']>;
    m.onBeforeShadow(...args);
    const n = geo.instanceCount;
    m.onAfterShadow(...(args as unknown as Parameters<Mesh['onAfterShadow']>));
    assert.equal(geo.instanceCount, count);
    return n;
  };
  assert.equal(during(300), count);
  assert.ok(during(60) > 0 && during(60) < count / 2);
});
