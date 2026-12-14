import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoxGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxCentre, buildingBoxes, buildingHull, farBoxCentres, FAR_BOX_VERTICES, insideConvex, nearestFarBox, rayBox, rayBuilding, type TileBuilding } from './building-plans.ts';

/** An invented tile: two box buildings, 10 × 6 × 8 m at (0, 0) and 4 × 4 × 4 m at (20, 0), merged into one walls mesh (12 triangles each). */
function tile() {
  const a = new BoxGeometry(10, 8, 6).translate(0, 4, 0);
  const b = new BoxGeometry(4, 4, 4).translate(20, 2, 0);
  const walls = mergeGeometries([a, b])!;
  const buildings: TileBuilding[] = [
    { id: 'a', walls: [0, 12], roofs: [0, 0] },
    { id: 'b', walls: [12, 12], roofs: [0, 0] },
  ];
  return { walls, buildings };
}

describe('single buildings in a merged tile', () => {
  it('are measured and outlined from their triangle ranges', () => {
    const { walls, buildings } = tile();
    const boxes = buildingBoxes(walls, undefined, buildings);
    assert.deepEqual([...boxes.slice(0, 6)], [-5, 0, -3, 5, 8, 3]);
    assert.deepEqual(boxCentre(boxes, 1), { x: 20, z: 0 });
    const hull = buildingHull(walls, undefined, buildings[1]!);
    assert.equal(hull.length, 4);
    assert.ok(insideConvex(hull, 20.5, 1.5));
    assert.ok(!insideConvex(hull, 22.5, 0));
  });

  it('are picked by a ray: the box first, then the triangles', () => {
    const { walls, buildings } = tile();
    const boxes = buildingBoxes(walls, undefined, buildings);
    const o = new Vector3(-30, 2, 0);
    const east = new Vector3(1, 0, 0);
    assert.equal(rayBox(o, east, boxes, 0, 100), 25);
    assert.equal(rayBox(o, east, boxes, 1, 100), 48);
    assert.equal(rayBox(o, east, boxes, 1, 40), Infinity, 'beyond the reach');
    assert.equal(rayBuilding(o, east, walls, undefined, buildings[0]!, 100), 25);
    assert.equal(rayBuilding(new Vector3(-30, 7, 0), east, walls, undefined, buildings[1]!, 100), Infinity, 'over the low one');
  });

  it('find a far box by the centre of its top', () => {
    // two invented boxes: the top's four vertices (16–19) around (5, 5) and (100, -40)
    const pos = new Float32Array(2 * FAR_BOX_VERTICES * 3);
    const top = (k: number, x: number, z: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([dx, dz], v) => pos.set([x + dx!, 10, z + dz!], (k * FAR_BOX_VERTICES + 16 + v) * 3));
    top(0, 5, 5);
    top(1, 100, -40);
    const c = farBoxCentres(pos);
    assert.deepEqual([...c], [5, 5, 100, -40]);
    assert.equal(nearestFarBox(c, 99, -41, 3), 1);
    assert.equal(nearestFarBox(c, 50, 0, 3), -1);
  });
});
