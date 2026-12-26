/** Where the mapped traffic lights, benches, fountains and bus stops stand, what they stop and what keeps off them. Invented places. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Matrix4, Vector3, type InstancedMesh, type WebGLProgramParametersWithUniforms } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import type { MapObject, ObjectKind } from '../../tools/map/world/objects-format.ts';
import { obstacleRules } from './obstacles.ts';
import { RoadNetwork } from './roadnet.ts';
import { DEFAULT_OPTIONS } from './settings.ts';
import { benchGeometry, CYCLE, fountainGeometry, furnitureNear, JUNCTION, litAt, PHASE, SHELTER, shelterGeometry, signalGeometry, stopGeometry, type Standing } from './street-furniture.ts';
import { furnish, lampsNear, STREET_REACH, StreetLife, type StreetGround } from './street-life.ts';
import { StreetObjects } from './street-objects.ts';

const street = (over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: '4m Strasse', surface: 'paved', width: 5, carried: false, points: [-400, 10, 0, 400, 10, 0], ...over });
const town = (_x: number, _z: number): StreetGround => ({ paved: 1, clear: 3 });
const all = (): boolean => true;
const [NORTH, EAST, SOUTH, WEST] = [0, Math.PI / 2, Math.PI, 1.5 * Math.PI];
const thing = (kind: ObjectKind, x: number, z: number, heading?: number, more: Partial<MapObject> = {}): MapObject => ({ kind, osm: 'n1', x, z, ...(heading === undefined ? {} : { heading }), ...more });
const mapped = (...objects: MapObject[]): StreetObjects => {
  const s = new StreetObjects();
  s.addTile('0_0', { minX: -500, maxX: 500, minZ: -500, maxZ: 500 }, objects);
  return s;
};
type Over = { roads?: RoadNetwork; ground?: (x: number, z: number) => StreetGround | undefined; terrain?: () => number };
const place = (objects: MapObject[], { roads = new RoadNetwork([street()]), ground = town, terrain = () => 10 }: Over = {}) => furnitureNear({ roads, ground, terrain, mapped: mapped(...objects) }, 0, 0, 300, all);
const near = (a: { x: number; z: number }, x: number, z: number): boolean => Math.hypot(a.x - x, a.z - z) < 1e-6;

test('each kind stands where it is mapped and looks where the map says; without a direction to the south', () => {
  const f = place([thing('traffic-light', 5, 3, WEST), thing('bench', 20, -6, SOUTH), thing('bench', 90, 40), thing('fountain', 30, 8), thing('bus-stop', 50, -3, SOUTH)]);
  assert.deepEqual([f.signals.length, f.benches.length, f.fountains.length, f.stops.length, f.shelters.length], [1, 2, 1, 1, 0]);
  const [light] = f.signals;
  assert.ok(near(light!, 5, 3) && light!.y === 10 && light!.dx < -0.999);
  assert.ok(f.benches.every((b) => b.dz > 0.999));
});

test('nothing stands on a junction or where nothing may', () => {
  const objects = (['traffic-light', 'bench', 'fountain', 'bus-stop'] as const).map((kind) => thing(kind, 5, -5, SOUTH, { shelter: true, bench: true }));
  const none = { signals: [], benches: [], fountains: [], stops: [], shelters: [] };
  assert.deepEqual(place(objects, { ground: () => undefined }), none);
  assert.deepEqual(place(objects, { roads: new RoadNetwork([street()], 32, [{ points: [0, 10, 0, -6, 10, -6, -6, 10, 6, 6, 10, 6, 6, 10, -6] }]) }), none);
});

test('beside a bridge the lights and stops of its road stand on its edge, benches below it', () => {
  const over = { roads: new RoadNetwork([street({ carried: true })]), terrain: () => 2 };
  const f = place([thing('traffic-light', 5, 3, WEST), thing('bus-stop', 30, -3, SOUTH, { shelter: true, bench: true }), thing('bench', 60, 3, NORTH)], over);
  assert.deepEqual([f.signals[0]!.y, f.stops[0]!.y, f.benches.length, f.benches[0]!.y], [10, 10, 1, 2]);
  assert.equal(f.shelters.length, 0, 'no shelter in the air');
  // a light of the road below, which runs across
  assert.equal(place([thing('traffic-light', 5, 3, NORTH)], over).signals[0]!.y, 2);
});

test('the traffic lights of a junction agree: opposite arms the same, the other road red meanwhile', () => {
  const arms = (turn: number, cross: number) => [turn, turn + Math.PI, turn + cross, turn + cross + Math.PI].map((h) => thing('traffic-light', 100 - 9 * Math.sin(h), 100 + 9 * Math.cos(h), (h + 2 * Math.PI) % (2 * Math.PI)));
  // straight and askew, whichever way the roads run
  for (const cross of [EAST, 1.05])
    for (let turn = 0; turn < Math.PI; turn += 0.13) {
      const objects = arms(turn, cross);
      const f = place(objects).signals.map((s) => s.phase);
      assert.ok(f[0] === f[1] && f[2] === f[3] && Math.abs(Math.abs(f[0]! - f[2]!) - 0.5) < 1e-9, `${turn} ${cross}: ${f.join()}`);
      assert.deepEqual(place([...objects].reverse()).signals.map((s) => s.phase).reverse(), f, 'in any order');
    }
  // the part of the junction that is asked for does not matter
  const objects = arms(0.3, EAST);
  const whole = place(objects).signals;
  const one = furnitureNear({ roads: new RoadNetwork(), ground: town, terrain: () => 10, mapped: mapped(...objects) }, objects[0]!.x, objects[0]!.z, 1, all).signals;
  assert.deepEqual(one, [whole[0]]);
  // another junction has a clock of its own
  const two = place([thing('traffic-light', 0, 4, NORTH), thing('traffic-light', JUNCTION + 5, 4, NORTH)]).signals;
  assert.notEqual(two[0]!.phase, two[1]!.phase);
});

test('a light is green, amber, red and red with amber, and never green while the other road is not red', () => {
  const names = Array.from({ length: 1000 }, (_, i) => i / 1000).map((t) => Object.entries(litAt(t)).filter(([, on]) => on).map(([name]) => name).join('+'));
  assert.deepEqual(names.filter((n, i) => n !== names[i - 1]), ['green', 'amber', 'red', 'red+amber']);
  for (let i = 0; i < 1000; i++) if (names[i] === 'green' || names[i] === 'amber') assert.match(names[(i + 500) % 1000]!, /^red/);
});

test('a bus stop has a shelter and a bench where the map says so, clear of the road and of walls', () => {
  // the drawn road ends at z = -2.5; `wall`: a house from there on
  const ground = (wall: number) => (_x: number, z: number): StreetGround => ({ paved: 1, clear: Math.max(0, Math.min(-2.5 - z, z - wall)) });
  const stop = (more: Partial<MapObject>) => thing('bus-stop', 20, -3, SOUTH, more);
  const f = place([stop({ shelter: true, bench: true })], { ground: ground(-20) });
  assert.deepEqual([f.stops.length, f.shelters.length, f.benches.length], [1, 1, 1]);
  const [s] = f.shelters;
  assert.ok(s!.z + SHELTER.depth / 2 < -2.7 && s!.dz > 0.999, 'behind the post, open to the street');
  assert.ok(Math.abs(f.benches[0]!.x - s!.x) < 0.1 && f.benches[0]!.z < s!.z, 'the bench at its back wall');
  assert.equal(place([stop({ shelter: true })], { ground: ground(-20) }).benches.length, 0);
  assert.equal(place([stop({ shelter: true })], { ground: ground(-3.6) }).shelters.length, 0, 'no room before the wall');
  const only = place([stop({ bench: true })], { ground: ground(-20) });
  assert.deepEqual([only.shelters.length, only.benches.length], [0, 1]);
  assert.ok(Math.abs(only.benches[0]!.x - 20) > 1, 'beside the post');
  // a lamp where the shelter would be: it goes beside
  const beside = place([stop({ shelter: true }), thing('street-lamp', 20, -4.2, SOUTH)], { ground: ground(-20) }).shelters[0]!;
  assert.ok(Math.abs(beside.x - 20) > 1.7);
});

test('a bench is there once: one mapped in the shelter or beside the stop is the one of the stop', () => {
  const stop = thing('bus-stop', 20, -3, SOUTH, { shelter: true, bench: true });
  const inside = place([stop, thing('bench', 20.5, -4.3, SOUTH)]);
  assert.equal(inside.benches.length, 1);
  assert.ok(near(inside.benches[0]!, inside.shelters[0]!.x, inside.benches[0]!.z), 'at the back wall of the shelter');
  const beside = place([stop, thing('bench', 25, -4, SOUTH)]);
  assert.ok(beside.benches.length === 1 && near(beside.benches[0]!, 25, -4));
  // and one shelter for two posts
  assert.equal(place([stop, thing('bus-stop', 22, -3, SOUTH, { shelter: true })]).shelters.length, 1);
});

/** The road and its verge, 5 m wide in all from the middle to the walls. */
const verge = (_x: number, z: number): StreetGround => ({ paved: 1, clear: Math.max(0, Math.abs(z) - 2.5) });
const both = { shelter: true, bench: true } as const;
const spots = (list: readonly { x: number; z: number }[]): string[] => list.map((o) => `${o.x.toFixed(2)} ${o.z.toFixed(2)}`).sort();

