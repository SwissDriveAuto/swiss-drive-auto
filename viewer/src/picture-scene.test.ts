/** What an opened picture draws of a race, on fictional ground only. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Scene, type Mesh, type Object3D } from 'three';
import type { RecipeWorld } from './picture-recipe.ts';
import { PictureScene } from './picture-scene.ts';

const race: RecipeWorld['race'] = {
  rules: 'free',
  gates: [],
  ramps: [{ e: 0, n: 0, height: 500, heading: 0, length: 6, width: 4, angle: 0, top: 500, boost: true }],
  starts: [{ e: 20, n: 0, height: 500, heading: 0, width: 14, drivable: true }],
};

it('the icon of a start and a boost pad follow the ground as it loads, although the time of the picture stands still', () => {
  let ground: number | undefined;
  const scene = new Scene();
  const s = new PictureScene({ scene, graphics: { adopt: () => undefined, lightTree: () => undefined }, vehicles: { car: () => undefined, bike: () => undefined }, origin: { e0: 0, n0: 0 }, groundAt: () => ground });
  s.setRace(race);
  const found: Object3D[] = [];
  scene.traverse((o) => void ((o.userData.pad || o.name.startsWith('race-start-icon/')) && found.push(o)));
  assert.equal(found.length, 2);
  /** The highest corner of each, m. */
  const heights = () => found.map((o) => {
    assert.ok(o.visible);
    const { geometry } = o as Mesh;
    geometry.computeBoundingBox();
    return Math.round(geometry.boundingBox!.max.y + o.position.y);
  });
  const frame = (real: number) => s.update(1, { x: 0, y: 502, z: 0 }, real);
  frame(100);
  assert.deepEqual(heights(), [500, 500], 'no ground yet: at the saved height');
  ground = 510;
  frame(103);
  assert.deepEqual(heights(), [510, 510]);
  ground = 505;
  frame(106);
  assert.deepEqual(heights(), [505, 505]);
  s.dispose();
});
