import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Vec3 } from '../house/geometry.ts';
import { writeGlb } from '../house/gltf.ts';
import { Mesh } from '../house/mesh.ts';
import { addPolygon } from './buildings.ts';
import { chooseMaterial, FACADE_UNIT, facadeTone, packStyle, storeyCode, storeyHeight, unpackStyle } from './facade-style.ts';
import { addFacades, findFacades, flatRoofShare } from './facades.ts';

/**
 * A fictional gable house in the world frame (x east, z south): 10 m along x,
 * 8 m deep, eaves at 6 m, ridge at 9 m along x, standing on ground that falls
 * by 1 m to the east; every wall split into triangles as swissBUILDINGS3D
 * delivers them, the gables as a rectangle and a triangle.
 */
function gableHouse(): { walls: Mesh; roofs: Mesh } {
  const walls = new Mesh();
  const g = (x: number) => 500 - x / 10;
  const tri = (a: Vec3, b: Vec3, c: Vec3) => addPolygon(walls, [[a, b, c]]);
  const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => {
    tri(a, b, c);
    tri(a, c, d);
  };
  // south (z = 0, facing +z) and north (z = −8): rectangles up to the eaves
  quad([0, g(0), 0], [10, g(10), 0], [10, 506, 0], [0, 506, 0]);
  quad([10, g(10), -8], [0, g(0), -8], [0, 506, -8], [10, 506, -8]);
  // west and east gables: rectangle plus triangle to the ridge at z = −4
  quad([0, g(0), -8], [0, g(0), 0], [0, 506, 0], [0, 506, -8]);
  tri([0, 506, -8], [0, 506, 0], [0, 509, -4]);
  quad([10, g(10), 0], [10, g(10), -8], [10, 506, -8], [10, 506, 0]);
  tri([10, 506, 0], [10, 506, -8], [10, 509, -4]);
  const roofs = new Mesh();
  addPolygon(roofs, [[[0, 506, 0], [10, 506, 0], [10, 509, -4], [0, 509, -4]]]);
  addPolygon(roofs, [[[10, 506, -8], [0, 506, -8], [0, 509, -4], [10, 509, -4]]]);
  return { walls, roofs };
}

