/** The train models: real lengths, closed joints, few triangles, sound surfaces, and a far level of the same size. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3, type BufferGeometry } from 'three';
import { TrainMesh } from './train-mesh.ts';
import { disposeTrainModels, TIGHTEST_JOINT, TRAIN_COLORS, trainModel, type TrainKind, type TrainModel } from './train-models.ts';

const KINDS: TrainKind[] = ['regional', 'long-distance'];
const triangles = (g: BufferGeometry) => g.index!.count / 3;
const models = (): [string, TrainModel][] => KINDS.flatMap((kind) => TRAIN_COLORS[kind].map((colors): [string, TrainModel] => [`${kind} ${colors}`, trainModel(kind, { colors })]));

/** Every triangle: its corners, its flat normal (twice its area long) and the normals of its corners. */
function* faces(g: BufferGeometry): Generator<{ p: Vector3[]; flat: Vector3; n: Vector3[] }> {
  const { position, normal } = g.attributes;
  for (let i = 0; i < g.index!.count; i += 3) {
    const at = [0, 1, 2].map((k) => g.index!.getX(i + k));
    const p = at.map((k) => new Vector3().fromBufferAttribute(position!, k));
    const flat = p[1]!.clone().sub(p[0]!).cross(p[2]!.clone().sub(p[0]!));
    yield { p, flat, n: at.map((k) => new Vector3().fromBufferAttribute(normal!, k)) };
  }
}

