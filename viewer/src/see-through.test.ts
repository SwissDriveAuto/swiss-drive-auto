import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Color, Group, Mesh, MeshLambertMaterial } from 'three';
import { overlap, SeeThrough } from './see-through.ts';

const at = (x: number, z: number, yaw = 0, y = 0) => ({ position: { x, y, z }, yaw });

describe('two vehicles in the same place', () => {
  it('overlap when their boxes do', () => {
    assert.ok(overlap(at(0, 0), at(0, 0)));
    assert.ok(overlap(at(0, 0), at(1, 3)));
    assert.ok(!overlap(at(0, 0), at(3, 0)), 'side by side at the start');
    assert.ok(!overlap(at(0, 0), at(0, 8)), 'one behind the other at the start');
    assert.ok(overlap(at(0, 0), at(3, 0, Math.PI / 2)), 'one across');
    assert.ok(overlap(at(0, 0, Math.PI / 2), at(3, 0, Math.PI / 2)), 'both to the west');
    assert.ok(!overlap(at(0, 0), at(0, 0, 0, 5)), 'on a bridge over the other one');
  });

  it('the other one is see-through for one picture, with its lamps as they are', () => {
    const own = new MeshLambertMaterial({ emissive: new Color(0, 0, 0) });
    own.customProgramCacheKey = () => 'lit';
    const mesh = new Mesh(undefined, own);
    const root = new Group().add(mesh);
    const s = new SeeThrough();
    s.show(root);
    const copy = mesh.material as MeshLambertMaterial;
    assert.notEqual(copy, own);
    assert.ok(copy.transparent && copy.opacity < 0.6);
    assert.equal(copy.customProgramCacheKey(), 'lit');
    s.restore();
    assert.equal(mesh.material, own);
    own.emissive.set(1, 0, 0);
    s.show(root);
    assert.equal(mesh.material, copy, 'made once');
    assert.equal(copy.emissive.r, 1);
    s.dispose();
    assert.equal(mesh.material, own);
  });
});
