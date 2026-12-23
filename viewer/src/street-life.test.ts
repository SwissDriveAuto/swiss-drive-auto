import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Vector3 } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { RoadNetwork } from './roadnet.ts';
import { CAR_OFFSET, furnish, ZEBRA, LAMP_OFFSET, lampGeometry, parkedCarGeometry, StreetLife, type StreetGround } from './street-life.ts';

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

test('a street with a measured width keeps the parked cars of its class, beside the edge that is drawn', () => {
  const cars = (width: number, classWidth?: number) => furnish(new RoadNetwork([street({ width, ...(classWidth ? { classWidth } : {}) })]), 0, 0, 150, town, () => 10).cars;
  assert.equal(cars(8).length, 0);
  const wide = cars(8, 7);
  assert.ok(wide.length > 0);
  for (const c of wide) assert.ok(Math.abs(Math.abs(c.z) - 4 - CAR_OFFSET) < 1e-9);
});

test('kerbs run along paved sides; crossings lie across the street before a junction, not in it', () => {
  // streets meeting at the origin; which junction arms get a crossing is seeded by place, so several junctions are tried
  let crossings = 0;
  for (let k = 0; k < 8; k++) {
    const x0 = k * 1000;
    const arm = (dx: number, dz: number): RoadCentreline => street({ width: 6, points: [x0, 10, 0, x0 + 120 * dx, 10, 120 * dz] });
    const roads = new RoadNetwork([arm(1, 0), arm(-1, 0), arm(0, 1), arm(0, -1)], 32, [{ points: [x0, 10, 0, x0 - 6, 10, -6, x0 - 6, 10, 6, x0 + 6, 10, 6, x0 + 6, 10, -6] }]);
    const ground = (x: number, z: number): StreetGround => ({ paved: 1, clear: Math.min(Math.abs(x - x0), Math.abs(z)) - 3 });
    const f = furnish(roads, x0, 0, 150, ground, () => 10);
    assert.ok(f.kerbs.length > 0);
    for (const s of f.kerbs) assert.ok(Math.min(Math.abs(s.x - x0), Math.abs(s.z)) > 2.9, 'a kerb on the carriageway');
    for (const b of f.bars) {
      const [off, along] = Math.abs(b.x - x0) < Math.abs(b.z) ? [b.x - x0, b.z] : [b.z, b.x - x0];
      assert.ok(Math.abs(off) < 3 && Math.abs(along) > 3 && Math.abs(along) < 20, `${off} ${along}`);
      assert.ok(Math.abs(2 * Math.hypot(b.dx, b.dz) - ZEBRA.length) < 0.05);
    }
    crossings += f.bars.length;
  }
  assert.ok(crossings > 8, `${crossings} bars`);
  const wild = furnish(new RoadNetwork([street()]), 0, 0, 150, () => ({ paved: 0, clear: 5 }), () => 10);
  assert.equal(wild.kerbs.length + wild.bars.length, 0);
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

test('the layer collides as drawn, and keeps its obstacles on low quality', () => {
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
  const high = life.count;
  // a race meets the same cars and lamps nearby on low; the kerbs and crossings, which do not collide, go
  life.update(new Vector3(0, 12, 0), 'low', src, 1000);
  const low = life.count;
  assert.ok(low.cars > 0 && low.cars <= high.cars && low.lamps > 0 && low.lamps <= high.lamps, JSON.stringify(low));
  assert.equal(low.kerbs + low.bars, 0);
  const near = (x: number, z: number): boolean => Math.hypot(x, z) < 60;
  const seen = (): string[] => {
    const out: string[] = [];
    life.trunksNear(0, 0, 60, (x, z) => near(x, z) && out.push(`${x.toFixed(2)},${z.toFixed(2)}`));
    return out.sort();
  };
  const onLow = seen();
  assert.ok(onLow.length > 0);
  life.update(new Vector3(0, 12, 0), 'high', src, 2000);
  assert.deepEqual(seen(), onLow);
  life.dispose();
});

test('land cover that loads right after a refresh is waited for, but placed at once when forced', () => {
  const life = new StreetLife();
  let version = 1;
  const src = { roads: new RoadNetwork([street()]), ground: (x: number, z: number) => (version > 1 ? town(x, z) : undefined), terrain: () => 10, version: () => version };
  const eye = new Vector3(0, 12, 0);
  life.update(eye, 'high', src, 0);
  assert.equal(life.count.cars, 0);
  version = 2;
  life.update(eye, 'high', src, 100);
  assert.equal(life.count.cars, 0);
  life.update(eye, 'high', src, 100, true);
  assert.ok(life.count.cars > 0);
  life.dispose();
});

test('the rules hide and free the cars and lamps at once, with the camera still, and bring the same ones back', () => {
  const life = new StreetLife();
  const src = { roads: new RoadNetwork([street()]), ground: town, terrain: () => 10, version: () => 1 };
  const seen = (): string[] => {
    const out: string[] = [];
    life.trunksNear(0, 0, 1000, (x, z) => out.push(`${x},${z}`));
    return out;
  };
  const stands = { share: 1, solid: true };
  const gone = { share: 0, solid: false };
  life.update(new Vector3(0, 12, 0), 'high', src, 0);
  const all = life.count;
  const before = seen();
  life.setRules({ parkedCars: gone, streetLamps: gone, streetFurniture: stands });
  assert.deepEqual([life.count.cars, life.count.lamps, seen().length], [0, 0, 0]);
  assert.equal(life.count.kerbs, all.kerbs, 'what does not collide stays');
  for (const m of life.root.children) if (['car-paint', 'car-trim', 'lamps'].includes(m.name)) assert.equal(m.visible, false, m.name);
  life.setRules({ parkedCars: stands, streetLamps: stands, streetFurniture: stands });
  assert.deepEqual(life.count, all);
  assert.deepEqual(seen(), before);
  // few: some of the same cars
  life.setRules({ parkedCars: { share: 0.3, solid: true }, streetLamps: stands, streetFurniture: stands });
  assert.ok(life.count.cars > 0 && life.count.cars < all.cars, `${life.count.cars} of ${all.cars}`);
  assert.ok(seen().every((t) => before.includes(t)));
  // drawn, but not in the way
  life.setRules({ parkedCars: gone, streetLamps: { share: 1, solid: false }, streetFurniture: stands });
  assert.equal(life.count.lamps, all.lamps);
  assert.equal(seen().length, 0);
  life.dispose();
});
