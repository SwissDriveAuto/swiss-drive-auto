import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import { railPush } from './bridge.ts';
import { collideBody, type DriveVehicle, type VehicleEnv } from './vehicle.ts';

const body = { bodyLow: 0.3, bodyRadius: 0.5 };
const rail = { x: 0.2, z: 0 };
const wall = { x: 0.2, z: 0 };

/** A vehicle at 45 degrees to the contact normal, heading -z, with two body circles (z = 0 and z = -1). */
function crash(env: VehicleEnv): { vx: number; vz: number; impact: number } {
  const v = { position: new Vector3(), yaw: 0, vx: -10, vz: -10, hit: false } as unknown as DriveVehicle;
  const impact = collideBody(v, env, 0, 0, new Vector3(), new Vector3(), body, [0, 1], 0);
  return { vx: v.vx, vz: v.vz, impact };
}

const once = (push: { x: number; z: number }, front: boolean) => {
  let used = false;
  return (z: number) => {
    if (used || (z > -0.5) !== front) return undefined;
    used = true;
    return push;
  };
};

describe('collideBody friction', () => {
  it('keeps rail grazing gentle, scrapes a wall harder and lets a wall win when both push', () => {
    const ground = { groundAt: () => 0, surfaceAt: () => 'paved' as const };
    const railOnly = crash({ ...ground, railPush: (_x, _y, z) => once(rail, true)(z) });
    const wallOnly = crash({ ...ground, obstacles: { pushOut: (_b, top) => once(wall, true)(top.z) } });
    // the rail pushes the front circle and a wall pushes the rear one in the same call
    const both = crash({ ...ground, railPush: (_x, _y, z) => once(rail, true)(z), obstacles: { pushOut: (_b, top) => once(wall, false)(top.z) } });
    const slide = (r: { vz: number }) => Math.abs(r.vz);
    assert.ok(railOnly.impact > 0 && wallOnly.impact > 0 && both.impact > 0);
    assert.ok(slide(railOnly) > slide(wallOnly));
    assert.ok(Math.abs(slide(both) - slide(wallOnly)) < 1e-9);
  });
});

describe('railPush', () => {
  it('ignores a rail of zero length instead of returning NaN', () => {
    const end = { x: 1, y: 0, z: 1, nx: 1, nz: 0 };
    const point = { a: end, b: { ...end } };
    assert.equal(railPush(point, 1.1, 0, 1, 0.45), undefined);
  });
});
