import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BEACON, beaconOpacity } from './beacon.ts';

describe('checkpoint beacons', () => {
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
});
