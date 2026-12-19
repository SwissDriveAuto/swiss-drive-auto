import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Vector3 } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { RoadNetwork } from './roadnet.ts';
import { CAR_OFFSET, furnish, LAMP_OFFSET, lampGeometry, parkedCarGeometry, StreetLife, type StreetGround } from './street-life.ts';

const street = (over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: '4m Strasse', surface: 'paved', width: 5, carried: false, points: [-200, 10, 0, 200, 10, 0], ...over });
/** A town: everything beside the street is paved and free. */
const town = (_x: number, z: number): StreetGround => ({ paved: 1, clear: Math.abs(z) - 2.5 });

test('cars stand beside the street on one side, lamps on the other, always the same ones', () => {
  const roads = new RoadNetwork([street()]);
  const f = furnish(roads, 0, 0, 150, town, () => 10);
  assert.ok(f.cars.length > 5 && f.cars.length < 50, `${f.cars.length} cars`);
  assert.ok(f.lamps.length >= 8, `${f.lamps.length} lamps`);
  const side = Math.sign(f.cars[0]!.z);
  for (const c of f.cars) {
    assert.ok(Math.abs(c.z - side * (2.5 + CAR_OFFSET)) < 1e-9);
    assert.ok(Math.abs(Math.hypot(c.dx, c.dy, c.dz) - 1) < 1e-9 && Math.abs(c.dz) < 1e-9);
  }
  for (const l of f.lamps) {
    assert.ok(Math.abs(l.z + side * (2.5 + LAMP_OFFSET)) < 1e-9);
    assert.ok(l.dz * l.z < 0, 'the arm reaches over the street');
  }
  // no two in one place
  const xs = f.cars.map((c) => c.x).sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i]! - xs[i - 1]! > 4.5);
  // seen from further along, the cars in both views are the same
  const key = (c: { x: number; z: number; paint: number }): string => `${c.x.toFixed(3)} ${c.z.toFixed(3)} ${c.paint}`;
  const other = new Set(furnish(roads, 60, 0, 150, town, () => 10).cars.map(key));
  for (const c of f.cars) if (Math.hypot(c.x - 60, c.z) < 140) assert.ok(other.has(key(c)), key(c));
});

test('nothing stands on country roads, bridges and tracks, nor where a wall is too near', () => {
  const none = (line: RoadCentreline, ground: (x: number, z: number) => StreetGround | undefined = town): void => {
    const f = furnish(new RoadNetwork([line]), 0, 0, 150, ground, () => 10);
    assert.equal(f.cars.length + f.lamps.length, 0);
  };
  none(street(), () => ({ paved: 0, clear: 5 }));
  none(street(), () => ({ paved: 1, clear: 0.2 }));
  none(street(), () => undefined);
  none(street({ carried: true }));
  none(street({ surface: 'track' }));
  none(street({ width: 11 }));
  // a main road has lamps, no parked cars
  const main = furnish(new RoadNetwork([street({ width: 9 })]), 0, 0, 150, (_x, z) => ({ paved: 1, clear: Math.abs(z) - 4.5 }), () => 10);
  assert.equal(main.cars.length, 0);
  assert.ok(main.lamps.length > 0);
});

test('the car stands on its wheels, the lamp on the ground', () => {
  const { paint, trim } = parkedCarGeometry();
  const car = new Box3().setFromBufferAttribute(paint.getAttribute('position') as never).union(new Box3().setFromBufferAttribute(trim.getAttribute('position') as never));
  assert.ok(Math.abs(car.min.y) < 0.01 && car.max.y > 1.4 && car.max.y < 1.6);
  const size = car.getSize(new Vector3());
  assert.ok(size.x > 1.7 && size.x < 2.1 && size.z > 4 && size.z < 4.3);
  assert.ok((paint.getAttribute('position').count + trim.getAttribute('position').count) / 3 < 1600);
  const lamp = new Box3().setFromBufferAttribute(lampGeometry().getAttribute('position') as never);
  assert.ok(Math.abs(lamp.min.y) < 1e-6);
  assert.ok(lamp.max.x > 2);
});

test('the layer collides as drawn, and is empty on low quality', () => {
  const life = new StreetLife();
  const src = { roads: new RoadNetwork([street()]), ground: town, terrain: () => 10, version: () => 1 };
  life.update(new Vector3(0, 12, 0), 'high', src, 0);
  const { cars, lamps } = life.count;
  assert.ok(cars > 0 && lamps > 0);
  let hits = 0;
  life.trunksNear(0, 0, 1000, (_x, _z, y0, y1) => {
    hits++;
    assert.ok(y0 <= 10 && y1 > 11);
  });
  assert.equal(hits, 2 * cars + lamps);
  life.update(new Vector3(0, 12, 0), 'low', src, 1000);
  assert.deepEqual(life.count, { cars: 0, lamps: 0 });
  life.dispose();
});
