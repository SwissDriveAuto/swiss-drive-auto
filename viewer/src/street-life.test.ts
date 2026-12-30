import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Vector3 } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { RoadNetwork } from './roadnet.ts';
import { StreetObjects } from './street-objects.ts';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { lampGeometry } from './street-furniture.ts';
import { CAR_OFFSET, farCarGeometry, furnish, keeps, ZEBRA, LAMP_OFFSET, parkedCarGeometry, StreetLife, type StreetGround } from './street-life.ts';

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

test('every kind of car stands on its wheels and fits the same place; the lamp stands on the ground', () => {
  const heights = (['hatchback', 'estate', 'tall'] as const).map((kind) => {
    const { paint, trim } = parkedCarGeometry(kind);
    const car = new Box3().setFromBufferAttribute(paint.getAttribute('position') as never).union(new Box3().setFromBufferAttribute(trim.getAttribute('position') as never));
    assert.ok(Math.abs(car.min.y) < 0.01 && car.max.y > 1.4 && car.max.y < 1.8);
    const size = car.getSize(new Vector3());
    assert.ok(size.x > 1.7 && size.x < 2.1 && size.z > 4 && size.z < 4.3);
    assert.ok((paint.getAttribute('position').count + trim.getAttribute('position').count) / 3 < 1600);
    const far = farCarGeometry(kind).getAttribute('position');
    const small = new Box3().setFromBufferAttribute(far as never);
    assert.ok(far.count < (paint.getAttribute('position').count + trim.getAttribute('position').count) / 4 && Math.abs(small.max.y - car.max.y) < 0.05 && Math.abs(small.max.z - car.max.z) < 0.05);
    return car.max.y;
  });
  assert.ok(heights[2]! > heights[0]! + 0.1);
  const lamp = new Box3().setFromBufferAttribute(lampGeometry().getAttribute('position') as never);
  assert.ok(Math.abs(lamp.min.y) < 1e-6);
  assert.ok(lamp.max.x > 2);
});

test('the layer collides as drawn, and keeps its obstacles on low quality', () => {
  const life = new StreetLife();
  const src = { roads: new RoadNetwork([street()]), ground: town, terrain: () => 10, version: () => 1 };
  life.update([new Vector3(0, 12, 0)], 'high', src, 0);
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
  life.update([new Vector3(0, 12, 0)], 'low', src, 1000);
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
  life.update([new Vector3(0, 12, 0)], 'high', src, 2000);
  assert.deepEqual(seen(), onLow);
  life.dispose();
});

test('raised pavements are a choice: without them no kerb is drawn, and all the rest stays', () => {
  const life = new StreetLife();
  const src = { roads: new RoadNetwork([street()]), ground: town, terrain: () => 10, version: () => 1 };
  const eyes = [new Vector3(0, 12, 0)];
  /** A frame a second later, and the next ones while the search goes on. */
  let now = 0;
  const look = (): (typeof life)['count'] => {
    now += 1000;
    for (let i = 0; i < 200; i++) life.update(eyes, 'high', src, now + i);
    return life.count;
  };
  const all = look();
  assert.ok(all.kerbs > 0 && life.pavements);
  life.pavements = false;
  assert.deepEqual(look(), { ...all, kerbs: 0 });
  assert.equal(life.root.getObjectByName('kerbs'), undefined);
  life.pavements = true;
  assert.deepEqual(look(), all);
  life.dispose();
});

