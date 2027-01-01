import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Raycaster, Vector3, type Material } from 'three';
import { DepthFirst } from './depth-first.ts';

const setUp = () => {
  const depth = new DepthFirst({ head: 'attribute vec4 far;', body: 'gl_Position.z += far.x;' });
  const wall = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  const tile = new Group().add(wall);
  return { depth, wall, tile };
};

test('a mesh gets one companion, which draws its geometry of now before the rest and only its depth', () => {
  const { depth, wall, tile } = setUp();
  depth.add(wall, false);
  depth.add(wall, true);
  assert.equal(wall.children.length, 1);
  const companion = wall.children[0] as Mesh;
  assert.ok(companion.renderOrder < 0 && wall.renderOrder > 0, 'its depth before everything, its colours after what stands in front of it');
  assert.equal((companion.material as Material).colorWrite, false);
  assert.match((companion.material as unknown as { vertexShader: string }).vertexShader, /far\.x/, 'the depth as moved by the wall');
  assert.equal(companion.castShadow, false);
  wall.geometry = new BoxGeometry(2, 2, 2);
  // (as before every picture)
  tile.updateMatrixWorld();
  assert.equal(companion.geometry, wall.geometry);
  // a property made into a getter makes everything slow that goes through the scene
  assert.ok(Object.values(Object.getOwnPropertyDescriptors(companion)).every((d) => !d.get && !d.set));
});

test('what goes through a tile or looks along a ray meets the building only', () => {
  const { depth, wall, tile } = setUp();
  depth.add(wall, false);
  const met: string[] = [];
  tile.traverse((o) => met.push(o.type));
  assert.deepEqual(met, ['Group', 'Mesh']);
  tile.updateMatrixWorld(true);
  const hits = new Raycaster(new Vector3(0, 0, 5), new Vector3(0, 0, -1)).intersectObject(tile, true);
  assert.ok(hits.length > 0 && hits.every((h) => h.object === wall));
});

test('it can be switched off for all at once', () => {
  const { depth, wall } = setUp();
  depth.add(wall, false);
  depth.on = false;
  assert.equal(((wall.children[0] as Mesh).material as Material).visible, false);
});
