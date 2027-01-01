import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoxGeometry, Group, Matrix4, Mesh, MeshLambertMaterial, Raycaster, Vector3 } from 'three';
import { mergeFurniture, prepareHinges, prepareInterior } from './interior.ts';
import { computeSpawn } from './spawn.ts';
import { standsStill } from './sun-shadow.ts';
import { samplePlan } from './test-helpers.ts';

describe('optional house interior', () => {
  it('opens a door near its floor in a rotated house, without adding its leaf to collision', () => {
    const root = new Group(), pivot = new Group();
    root.rotation.y = Math.PI / 2;
    root.position.set(12, 6, 8);
    pivot.userData.door = { center: [2, 0, 0], angle: Math.PI / 2, radius: 1 };
    pivot.position.x = 2;
    const leaf = new Mesh(new BoxGeometry(1, 2, 0.05));
    leaf.userData.solid = true;
    pivot.add(leaf);
    root.add(pivot);
    const interior = prepareInterior(root);
    assert.equal(interior.collider, undefined);
    const feet = root.localToWorld(new Vector3(2, 0, 0));
    interior.update(feet, 1, true);
    assert.ok(pivot.rotation.y > 1.5);
    interior.update(feet.add(new Vector3(0, 3, 0)), 1, true);
    assert.ok(Math.abs(pivot.rotation.y) < 0.01);
  });

  it('opens a door of the house itself, which stands still but for its doors', () => {
    const house = new Group(), pivot = new Group();
    pivot.userData.door = { center: [0, 0, 0], angle: 1.5, radius: 1 };
    house.add(pivot);
    house.updateMatrixWorld(true);
    house.traverse((o) => (o.matrixAutoUpdate = false));
    const doors = prepareHinges(house);
    // (else its shadow would stay where the door was: sun-shadow.ts)
    const leaf = new Group();
    leaf.matrixAutoUpdate = false;
    pivot.add(leaf);
    assert.deepEqual([standsStill(leaf), house.matrixAutoUpdate], [false, false]);
    doors.update(new Vector3(5, 0, 0), 1);
    assert.equal(pivot.rotation.y, 0);
    doors.update(new Vector3(0.5, 0, 0), 1);
    house.updateMatrixWorld();
    assert.ok(Math.abs(new Vector3(1, 0, 0).applyMatrix4(pivot.matrixWorld).z) > 0.99);
  });

  it('avoids furniture when selecting a floor arrival point and ignores ornaments', () => {
    const plan = samplePlan(), start = computeSpawn(plan);
    const root = new Group(), table = new Mesh(new BoxGeometry(1, 0.05, 1));
    table.position.set(start.x, start.y + 0.7, start.z);
    root.add(table);
    assert.equal(prepareInterior(root).collider, undefined);
    table.userData.solid = true;
    const interior = prepareInterior(root);
    const clear = (x: number, y: number, z: number) => interior.spawnClear(new Vector3(x, y, z));
    const spawn = computeSpawn(plan, start.level, 0.2, clear);
    assert.equal(clear(start.x, start.y, start.z), false);
    assert.ok(clear(spawn.x, spawn.y, spawn.z));
  });

  it('hides distant details and follows the roof switch when nearby', () => {
    const root = new Group(), panel = new Mesh(new BoxGeometry());
    panel.userData.roofDetail = true;
    root.add(panel);
    const interior = prepareInterior(root);
    interior.update(new Vector3(300, 0, 0), 1, true);
    assert.equal(root.visible, false);
    interior.update(new Vector3(), 1, false);
    assert.ok(root.visible && !panel.visible);
    interior.update(new Vector3(), 1, true);
    assert.ok(panel.visible);
  });

  it('draws the pieces of a floor with one material as one mesh, mirrored ones with their outside out, and stops at each', () => {
    const root = new Group();
    root.position.set(100, 5, -40);
    root.rotation.y = 1;
    const box = new BoxGeometry(1, 1, 1), material = new MeshLambertMaterial();
    const piece = (x: number, width: number, extras: object) => {
      const mesh = new Mesh(box, material);
      mesh.applyMatrix4(new Matrix4().makeScale(width, 1, 1).setPosition(x, 0.5, 0));
      Object.assign(mesh.userData, { kind: 'furniture', level: 'L0', solid: true }, extras);
      root.add(mesh);
      return mesh;
    };
    const pieces = [piece(0, 1, {}), piece(4, -2, {}), piece(8, 1, { solid: false }), piece(12, 1, { level: 'L1' })];
    const interior = prepareInterior(root);
    mergeFurniture(root);
    assert.deepEqual(pieces.map((p) => p.visible), [false, false, false, true], 'one piece alone stays as it is');
    const merged = root.children.at(-1) as Mesh;
    root.updateWorldMatrix(true, true);
    const at = (x: number, y: number, z: number) => root.localToWorld(new Vector3(x, y, z));
    // one looks at the outside only: the face in front is hit, not the one behind it
    for (const [x, face] of [[0, 0.5], [4, 0.5], [8, 0.5]] as const) {
      const ray = new Raycaster(at(x, 0.5, 5), new Vector3(0, 0, -1).transformDirection(root.matrixWorld));
      const hit = ray.intersectObject(merged)[0]!;
      assert.ok(Math.abs(hit.distance - (5 - face)) < 1e-4, `at ${x}: ${hit.distance}`);
      assert.ok(hit.normal!.z > 0.99);
    }
    const stands = (x: number) => !interior.spawnClear(at(x, 0, 0.6));
    assert.deepEqual([stands(0), stands(4.9), stands(5.5), stands(8)], [true, true, false, false]);
    const top = at(4, 3, 0);
    assert.ok(Math.abs(interior.collider!.groundAt(top.x, top.z, top.y, 5)! - 6) < 1e-4, 'the top of a mirrored piece looks up');
  });
});