test('the terrain says how high a shelter stands, never whether or where: racers have it at different levels', () => {
  const stop = thing('bus-stop', 20, -3, SOUTH, both);
  const flat = place([stop], { ground: verge });
  // a slope, a step in it, and none loaded yet behind the post
  const grounds = [(_x: number, z: number) => 10 - z * 0.6, (_x: number, z: number) => (z < -3.5 ? 12 : 10), (x: number) => 10 + Math.sin(x * 9), (_x: number, z: number) => (z < -3.2 ? undefined : 10)];
  for (const terrain of grounds) {
    const f = place([stop], { ground: verge, terrain: terrain as () => number });
    for (const kind of ['stops', 'shelters', 'benches'] as const) assert.deepEqual(spots(f[kind]), spots(flat[kind]), kind);
    assert.equal(f.shelters.length, 1);
  }
  // beside a deck: the same whether the ground there is under it or as high
  const roads = new RoadNetwork([street({ carried: true })]);
  const at = (y: number) => place([stop, thing('traffic-light', 5, 3, WEST)], { roads, ground: verge, terrain: () => y });
  assert.deepEqual([spots(at(2).stops), spots(at(2).signals), at(2).shelters.length], [spots(at(9.5).stops), spots(at(9.5).signals), at(9.5).shelters.length]);
});

