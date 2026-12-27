import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import { RoadNetwork } from './roadnet.ts';
import { LightMap, lampLightUniforms } from './lamp-light.ts';
import { isRow, partsOf, type PlotType } from './object-catalog.ts';
import type { ObjectItem, PlacedObject } from './object-doc.ts';
import { ObjectScene } from './object-scene.ts';
import { ARTWORKS, bicycleRack, rackWidth } from './object-street.ts';
import { STREET } from './object-street-types.ts';
import type { StreetSource } from './street-life.ts';
import { StreetLights } from './street-lights.ts';

const ORIGIN = { e0: 1000, n0: 1000 };
const types = STREET.types as readonly PlotType[];
const put = (type: string, e: number, more: Partial<PlacedObject> = {}): PlacedObject => ({ id: `o-${type}-${e}`, kind: 'object', type, at: [1000 + e, 1000], heading: 0, size: [...types.find((t) => t.id === type)!.presets[0]], ...more });

describe('the street furniture', () => {
  it('stands in the ground, fits its size and is light to draw', () => {
    for (const type of types) {
      const size = type.presets[0];
      let triangles = 0;
      for (const { geometry, feet } of partsOf(type, size, undefined).standing!) {
        geometry.computeBoundingBox();
        const { min, max } = geometry.boundingBox!;
        triangles += (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
        assert.ok(min.y <= -0.2 && max.y > 0.4 && max.y < 8, `${type.id}: ${min.y} … ${max.y}`);
        assert.ok(geometry.getAttribute('position').array.every(Number.isFinite), type.id);
        // (the arm of a street lamp and the sign beside the shelter go beyond it)
        if (type.id !== 'street-lamp' && feet[0]!.x === 0) assert.ok(max.x - min.x <= size[0] + 0.1 && max.z - min.z <= size[1] + 0.1, `${type.id}: ${max.x - min.x} × ${max.z - min.z}`);
      }
      assert.ok(triangles < 1000, `${type.id}: ${triangles}`);
    }
  });

  it('has a rack with as many hoops as its width has room for', () => {
    const count = (hoops: number) => bicycleRack(rackWidth(hoops)).getAttribute('position').count;
    assert.equal(count(4), 2 * count(2));
    assert.equal(count(10), 5 * count(2));
  });

  it('has posters whose bands lie one on the other', () => {
    for (const { colours, borders } of ARTWORKS)
      for (let u = 0; u <= 1; u += 1 / 48) {
        const list = borders(u);
        assert.equal(list.length, colours.length - 1);
        assert.ok(list.every((v) => v >= 0 && v <= 1), `${u}: ${list}`);
      }
  });

  it('has lamps whose only bright colour is their glass, which alone shines at night', () => {
    for (const type of types.filter((t) => t.light))
      for (const option of type.options) {
        assert.ok(option.sort === 'colour');
        assert.ok(isRow(type) && type.row.every.range[0] >= 5, type.id);
        for (const c of option.colours) assert.ok(c.rgb[0] < 0.5, `${type.id} ${c.id}`);
      }
  });
});

describe('placed lamps', () => {
  const scene = (items: readonly ObjectItem[]) => {
    const s = new ObjectScene(() => {});
    s.set(items, ORIGIN);
    return s;
  };

  it('are listed with the place of their light while the objects are shown', () => {
    // a street lamp that looks east has its arm to the south
    const items = [put('street-lamp', 10, { heading: 90 }), put('park-lamp', 50), put('bench', 0)];
    const s = scene(items);
    const [street, park] = s.lamps;
    assert.equal(s.lamps.length, 2);
    assert.deepEqual([street!.x, street!.z, street!.dx, street!.dz].map((v) => Math.round(v * 100) / 100 + 0), [10, 2.15, 0, 1]);
    assert.deepEqual([park!.x, park!.z, park!.round], [50, 0, 13]);
    // the same list when something else changes
    const before = s.lamps;
    s.set([...items.slice(0, 2), put('bench', 5)], ORIGIN);
    assert.equal(s.lamps, before);
    s.shown = false;
    assert.equal(s.lamps.length, 0);
    s.shown = true;
    assert.equal(s.lamps.length, 2);
    // and one for each lamp of a row
    assert.equal(scene([{ id: 'l-1', kind: 'line', type: 'street-lamp', points: [[1000, 1000], [1100, 1000]], every: 25 } as ObjectItem]).lamps.length, 5);
  });

  it('shine where they stand, also when no lamp of the streets does, and go out when they are taken away', () => {
    let ground: number | undefined;
    let version = 0;
    const source = { roads: new RoadNetwork([]), ground: () => undefined, terrain: () => ground, version: () => version } as unknown as StreetSource;
    const lights = new StreetLights(lampLightUniforms());
    let now = 0;
    const frames = () => {
      for (let i = 0; i < 200; i++) lights.update(new Vector3(0, 12, 0), 'medium', source, (now += 100));
      lights.aim(true);
      return lights.count;
    };
    lights.setShare(0);
    const { lamps } = scene([put('street-lamp', 10), put('park-lamp', 50), put('park-lamp', 5000)]);
    lights.setPlaced(lamps);
    assert.equal(frames(), 0, 'no terrain yet');
    ground = 7;
    version++;
    assert.equal(frames(), 2, 'the third is far away');
    const at = lights.mesh.geometry.getAttribute('at');
    assert.ok(Math.abs(at.getY(1) + lights.mesh.position.y - (7 + 3.75)) < 1e-4);
    lights.setPlaced([]);
    assert.equal(frames(), 0);
    lights.dispose();
  });

  it('light the ground alike on all sides under a round lantern', () => {
    const map = new LightMap(64, 1);
    map.paint(0, 0, 0, [{ x: 0.5, y: 4, z: 0.5, dx: 1, dz: 0, round: 13 }]);
    const light = (x: number, z: number) => (map.texture.image.data as unknown as Uint16Array)[((z + 32) * 64 + x + 32) * 4]!;
    assert.ok(light(0, 0) > light(6, 0) && light(6, 0) > 0);
    for (const [x, z] of [[-6, 0], [0, 6], [0, -6]] as const) assert.equal(light(x, z), light(6, 0));
    assert.equal(light(14, 0), 0);
    map.dispose();
  });
});
