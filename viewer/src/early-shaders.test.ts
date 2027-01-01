import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, type Object3D } from 'three';
import { EarlyShaders } from './early-shaders.ts';

/** A renderer that notes what it is asked for; `finish` ends all that is open. */
function fakeRenderer() {
  const calls: Object3D[][] = [];
  const open: (() => void)[] = [];
  return {
    calls,
    compileAsync(o: Object3D) {
      calls.push([...o.children]);
      return new Promise<Object3D>((resolve) => void open.push(() => resolve(o)));
    },
    async finish() {
      for (const f of open.splice(0)) f();
      await new Promise((r) => setTimeout(r));
    },
  };
}

test('shaders are asked for together and once, and the picture waits for them', async () => {
  const r = fakeRenderer();
  const shaders = new EarlyShaders(r as never);
  const scene = new Scene();
  const camera = new PerspectiveCamera();
  const box = new BoxGeometry();
  const [red, blue] = [new MeshBasicMaterial(), new MeshBasicMaterial()];
  const a = new Mesh(box, red);
  const group = new Group().add(a);
  scene.add(group, new Mesh(box, red), new Mesh(box, [red, blue]));
  assert.equal(shaders.ready(scene, camera), false);
  assert.equal(r.calls.length, 1, 'one call for all of them');
  assert.equal(r.calls[0]!.length, 2, 'a mesh of the same kind and material needs no shader of its own');
  assert.equal(a.parent, group, 'nothing moves in the scene');
  assert.equal(shaders.ready(scene, camera), false, 'still at work');
  assert.equal(r.calls.length, 1);
  await r.finish();
  assert.equal(shaders.ready(scene, camera), true);
  // the same material on instances is another shader; what is hidden is not asked for
  const many = new InstancedMesh(box, red, 2);
  const hidden = new Mesh(box, new MeshBasicMaterial());
  hidden.visible = false;
  scene.add(many, hidden);
  assert.equal(shaders.ready(scene, camera), false);
  assert.deepEqual(r.calls[1], [many]);
  await r.finish();
  assert.equal(shaders.ready(scene, camera), true);
});

test('a shader that fails does not keep the picture away', async () => {
  const shaders = new EarlyShaders({ compileAsync: () => Promise.reject(new Error('no')) } as never);
  const scene = new Scene().add(new Mesh(new BoxGeometry(), new MeshBasicMaterial())) as Scene;
  assert.equal(shaders.ready(scene, new PerspectiveCamera()), false);
  await new Promise((r) => setTimeout(r));
  assert.equal(shaders.ready(scene, new PerspectiveCamera()), true);
});
