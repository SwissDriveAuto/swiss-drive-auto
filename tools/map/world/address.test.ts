/**
 * Tests of the address layer with invented streets, numbers and places at
 * fictional coordinates (E 2'600'000 / N 1'200'000).
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { gpkgLine, gpkgPoint, gpkgPolygon } from '../test-helpers.ts';
import { ADDRESS_FIELDS, EXIT_FIELDS, ROAD_FIELDS } from './address-format.ts';
import { addressParser, buildAddressTiles, readAddresses, readAddressRoads, readExits, readLocalities, routeRef, splitCsvLine, type AddressInput } from './address.ts';
import { deltaDecode, NAV_CLASSES } from './nav-format.ts';

const E = 2600000;
const N = 1200000;
const origin = { e0: E + 500, n0: N + 500 };
const HEADER = 'ADR_EGAID;STR_ESID;BDG_EGID;ADR_EDID;STN_LABEL;ADR_NUMBER;BDG_CATEGORY;BDG_NAME;ZIP_LABEL;COM_FOSNR;COM_NAME;COM_CANTON;ADR_STATUS;ADR_OFFICIAL;ADR_MODIFIED;ADR_EASTING;ADR_NORTHING';
const row = (street: string, number: string, status: string, e: number, n: number) => `1;2;3;0;${street};${number};residential;;9999 Testville;1;Testville;XX;${status};true;01.01.2026;${e};${n}`;

describe('route numbers', () => {
  it('signs motorways with their A and E numbers and main roads with theirs', () => {
    assert.equal(
      routeRef([
        { objektart: 'Nationalstrasse', routennummer: 'N9' },
        { objektart: 'Europastrasse', routennummer: 'E99' },
        { objektart: 'HLS Bund', routennummer: 'A9' },
      ]),
      'A9 · E99',
    );
    assert.equal(routeRef([{ objektart: 'Hauptstrasse A', routennummer: '12' }]), '12');
    assert.equal(routeRef([{ objektart: 'HLS Kanton', routennummer: null }]), undefined);
    assert.equal(routeRef([]), undefined);
  });
});

describe('the address CSV', () => {
  it('splits quoted fields', () => {
    assert.deepEqual(splitCsvLine('a;"b;c";"say ""hi""";;d'), ['a', 'b;c', 'say "hi"', '', 'd']);
    assert.deepEqual(splitCsvLine('x'), ['x']);
    assert.deepEqual(splitCsvLine('x;'), ['x', '']);
  });

  it('keeps built addresses with a number inside the rectangle', () => {
    const parse = addressParser(`﻿${HEADER}`, { minE: E, minN: N, maxE: E + 1000, maxN: N + 1000 });
    assert.deepEqual(parse(row('Invented Lane', '7a', 'real', E + 10.5, N + 20.25)), { street: 'Invented Lane', number: '7a', place: '9999 Testville', e: E + 10.5, n: N + 20.25, egid: 3 });
    assert.equal(parse(row('Invented Lane', '8', 'planned', E + 10, N + 20)), undefined);
    assert.equal(parse(row('Invented Lane', '', 'real', E + 10, N + 20)), undefined);
    assert.equal(parse(row('Invented Lane', '9', 'real', E + 2000, N + 20)), undefined);
    assert.throws(() => addressParser('A;B', { minE: 0, minN: 0, maxE: 1, maxN: 1 }), /columns/);
  });

  it('streams the CSV out of its zip', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vt-addr-'));
    try {
      const csv = [HEADER, row('Invented Lane', '1', 'real', E + 100, N + 100), row('"Quoted; Street"', '2', 'real', E + 110, N + 100), row('Far Road', '3', 'real', E + 9000, N + 100), ''].join('\r\n');
      const file = path.join(dir, 'addresses.csv.zip');
      await writeFile(file, zipSync({ 'addresses.csv': [strToU8(csv), { level: 6 }] }));
      const list = await readAddresses(file, { minE: E, minN: N, maxE: E + 1000, maxN: N + 1000 });
      assert.deepEqual(
        list.map((a) => `${a.street} ${a.number}`),
        ['Invented Lane 1', 'Quoted; Street 2'],
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('address tiles', () => {
  const input: AddressInput = {
    addresses: [
      { street: 'Invented Lane', number: '1', place: '9999 Testville', e: E + 100, n: N + 900 },
      { street: 'Invented Lane', number: '3', place: '9999 Testville', e: E + 1100, n: N + 900 },
      { street: 'Outside Road', number: '5', place: '9999 Testville', e: E + 5000, n: N + 900 },
    ],
    roads: [{ cls: 'road4', name: 'Invented Lane', area: 'Testville', points: [E + 50, N + 950, 400, E + 1500, N + 950, 400] }],
    exits: [{ kind: 'exit', number: '42', name: 'Testville', e: E + 300, n: N + 300 }],
    localities: [{ name: 'Testville', ring: [[E + 800, N + 800], [E + 1200, N + 800], [E + 1200, N + 990], [E + 800, N + 990]] }],
  };
  const tiles = buildAddressTiles(input, { originE: E, originN: N + 1000, size: 1000 }, { minE: E, minN: N, maxE: E + 2000, maxN: N + 1000 }, origin);

  it('sorts addresses, roads, exits and areas into 1 km tiles, roads and areas cut at the edge', () => {
    assert.deepEqual([...tiles.keys()].sort(), ['0_0', '1_0']);
    const a = tiles.get('0_0')!.tile;
    const b = tiles.get('1_0')!.tile;
    assert.equal(a.x0, -500);
    assert.equal(a.z0, -500);
    assert.equal(a.addresses.length / ADDRESS_FIELDS, 1);
    assert.equal(b.addresses.length / ADDRESS_FIELDS, 1);
    const [x, z, street, number, place] = a.addresses;
    assert.deepEqual([x, z, a.names[street!], a.names[number!], a.names[place!]], [1000, 1000, 'Invented Lane', '1', '9999 Testville']);
    assert.equal(a.exits.length / EXIT_FIELDS, 1);
    assert.equal(a.names[a.exits[3]!], '42');
    // the road is cut at E + 1000: one piece in each tile, from the line start to the edge
    assert.equal(a.roads.length / ROAD_FIELDS, 1);
    assert.equal(NAV_CLASSES[a.roads[0]!], 'road4');
    assert.equal(a.names[a.roads[1]!], 'Invented Lane');
    assert.equal(a.roads[2], -1);
    assert.equal(a.names[a.roads[3]!], 'Testville');
    assert.deepEqual([...deltaDecode(a.roadGeom, 2)], [500, 500, 10000, 500]);
    assert.equal(b.roads.length / ROAD_FIELDS, 1);
    assert.equal(a.localities.length, 1);
    assert.equal(b.localities.length, 1);
    assert.equal(a.names[a.localities[0]![0]!], 'Testville');
  });
});

describe('reading swissTLM3D', () => {
  it('reads road names, municipalities, route numbers, exits and settlement areas', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vt-addr-gpkg-'));
    try {
      const file = path.join(dir, 'tlm.gpkg');
      const db = new DatabaseSync(file);
      const table = (name: string, cols: string) => db.exec(`CREATE TABLE ${name} (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB${cols}); CREATE VIRTUAL TABLE rtree_${name}_geom USING rtree(id, minx, maxx, miny, maxy);`);
      const add = (name: string, cols: string[], values: unknown[], blob: Uint8Array, box: number[]) => {
        const r = db.prepare(`INSERT INTO ${name} (geom${cols.map((c) => `, ${c}`).join('')}) VALUES (?${cols.map(() => ', ?').join('')})`).run(blob, ...(values as string[]));
        db.prepare(`INSERT INTO rtree_${name}_geom VALUES (?, ?, ?, ?, ?)`).run(r.lastInsertRowid, box[0]!, box[1]!, box[2]!, box[3]!);
      };
      table('tlm_strassen_strasse', ', uuid TEXT, objektart TEXT, belagsart TEXT, richtungsgetrennt TEXT, strassenname TEXT');
      add('tlm_strassen_strasse', ['uuid', 'objektart', 'belagsart', 'strassenname'], ['{r1}', '4m Strasse', 'Hart', 'Invented Lane'], gpkgLine([[E, N, 400], [E + 100, N, 400]]), [E, E + 100, N, N]);
      add('tlm_strassen_strasse', ['uuid', 'objektart', 'belagsart', 'richtungsgetrennt'], ['{r2}', 'Autobahn', 'Hart', 'Wahr'], gpkgLine([[E, N + 50, 400], [E + 100, N + 50, 400]]), [E, E + 100, N + 50, N + 50]);
      db.exec('CREATE TABLE tlm_strassen_strassenname_strasse (id INTEGER PRIMARY KEY, tlm_strasse_uuid TEXT, tlm_strassenname_uuid TEXT); CREATE TABLE tlm_strassen_strassenname (id INTEGER PRIMARY KEY, uuid TEXT, name TEXT, gdename TEXT);');
      db.prepare('INSERT INTO tlm_strassen_strassenname_strasse (tlm_strasse_uuid, tlm_strassenname_uuid) VALUES (?, ?)').run('{r1}', '{s1}');
      db.prepare('INSERT INTO tlm_strassen_strassenname (uuid, name, gdename) VALUES (?, ?, ?)').run('{s1}', 'Invented Lane', 'Testville');
      db.exec('CREATE TABLE tlm_strassen_strassenroute (id INTEGER PRIMARY KEY, uuid TEXT, objektart TEXT, routennummer TEXT); CREATE TABLE tlm_strassen_strassenroute_strasse (id INTEGER PRIMARY KEY, tlm_strasse_uuid TEXT, tlm_strassenroute_uuid TEXT);');
      for (const [uuid, kind, num] of [['{a}', 'HLS Bund', 'A9'], ['{e}', 'Europastrasse', 'E99'], ['{n}', 'Nationalstrasse', 'N9']]) {
        db.prepare('INSERT INTO tlm_strassen_strassenroute (uuid, objektart, routennummer) VALUES (?, ?, ?)').run(uuid!, kind!, num!);
        db.prepare('INSERT INTO tlm_strassen_strassenroute_strasse (tlm_strasse_uuid, tlm_strassenroute_uuid) VALUES (?, ?)').run('{r2}', uuid!);
      }
      table('tlm_strassen_aus_einfahrt', ', objektart TEXT, name TEXT, nummer TEXT');
      add('tlm_strassen_aus_einfahrt', ['objektart', 'name', 'nummer'], ['Ausfahrt', 'Testville', '42'], gpkgPoint(E + 10, N + 50, 400), [E + 10, E + 10, N + 50, N + 50]);
      add('tlm_strassen_aus_einfahrt', ['objektart', 'name', 'nummer'], ['Einfahrt', null, 'k_W'], gpkgPoint(E + 20, N + 50, 400), [E + 20, E + 20, N + 50, N + 50]);
      table('tlm_namen_siedlungsname', ', objektart TEXT, name TEXT');
      add('tlm_namen_siedlungsname', ['objektart', 'name'], ['Ort', 'Testville'], gpkgPolygon([[[E, N], [E + 300, N], [E + 300, N + 300], [E, N + 300], [E, N]]]), [E, E + 300, N, N + 300]);
      add('tlm_namen_siedlungsname', ['objektart', 'name'], ['Quartierteil', 'Small Part'], gpkgPolygon([[[E, N], [E + 30, N], [E + 30, N + 30], [E, N]]]), [E, E + 30, N, N + 30]);
      db.close();

      const rect = { minE: E - 10, minN: N - 10, maxE: E + 400, maxN: N + 400 };
      assert.deepEqual(
        readAddressRoads(file, rect).map((r) => [r.cls, r.name, r.ref, r.area]),
        [
          ['road4', 'Invented Lane', undefined, 'Testville'],
          ['motorway', undefined, 'A9 · E99', undefined],
        ],
      );
      assert.deepEqual(readExits(file, rect), [{ kind: 'exit', number: '42', name: 'Testville', e: E + 10, n: N + 50 }]);
      assert.deepEqual(
        readLocalities(file, rect).map((l) => l.name),
        ['Testville'],
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