test('the walls of a shelter reach the ground on a slope', () => {
  const g = shelterGeometry();
  g.computeBoundingBox();
  const life = new StreetLife();
  life.update([new Vector3(20, 12, 0)], 'high', { roads: new RoadNetwork(), ground: verge, terrain: (_x, z) => 10 + z, mapped: mapped(thing('bus-stop', 20, -3, SOUTH, { shelter: true })), version: () => 1 }, 0);
  const back: number[] = [];
  life.trunksNear(20, -4.6, 0.5, (_x, z, y0) => z < -4.5 && back.push(y0 - (10 + z)));
  assert.ok(back.length >= 7 && back.every((over) => over <= 0) && g.boundingBox!.min.y <= -1, back.join());
  life.dispose();
});

test('a shelter is shared only on one side of the street, and only when it stands', () => {
  const narrow = (_x: number, z: number): StreetGround => ({ paved: 1, clear: Math.max(0, Math.abs(z) - 1.49) });
  const opposite = place([thing('bus-stop', 0, -1.99, SOUTH, both), thing('bus-stop', 0, 1.99, NORTH, both)], { ground: narrow });
  assert.deepEqual([opposite.shelters.length, opposite.benches.length], [2, 2]);
  // the first of the two has no room, whichever is mapped first
  const pair = [thing('bus-stop', 0, -3, SOUTH, both), thing('bus-stop', 3.5, -3, SOUTH, both)];
  for (const wall of [(x: number) => x < 1.6, (x: number) => x > 1.9]) {
    const ground = (x: number, z: number): StreetGround => ({ paved: 1, clear: wall(x) ? 0.1 : verge(x, z).clear });
    for (const list of [pair, [...pair].reverse()]) assert.deepEqual([place(list, { ground }).shelters.length, place(list, { ground }).benches.length], [1, 1]);
  }
});

