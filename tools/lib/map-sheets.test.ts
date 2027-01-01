import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sheetNumber, sheetRect, sheetsAround, sheetsIn } from './map-sheets.ts';

test('a sheet number is read from names, also beside a year and a month', () => {
  assert.equal(sheetNumber('swissbuildings3d_2_2024-05_1264-43_2056_5728.dxf.zip'), '1264-43');
  assert.equal(sheetNumber('swissbuildings3d_3_0_2023_1264-22'), '1264-22');
  assert.equal(sheetNumber('osm_buildings_2592-1200.citygml.zip'), undefined);
});

test('a sheet lies where its number says', () => {
  assert.deepEqual(sheetRect('1264-21'), { minE: 2558750, minN: 1143000, maxE: 2563125, maxN: 1146000 });
  assert.deepEqual(sheetRect('1353-21'), { minE: 2716250, minN: 1095000, maxE: 2720625, maxN: 1098000 });
  for (const none of ['2024-05', '9999-15', '0999-11', '1264']) assert.equal(sheetRect(none), undefined, none);
});

test('the sheets of a rectangle and around a sheet', () => {
  const r = sheetRect('1264-21')!;
  assert.deepEqual(sheetsIn(r), ['1264-21']);
  assert.deepEqual(sheetsIn({ ...r, maxE: r.maxE + 1, minN: r.minN - 1 }), ['1264-21', '1264-22', '1264-23', '1264-24']);
  assert.deepEqual(sheetsAround('1264-21'), ['1244-34', '1244-43', '1244-44', '1264-12', '1264-22', '1264-14', '1264-23', '1264-24']);
  assert.deepEqual(sheetsAround('9999-99'), []);
  // the numbers end at N 1062000, and there is no sheet south of it
  const south = { minE: 2720000, maxE: 2720500, minN: 1061000, maxN: 1063000 };
  assert.deepEqual(sheetsIn(south), ['1393-43']);
  assert.deepEqual(sheetsIn({ ...south, maxN: 1062000 }), []);
});
