import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InstancedMesh, Matrix4, ShaderLib, Vector3, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { createRoadMaterials } from './road-material.ts';
import { RoadNetwork } from './roadnet.ts';
import { fallOf, FALL_MS, fell, type Sign } from './street-details.ts';
import { furnish, StreetLife, type Furniture, type StreetGround } from './street-life.ts';

const street = (over: Partial<RoadCentreline> = {}): RoadCentreline => ({ kind: '4m Strasse', surface: 'paved', width: 6, carried: false, points: [-200, 10, 0, 200, 10, 0], ...over });
const town = (_x: number, z: number): StreetGround => ({ paved: 1, clear: Math.abs(z) - 3 });
/** A junction at the origin: a wide street from west to east, and a narrower one to the south. */
const corner = (): RoadNetwork =>
  new RoadNetwork(
    [street({ width: 10, points: [-120, 10, 0, 0, 10, 0] }), street({ width: 10, points: [0, 10, 0, 120, 10, 0] }), street({ width: 5, points: [0, 10, 0, 0, 10, 120] })],
    32,
    [{ points: [0, 10, 0, -7, 10, -5, -7, 10, 5, -3, 10, 8, 3, 10, 8, 7, 10, 5, 7, 10, -5] }],
  );
const beside = (x: number, z: number): StreetGround => ({ paved: 1, clear: Math.min(Math.abs(z) - 5, z > 0 ? Math.abs(x) - 2.5 : Infinity) });
const all = (roads: RoadNetwork, ground: typeof town, origin = { e0: 0, n0: 0 }): Furniture => furnish(roads, 0, 0, 200, ground, () => 10, undefined, undefined, origin);