test('the bench of a stop is in the shelter that it shares, and what stands at near stops never overlaps', () => {
  const shared = place([thing('bus-stop', 0, -3, SOUTH, { shelter: true }), thing('bus-stop', 3, -3, SOUTH, both)], { ground: verge });
  assert.deepEqual([shared.shelters.length, shared.benches.length], [1, 1]);
  assert.ok(Math.abs(shared.benches[0]!.x - shared.shelters[0]!.x) < 1e-6 && shared.benches[0]!.z < shared.shelters[0]!.z);

  /** Points of a thing, 10 cm apart. */
  const points = (s: Standing, width: number, depth: number): [number, number][] =>
    Array.from({ length: Math.round(width * 10) + 1 }, (_, i) => i / 10 - width / 2).flatMap((a) => Array.from({ length: Math.round(depth * 10) + 1 }, (_, j) => j / 10 - depth / 2).map((b): [number, number] => [s.x - s.dz * a - s.dx * b, s.z + s.dx * a - s.dz * b]));
  const within = (s: Standing, width: number, depth: number, x: number, z: number): boolean => Math.abs((x - s.x) * s.dz - (z - s.z) * s.dx) < width / 2 && Math.abs((x - s.x) * s.dx + (z - s.z) * s.dz) < depth / 2;
  let seen = 0;
  for (const turn of [0, 0.5, 1.4])
    for (let gap = 1; gap < 8; gap += 0.5)
      for (const more of [{ shelter: true }, { bench: true }, both] as const) {
        const list = [thing('bus-stop', 0, -3, SOUTH, both), thing('bus-stop', gap, -3.2, SOUTH + turn, more), thing('bus-stop', 2 * gap, -3, SOUTH, both)];
        const f = place(list, { ground: (_x, z) => ({ paved: 1, clear: Math.max(0, -z - 2.5) }) });
        const all = [...f.shelters.map((s) => ({ s, w: SHELTER.width, d: SHELTER.depth })), ...f.benches.map((s) => ({ s, w: 1.8, d: 0.6 }))];
        for (const a of all)
          for (const b of all) {
            // (the bench at the back wall of its own shelter)
            if (a === b || a.w === b.w ? a === b : Math.min(...f.shelters.map((s) => Math.hypot(s.x - (a.w < b.w ? a : b).s.x, s.z - (a.w < b.w ? a : b).s.z))) < 0.4) continue;
            assert.ok(!points(a.s, a.w, a.d).some(([x, z]) => within(b.s, b.w, b.d, x, z)), `gap ${gap}, turn ${turn}`);
            seen++;
          }
        // in any order, and for each part of the street alone
        const other = place([...list].reverse(), { ground: (_x, z) => ({ paved: 1, clear: Math.max(0, -z - 2.5) }) });
        assert.deepEqual([spots(other.shelters), spots(other.benches)], [spots(f.shelters), spots(f.benches)]);
        const alone = list.flatMap((o) => furnitureNear({ roads: new RoadNetwork([street()]), ground: (_x, z) => ({ clear: Math.max(0, -z - 2.5) }), terrain: () => 10, mapped: mapped(...list) }, o.x, o.z, 0.01, () => true).shelters);
        assert.deepEqual(spots(alone), spots(f.shelters));
      }
  assert.ok(seen > 100);
});

test('no car is parked on them, at a bus stop none for a while, and no lamp is guessed in them', () => {
  const roads = new RoadNetwork([street()]);
  const of = (...o: MapObject[]) => furnish(roads, 0, 0, 250, town, () => 10, mapped(...o));
  const { cars } = of();
  const car = cars.find((c) => Math.abs(c.x) < 60)!;
  for (const kind of ['traffic-light', 'bench', 'fountain', 'bus-stop'] as const) {
    const left = of(thing(kind, car.x, car.z, SOUTH)).cars;
    assert.ok(!left.some((c) => c.x === car.x), kind);
    const [gone, side] = [cars.filter((c) => !left.some((l) => l.x === c.x && l.z === c.z)), Math.sign(car.z)];
    assert.ok(gone.every((c) => Math.sign(c.z) === side && Math.abs(c.x - car.x) <= 12), `${kind}: only there`);
  }
  const lamps = (...o: MapObject[]) => lampsNear({ roads, ground: town, terrain: () => 10, mapped: mapped(...o) }, 0, 0, 250, all);
  const [first] = lamps();
  for (const kind of ['traffic-light', 'bench', 'fountain', 'bus-stop'] as const) assert.equal(lamps(thing(kind, first!.x + 0.5, first!.z, SOUTH)).length, lamps().length - 1, kind);
  assert.equal(lamps(thing('bench', first!.x + 5, first!.z, SOUTH)).length, lamps().length);
  // nor in the bench or the shelter beside a stop's post
  const side = Math.sign(first!.z);
  for (const dx of [-1.6, 1.6]) assert.equal(lamps(thing('bus-stop', first!.x + dx, side * 3.5, side < 0 ? SOUTH : NORTH, { bench: true })).length, lamps().length - 1);
});

