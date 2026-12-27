/** Vehicles from model files: how they become a look of the game, and that they are a look only. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Box3, type Material, type Mesh, type Object3D } from 'three';
import { BikeModel, type BikeDesign } from './bike-model.ts';
import { Bike } from './bike.ts';
import { CarModel, type CarDesign } from './car.ts';
import type { CollisionWorld } from './collider.ts';
import { Driving } from './drive.ts';
import { newRace, RaceRun } from './race-model.ts';
import { RoadNetwork } from './roadnet.ts';
import { readVehicle } from './vehicle-file.ts';
import { VehicleList, type VehicleEntry, type VehicleSource } from './vehicle-list.ts';
import { paintVehicle, PAINT } from './vehicle-paint.ts';
import type { VehicleType } from '../../tools/object/standard.ts';
import { CAR, Vehicle, type VehicleEnv } from './vehicle.ts';
import { Walker } from './walker.ts';

const FOLDER = path.resolve(import.meta.dirname, '../public/models/vehicles');
const file = (id: string, name: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(path.join(FOLDER, id, name)));
const look = async (id: string) => (await readVehicle(file(id, 'object.json'), file(id, 'model.glb'))).look;
const carLook = async (): Promise<CarDesign> => (await look('marmotta')).design as CarDesign;
const bikeLook = async (): Promise<BikeDesign> => (await look('lucertola')).design as BikeDesign;

const flat: VehicleEnv = { groundAt: () => 0, surfaceAt: () => 'paved' };
const boxOf = (o: Object3D): Box3 => new Box3().setFromObject(o, true);
const materials = (root: Object3D): Material[] => {
  const all = new Set<Material>();
  root.traverse((o) => (o as Mesh).isMesh && all.add((o as Mesh).material as Material));
  return [...all];
};

describe('a car from a file', () => {
  it('stands on the ground, looks to −z, and has the size of its file', async () => {
    const model = new CarModel(await carLook());
    const v = new Vehicle(flat);
    v.place(0, 0, 0);
    model.sync(v);
    model.root.updateMatrixWorld(true);
    // (without the dark spot on the ground)
    model.root.children.filter((c) => ((c as Mesh).material as Material | undefined)?.transparent).forEach((c) => c.removeFromParent());
    const { min, max } = boxOf(model.root);
    assert.ok(Math.abs(min.y) < 0.03 && max.y > 1.3 && max.y < 1.6, `${min.y} to ${max.y}`);
    assert.ok(max.x - min.x < 2.2 && max.z - min.z > 3.8);
    const head: Box3[] = [];
    model.root.traverse((o) => (o as Mesh).isMesh && ((o as Mesh).material as Material).name === 'headlight' && head.push(boxOf(o)));
    assert.ok(head.length && head.every((b) => b.max.z < -1.5), 'the lamps are in front');
  });

  it('steers the wheels in front and turns all four, as fast as the road passes', async () => {
    const model = new CarModel(await carLook());
    const v = new Vehicle(flat);
    v.place(0, 0, 0);
    v.steer = 0.3;
    v.wheelSpin = 1;
    model.sync(v);
    const pivots = model.root.children.filter((c) => c.children.length === 1 && c.children[0]!.children.length > 0);
    assert.equal(pivots.length, 4);
    for (const p of pivots) {
      const front = p.position.z < 0;
      assert.equal(p.rotation.y !== 0, front);
      assert.ok(Math.abs(p.children[0]!.rotation.x * p.position.y + CAR.wheelRadius) < 1e-3, 'a smaller wheel turns faster');
    }
  });

  it('takes the paint of the player on its body only', async () => {
    const model = new CarModel(await carLook());
    const before = materials(model.root).map((m) => [m.name, (m as Material & { color?: { getHex(): number } }).color?.getHex()]);
    paintVehicle(model.root, 0x2050a0);
    const after = materials(model.root).map((m) => [m.name, (m as Material & { color?: { getHex(): number } }).color?.getHex()]);
    assert.deepEqual(after.filter(([, c], i) => c !== before[i]![1]), [[PAINT, 0x2050a0]]);
  });

  it('has a rear light that brakes and shines at night, also after it was shown before', async () => {
    const design = await carLook();
    new CarModel(design).dispose();
    const model = new CarModel(design);
    const tail = materials(model.root).find((m) => m.name === 'taillight') ?? model.tail.material;
    assert.equal(tail, model.tail.material);
    const off = model.tail.material.color.getHex();
    model.tail.set({ braking: true });
    assert.notEqual(model.tail.material.color.getHex(), off);
  });
});

describe('a motorbike from a file', () => {
  it('has its wheels on the ground, a rider whose hands and feet reach it, and leans', async () => {
    const model = new BikeModel(await bikeLook());
    const v = new Bike(flat);
    v.place(0, 0, 0);
    model.sync(v, 0);
    model.root.updateMatrixWorld(true);
    assert.ok(Math.abs(boxOf(model.root).min.y) < 0.03, `${boxOf(model.root).min.y}`);
    const { grip, rake } = await bikeLook();
    assert.ok(rake > 0.3 && rake < 0.6);
    assert.ok(grip.x > 0.3);
    v.steer = 0.4;
    v.roll = 0.5;
    model.sync(v, 0);
    model.root.updateMatrixWorld(true);
    const top = boxOf(model.root);
    assert.ok(top.max.x > 0.7, 'leans to the right');
  });
});

describe('a vehicle is a look only', () => {
  const ground: CollisionWorld = { groundAt: (_x, _z, fromY, depth) => (fromY >= 0 && fromY - depth <= 0 ? 0 : undefined), pushOut: () => undefined };
  const race = () => {
    const r = newRace('Test sprint', { format: 'yourmap-world', version: 2, data: 'invented' }, new Date('2026-01-01T00:00:00Z'), () => 0.5);
    r.start = { x: 0, z: 0, yaw: 0 };
    r.checkpoints = [{ x: 0, z: -80, yaw: 0 }];
    r.finish = { x: 0, z: -200, yaw: 0 };
    r.gateWidth = 30;
    return r;
  };
  /** The same inputs over the same race: the time to the last bit, and every pose. */
  const run = (kind: VehicleType, dress: (d: Driving) => void) => {
    const d = new Driving({ roads: new RoadNetwork([{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, points: [0, 0, 400, 0, 0, -400] }]), terrainHeightAt: () => 0, obstacles: ground });
    dress(d);
    d.switchTo(kind);
    const w = new Walker(ground);
    w.position.set(5, 1, 0);
    d.enter(w, 0);
    d.vehicle.place(0, 1, 0);
    const run = new RaceRun(race());
    const poses: unknown[] = [];
    for (let i = 0; i < 1500 && run.state !== 'finished'; i++) {
      const { x, z } = d.vehicle.position;
      const from = { x, z };
      d.update(1 / 60, { throttle: i % 200 < 170 ? 1 : -0.4, steer: Math.sin(i / 25) * 0.08, handbrake: false }, w);
      run.update(from.x, from.z, i / 60, d.vehicle.position.x, d.vehicle.position.z, (i + 1) / 60);
      poses.push(d.vehicle.pose());
    }
    return { time: run.finishedIn, splits: run.splits, poses, kind: d.kind };
  };

  it('drives a race in the same time, to the last bit, as the built-in car and motorbike', async () => {
    const [car, bike] = [await carLook(), await bikeLook()];
    for (const kind of ['car', 'bike'] as const) {
      const own = run(kind, () => {});
      const other = run(kind, (d) => {
        assert.ok(kind === 'car' ? d.setCarLook(car) : d.setBikeLook(bike));
      });
      assert.ok(own.time! > 5, 'it finished');
      assert.deepEqual(other, own);
    }
  });
});

