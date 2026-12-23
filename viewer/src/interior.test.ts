import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoxGeometry, Group, Mesh, Vector3 } from 'three';
import { prepareHinges, prepareInterior } from './interior.ts';
import { computeSpawn } from './spawn.ts';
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

  it('opens a door of the house itself, whose matrices do not update by themselves', () => {
    const house = new Group(), pivot = new Group();
    pivot.userData.door = { center: [0, 0, 0], angle: 1.5, radius: 1 };
    house.add(pivot);
    house.updateMatrixWorld(true);
    house.traverse((o) => (o.matrixAutoUpdate = false));
    const doors = prepareHinges(house);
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
});