test('they are solid in a free drive and in a realistic race at every graphics quality, and gone in an arcade race', () => {
  const objects = [thing('traffic-light', 5, 3, WEST), thing('bench', 20, -6, SOUTH), thing('fountain', 30, 8), thing('bus-stop', 50, -3, SOUTH, { shelter: true, bench: true })];
  const src = { roads: new RoadNetwork(), ground: town, terrain: () => 10, mapped: mapped(...objects), version: () => 1 };
  const life = new StreetLife();
  const hits = (x: number, z: number): string[] => {
    const out: string[] = [];
    life.trunksNear(x, z, 3, (px, pz, y0, y1, r) => out.push([px, pz, y0, y1, r].map((v) => v.toFixed(2)).join()));
    return out;
  };
  const everywhere = () => objects.map((o) => hits(o.x, o.z));
  let first: string[][] | undefined;
  for (const quality of Object.keys(STREET_REACH) as (keyof typeof STREET_REACH)[]) {
    life.update([new Vector3(25, 12, 0)], quality, src, 0);
    for (const mode of ['free', 'realistic'] as const) {
      life.setRules(obstacleRules(mode, DEFAULT_OPTIONS));
      first ??= everywhere();
      assert.ok(first.every((h) => h.length > 0));
      assert.deepEqual(everywhere(), first, `${quality} ${mode}`);
    }
    for (const night of [false, true]) {
      life.setRules(obstacleRules('arcade', { ...DEFAULT_OPTIONS, night }));
      assert.deepEqual([everywhere().flat().length, life.count.signals, life.count.benches, life.count.fountains, life.count.stops, life.count.shelters], [0, 0, 0, 0, 0, 0], `night ${night}`);
    }
  }
  life.dispose();
});

test('what is drawn is turned as the map says, and more lights than there was room for keep their phases', () => {
  const life = new StreetLife();
  const draw = (...objects: MapObject[]) => life.update([new Vector3(0, 12, 0)], 'high', { roads: new RoadNetwork(), ground: town, terrain: () => 10, mapped: mapped(...objects), version: () => 1 }, 10_000, true);
  const mesh = (name: string) => life.root.getObjectByName(name) as InstancedMesh | undefined;
  draw();
  assert.equal(life.root.children.length, 0, 'nothing is drawn for a map without them');
  draw(thing('traffic-light', 5, 3, WEST));
  const m = new Matrix4();
  mesh('traffic-lights')!.getMatrixAt(0, m);
  const front = new Vector3(0, 0, -1).transformDirection(m);
  assert.ok(front.x < -0.999 && m.determinant() > 0);
  draw(...Array.from({ length: 80 }, (_, i) => thing('traffic-light', 5 + (i % 10) * 12, (i - (i % 10)) * 4 - 150, NORTH)));
  const lights = mesh('traffic-lights')!;
  assert.equal(lights.count, 80);
  assert.ok(lights.geometry.getAttribute(PHASE).count >= 80);
  life.dispose();
});

test('the shapes have few triangles, stand on the ground and are no larger than what stops the vehicle', () => {
  const shapes = { signal: signalGeometry(), bench: benchGeometry(), fountain: fountainGeometry(), stop: stopGeometry(), shelter: shelterGeometry() };
  const size: Record<keyof typeof shapes, [number, number, number]> = { signal: [0.6, 3.5, 0.6], bench: [1.9, 0.95, 0.7], fountain: [1.9, 1.6, 1.9], stop: [0.6, 2.75, 0.6], shelter: [3.3, 2.5, 1.8] };
  for (const [name, g] of Object.entries(shapes)) {
    assert.ok(g.getAttribute('position').count / 3 <= 200, `${name}: ${g.getAttribute('position').count / 3} triangles`);
    g.computeBoundingBox();
    const b = g.boundingBox!;
    const [w, h, d] = size[name as keyof typeof shapes];
    assert.ok(b.min.y <= 0 && b.max.y <= h && b.max.x - b.min.x <= w && b.max.z - b.min.z <= d, `${name}: ${JSON.stringify(b)}`);
    g.dispose();
  }
});

test('the lights shine by the shader of their own material', () => {
  const life = new StreetLife();
  life.update([new Vector3(0, 12, 0)], 'low', { roads: new RoadNetwork(), ground: town, terrain: () => 10, mapped: mapped(thing('traffic-light', 5, 3, WEST)), version: () => 1 }, 0);
  life.setTime(CYCLE.seconds * 250);
  const { material } = life.root.getObjectByName('traffic-lights') as InstancedMesh;
  const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <emissivemap_fragment>' } as unknown as WebGLProgramParametersWithUniforms;
  (Array.isArray(material) ? material[0]! : material).onBeforeCompile(shader, undefined as never);
  assert.ok(shader.vertexShader.includes('vtSignalLit =') && shader.fragmentShader.includes('totalEmissiveRadiance +='));
  assert.equal(shader.uniforms.vtSignalCycle!.value, 0.25, 'a quarter of the cycle has gone');
  life.dispose();
});
