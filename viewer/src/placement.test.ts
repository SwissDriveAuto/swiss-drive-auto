import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { anchorWorld, placeHouse, toWorld } from './placement.ts';

const origin = { e0: 2600000, n0: 1200000 };
const manifest = (rotation_deg: number, height_ln02: number | null = null) => ({
  anchor: { lv95_e: 2600120, lv95_n: 1199950, height_ln02, local: [4, 6] as [number, number] },
  rotation_deg,
});
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

describe('house placement', () => {
  it('puts the anchor at its LV95 position in the world frame', () => {
    assert.deepEqual(anchorWorld(manifest(0), origin), { x: 120, z: 50 });
  });

  it('follows the formula of docs/house-schema.md for any rotation', () => {
    for (const rot of [0, 30, 90, 200]) {
      const m = manifest(rot, 432.5);
      const p = placeHouse(m, origin, () => undefined);
      const t = (rot * Math.PI) / 180;
      for (const [x, y, z] of [
        [4, 0, 6],
        [0, 2.8, 0],
        [10, 1, -3],
      ] as const) {
        const dx = x - 4;
        const dz = z - 6;
        const w = toWorld(p, x, y, z);
        assert.ok(near(w.x, 120 + dx * Math.cos(t) + dz * Math.sin(t)), `x at ${rot}°`);
        assert.ok(near(w.z, 50 - dx * Math.sin(t) + dz * Math.cos(t)), `z at ${rot}°`);
        assert.ok(near(w.y, 432.5 + y));
      }
    }
    // with north = plan right (90°), house-local +X points north (world −Z)
    const p = placeHouse(manifest(90, 0), origin, () => undefined);
    const a = toWorld(p, 4, 0, 6);
    const b = toWorld(p, 5, 0, 6);
    assert.ok(near(b.z - a.z, -1) && near(b.x - a.x, 0));
  });

  it('stands on the terrain at the anchor when the height is unknown', () => {
    const asked: number[][] = [];
    const p = placeHouse(manifest(45), origin, (x, z) => {
      asked.push([x, z]);
      return 401.25;
    });
    assert.deepEqual(asked, [[120, 50]]);
    assert.equal(p.y, 401.25);
  });
});