describe('the train models', () => {
  it('are as long as the real trains', () => {
    // over the couplers, from the public data: see the design in train-models.ts
    for (const [model, count, length] of [[trainModel('regional'), 4, 74.07], [trainModel('regional', { cars: 6 }), 6, 106.27], [trainModel('long-distance'), 11, 202]] as const) {
      assert.equal(model.cars.length, count);
      assert.ok(Math.abs(model.length - length) < 1, `${model.length} m`);
      assert.ok(Math.abs(model.cars.reduce((s, c) => s + c.length, 0) - model.length) < 1e-9);
    }
  });

  it('have an end car at each end, the last one turned round, and one car with the raised pantograph', () => {
    for (const model of [trainModel('regional'), trainModel('regional', { cars: 6 }), trainModel('long-distance')]) {
      const { cars } = model;
      assert.deepEqual([cars[0]!.shape, cars[0]!.reversed], [0, false]);
      assert.deepEqual([cars.at(-1)!.shape, cars.at(-1)!.reversed], [0, true]);
      assert.ok(cars.slice(1, -1).every((c) => c.shape > 0));
      const high = cars.filter((c) => model.shapes[c.shape]!.near.boundingBox!.max.y > 5);
      assert.equal(high.length, 1);
    }
  });

  it('join without gaps: each joint is closed up to the end of the car', () => {
    for (const [name, model] of models()) {
      for (const { shape, length } of model.cars) {
        const { min, max } = model.shapes[shape]!.near.boundingBox!;
        // the bellows reach into the next car, for curves, but not past its own bellows
        assert.ok(min.x <= -length / 2 && min.x > -length / 2 - 0.25, `${name} ${shape}: back ${min.x}`);
        if (shape > 0) assert.ok(max.x >= length / 2 && max.x < length / 2 + 0.25, `${name} ${shape}: front ${max.x}`);
        else assert.ok(Math.abs(max.x - length / 2) < 0.1, `${name}: tip ${max.x}`);
      }
    }
  });

  it('keep the joint closed in the tightest curve, near and far', () => {
    const half = TIGHTEST_JOINT / 2;
    for (const [name, model] of models()) {
      for (const level of ['near', 'far'] as const) {
        // the front car's back end and the next car's front end meet at the origin, each turned by half the angle: the joint opens at +z
        const cars = model.cars.slice(0, 2).map((c, i) => ({ list: [...faces(model.shapes[c.shape]![level])], shift: i ? -c.length / 2 : c.length / 2, turn: i ? -half : half }));
        const look = (from: Vector3, dir: Vector3) => {
          // in the frame of each car
          const hits = cars.map(({ list, shift, turn }) => {
            const local = from.clone().applyAxisAngle(UP, -turn);
            return hit(list, local.setX(local.x - shift), dir.clone().applyAxisAngle(UP, -turn));
          });
          const first = hits.reduce((a, b) => (b.t < a.t ? b : a));
          assert.ok(first.front, `${name} ${level}: open on the way from ${from.toArray().map((c) => c.toFixed(2)).join()}`);
        };
        for (let x = -0.299; x <= 0.3; x += 0.03) {
          for (let y = 1.2; y < 3.3; y += 0.35) look(new Vector3(x, y, 20), new Vector3(0, 0, -1));
          for (let z = 0.03; z < 1.2; z += 0.2) look(new Vector3(x, 20, z), new Vector3(0, -1, 0));
          // and along the middle of the roof: no step from car to car shows an open end
          look(new Vector3(x + 20, 12, 0.01), new Vector3(-2, -0.8, 0));
          look(new Vector3(x - 20, 12, 0.01), new Vector3(2, -0.8, 0));
        }
      }
    }
  });

  it('have a far cab whose pieces share their edges, under one roof', () => {
    for (const [name, model] of models()) {
      const { far } = model.shapes[0]!;
      const seam = model.cars[0]!.length / 2 - (name.startsWith('regional') ? 3.05 : 4.7);
      const list = [...faces(far)];
      const edges = new Map<string, number>();
      for (const { p } of list.filter(({ p: q }) => q.some((v) => v.x > seam + 0.01))) {
        p.forEach((a, k) => {
          const ends = [a, p[(k + 1) % 3]!];
          // open at the bottom and towards the body
          if (ends.every((v) => v.y < 0.3) || ends.every((v) => v.x < seam + 0.01)) return;
          const key = ends.map((v) => v.toArray().map((c) => c.toFixed(3)).join()).sort().join(' | ');
          edges.set(key, (edges.get(key) ?? 0) + 1);
        });
      }
      for (const [key, n] of edges) assert.equal(n, 2, `${name}: edge ${key}`);
      for (let x = seam + 0.05; x < model.cars[0]!.length / 2 - 0.4; x += 0.13) {
        for (const z of [0.05, 0.4, 0.8]) {
          const up = list.filter((f) => f.flat.y > 1e-9 && hit([f], new Vector3(x, 20, z), new Vector3(0, -1, 0)).t < Infinity);
          assert.ok(up.length <= 1, `${name}: ${up.length} roofs at x ${x.toFixed(2)}, z ${z}`);
        }
      }
    }
  });

  it('refuse to paint a concave outline, which would lose a part of it', () => {
    const m = new TrainMesh();
    m.add([[0, 0, 1], [4, 0, 1], [4, 4, 1], [0, 4, 1]], 1, [0, 0, 1], true);
    assert.throws(() => m.paint('side', [[0, 0], [4, 0], [1, 1], [0, 4]], 2), /convex/);
    m.paint('side', [[0, 0], [4, 0], [4, 0], [0, 4]], 2);
  });

  it('stand on the rail at the real width and height', () => {
    for (const [name, model] of models()) {
      const width = name.startsWith('regional') ? 2.88 : 2.9;
      for (const { near } of model.shapes) {
        const { min, max } = near.boundingBox!;
        assert.ok(min.y >= -0.001 && min.y < 0.03, `${name}: wheels at ${min.y}`);
        assert.ok(Math.abs(max.z - min.z - width) < 0.05 && Math.abs(max.z + min.z) < 1e-4, `${name}: ${max.z - min.z} m wide`);
        if (max.y < 5) assert.ok(max.y > 3.9 && max.y < 4.26, `${name}: ${max.y} m high`);
      }
    }
  });

  it('keep the triangle budget in both levels', () => {
    for (const [name, model] of models()) {
      model.shapes.forEach(({ near, far }, i) => {
        assert.ok(triangles(near) <= (i === 0 ? 4000 : 2000), `${name} ${i}: ${triangles(near)} near`);
        assert.ok(triangles(far) <= 100, `${name} ${i}: ${triangles(far)} far`);
      });
    }
  });

  it('have no broken triangles, and light them from outside', () => {
    for (const [name, model] of models()) {
      for (const g of model.shapes.flatMap((s) => [s.near, s.far])) {
        for (const a of Object.values(g.attributes)) assert.ok((a.array as Float32Array).every(Number.isFinite), name);
        for (const { p, flat, n } of faces(g)) {
          const where = `${name}: ${p.map((v) => v.toArray().map((c) => c.toFixed(3)).join()).join(' | ')}`;
          assert.ok(flat.length() > 1e-9, `no area at ${where}`);
          for (const v of n) {
            assert.ok(Math.abs(v.length() - 1) < 0.01, `normal length at ${where}`);
            assert.ok(v.dot(flat) > 0, `normal against its face at ${where}`);
          }
        }
      }
    }
  });

  it('turn the walls, the roof and the nose outwards', () => {
    for (const [name, model] of models()) {
      for (const { near } of model.shapes) {
        for (const { p, flat } of faces(near)) {
          const m = p[0]!.clone().add(p[1]!).add(p[2]!).divideScalar(3);
          if (Math.abs(m.z) > 1.43 && m.y > 1) assert.ok(flat.z * m.z > 0, `${name}: wall at ${m.toArray()}`);
        }
      }
      // rays from in front of the nose and from above meet a face that looks back at them
      for (const [y, z] of [[1.3, 0.3], [2.3, 0.3], [3, 0.5], [1.8, 0.9]] as const) assert.ok(firstHit(model.shapes[0]!.near, new Vector3(20, y, z), new Vector3(-1, 0, 0)), `${name}: nose at ${y}, ${z}`);
    }
  });

  it('are closed: no light shows through the shell of the end car', () => {
    for (const [name, model] of models()) {
      const { near } = model.shapes[0]!;
      const list = [...faces(near)];
      for (let y = 1.3; y < 3.6; y += 0.137) {
        for (let z = 0.013; z < 0.9; z += 0.091) {
          assert.ok(firstHit(near, new Vector3(20, y, z), new Vector3(-1, 0, 0), list), `${name}: hole at y ${y.toFixed(2)}, z ${z.toFixed(2)}`);
        }
      }
      // from the side, close to where the cab meets the body
      const seam = model.cars[0]!.length / 2 - (name.startsWith('regional') ? 3.05 : 4.7);
      for (const x of [seam - 0.3, seam - 0.001, seam + 0.001, seam + 0.3]) {
        for (let y = 1; y < 3.8; y += 0.0173) assert.ok(firstHit(near, new Vector3(x, y, 20), new Vector3(0, 0, -1), list), `${name}: hole at x ${x.toFixed(3)}, y ${y.toFixed(2)}`);
      }
    }
  });

  it('have the same size in both levels', () => {
    for (const [name, model] of models()) {
      model.shapes.forEach(({ near, far }, i) => {
        const [a, b] = [near.boundingBox!, far.boundingBox!];
        for (const k of ['x', 'z'] as const) assert.ok(Math.abs(a.min[k] - b.min[k]) < 0.25 && Math.abs(a.max[k] - b.max[k]) < 0.25, `${name} ${i}: ${k}`);
        assert.ok(Math.abs(a.max.y - b.max.y) < 0.1, `${name} ${i}: top ${a.max.y} and ${b.max.y}`);
      });
    }
  });

  it('share the shapes between trains, frozen, and take a colour set of the other kind as the standard one', () => {
    const { shapes } = trainModel('regional');
    assert.equal(shapes, trainModel('regional', { cars: 6 }).shapes);
    assert.notEqual(shapes, trainModel('regional', { colors: 'classic' }).shapes);
    assert.equal(trainModel('long-distance', { colors: 'classic' }).shapes, trainModel('long-distance').shapes);
    assert.ok([shapes, ...shapes, ...shapes.flatMap((s) => [s.near.attributes, s.far.attributes])].every(Object.isFrozen));
    // the list of cars is each caller's own
    assert.notEqual(trainModel('regional').cars, trainModel('regional').cars);
  });

  it('are released together, and built again after that', () => {
    const { shapes } = trainModel('regional');
    let released = 0;
    for (const g of shapes.flatMap((s) => [s.near, s.far])) (g as BufferGeometry).addEventListener('dispose', () => released++);
    disposeTrainModels();
    assert.equal(released, 6);
    assert.notEqual(trainModel('regional').shapes, shapes);
  });
});

const UP = new Vector3(0, 1, 0);

/** Whether the first face on the ray looks back at its start. */
const firstHit = (g: BufferGeometry, from: Vector3, dir: Vector3, list = [...faces(g)]): boolean => hit(list, from, dir).front;

/** The first face on the ray: how far away, and whether it looks back at the start. */
function hit(list: Iterable<{ p: Vector3[]; flat: Vector3 }>, from: Vector3, dir: Vector3): { t: number; front: boolean } {
  let best = Infinity;
  let front = false;
  for (const { p, flat } of list) {
    const toward = flat.dot(dir);
    if (Math.abs(toward) < 1e-12) continue;
    const t = p[0]!.clone().sub(from).dot(flat) / toward;
    if (t < 0 || t >= best) continue;
    const at = from.clone().addScaledVector(dir, t);
    if (p.every((a, k) => p[(k + 1) % 3]!.clone().sub(a).cross(at.clone().sub(a)).dot(flat) >= -1e-9)) {
      best = t;
      front = toward < 0;
    }
  }
  return { t: best, front };
}