describe('the list of vehicles', () => {
  const entry = (id: string, kind: VehicleType = 'car', name = id): VehicleEntry => ({ id, kind, name });
  const from = (list: unknown, files: (id: string, file: string) => BodyInit | undefined = () => undefined): VehicleSource => ({
    list: async () => list as VehicleEntry[],
    fetch: async (id, name) => {
      const body = files(id, name);
      return new Response(body ?? null, { status: body === undefined ? 404 : 200 });
    },
  });
  const make = (sources: VehicleSource[]) => {
    const log: string[] = [];
    let changed = () => {};
    const list = new VehicleList({ sources, signal: new AbortController().signal, onChange: () => changed(), log: (m) => log.push(m) });
    /** Chooses a car and waits until it is known what it looks like. */
    const choose = async (id: string) => {
      const known = new Promise<void>((resolve) => (changed = resolve));
      if (!list.car(id)) await known;
      return list.car(id);
    };
    return { list, log, choose };
  };

  it('says whether a vehicle of a picture can be shown, also before the lists are read', async () => {
    const { list } = make([from([entry('b')], (_, name) => file('marmotta', name))]);
    assert.equal(await list.available('car', 'coupe'), true, 'a built-in one');
    assert.equal(await list.available('car', 'b'), true);
    assert.ok(list.car('b'), 'and it is read then');
    assert.deepEqual([await list.available('bike', 'b'), await list.available('car', 'nobody')], [false, false]);
  });

  it('takes good entries only, the first of two with an id, and never the id of a built-in one', async () => {
    const { list, log } = make([from([entry('b'), entry('coupe'), entry('../x'), null, { id: 'c', kind: 'boat', name: 'x' }, entry('m', 'bike')]), from([entry('b', 'car', 'other'), entry('a')]), { list: async () => Promise.reject(new Error('no answer')), fetch: async () => new Response() }, from({})]);
    await list.load();
    assert.deepEqual(list.of('car').map((v) => v.name), ['a', 'b']);
    assert.deepEqual(list.of('bike').map((v) => v.id), ['m']);
    assert.equal(log.length, 7);
  });

  it('shows a good one, and tells one time about each that cannot be shown', async () => {
    const big = new Uint8Array(3 * 1024 * 1024);
    const { list, log, choose } = make([from(['good', 'broken', 'large', 'gone', 'wrong'].map((id) => entry(id)), (id, name) => (id === 'gone' ? undefined : name === 'object.json' ? file(id === 'wrong' ? 'lucertola' : 'marmotta', name) : id === 'broken' ? 'not a model' : id === 'large' ? big : file(id === 'wrong' ? 'lucertola' : 'marmotta', name)))]);
    assert.equal(list.problemOf('car', 'good'), undefined, 'not listed yet');
    await list.load();
    assert.ok(await choose('good'));
    assert.equal(list.problemOf('car', 'good'), undefined);
    for (const id of ['broken', 'large', 'gone', 'wrong']) {
      assert.equal(await choose(id), undefined);
      assert.equal(list.problemOf('car', id), id);
      assert.equal(list.problemOf('car', id), undefined, 'only once');
    }
    assert.equal(log.length, 4, log.join('\n'));
    assert.deepEqual(list.of('car').map((v) => v.id), ['good']);
    assert.equal(list.problemOf('car', 'never-there'), 'never-there');
    assert.equal(list.problemOf('car', 'coupe'), undefined);
  });
});
