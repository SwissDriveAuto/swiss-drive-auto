import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DataUtils, Vector3 } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { TailLight } from './headlights.ts';
import { lampLightUniforms, LightMap, poolLight, SPILL_STRIDE, spillLight } from './lamp-light.ts';
import { RoadNetwork } from './roadnet.ts';
import { furnish, keeps, lampsNear, type StreetSource } from './street-life.ts';
import { LIGHT_REACH, StreetLights } from './street-lights.ts';

const line: RoadCentreline = { kind: '4m Strasse', surface: 'paved', width: 5, carried: false, points: [-1500, 10, 0, 1500, 10, 0] };
const roads = new RoadNetwork([line]);
const town = (_x: number, z: number) => ({ paved: 1, clear: Math.abs(z) - 2.5 });
let version = 0;
let loaded = Infinity;
const source = { roads, ground: (x: number, z: number) => (Math.abs(x) < loaded ? town(x, z) : undefined), terrain: () => 10, version: () => version } as unknown as StreetSource;

/** The places of the glows, after `frames` frames from `x`. */
function shine(lights: StreetLights, x: number, frames = 200, from = 0): string[] {
  for (let i = 0; i < frames; i++) lights.update({ x, y: 12, z: 0 }, 'medium', source, from + i * 100);
  lights.aim(true);
  const g = lights.mesh.geometry;
  const at = g.getAttribute('at');
  const p = lights.mesh.position;
  return Array.from({ length: lights.count }, (_, i) => `${(at.getX(i) + p.x).toFixed(1)} ${(at.getZ(i) + p.z).toFixed(1)}`).sort();
}

test('a lamp lights the street before it, less with the distance, and nothing far away', () => {
  assert.ok(poolLight(0, 0) > 0.5);
  for (const [a, b] of [[0, 8], [8, 15]] as const) assert.ok(poolLight(a, 0) > poolLight(b, 0));
  assert.equal(poolLight(0, 0), poolLight(-0, 0));
  assert.ok(Math.abs(poolLight(7, 3) - poolLight(-7, 3)) < 1e-9);
  for (const [a, o] of [[25, 0], [0, 20], [0, -12]] as const) assert.equal(poolLight(a, o), 0);
  assert.ok(spillLight(1) > spillLight(4) && spillLight(4) > 0);
  assert.equal(spillLight(6), 0);
});

test('the map of the light holds the pools at their places, and the windows apart from them', () => {
  const map = new LightMap(128, 1, true);
  const head = { x: 5, y: 8, z: -3, dx: 0, dz: 1 };
  const spill = new Float32Array(SPILL_STRIDE);
  spill.set([-30, 20, -20, 20, 0, 0, 1, 1]);
  map.paint(0, 0, 0, [head], [spill]);
  const read = (data: ArrayLike<number>, channels: number, x: number, z: number): number => {
    const i = Math.floor((x - map.at.x) / 1);
    const j = Math.floor((z - map.at.y) / 1);
    return DataUtils.fromHalfFloat(data[(j * 128 + i) * channels]!);
  };
  const lamps = map.texture.image.data as unknown as Uint16Array;
  const windows = map.windows!.image.data as unknown as Uint16Array;
  assert.ok(read(lamps, 4, 5, -2) > 0.5);
  assert.equal(read(lamps, 4, 45, 0), 0);
  assert.equal(read(lamps, 4, -25, 22), 0);
  assert.ok(read(windows, 2, -25, 22) > 0.2);
  assert.equal(read(windows, 2, 5, -2), 0);
  // painted again without them it is dark
  map.paint(0, 0, 0, [], []);
  assert.ok(lamps.every((v) => v === 0) && windows.every((v) => v === 0));
  map.dispose();
});

test('a map painted in steps shows the old picture until the last one', () => {
  const map = new LightMap(64, 1);
  const head = { x: 0, y: 8, z: 0, dx: 0, dz: 1 };
  map.paint(0, 0, 0, [head]);
  const was = map.at.clone();
  const version = map.texture.version;
  const steps = map.painting(20, 0, 0, [head]);
  steps.next();
  assert.ok(map.at.equals(was) && map.texture.version === version);
  while (!steps.next().done);
  assert.ok(!map.at.equals(was) && map.texture.version > version);
  map.dispose();
});

