import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BEACON, Beacons, beaconOpacity, ringGeometry, shownBeacons } from './beacon.ts';

describe('checkpoint beacons', () => {
  it('show only the next checkpoint and a hint of the one after', () => {
    assert.deepEqual(shownBeacons(0, 7), [
      { index: 0, role: 'gate' },
      { index: 1, role: 'after' },
    ]);
    assert.deepEqual(shownBeacons(3, 7), [
      { index: 3, role: 'next' },
      { index: 4, role: 'after' },
    ]);
    assert.deepEqual(shownBeacons(6, 7), [{ index: 6, role: 'next' }]);
    assert.deepEqual(shownBeacons(7, 7), [], 'nothing after the finish');
    assert.deepEqual(shownBeacons(0, 0), [], 'nothing without a run');
  });

  it('pulse softly and fade near the camera and far away', () => {
    const at = (d: number, t = 0) => beaconOpacity('next', d, t);
    const values = Array.from({ length: 16 }, (_, i) => at(100, (i * BEACON.pulse) / 16));
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    assert.ok(hi > lo * 1.3 && lo > hi * 0.5, `a soft pulse (${lo.toFixed(2)}–${hi.toFixed(2)})`);
    assert.ok(at(5) < at(100) * 0.3, 'faint when the camera is at it');
    assert.ok(at(2000) < at(100) * 0.5 && at(2000) > 0, 'fainter far away, still there');
    assert.ok(beaconOpacity('after', 100, 0) < at(100) / 2, 'the hint is faint');
    for (const d of [0, 10, 100, 1000, 5000]) assert.ok(at(d) <= 1 && at(d) >= 0);
  });

  it('drape the ring on the ground, above it everywhere', () => {
    const ground = (x: number, z: number) => 100 + 0.3 * x + 0.1 * z;
    const g = ringGeometry(10, -20, 9, ground);
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const lift = pos.getY(i) - ground(pos.getX(i), pos.getZ(i));
      assert.ok(Math.abs(lift - BEACON.ringLift) < 1e-4, `vertex ${i} lift ${lift}`);
      const r = Math.hypot(pos.getX(i) - 10, pos.getZ(i) + 20);
      assert.ok(r > 9 - BEACON.ringWidth - 1e-4 && r < 9 + 1e-4);
    }
    // faces up, so the ring shows from above with any culling
    const idx = g.getIndex()!;
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      const ux = pos.getX(b) - pos.getX(a), uz = pos.getZ(b) - pos.getZ(a);
      const vx = pos.getX(c) - pos.getX(a), vz = pos.getZ(c) - pos.getZ(a);
      assert.ok(uz * vx - ux * vz > 0, `triangle ${t / 3} faces up`);
    }
  });

  it('make one beacon per checkpoint and show two at most', () => {
    const b = new Beacons();
    const pts = [0, 1, 2, 3].map((i) => ({ x: i * 100, z: 0, yaw: 0 }));
    b.setRun(pts, 9, () => 50);
    assert.equal(b.group.children.length, 4);
    b.show(1);
    assert.deepEqual(
      b.group.children.map((c) => c.visible),
      [false, true, true, false],
    );
    b.animate(0, 0, 0);
    b.show(4);
    assert.ok(b.group.children.every((c) => !c.visible));
    b.setRun([], 9, () => 0);
    assert.equal(b.group.children.length, 0);
  });
});
