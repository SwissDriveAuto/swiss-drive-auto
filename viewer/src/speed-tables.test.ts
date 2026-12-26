import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeshBasicMaterial, type Mesh } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { Bike } from './bike.ts';
import { RoadNetwork } from './roadnet.ts';
import { liftOf, SpeedTableLayer, SpeedTables, tableOf } from './speed-tables.ts';
import { furnish } from './street-life.ts';
import { StreetObjects } from './street-objects.ts';
import { Vehicle, type DriveVehicle, type VehicleEnv } from './vehicle.ts';

const EAST = Math.PI / 2;
const street = (over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: '6m Strasse', surface: 'paved', width: 6, carried: false, points: [-200, 10, 0, 200, 10, 0], profile: [0, 10, 0, 400, 10, 0], ...over });
const table = (over: Partial<MapObject> = {}): MapObject => ({ kind: 'speed-table', osm: 'n1', x: 0, z: 0, heading: EAST, length: 8, width: 6, height: 0.08, ...over });
const hump = table({ kind: 'speed-hump', length: 4 });
const bump = table({ kind: 'speed-bump', length: 1.5, height: 0.04 });
const cushion = table({ kind: 'speed-cushion', length: 4.5, width: 1.8, height: 0.07 });

function world(objects: MapObject[], lines = [street()]): { roads: RoadNetwork; tables: SpeedTables } {
  const roads = new RoadNetwork(lines);
  const tables = new SpeedTables(roads);
  tables.addTile('0', objects);
  tables.on = true;
  return { roads, tables };
}

test('a table has a flat top, ramps without an edge, and no height at the kerb', () => {
  const t = tableOf(table())!;
  assert.equal(liftOf(t, 0, 0), 0.08);
  assert.equal(liftOf(t, 2.4, 2.6), 0.08, 'flat from ramp to ramp');
  assert.ok(Math.abs(liftOf(t, 3.25, 0) - 0.04) < 1e-9, 'half way up the ramp');
  for (const [x, z] of [[4, 0], [-4.1, 0], [0, 3], [0, -3.2]] as const) assert.equal(liftOf(t, x, z), 0);
  for (const o of [table(), hump, bump, cushion]) {
    const q = tableOf(o)!;
    // no step anywhere, and no edge at the foot
    for (let x = -4.5; x < 4.5; x += 0.01) assert.ok(Math.abs(liftOf(q, x + 0.01, 0) - liftOf(q, x, 0)) < 0.0013, `${o.kind} at ${x}`);
    assert.ok(liftOf(q, o.length! / 2 - 0.02, 0) < 0.0002);
  }
  assert.equal(tableOf({ kind: 'bench', x: 0, z: 0, heading: 1 }), undefined);
  assert.equal(tableOf(table({ height: undefined as unknown as number })), undefined);
});

test('it lifts who is on its road, not who is on the bridge over it, and nobody when it is off', () => {
  const { roads, tables } = world([table()], [street(), street({ carried: true, points: [-200, 16, 0, 200, 16, 0], profile: [0, 16, 0, 400, 16, 0] })]);
  assert.ok(Math.abs(roads.groundAt(0, 0, 10, 10)! - 10.08) < 1e-9);
  assert.equal(roads.groundAt(0, 0, 16, 10), 16);
  assert.equal(roads.groundAt(20, 0, 10, 10), 10);
  tables.on = false;
  assert.equal(roads.groundAt(0, 0, 10, 10), 10, 'the flat road at once');
  tables.on = true;
  tables.removeTile('0');
  assert.equal(roads.groundAt(0, 0, 10, 10), 10);
});

test('the pieces of a raised junction do not add up', () => {
  const { roads } = world([table({ x: 2, length: 10 }), table({ x: -2, length: 10 })]);
  assert.ok(Math.abs(roads.groundAt(0, 0, 10, 10)! - 10.08) < 1e-9);
});

