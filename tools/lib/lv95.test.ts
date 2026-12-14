import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lv95ToWgs84, wgs84ToLv95 } from './lv95.ts';

test('LV95 origin converts to the published WGS84 reference', () => {
  const p = lv95ToWgs84({ e: 2600000, n: 1200000 });
  assert.ok(Math.abs(p.lon - 7.438633) < 1e-4, `lon ${p.lon}`);
  assert.ok(Math.abs(p.lat - 46.951083) < 1e-4, `lat ${p.lat}`);
});

test('LV95 to WGS84 matches the published swisstopo numerical example', () => {
  // swisstopo, "Approximate formulas for the transformation between Swiss projection coordinates and WGS84" (2016), §2.4:
  // E 2 700 000, N 1 100 000 -> lambda' 3.14297976, phi' 16.57588564, i.e. 8° 43' 49.80" E, 46° 02' 38.86" N
  const p = lv95ToWgs84({ e: 2700000, n: 1100000 });
  assert.ok(Math.abs(p.lon - (3.14297976 * 100) / 36) < 1e-8, `lon ${p.lon}`);
  assert.ok(Math.abs(p.lat - (16.57588564 * 100) / 36) < 1e-8, `lat ${p.lat}`);
  const dms = (d: number, m: number, s: number) => d + m / 60 + s / 3600;
  // within 0.12" of the reference (8° 43' 49.79", 46° 02' 38.87")
  assert.ok(Math.abs(p.lon - dms(8, 43, 49.79)) < 0.12 / 3600);
  assert.ok(Math.abs(p.lat - dms(46, 2, 38.87)) < 0.08 / 3600);
});

test('WGS84 to LV95 matches the published swisstopo numerical example', () => {
  // the same document, §1.4: 46° 02' 38.87" N, 8° 43' 49.79" E -> E 2 699 999.76, N 1 099 999.97
  const p = wgs84ToLv95({ lat: 46 + 2 / 60 + 38.87 / 3600, lon: 8 + 43 / 60 + 49.79 / 3600 });
  assert.ok(Math.abs(p.e - 2699999.76) < 0.01, `e ${p.e}`);
  assert.ok(Math.abs(p.n - 1099999.97) < 0.01, `n ${p.n}`);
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
