import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BoxGeometry, BufferAttribute, BufferGeometry, Group, Mesh, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxCentre, buildingBoxes, buildingHull, farBoxCentres, FAR_BOX_VERTICES, insideBuilding, insideConvex, insideModel, nearestFarBox, rayBox, rayBuilding, type TileBuilding } from './building-plans.ts';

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

  it('have an inside: not their yard, not the air beside a pitched roof, not the place under the eaves', () => {
    // four wings of 4 m around a yard of 12 × 12 m, 8 m high
    const wings = [[0, -8, 20, 4], [0, 8, 20, 4], [-8, 0, 4, 12], [8, 0, 4, 12]].map(([x, z, w, l]) => new BoxGeometry(w, 8, l).translate(x!, 4, z!));
    const block: TileBuilding = { id: 'yard', walls: [0, 48], roofs: [0, 0] };
    const inBlock = (x: number, y: number, z: number) => insideBuilding(new Vector3(x, y, z), mergeGeometries(wings)!, undefined, block);
    assert.deepEqual([inBlock(8.3, 2, 0.4), inBlock(0.3, 2, 0.4), inBlock(8.3, 9, 0.4)], [true, false, false]);
    // a house of 10 × 8 m with walls of 5 m, its ridge along x at 9 m, and eaves of 1 m
    const walls = new BoxGeometry(10, 5, 8).translate(0, 2.5, 0);
    const roofs = new BufferGeometry();
    roofs.setAttribute('position', new BufferAttribute(new Float32Array([-5, 9, 0, 5, 9, 0, 5, 4, 5, -5, 4, 5, 5, 4, -5, -5, 4, -5]), 3));
    roofs.setIndex([0, 3, 2, 0, 2, 1, 0, 1, 4, 0, 4, 5]);
    const house: TileBuilding = { id: 'house', walls: [0, 12], roofs: [0, 4] };
    const inHouse = (y: number, z: number) => insideBuilding(new Vector3(0.3, y, z), walls, roofs, house);
    assert.deepEqual([inHouse(2, 0.4), inHouse(8, 3.2), inHouse(2, 4.5)], [true, false, false]);
  });

  it('a model has an inside too: not its yard under eaves or a walkway, not its gate, also when it is mirrored', () => {
    // four wings around a yard of 12 × 12 m, the southern one with a gate of 4 m under its upper floor
    const boxes = [[0, 4, -8, 20, 8, 4], [-6, 4, 8, 8, 8, 4], [6, 4, 8, 8, 8, 4], [0, 6, 8, 4, 4, 4], [-8, 4, 0, 4, 8, 12], [8, 4, 0, 4, 8, 12]];
    const root = new Group();
    for (const [x, y, z, w, h, l] of boxes) root.add(new Mesh(new BoxGeometry(w, h, l).translate(x!, y!, z!)));
    // a walkway along the northern side of the yard, and eaves of a single sheet, seen from above, on the eastern one
    root.add(new Mesh(new BoxGeometry(12, 0.3, 2).translate(0, 4, -5)));
    const eaves = new BufferGeometry();
    eaves.setAttribute('position', new BufferAttribute(new Float32Array([4, 7, -6, 4, 7, 6, 6, 8, 6, 6, 8, -6]), 3));
    eaves.setIndex([0, 1, 2, 0, 2, 3]);
    root.add(new Mesh(eaves));
    const inside = (x: number, y: number, z: number) => insideModel(new Vector3(x, y, z), root);
    const places = () => [inside(8.3, 2, 0.4), inside(0.3, 6, 8.2), inside(0.3, 2, 0.4), inside(0.3, 2, -5.2), inside(5.2, 2, 0.4), inside(0.3, 2, 8.2)];
    const expected = [true, true, false, false, false, false];
    assert.deepEqual(places(), expected, 'a wing, over the gate; the yard, under the walkway, under the eaves, in the gate');
    eaves.setIndex([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]);
    assert.deepEqual(places(), expected, 'eaves of a sheet with two sides');
    root.scale.z = -1;
    assert.deepEqual([inside(8.3, 2, -0.4), inside(0.3, 6, -8.2), inside(0.3, 2, 5.2), inside(5.2, 2, -0.4)], [true, true, false, false], 'mirrored');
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
