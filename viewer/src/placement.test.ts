import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { insideOpening } from '../../tools/map/tunnels.ts';
import { FLOOR_CLEARANCE } from './footprint.ts';
import { anchorWorld, houseBox, placeHouse, toWorld } from './placement.ts';

const origin = { e0: 2600000, n0: 1200000 };
const manifest = (rotation_deg: number, height_ln02: number | null = null, height_offset?: number) => ({
  anchor: { lv95_e: 2600120, lv95_n: 1199950, height_ln02, local: [4, 6] as [number, number], ...(height_offset === undefined ? {} : { height_offset }) },
  rotation_deg,
});
/** An 8 × 12 m house-local outline around the anchor point (4, 6). */
const outline: [number, number][] = [
  [0, 0],
  [8, 0],
  [8, 12],
  [0, 12],
];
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

  it('sets the ground floor from the terrain under the whole footprint, turned with the house', () => {
    // ground rising 0.25 m per metre to the east (+x); the house turned so its 12 m side runs east-west
    const slope = (x: number) => 400 + 0.25 * (x - 120);
    for (const rot of [0, 90, 67]) {
      const p = placeHouse(manifest(rot), origin, (x) => slope(x), { outline, doors: [] });
      const corners = outline.map(([x, z]) => slope(toWorld(p, x, 0, z).x));
      assert.ok(near(p.ground!.min, Math.min(...corners)) && near(p.ground!.max, Math.max(...corners)), `${rot}°: min and max at the corners`);
      // symmetric about the anchor (the outline's centre), so the median ground is the anchor's
      assert.ok(Math.abs(p.y - (400 + FLOOR_CLEARANCE)) < 0.05, `${rot}°: y ${p.y}`);
    }
    const p90 = placeHouse(manifest(90), origin, (x) => slope(x), { outline, doors: [] });
    assert.ok(near(p90.ground!.max - p90.ground!.min, 0.25 * 12), 'turned by 90°, the 12 m side runs east-west');
  });

  it('puts the ground floor level with the ground in front of the highest exterior door', () => {
    const slope = (x: number) => 400 + 0.25 * (x - 120);
    const p = placeHouse(manifest(0), origin, (x) => slope(x), { outline, doors: [[9, 6]] });
    assert.ok(near(p.y, slope(toWorld(p, 9, 0, 6).x) + FLOOR_CLEARANCE));
  });

  it('keeps height_ln02 as the override and adds the offset to either height', () => {
    const p = placeHouse(manifest(0, 432.5, -0.4), origin, () => 400, { outline, doors: [] });
    assert.ok(near(p.y, 432.1));
    assert.equal(p.ground!.median, 400, 'the ground is still measured, for the plinth');
    const q = placeHouse(manifest(0, null, 0.3), origin, () => 400, { outline, doors: [] });
    assert.ok(near(q.y, 400 + FLOOR_CLEARANCE + 0.3));
  });

  it('stands on the terrain at the anchor without a footprint, and at 0 outside the terrain', () => {
    assert.equal(placeHouse(manifest(0), origin, () => undefined, { outline, doors: [] }).y, 0);
    assert.equal(placeHouse(manifest(0), origin, () => undefined).y, 0);
  });

  it('boxes in the inside of the house, turned with it, where no snow falls', () => {
    for (const rot of [0, 30, 200]) {
      const p = placeHouse(manifest(rot, 432.5), origin, () => undefined);
      const box = houseBox({ outline, floor: -2.5 }, p, 440);
      const inside = (x: number, y: number, z: number) => {
        const w = toWorld(p, x, y, z);
        return insideOpening(box, w.x, w.y, w.z);
      };
      assert.ok(inside(0.1, 0, 0.1) && inside(7.9, -2.4, 11.9) && inside(4, 7, 6), `inside at ${rot}`);
      assert.ok(!inside(-0.1, 0, 6) && !inside(8.1, 0, 6) && !inside(4, 0, 12.1) && !inside(4, 8, 6), `outside at ${rot}`);
    }
  });
});