describe('facades', () => {
  it('groups wall triangles into facades and fits eaves, ridges and the ground line', () => {
    const { walls } = gableHouse();
    const r = findFacades(walls);
    assert.equal(r.base, 499);
    assert.equal(r.facades.length, 4);
    const byLength = [...r.facades].sort((a, b) => b.length - a.length);
    for (const long of byLength.slice(0, 2)) {
      assert.ok(Math.abs(long.length - 10) < 1e-6);
      assert.ok(Math.abs(long.eave - 7) < 0.01 && Math.abs(long.ridge - 7) < 0.01, 'eave side: flat top 7 m above the base');
      assert.ok(long.fits);
      // the ground falls by 1 m along the wall
      assert.ok(Math.abs(Math.abs(long.bottom[1] - long.bottom[0]) - 1) < 0.01, `bottom ${long.bottom}`);
    }
    for (const gable of byLength.slice(2)) {
      assert.ok(Math.abs(gable.length - 8) < 1e-6);
      assert.ok(Math.abs(gable.ridge - gable.eave - 3) < 0.05, 'gable: 3 m from the eaves to the ridge');
      assert.ok(Math.abs(gable.ridgeU - 4) < 0.2, `ridge in the middle, at ${gable.ridgeU}`);
    }
    assert.ok(Math.abs(r.eave - 7) < 0.1, `building eave ${r.eave}`);
  });

  it('writes the facade attributes per vertex in wall-local coordinates', () => {
    const { walls, roofs } = gableHouse();
    const out = addFacades('fictional-1', walls, roofs, [230, 225, 214]);
    const a = walls.attributes._FACADE!;
    const s = walls.attributes._FACADE_SHAPE!;
    const n = walls.positions.length / 3;
    assert.equal(a.values.length, n * 4);
    assert.equal(s.values.length, n * 4);
    for (let v = 0; v < n; v++) {
      const u = a.values[v * 4]! * FACADE_UNIT;
      const len = a.values[v * 4 + 3]! * FACADE_UNIT;
      assert.ok(u >= -0.02 && u <= len + 0.02, `u ${u} within the wall of ${len} m`);
      assert.ok(Math.abs(a.values[v * 4 + 1]! * FACADE_UNIT - (walls.positions[v * 3 + 1]! - 499)) < 0.011, 'v is the height above the base');
      assert.equal(s.values[v * 4 + 3], out.style);
    }
    assert.equal(out.facades, 4);
    const raised = gableHouse().walls;
    addFacades('fictional-1', raised, roofs, [230, 225, 214], undefined, 'block', 499.8);
    for (let v = 0; v < n; v++) assert.ok(Math.abs(raised.attributes._FACADE!.values[v * 4 + 1]! * FACADE_UNIT - (raised.positions[v * 3 + 1]! - 499.8)) < 0.011, 'v counts from the ground floor where it is known');
    assert.equal(out.material, 'plaster', 'a 80 m² house with a pitched roof at 500 m');
    assert.deepEqual(addFacades('fictional-1', gableHouse().walls, roofs, [230, 225, 214]), out, 'the same building always gets the same style');
    const glb = writeGlb([{ name: 'walls', mesh: walls }]);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer, glb.byteOffset).getUint32(12, true)))) as { meshes: { primitives: { attributes: Record<string, number> }[] }[]; accessors: { componentType: number; type: string }[] };
    const attrs = json.meshes[0]!.primitives[0]!.attributes;
    assert.equal(json.accessors[attrs._FACADE!]!.componentType, 5122, 'int16');
    assert.equal(json.accessors[attrs._FACADE_SHAPE!]!.type, 'VEC4');
  });

  /** A fictional church: a nave of 20 × 10 m with eaves at 8 m and gables, and at its west end a tower of 4 × 4 m, 20 m high, that starts on the nave's roof at one side. */
  function church(): { walls: Mesh; tower: [number, number][] } {
    const walls = new Mesh();
    const box = (x0: number, x1: number, z0: number, z1: number, top: number, bottom: (side: string) => number) => {
      const wall = (side: string, a: [number, number], b: [number, number]) => addPolygon(walls, [[[a[0], bottom(side), a[1]], [b[0], bottom(side), b[1]], [b[0], top, b[1]], [a[0], top, a[1]]]]);
      wall('south', [x0, z1], [x1, z1]);
      wall('east', [x1, z1], [x1, z0]);
      wall('north', [x1, z0], [x0, z0]);
      wall('west', [x0, z0], [x0, z1]);
    };
    box(0, 20, -10, 0, 508, () => 500);
    box(-4, 0, -4, 0, 520, (side) => (side === 'east' ? 512 : 500));
    return { walls, tower: [[-4, -4], [0, -4], [0, 0], [-4, 0], [-4, -4]] };
  }
  /** What the walls of a mesh are: per wall (two triangles) its length and its storey code. */
  const wallsOf = (m: Mesh) => {
    const [a, s] = [m.attributes._FACADE!.values, m.attributes._FACADE_SHAPE!.values];
    return Array.from({ length: m.positions.length / 18 }, (_, i) => ({ length: a[i * 24 + 3]! * FACADE_UNIT, kind: unpackStyle(s[i * 24 + 3]!).storey }));
  };

  it('marks the walls of a church, and gives its tower a clock on the sides that are free', () => {
    const { walls, tower } = church();
    const out = addFacades('fictional-church', walls, undefined, [230, 225, 214], undefined, undefined, undefined, { towers: [tower], clock: true });
    assert.ok(['plaster', 'stone'].includes(out.material));
    const all = wallsOf(walls);
    assert.ok(all.every((w) => w.length < -1), 'a negative length says that it is a church');
    // the tower's south side lies in the plane of the nave's: nobody knows where the tower stands on it
    assert.deepEqual(all.map((w) => w.kind), [0, 0, 0, 0, 0, 2, 2, 2]);
    assert.equal(out.clocks, 3);
    const chapel = church();
    assert.equal(addFacades('fictional-church', chapel.walls, undefined, [230, 225, 214], undefined, undefined, undefined, { towers: [chapel.tower], clock: false }).clocks, 0);
    assert.deepEqual(wallsOf(chapel.walls).map((w) => w.kind), [0, 0, 0, 0, 0, 1, 1, 1]);
  });

  it('puts no clock where a roof hides a part of it', () => {
    const { walls, tower } = church();
    // the nave's roof reaches to 1.5 m below the top of the tower's east side
    for (let i = 1; i < walls.positions.length; i += 3) if (walls.positions[i] === 512) walls.positions[i] = 518.5;
    assert.equal(addFacades('fictional-church', walls, undefined, [230, 225, 214], undefined, undefined, undefined, { towers: [tower], clock: true }).clocks, 2);
  });

  it('chooses materials from simple cues', () => {
    const house = { area: 90, eave: 6, flatRoof: 0, altitude: 400 };
    assert.equal(chooseMaterial({ ...house, area: 12 }, 0.5), 'shed');
    assert.equal(chooseMaterial({ ...house, area: 2500, eave: 8, flatRoof: 1 }, 0.5), 'industrial');
    assert.equal(chooseMaterial({ ...house, area: 900, eave: 25 }, 0.5), 'modern');
    assert.equal(chooseMaterial({ ...house, flatRoof: 1 }, 0.5), 'modern');
    assert.equal(chooseMaterial(house, 0.5), 'plaster');
    assert.equal(chooseMaterial({ ...house, altitude: 1600 }, 0.1), 'stone');
    assert.equal(chooseMaterial({ ...house, altitude: 1600 }, 0.6), 'wood');
    assert.equal(chooseMaterial({ ...house, roof: [110, 110, 108] }, 0.25), 'stone', 'grey stone roofs make stone walls likelier');
    assert.equal(flatRoofShare(gableHouse().roofs), 0);
  });

  it('packs styles and storeys into an int16 and finds the storey height', () => {
    const code = packStyle(5, 15, 255);
    assert.ok(code <= 32767);
    assert.deepEqual(unpackStyle(code), { material: 5, storey: 15, seed: 255 });
    // three storeys of 2.9 m under eaves at 9.3 m (floor 0.3, ground floor 0.3 taller)
    assert.ok(Math.abs(storeyHeight(storeyCode(9.3)) - 2.9) < 0.04);
    assert.ok(Math.abs(storeyHeight(storeyCode(6.2)) - 2.8) < 0.04);
    const tone = facadeTone('plaster', 0, [230, 225, 214]);
    assert.ok(tone.every((c, i) => c < [230, 225, 214][i]!), 'windows darken the tone');
  });
});