/** Drives over the table in the middle at a steady speed: the highest place of the body, the largest vertical acceleration of the ground under it, and whether it ever flew. */
function drive(make: (env: VehicleEnv) => DriveVehicle, objects: MapObject[], kmh: number, z = 1.5): { top: number; flew: boolean; end: number } {
  const { roads } = world(objects);
  const v = make({ groundAt: (x, pz, nearY, level, airborne) => roads.groundAt(x, pz, nearY, 10, undefined, level, airborne), surfaceAt: () => 'paved' });
  v.place(-30, z, -EAST, 10);
  v.vx = kmh / 3.6;
  let [top, flew] = [0, false];
  for (let i = 0; i < 2000 && v.position.x < 30; i++) {
    v.vx = kmh / 3.6;
    v.update(1 / 120, { throttle: 0.2, steer: 0, handbrake: false });
    top = Math.max(top, v.position.y - 10);
    flew ||= !v.grounded;
  }
  assert.ok(v.position.x >= 30, 'it got over');
  return { top, flew, end: v.position.y - 10 };
}

test('the car and the motorbike go up and down on each kind and stay on the ground, also at 50 km/h', () => {
  for (const make of [(env: VehicleEnv) => new Vehicle(env), (env: VehicleEnv) => new Bike(env)])
    for (const o of [table(), hump, bump, cushion])
      for (const kmh of [30, 50]) {
        const r = drive(make, [o], kmh, o === cushion ? 0.6 : 1.5);
        assert.ok(!r.flew, `${o.kind} at ${kmh}`);
        assert.ok(r.top > (o.kind === 'speed-table' ? 0.079 : 0.01) && r.top <= o.height! + 1e-9, `${o.kind} at ${kmh}: ${r.top}`);
        assert.ok(Math.abs(r.end) < 1e-9);
      }
});

test('a zebra crossing lies on top of its table, and flat on the road without it; nobody parks there', () => {
  const zebra: MapObject = { kind: 'crossing', osm: 'n1', x: 0, z: 0, heading: EAST };
  const { roads, tables } = world([table()]);
  const mapped = new StreetObjects();
  mapped.addTile('0', { minX: -500, maxX: 500, minZ: -500, maxZ: 500 }, [zebra, table()]);
  const near = () => furnish(roads, 0, 0, 100, (_x, z) => ({ paved: 1, clear: Math.abs(z) - 3 }), () => 10, mapped);
  // the bars in the middle of the road (at the kerb the table goes down)
  const heights = () => [...new Set(near().bars.filter((b) => Math.abs(b.z) < 2).map((b) => b.y.toFixed(3)))];
  assert.deepEqual(heights(), ['10.115']);
  assert.ok(near().cars.every((c) => Math.abs(c.x) > 4));
  tables.on = false;
  assert.deepEqual(heights(), ['10.035']);
});

test('it is drawn on the road with marks on both ramps, and goes when it is off', () => {
  const { roads, tables } = world([table(), hump, { ...bump, x: 50 }, { ...cushion, x: 1000 }]);
  const layer = new SpeedTableLayer(tables, roads, new MeshBasicMaterial());
  layer.update([{ x: 0, z: 0 }], 100, 1);
  assert.equal(layer.count, 3, 'the far one is not');
  const [asphalt, marks] = layer.root.children as [Mesh, Mesh];
  for (const m of [asphalt, marks]) {
    const [p, n, index] = [m.geometry.getAttribute('position'), m.geometry.getAttribute('normal'), m.geometry.index!];
    assert.ok(index.count > 0);
    for (let i = 0; i < p.count; i++) {
      const above = p.getY(i) - roads.groundAt(p.getX(i), p.getZ(i), 10, 10)!;
      assert.ok(above > 0.03 && above < 0.06, `${above}`);
    }
    for (const i of index.array) assert.ok(n.getY(i) > 0.8, 'it faces up');
  }
  tables.on = false;
  layer.update([{ x: 0, z: 0 }], 100, 2);
  assert.equal(layer.count, 0);
});

test('those around a second camera are drawn too', () => {
  const { roads, tables } = world([table(), hump, { ...cushion, x: 1000 }], [street({ points: [-100, 10, 0, 1100, 10, 0] })]);
  const layer = new SpeedTableLayer(tables, roads, new MeshBasicMaterial());
  for (const [eyes, count] of [[[0], 2], [[0, 1000], 3], [[0, 0], 2], [[1000], 1]] as const) {
    layer.update(eyes.map((x) => ({ x, z: 0 })), 100, 1);
    assert.equal(layer.count, count, eyes.join());
  }
});
