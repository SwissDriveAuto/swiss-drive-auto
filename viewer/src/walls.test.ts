import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three';
import type { WallExtras, WallKind } from '../../tools/map/world/walls-format.ts';
import { collideBody, type DriveVehicle } from './vehicle.ts';
import { WallBarriers, wallExtras } from './walls.ts';

/** A wall 0.4 m thick along x from 0 to `length`, its middle on z = 0, from −1 to `top` m: both sides, as the build writes them. */
function wall(top = 1, length = 40): BufferGeometry {
  const p: number[] = [];
  const index: number[] = [];
  // the south side is seen from z > 0 with a in the west, the north side the other way round
  for (const [a, b, z] of [[0, length, 0.2], [length, 0, -0.2]] as const) {
    const n = p.length / 3;
    p.push(a, -1, z, b, -1, z, b, top, z, a, top, z);
    index.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setIndex(index);
  return g;
}
const extrasOf = (walls: WallKind): WallExtras => ({ kind: 'walls', tile: '0_0', walls, sides: 2 });
function barriers(top?: number, kind: WallKind = 'wall'): WallBarriers {
  const w = new WallBarriers();
  w.addTile('0_0', [{ extras: extrasOf(kind), mesh: new Mesh(wall(top)) }]);
  return w;
}

describe('the walls beside the roads', () => {
  it('push a vehicle out on the side where it is, and nobody who does not touch them', () => {
    const w = barriers();
    const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-5, `${a} ${b}`);
    near(w.push(10, 0, 1, 0.9)!.z, 0.1);
    near(w.push(10, 0, -1, 0.9)!.z, -0.1);
    assert.equal(w.push(10, 0, 1.2, 0.9), undefined);
    // nothing past the end but the round corner
    assert.equal(w.push(41, 0, 0.2, 0.9), undefined);
    const end = w.push(40.5, 0, 0.5, 0.9)!;
    assert.ok(end.x > 0 && end.z > 0);
  });

  it('stop only what is as high as they are', () => {
    const w = barriers(1);
    assert.equal(w.push(10, 1, 0.8, 0.9), undefined, 'over it');
    assert.equal(w.push(10, 0.8, 0.8, 0.9), undefined, 'a step down');
    assert.equal(w.push(10, -4, 0.8, 0.9), undefined, 'under it');
    assert.ok(w.push(10, 0.5, 0.8, 0.9));
  });

  it('hold at any speed, and let the vehicle slide along', () => {
    const w = barriers();
    // 12 m in one step across the wall
    const p = w.push(16, 0, -6, 0.9, 6, -12)!;
    assert.ok(-6 + p.z > 1, 'back on its side');
    const env = { groundAt: () => 0, surfaceAt: () => 'paved' as const, railPush: w.push.bind(w) };
    const v = { position: new Vector3(4, 0, 2), yaw: -Math.PI / 2, vx: 30, vz: -8, hit: false } as unknown as DriveVehicle;
    let least = Infinity;
    for (let i = 0; i < 100; i++) {
      const { x, z } = v.position;
      v.position.x += v.vx / 120;
      v.position.z += v.vz / 120;
      collideBody(v, env, x, z, new Vector3(), new Vector3(), { bodyLow: 0.3, bodyRadius: 0.9 }, [1.2, -1.2], 0.1);
      least = Math.min(least, v.position.z);
      // steers into the wall again and again
      v.vz -= 0.1;
    }
    assert.ok(least > 1.05, `${least}`);
    assert.ok(v.vx > 24, `it keeps its speed: ${v.vx}`);
  });

  it('follow the rules of the obstacles, a walker only whether they are there', () => {
    const w = barriers(1, 'island');
    const foot = [new Vector3(10, 0.25, 0.4), new Vector3(10, 1.35, 0.4), 0.25] as const;
    w.setRule('island', { share: 1, solid: false });
    assert.equal(w.push(10, 0, 1, 0.9), undefined);
    assert.ok(w.pushOut(...foot));
    w.setRule('island', { share: 0, solid: false });
    assert.equal(w.pushOut(...foot), undefined);
    assert.equal(w.isShown('island'), false);
    w.setRule('island', { share: 1, solid: true });
    assert.ok(w.push(10, 0, 1, 0.9));
    w.removeTile('0_0');
    assert.equal(w.push(10, 0, 1, 0.9), undefined);
  });

  it('and the guardrails beside a road, 0.1 m thick, hold a fast vehicle on both sides', () => {
    const g = wall(0.75);
    const at = g.getAttribute('position');
    for (let i = 0; i < at.count; i++) at.setZ(i, Math.sign(at.getZ(i)) * 0.05);
    const w = new WallBarriers();
    w.addTile('0_0', [{ extras: { ...extrasOf('barrier'), pieces: [{ side: 0, kind: 'guardrail' }] }, mesh: new Mesh(g) }]);
    for (const side of [1, -1]) assert.ok(side * (-side * 1 + w.push(20, 0, -side, 0.9, 0, -side * 2.5)!.z) > 0.9, `${side}`);
    w.setRule('barrier', { share: 1, solid: false });
    assert.equal(w.push(20, 0, 0.5, 0.9), undefined);
  });

  it('leave out a kind of a later version', () => {
    const o = new Mesh();
    o.userData = extrasOf('wall');
    assert.equal(wallExtras(o)?.walls, 'wall');
    o.userData = { ...extrasOf('wall'), walls: 'drawbridge' };
    assert.equal(wallExtras(o), undefined);
  });
});