test('land cover that loads right after a refresh is waited for, but placed at once when forced', () => {
  const life = new StreetLife();
  let version = 1;
  const src = { roads: new RoadNetwork([street()]), ground: (x: number, z: number) => (version > 1 ? town(x, z) : undefined), terrain: () => 10, version: () => version };
  const eye = new Vector3(0, 12, 0);
  life.update([eye], 'high', src, 0);
  assert.equal(life.count.cars, 0);
  version = 2;
  life.update([eye], 'high', src, 100);
  assert.equal(life.count.cars, 0);
  life.update([eye], 'high', src, 100, true);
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
  life.update([new Vector3(0, 12, 0)], 'high', src, 0);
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

const BOX = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };
const mapped = (...objects: MapObject[]): StreetObjects => {
  const m = new StreetObjects();
  m.addTile('a', BOX, objects);
  return m;
};
const EAST = Math.PI / 2;
/** Mapped places along the south side of the street, across it. */
const bays = (from: number, to: number, z = 5): MapObject[] => Array.from({ length: Math.floor((to - from) / 2.5) }, (_, i) => ({ kind: 'parking-space', osm: 'w1', x: from + 1.25 + i * 2.5, z, heading: Math.PI }));
const piece = (x: number, length = 40, z = 0, heading = EAST): MapObject => ({ kind: 'parking-street', osm: 'w2', x, z, heading, length });
const cars = (m: StreetObjects | undefined, lines = [street()], x = 0) => furnish(new RoadNetwork(lines), x, 0, 150, town, () => 10, m).cars;

test('cars stand in most of the mapped places, in their direction, and the same ones in every view', () => {
  const list = bays(-100, 100);
  const here = cars(mapped(...list, ...[-160, -120, -80, -40, 0, 40, 80, 120, 160].map((x) => piece(x))));
  assert.ok(here.length > list.length * 0.4 && here.length < list.length * 0.95, `${here.length} of ${list.length}`);
  for (const c of here) assert.ok(c.z === 5 && Math.abs(c.dx) < 1e-9 && Math.abs(Math.abs(c.dz) - 1) < 1e-9);
  assert.ok(here.some((c) => c.dz > 0) && here.some((c) => c.dz < 0), 'some are backed in');
  const key = (c: { x: number; z: number; dz: number; paint: number }): string => `${c.x} ${c.z} ${c.dz} ${c.paint}`;
  const other = new Set(cars(mapped(...[...list].reverse()), [street()], 60).map(key));
  for (const c of here) if (Math.hypot(c.x - 60, c.z) < 140) assert.ok(other.has(key(c)));
  // on a slope they lie on it, and stand in the same places
  const slope = furnish(new RoadNetwork([street()]), 0, 0, 150, town, (_x, z) => 10 + (z - 5) * 0.1, mapped(...list, piece(0))).cars.filter((c) => c.z === 5);
  assert.deepEqual(slope.map((c) => c.x), here.map((c) => c.x));
  assert.ok(slope.every((c) => Math.abs(c.dy / c.dz - 0.1) < 0.02));
});

test('the scene can start in any block: the same cars and lamps stand in the same places of the map', () => {
  const [dx, dz] = [-16000, 32000];
  const shift = (o: MapObject): MapObject => ({ ...o, x: o.x + dx, z: o.z + dz });
  // (centimetres that a tenth of a metre rounds up and down)
  const list = bays(-100, 100).map((o, i) => ({ ...o, x: Math.round((o.x + 0.05 + (i % 3) * 0.01) * 100) / 100 }));
  const lines = [street(), street({ points: [-150, 10, 60, 160.35, 10, 95.15] })];
  const ground = (): StreetGround => ({ paved: 1, clear: 3 });
  const src = { roads: new RoadNetwork(lines), ground, terrain: () => 10, mapped: mapped(...list), origin: { e0: 2608000, n0: 1208000 }, version: () => 1 };
  const moved = new StreetObjects();
  moved.addTile('a', { minX: BOX.minX + dx, maxX: BOX.maxX + dx, minZ: BOX.minZ + dz, maxZ: BOX.maxZ + dz }, list.map(shift));
  const there = { ...src, roads: new RoadNetwork(lines.map((l) => ({ ...l, points: l.points.map((v, i) => (i % 3 === 0 ? v + dx : i % 3 === 2 ? v + dz : v)) }))), mapped: moved, origin: { e0: 2608000 - dx, n0: 1208000 + dz } };
  const seen = (s: typeof src, x: number, z: number, share: number): [string[], string[]] => {
    const f = furnish(s.roads, x, z, 140, s.ground, s.terrain, s.mapped, undefined, s.origin);
    const key = (o: { x: number; z: number }): string => `${(o.x - x).toFixed(3)} ${(o.z - z).toFixed(3)}`;
    return [f.cars.filter((c) => keeps(c, share, s.origin)).map((c) => `${key(c)} ${c.dx.toFixed(3)} ${c.dz.toFixed(3)} ${c.paint}`).sort(), f.lamps.map(key).sort()];
  };
  for (const share of [1, 0.3]) {
    const here = seen(src, 0, 0, share);
    assert.ok(here[0].length > 10 && here[1].length > 5);
    assert.deepEqual(seen(there, dx, dz, share), here);
  }
});

test('a car, a lamp and a mapped object stand also while a tile of the terrain under them is not loaded', () => {
  const list = bays(-100, 100);
  const post: MapObject = { kind: 'street-lamp', osm: 'n1', x: 150, z: 8, heading: 0 };
  const all = (terrain: (x: number, z: number) => number | undefined, m = mapped(...list, post)) => furnish(new RoadNetwork([street()]), 0, 0, 170, town, terrain, m);
  const places = (f: ReturnType<typeof all>): string[] => [...f.cars, ...f.lamps].map((o) => `${o.x} ${o.z} ${Math.sign(o.dz)}`).sort();
  const slope = (_x: number, z: number): number => 10 + (z - 5) * 0.1;
  const loaded = all(slope);
  assert.ok(loaded.cars.length > 20 && loaded.lamps.some((l) => l.x === 150));
  // the edge of a tile lies under the cars, on either side of their middle, or beside all of them
  for (const edge of [4, 6, 1]) {
    for (const f of [all((x, z) => (z > edge ? undefined : slope(x, z))), all((x, z) => (z < edge ? undefined : slope(x, z)))]) {
      assert.deepEqual(places(f), places(loaded), `${edge}`);
      for (const c of f.cars) assert.ok(Math.abs(c.y - 10) < 0.5 && Math.abs(Math.hypot(c.dx, c.dy, c.dz) - 1) < 1e-9);
    }
  }
  assert.deepEqual(places(all(() => undefined)), places(loaded));
  assert.deepEqual(places(all(() => undefined, undefined)), places(all(slope, undefined)), 'the guessed ones too');
});

test('no car is guessed beside a street whose parking is mapped, nor near a mapped place; other streets keep theirs', () => {
  const guess = cars(undefined).length;
  assert.ok(guess > 5);
  assert.equal(cars(mapped(...[-180, -140, -100, -60, -20, 20, 60, 100, 140, 180].map((x) => piece(x)))).length, 0);
  const some = cars(mapped(piece(0)));
  assert.deepEqual(some, cars(undefined).filter((c) => Math.abs(c.x) > 23));
  assert.ok(some.length < guess);
  // one that crosses it, or runs beside it
  assert.equal(cars(mapped(piece(0, 40, 0, 0))).length, guess);
  assert.equal(cars(mapped(piece(0, 40, 20))).length, guess);
  const near = cars(mapped(...bays(-20, 20, -5)));
  assert.ok(near.filter((c) => c.z !== -5).every((c) => Math.abs(c.x) > 20));
  // a tile that is not loaded could say so
  const m = mapped();
  m.expect([{ id: 'a', box: BOX }, { id: 'b', box: { minX: -500, maxX: 500, minZ: -500, maxZ: 500 } }]);
  assert.equal(cars(m).length, 0);
});

test('no car in a mapped place on a painted crossing, in a junction or on another object, and no guessed lamp in one', () => {
  const list = bays(-100, 100, 4);
  const all = cars(mapped(...list));
  const without = (...more: MapObject[]) => cars(mapped(...list, ...more)).filter((c) => c.z === 4);
  const hit = all[Math.floor(all.length / 2)]!;
  const crossing: MapObject = { kind: 'crossing', osm: 'n1', x: hit.x, z: 0, heading: EAST };
  assert.ok(without(crossing).every((c) => Math.abs(c.x - hit.x) >= ZEBRA.length / 2 + 0.95) && without(crossing).length < all.length);
  assert.equal(without({ ...crossing, marked: false }).length, all.filter((c) => c.z === 4).length);
  for (const kind of ['street-lamp', 'traffic-light', 'bench', 'fountain', 'bus-stop']) assert.ok(!without({ kind, osm: 'n2', x: hit.x, z: 4.5, heading: 0 }).some((c) => c.x === hit.x), kind);
  const roads = new RoadNetwork([street()], 32, [{ points: [hit.x, 10, 0, hit.x - 6, 10, -6, hit.x - 6, 10, 6, hit.x + 6, 10, 6, hit.x + 6, 10, -6] }]);
  assert.ok(furnish(roads, 0, 0, 150, town, () => 10, mapped(...list)).cars.every((c) => Math.abs(c.x - hit.x) > 6));
  const lamp = furnish(new RoadNetwork([street()]), 0, 0, 150, town, () => 10).lamps[0]!;
  assert.ok(!furnish(new RoadNetwork([street()]), 0, 0, 150, town, () => 10, mapped({ kind: 'parking-space', osm: 'w1', x: lamp.x + 0.5, z: lamp.z, heading: 0 })).lamps.some((l) => l.x === lamp.x));
});

test('a car park has its lines on both sides of each place, also where no car stands, and three kinds of cars', () => {
  const list = bays(-100, 100, 40).map((o, i): MapObject => ({ ...o, lines: i ? 'left' : 'both' }));
  const src = { roads: new RoadNetwork([street()]), ground: town, terrain: (_x: number, z: number) => 10 + (z - 40) * 0.1, mapped: mapped(...list, ...[-80, -40, 0, 40, 80].map((x) => piece(x))), version: () => 1 };
  const f = furnish(src.roads, 0, 0, 150, src.ground, src.terrain, src.mapped);
  const parked = f.cars.filter((c) => c.z === 40);
  assert.ok(parked.length > 20 && parked.length < list.length);
  assert.deepEqual([...new Set(parked.map((c) => c.body))].sort(), ['estate', 'hatchback', 'tall']);
  // two pieces for each line, on the slope, from the nose of the place to its tail
  assert.equal(f.bays.length, 2 * (list.length + 1));
  assert.deepEqual([...new Set(f.bays.map((b) => Math.round(b.x * 100)))].sort((a, b) => a - b), [...list.map((o) => Math.round((o.x + 1.25) * 100)), Math.round((list[0]!.x - 1.25) * 100)].sort((a, b) => a - b));
  for (const b of f.bays) assert.ok(Math.abs(b.y - (10 + (b.z - 40) * 0.1)) < 1e-9 && Math.abs(Math.abs(b.dz) - 1.25) < 1e-9 && Math.abs(b.dy / b.dz - 0.1) < 1e-9);
  // gravel has cars without lines
  assert.equal(furnish(src.roads, 0, 0, 150, src.ground, src.terrain, mapped(...bays(-100, 100, 40))).bays.length, 0);

  const life = new StreetLife();
  life.update([new Vector3(0, 12, 0)], 'high', src, 0);
  const drawn = (name: string): number => (life.root.children.find((c) => c.name === name) as { count?: number; visible: boolean } | undefined)?.count ?? 0;
  const near = drawn('car-paint') + drawn('estate-paint') + drawn('tall-paint');
  assert.ok(near > 0 && near < life.count.cars);
  assert.equal(near + drawn('car-far') + drawn('estate-far') + drawn('tall-far'), life.count.cars);
  assert.equal(drawn('estate-trim'), drawn('estate-paint'));
  assert.equal(drawn('parking-lines'), life.count.bays);
  // an arcade race: the cars go, the paint stays
  life.setRules({ parkedCars: { share: 0, solid: false }, streetLamps: { share: 1, solid: true }, streetFurniture: { share: 1, solid: true } });
  assert.deepEqual([life.count.cars, drawn('estate-paint'), life.count.bays > 0], [0, 0, true]);
  // detail, as the crossings are
  life.update([new Vector3(0, 12, 0)], 'low', src, 1000);
  assert.equal(life.count.bays, 0);
});

test('around two cameras every car, lamp and light stands once, in the shape for the nearer one, and gone with it', () => {
  const zebra = (x: number): MapObject => ({ kind: 'crossing', osm: `n${x}`, x, z: 0, heading: EAST });
  const signal = (x: number): MapObject => ({ kind: 'traffic-light', osm: `s${x}`, x, z: 3, heading: EAST });
  const src = { roads: new RoadNetwork([street({ points: [-3000, 10, 0, 3000, 10, 0] })]), ground: town, terrain: () => 10, version: () => 1, mapped: mapped(zebra(20), zebra(120), signal(30), signal(130)) };
  const at = (x: number) => new Vector3(x, 12, 0);
  const around = (...xs: number[]) => {
    const life = new StreetLife();
    life.update(xs.map(at), 'high', src, 0);
    return life;
  };
  const trunks = (life: StreetLife, x = 0, r = 5000) => {
    const out: string[] = [];
    life.trunksNear(x, 0, r, (...t) => out.push(t.join(' ')));
    return out.sort();
  };
  const sum = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries(Object.entries(a).map(([k, n]) => [k, n + b[k]!]));
  const near = (life: StreetLife) => life.root.children.filter((c) => c.visible && /^(car|estate|tall)-paint$/.test(c.name)).reduce((n, c) => n + (c as unknown as { count: number }).count, 0);
  const one = around(0);
  // far apart: what each of them has alone
  const other = around(2000);
  const apart = around(0, 2000);
  assert.deepEqual(apart.count, sum(one.count, other.count));
  assert.deepEqual(trunks(apart), [...trunks(one), ...trunks(other)].sort());
  // where the circles meet, and at one place: nothing twice, nothing missing
  const beside = around(100);
  for (const [life, second] of [[around(0, 100), beside], [around(100, 0), beside], [around(0, 0), one]] as const) {
    assert.deepEqual(trunks(life), [...new Set([...trunks(one), ...trunks(second)])].sort());
    assert.ok(life.count.signals === 2 || second === one);
  }
  const both = around(0, 100);
  assert.equal(new Set(trunks(both)).size, trunks(both).length);
  assert.ok(near(both) > near(one) && near(both) > near(beside), 'the cars beside each of them have the near shape');
  assert.equal(near(around(0, 0)), near(one));
  // the second one alone is moved for a vehicle that waited; what the first has stays
  apart.place(1, at(100), 'high', src, 1000);
  assert.deepEqual(trunks(apart), trunks(both));
  // it drives away, and leaves
  apart.update([at(0), at(2000)], 'high', src, 2000);
  assert.deepEqual(trunks(apart), [...trunks(one), ...trunks(other)].sort());
  both.update([at(0)], 'high', src, 1000);
  assert.deepEqual([both.count, trunks(both), near(both)], [one.count, trunks(one), near(one)]);
  assert.equal(both.root.children.length, one.root.children.length, 'the meshes of the second are gone');
  // the rules hold for both
  apart.setRules({ parkedCars: { share: 0, solid: false }, streetLamps: { share: 1, solid: true }, streetFurniture: { share: 1, solid: true } });
  assert.deepEqual([apart.count.cars, apart.count.lamps], [0, one.count.lamps + other.count.lamps]);
  for (const life of [one, other, beside, both, apart]) life.dispose();
  assert.equal(apart.root.children.length, 0);
});