test('street details switches shader-drawn drains on both regular and edited roads', () => {
  const roads = createRoadMaterials();
  try {
    const switches = [roads.textured, roads.designed].map((material) => {
      const shader = { ...ShaderLib.standard, uniforms: {} } as WebGLProgramParametersWithUniforms;
      material.onBeforeCompile(shader, {} as WebGLRenderer);
      assert.match(shader.fragmentShader, /uniform float vtStreetDetails;/);
      assert.match(shader.fragmentShader, /if \(vtStreetDetails > 0\.5 && vtPhotoOn > 0\.5[^\n]*\n\s*iron = vtIron\(/);
      return shader.uniforms.vtStreetDetails!;
    });
    assert.deepEqual(switches.map((u) => u.value), [1, 1]);
    roads.setStreetDetails(false);
    assert.deepEqual(switches.map((u) => u.value), [0, 0]);
    roads.setStreetDetails(true);
    assert.deepEqual(switches.map((u) => u.value), [1, 1]);
  } finally {
    roads.dispose();
  }
});

test('covers lie in the lanes and grates at the kerb, on the road and always the same ones, and none in the country', () => {
  const roads = new RoadNetwork([street()]);
  const f = all(roads, town);
  assert.ok(f.covers.length > 2 && f.grates.length > 5 && f.patches.length > 1, `${f.covers.length} ${f.grates.length} ${f.patches.length}`);
  for (const c of f.covers) assert.ok(Math.abs(c.z) > 0.5 && Math.abs(c.z) < 2);
  for (const g of f.grates) assert.ok(Math.abs(g.z) > 2.5 && Math.abs(g.z) < 3);
  for (const p of f.patches) {
    const [across, along] = [Math.abs(p.dz) * 1 + (Math.abs(p.dx) > 0.01 ? p.wide / 2 : 0), Math.hypot(p.dx, p.dz)];
    assert.ok(Math.abs(p.z) + across < 3.01 && along < 3, `${p.z} ${across}`);
  }
  for (const d of [...f.covers, ...f.grates, ...f.patches]) assert.ok(d.y > 10 && d.y < 10.1 && Math.hypot(d.x, d.z) < 111);
  // by the place in the map, whatever block one starts in
  const again = furnish(new RoadNetwork([street({ points: [-1200, 10, 500, -800, 10, 500] })]), -1000, 500, 200, (x, z) => town(x, z - 500), () => 10, undefined, undefined, { e0: 1000, n0: 500 });
  assert.deepEqual(again.covers.map((c) => [Math.round((c.x + 1000) * 100), Math.round((c.z - 500) * 100)]).sort(), f.covers.map((c) => [Math.round(c.x * 100), Math.round(c.z * 100)]).sort());
  const wild = all(roads, () => ({ paved: 0, clear: 9 }));
  assert.deepEqual([wild.covers.length, wild.grates.length, wild.patches.length], [0, 0, 0]);
});

test('the side street gives way to the wider one, whose signs say so; each looks to those who come, on their right', () => {
  const { signs } = all(corner(), beside);
  const way = signs.filter((s) => s.sign === 'yield' || s.sign === 'priority');
  assert.deepEqual(way.map((s) => s.sign).sort(), ['priority', 'priority', 'yield']);
  const [give] = way.filter((s) => s.sign === 'yield') as [Sign];
  // those who come from the south drive north, and look at it on the east side
  assert.ok(give.x > 2.5 && give.x < 4.5 && give.z > 8 && give.z < 11 && give.dz > 0.99, JSON.stringify(give));
  // from the west on the south side, from the east on the north side
  for (const s of way) if (s !== give) assert.ok(s.x * s.z < 0 && Math.abs(s.x) > 7 && s.x * s.dx > 0, JSON.stringify(s));
  // between the towns too, but no post hangs in the air beside a road on a dam
  const wild = (x: number, z: number): StreetGround => ({ ...beside(x, z), paved: 0 });
  const country = (drop: number): Sign[] => furnish(corner(), 0, 0, 200, wild, (x, z) => 10 - (wild(x, z).clear > 0 ? drop : 0), undefined, undefined, { e0: 0, n0: 0 }).signs;
  assert.deepEqual([country(0.3).length, country(1).length], [3, 0]);
  // two streets of one width: nobody is told anything
  const same = new RoadNetwork([street({ points: [-120, 10, 0, 0, 10, 0] }), street({ points: [0, 10, 0, 120, 10, 0] }), street({ points: [0, 10, 0, 0, 10, 120] })], 32, [{ points: [0, 10, 0, -7, 10, -5, -7, 10, 5, -3, 10, 8, 3, 10, 8, 7, 10, 5, 7, 10, -5] }]);
  assert.equal(all(same, beside).signs.filter((s) => s.sign === 'yield' || s.sign === 'priority').length, 0);
});

test('every painted crossing has a sign for each direction, before it', () => {
  let found = 0;
  for (let k = 0; k < 8; k++) {
    const x0 = k * 1000;
    const arm = (dx: number, dz: number): RoadCentreline => street({ points: [x0, 10, 0, x0 + 120 * dx, 10, 120 * dz] });
    const roads = new RoadNetwork([arm(1, 0), arm(-1, 0), arm(0, 1), arm(0, -1)], 32, [{ points: [x0, 10, 0, x0 - 6, 10, -6, x0 - 6, 10, 6, x0 + 6, 10, 6, x0 + 6, 10, -6] }]);
    const f = furnish(roads, x0, 0, 200, (x, z) => ({ paved: 1, clear: Math.min(Math.abs(x - x0), Math.abs(z)) - 3 }), () => 10);
    const signs = f.signs.filter((s) => s.sign === 'crossing');
    for (const s of signs) {
      const bar = f.bars.toSorted((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z))[0]!;
      const [bx, bz] = [bar.x - s.x, bar.z - s.z];
      // it looks away from the crossing
      assert.ok(bx * s.dx + bz * s.dz < -2 && Math.hypot(bx, bz) < 4, `${bx} ${bz}`);
    }
    found += signs.length;
  }
  assert.ok(found > 4, `${found}`);
});

test('a sign falls the way that the vehicle goes, and lies on the ground', () => {
  const s: Sign = { x: 5, y: 10, z: 0, dx: -1, dz: 0, sign: 'yield' };
  assert.equal(fallOf(s, 0, 0, 10, 0, 0), undefined, 'not there yet');
  assert.equal(fallOf(s, 4, 2, 10, 0, 0), undefined, 'beside it');
  assert.equal(fallOf(s, 4, 0, 0, 0, 0), undefined, 'at rest');
  assert.equal(fallOf(s, 4, 0, 4000, 0, 0), undefined, 'set down from elsewhere');
  const f = fallOf(s, 4, 0, 10, 0, 1000)!;
  assert.ok(f.dx > 0.99 && Math.abs(f.dz) < 1e-9);
  const top = (now: number): Vector3 => new Vector3(0, 2.4, 0).applyMatrix4(fell(new Matrix4().makeTranslation(s.x, s.y, s.z), s, f, now, 0.06));
  assert.ok(top(1000).distanceTo(new Vector3(5, 12.4, 0)) < 1e-6);
  const down = top(1000 + FALL_MS);
  assert.ok(down.x > 8 && down.y < 10.3 && down.y > 10, `${down.x} ${down.y}`);
  assert.ok(top(5000).distanceTo(down) < 1e-6, 'it stays there');
});

test('a sign that hangs in mid-fall during a pause asks for no new shadows until time goes on', () => {
  const life = new StreetLife();
  life.update([new Vector3(0, 12, 0)], 'high', { roads: corner(), ground: beside, terrain: () => 10, version: () => 1 }, 0);
  const mesh = life.root.children.find((c) => c.name === 'road-signs') as InstancedMesh;
  const sign = new Vector3().setFromMatrixPosition(new Matrix4().fromArray(mesh.instanceMatrix.array));
  let now = 1000;
  let x = sign.x - 10;
  const step = (ms: number, m: number): boolean => life.runInto([{ focus: new Vector3((x += m), 10, sign.z), drives: true }], (now += ms));
  while (!step(50, 1)) assert.ok(x < sign.x + 10, 'it is run into');
  assert.deepEqual([step(0, 0), step(0, 0)], [false, false]);
  assert.equal(step(50, 0), true, 'it goes on falling');
  assert.equal(step(FALL_MS + 200, 0), false);
});

test('the small things are a choice, are not there at low quality, and give way to a vehicle that drives', () => {
  const life = new StreetLife();
  const src = { roads: corner(), ground: beside, terrain: () => 10, version: () => 1 };
  life.update([new Vector3(0, 12, 0)], 'high', src, 0);
  const some = life.count;
  assert.ok(some.signs > 2 && some.covers > 0);
  const mesh = life.root.children.find((c) => c.name === 'road-signs') as InstancedMesh;
  const at = (i: number): Matrix4 => (mesh.getMatrixAt(i, new Matrix4()), new Matrix4().fromArray(new Matrix4().toArray().map((_, k) => mesh.instanceMatrix.array[16 * i + k]!)));
  const standing = Array.from({ length: mesh.count }, (_, i) => at(i));
  const target = new Vector3().setFromMatrixPosition(standing[0]!);
  const ride = (drives: boolean, t0: number): void => {
    for (let k = 0; k < 20; k++) life.runInto([{ focus: new Vector3(target.x - 10 + k, 10, target.z), drives }], t0 + k * 50);
  };
  ride(false, 1000);
  assert.ok(at(0).equals(standing[0]!), 'someone on foot walks past it');
  ride(true, 5000);
  const up = new Vector3().setFromMatrixColumn(at(0), 1);
  assert.ok(up.y < 0.1 && up.x > 0.9, `${up.x} ${up.y}`);
  // it lies there also when everything is placed again
  life.update([new Vector3(0, 12, 0)], 'high', src, 9000, true);
  assert.ok(new Vector3().setFromMatrixColumn(at(0), 1).y < 0.1);
  // and stands again when nobody is near: not yet while another player is
  const lies = (): boolean => {
    life.update([new Vector3(0, 12, 0)], 'high', src, 9500, true);
    return new Vector3().setFromMatrixColumn(at(0), 1).y < 0.1;
  };
  const far = new Vector3(400, 12, 0);
  life.update([far, new Vector3(0, 12, 0)], 'high', src, 9100, true);
  assert.ok(lies());
  life.update([far], 'high', src, 9200, true);
  assert.ok(!lies());

  life.details = false;
  // (the search takes a few frames on a slow computer)
  for (let i = 0; i < 200; i++) life.update([new Vector3(0, 12, 0)], 'high', src, 10000 + i);
  assert.deepEqual([life.count.signs, life.count.covers, life.count.bins, life.count.lamps], [0, 0, 0, some.lamps]);
  life.details = true;
  life.update([new Vector3(0, 12, 0)], 'low', src, 11000);
  assert.deepEqual([life.count.signs, life.count.covers, life.count.bins], [0, 0, 0]);
  life.dispose();
});
