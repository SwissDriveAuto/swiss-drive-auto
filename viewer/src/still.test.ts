import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group, Mesh, Scene, Vector3 } from 'three';
import { restsHidden, still } from './still.ts';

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

test('a hidden vehicle rests, and stands in the right place when it shows again or is asked for', () => {
  const scene = still(new Scene());
  const car = restsHidden(new Group());
  const wheel = new Mesh();
  wheel.position.y = 0.3;
  scene.add(car.add(wheel));
  scene.updateMatrixWorld();
  const times = count(wheel);
  car.visible = false;
  for (let i = 0; i < 10; i++) {
    car.position.x = i;
    scene.updateMatrixWorld();
  }
  assert.equal(times.times, 0);
  car.updateMatrixWorld(true);
  assert.deepEqual([times.times, wheel.matrixWorld.elements[12]], [1, 9]);
  car.position.x = 20;
  scene.updateMatrixWorld();
  assert.equal(times.times, 1);
  car.visible = true;
  scene.updateMatrixWorld();
  assert.deepEqual([wheel.matrixWorld.elements[12], wheel.matrixWorld.elements[13]], [20, 0.3]);
  // and it goes on moving
  car.position.x = 21;
  scene.updateMatrixWorld();
  assert.equal(wheel.matrixWorld.elements[12], 21);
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
