import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LV95, tmercConverter, type Converter } from './crs.ts';
import { localToWgs84, wgs84ToLocal, type LocalFrame } from './tmerc.ts';

/** A fictional square in the Atlantic, as in the importer's tests. */
const FRAME: LocalFrame = { kind: 'tmerc', lat0: 40, lon0: -30, e0: 5_500_000, n0: 5_200_000 };

/** The largest distance, m, between points of the grid and the same points converted to WGS84 and back. */
const roundTrip = (c: Converter, points: readonly (readonly [number, number])[]): number => Math.max(...points.map(([e, n]) => {
  const p = c.fromWgs84(c.toWgs84({ e, n }));
  return Math.hypot(p.e - e, p.n - n);
}));

test('the transverse Mercator converter goes there and back and matches its frame', () => {
  const c = tmercConverter(FRAME);
  assert.ok(roundTrip(c, [[5_500_000, 5_200_000], [5_492_000, 5_208_000], [5_530_000, 5_170_000]]) < 1e-3);
  assert.deepEqual(c.toWgs84({ e: 5_503_000, n: 5_197_000 }), localToWgs84(FRAME, { e: 5_503_000, n: 5_197_000 }));
  assert.deepEqual(c.fromWgs84({ lat: 40.01, lon: -30.02 }), wgs84ToLocal(FRAME, { lat: 40.01, lon: -30.02 }));
  assert.deepEqual(c.frame, FRAME);
  const mine = { ...FRAME };
  const kept = tmercConverter(mine);
  mine.lon0 = -29;
  assert.deepEqual(kept.frame, FRAME);
  assert.deepEqual(kept.fromWgs84({ lat: 40, lon: -30 }), c.fromWgs84({ lat: 40, lon: -30 }));
});

test('the LV95 converter goes there and back and names no frame', () => {
  // the swisstopo formulas are good to about a metre each way, so up to two there and back at the edge of the country
  assert.ok(roundTrip(LV95, [[2_600_000, 1_200_000], [2_700_000, 1_100_000], [2_500_000, 1_150_000], [2_800_000, 1_250_000]]) < 2);
  const g = LV95.toWgs84({ e: 2_600_000, n: 1_200_000 });
  assert.ok(Math.abs(g.lon - 7.438633) < 1e-4 && Math.abs(g.lat - 46.951083) < 1e-4, JSON.stringify(g));
  assert.equal(LV95.frame, undefined);
});

test('converters of other grids have other ids', () => {
  const ids = [LV95, tmercConverter(FRAME), tmercConverter({ ...FRAME, lon0: -29 }), tmercConverter({ ...FRAME, k0: 0.9996 })].map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(tmercConverter({ ...FRAME }).id, tmercConverter(FRAME).id);
});
