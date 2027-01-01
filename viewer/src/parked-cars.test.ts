import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, Vector3, type BufferGeometry } from 'three';
import { bodyOf, CAR_BODIES, carGeometry, carMaterial } from './parked-cars.ts';

const boxOf = (g: BufferGeometry): Box3 => new Box3().setFromBufferAttribute(g.getAttribute('position') as never);
const triangles = (g: BufferGeometry): number => g.index!.count / 3;

test('every kind of car stands on its wheels and fits the same place, near and far', () => {
  for (const [kind] of CAR_BODIES) {
    const near = carGeometry(kind);
    const box = boxOf(near);
    const size = box.getSize(new Vector3());
    assert.ok(Math.abs(box.min.y) < 0.01 && box.max.y > 1.4 && box.max.y < 1.85, `${kind}: ${box.min.y} … ${box.max.y}`);
    // (with its mirrors)
    assert.ok(size.x > 1.75 && size.x < 2.05 && size.z > 4.05 && size.z < 4.15, `${kind}: ${size.x} × ${size.z}`);
    assert.ok(Math.abs(box.max.x + box.min.x) < 1e-6 && Math.abs(box.max.z + box.min.z) < 0.01);
    assert.ok(triangles(near) < 2200);
    const far = carGeometry(kind, true);
    const small = boxOf(far);
    assert.ok(triangles(far) < triangles(near) / 7, `${kind}: ${triangles(far)}`);
    assert.ok(Math.abs(small.max.y - box.max.y) < 0.03 && Math.abs(small.max.z - box.max.z) < 0.01 && Math.abs(small.min.y) < 0.04);
  }
});

test('the shapes face outwards, and every corner has its place in the picture', () => {
  const [a, b, c, n, m] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  for (const [kind] of CAR_BODIES)
    for (const far of [false, true]) {
      const g = carGeometry(kind, far);
      const [position, normal, uv] = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('uv')];
      for (let i = 0; i < uv.count; i++) {
        assert.ok(uv.getX(i) > 0 && uv.getX(i) < 1 && uv.getY(i) > 0 && uv.getY(i) < 1, `${kind}: ${uv.getX(i)} ${uv.getY(i)}`);
        assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 1e-3);
      }
      const index = g.index!;
      let inside = 0;
      for (let i = 0; i < index.count; i += 3) {
        const [p, q, r] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
        a.fromBufferAttribute(position as never, p);
        b.fromBufferAttribute(position as never, q);
        c.fromBufferAttribute(position as never, r);
        n.crossVectors(b.sub(a), c.sub(a));
        // the side that is drawn is the one that the light falls on
        m.set(0, 0, 0);
        for (const k of [p, q, r]) m.add(new Vector3().fromBufferAttribute(normal as never, k));
        if (n.dot(m) < 0) inside++;
      }
      assert.ok(inside / (index.count / 3) < 0.01, `${kind}${far ? ', far' : ''}: ${inside} triangles look inwards`);
    }
});

test('the kinds are as common as they say, and without a canvas the cars have one plain material', () => {
  assert.ok(Math.abs(CAR_BODIES.reduce((n, [, share]) => n + share, 0) - 1) < 1e-9);
  const count = new Map<string, number>();
  for (let i = 0; i < 1000; i++) count.set(bodyOf((i + 0.5) / 1000), (count.get(bodyOf((i + 0.5) / 1000)) ?? 0) + 1);
  for (const [body, share] of CAR_BODIES) assert.ok(Math.abs(count.get(body)! / 1000 - share) < 0.002, body);
  assert.equal(carMaterial().map, null);
});