test('the lamps that shine are those that stand on the street', () => {
  const inside = (x: number, z: number): boolean => Math.hypot(x, z) <= 150;
  const key = (l: { x: number; z: number }): string => `${l.x.toFixed(2)} ${l.z.toFixed(2)}`;
  const posts = furnish(roads, 0, 0, 150, town, () => 10).lamps.map(key).sort();
  assert.deepEqual(lampsNear(source, 0, 0, 150, inside).map(key).sort(), posts);
});

test('the same lamps shine again after a way round, and when the map loads in pieces', () => {
  version = 1;
  const lights = new StreetLights(lampLightUniforms());
  const first = shine(lights, 0);
  assert.ok(first.length > 30, `${first.length} lamps`);
  shine(lights, 1200, 200, 20_000);
  assert.deepEqual(shine(lights, 0, 200, 40_000), first);
  // only the middle is loaded, then all
  loaded = 100;
  version = 2;
  const other = new StreetLights(lampLightUniforms());
  const few = shine(other, 0);
  assert.ok(few.length < first.length && few.every((k) => first.includes(k)));
  loaded = Infinity;
  version = 3;
  assert.deepEqual(shine(other, 0, 200, 20_000), first);
  lights.dispose();
  other.dispose();
});

test('a square whose new look was put off by a move of the camera is looked up again', (t) => {
  version = 10;
  loaded = 0;
  const lights = new StreetLights(lampLightUniforms());
  assert.equal(shine(lights, 0).length, 0);
  // everything is loaded now, but there is time for one square a frame only
  let clock = 0;
  const slow = t.mock.method(performance, 'now', () => (clock += 1));
  loaded = Infinity;
  version = 11;
  shine(lights, 0, 1, 30_000);
  slow.mock.restore();
  const moved = shine(lights, 80, 300, 31_000);
  const fresh = new StreetLights(lampLightUniforms());
  assert.deepEqual(moved, shine(fresh, 80, 300, 0));
  assert.ok(moved.length > 30);
  lights.dispose();
  fresh.dispose();
});

test('no lamp shines by day or where none is drawn', () => {
  version = 20;
  const uniforms = lampLightUniforms();
  const lights = new StreetLights(uniforms);
  shine(lights, 0);
  assert.ok(lights.count > 0);
  assert.equal(uniforms.vtLightReach.value.y, LIGHT_REACH.medium);
  lights.setShare(0);
  assert.equal(shine(lights, 0, 200, 30_000).length, 0);
  lights.setShare(1);
  shine(lights, 0, 200, 60_000);
  lights.off();
  assert.equal(lights.count, 0);
  assert.equal(uniforms.vtLightReach.value.y, 0);
  assert.ok(keeps({ x: 1, z: 2 }, 1));
  lights.dispose();
});

test('the rear light shines at night, brighter when braking, and has its day look back after', () => {
  const tail = new TailLight(0x550000, 0xff0000);
  const day = tail.material.color.getHex();
  tail.set({ night: true });
  const night = tail.material.color.r;
  tail.set({ braking: true });
  assert.ok(tail.material.color.r > night);
  tail.set({ night: false, braking: false });
  assert.equal(tail.material.color.getHex(), day);
  // one that is only there at night
  const small = new TailLight();
  assert.equal(small.material.visible, false);
  small.set({ night: true });
  assert.equal(small.material.visible, true);
  small.set({ night: false });
  assert.equal(small.material.visible, false);
});

test('two views have their own light: the shaders take that of the view that is drawn', () => {
  version = 30;
  const uniforms = lampLightUniforms();
  const [a, b] = [new StreetLights(uniforms), new StreetLights(uniforms)];
  shine(a, 0);
  shine(b, 800);
  const aim = (i: number) => {
    [a, b].forEach((l, k) => l.aim(k === i));
    // the middle of the fine map
    const { x, z } = uniforms.vtLightNearAt.value;
    return [a.mesh.visible, b.mesh.visible, Math.round((x + 0.5 / z) / 10) * 10];
  };
  const [first, second] = [aim(0), uniforms.vtLightNear.value];
  assert.deepEqual(first, [true, false, 0]);
  assert.deepEqual(aim(1), [false, true, 800]);
  assert.notEqual(uniforms.vtLightNear.value, second);
  assert.deepEqual(aim(0), first);
  assert.equal(uniforms.vtLightNear.value, second);
  a.dispose();
  b.dispose();
});
