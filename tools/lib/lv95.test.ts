import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lv95ToWgs84, wgs84ToLv95 } from './lv95.ts';

test('LV95 origin converts to the published WGS84 reference', () => {
  const p = lv95ToWgs84({ e: 2600000, n: 1200000 });
  assert.ok(Math.abs(p.lon - 7.438633) < 1e-4, `lon ${p.lon}`);
  assert.ok(Math.abs(p.lat - 46.951083) < 1e-4, `lat ${p.lat}`);
});

test('round trip stays within a few metres', () => {
  for (const [e, n] of [
    [2500000, 1100000],
    [2700000, 1250000],
    [2800000, 1150000],
  ] as const) {
    const back = wgs84ToLv95(lv95ToWgs84({ e, n }));
    assert.ok(Math.hypot(back.e - e, back.n - n) < 3, `${e},${n} -> ${back.e},${back.n}`);
  }
});
