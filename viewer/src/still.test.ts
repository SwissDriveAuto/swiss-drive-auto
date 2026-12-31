import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Mesh, Scene, Vector3 } from 'three';
import { still } from './still.ts';

/** Counts how often the place of `o` in the world is worked out. */
function count(o: Mesh): { times: number } {
  const seen = { times: 0 };
  const { matrixWorld } = o;
  const multiply = matrixWorld.multiplyMatrices.bind(matrixWorld);
  matrixWorld.multiplyMatrices = (a, b) => (seen.times++, multiply(a, b));
  return seen;
}

test('still things are placed once, moving ones in every frame', () => {
  const scene = still(new Scene());
  const world = still(new Group());
  const house = new Mesh();
  house.position.set(5, 0, 0);
  world.add(still(house));
  const car = new Mesh();
  scene.add(world, car);
  const [h, c] = [count(house), count(car)];
  for (let i = 0; i < 10; i++) {
    car.position.x = i;
    scene.updateMatrixWorld();
  }
  assert.equal(h.times, 1);
  assert.equal(c.times, 10);
  assert.equal(house.getWorldPosition(new Vector3()).x, 5);
  assert.equal(car.matrixWorld.elements[12], 9);
});

test('what is put into a still group later finds its place, and so does all in a group that is moved by hand', () => {
  const scene = still(new Scene());
  const layer = new Group();
  layer.position.y = 2;
  scene.add(still(layer));
  scene.updateMatrixWorld();
  const late = new Mesh();
  late.position.x = 3;
  layer.add(still(late));
  scene.updateMatrixWorld();
  assert.deepEqual([late.matrixWorld.elements[12], late.matrixWorld.elements[13]], [3, 2]);
  layer.position.y = 7;
  still(layer);
  scene.updateMatrixWorld();
  assert.equal(late.matrixWorld.elements[13], 7);
});
