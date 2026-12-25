import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { FIXTURE_PLACE_NAMES, gpkgPoint, gpkgPolygon, writePlacesGpkg } from '../map/test-helpers.ts';
import { PLACE_KINDS } from '../map/world/nav-format.ts';
import { PLACE_OVERVIEW_ORIGIN } from './place-overview.ts';
import { buildCountryPlaces, chainLines, decodeLine, encodeLine, populationRank } from './overview.ts';

test('chainLines joins lines that meet end to end, in either direction', () => {
  const out = chainLines([
    [0, 0, 1, 0],
    [2, 0, 1, 0], // reversed, meets the end of the first
    [5, 5, 6, 6], // apart
    [0, 0, -1, 0], // meets the start of the first
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], [-1, 0, 0, 0, 1, 0, 2, 0]);
  assert.deepEqual(out[1], [5, 5, 6, 6]);
});

test('chainLines drops repeated points and lines of one point', () => {
  assert.deepEqual(chainLines([[3, 3, 3, 3], [0, 0, 0, 0, 1, 1]]), [[0, 0, 1, 1]]);
});

test('delta encoding round-trips', () => {
  const l = [120, 340, 125, 338, 90, 400];
  assert.deepEqual(encodeLine(l), [120, 340, 5, -2, -35, 62]);
  assert.deepEqual(decodeLine(encodeLine(l)), l);
});

test('the country places: municipalities as towns by population, at their settlement point or middle; no city district parts or hamlets', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'country-places-'));
  try {
    const tlm = path.join(dir, 'tlm.gpkg');
    writePlacesGpkg(tlm);
    // a hamlet and a city district part, both left out
    const t = new DatabaseSync(tlm);
    const add = t.prepare('INSERT INTO tlm_namen_siedlungsname_zentrum (geom, objektart, name, einwohnerkategorie) VALUES (?, ?, ?, ?)');
    const idx = t.prepare('INSERT INTO rtree_tlm_namen_siedlungsname_zentrum_geom VALUES (?, ?, ?, ?, ?)');
    idx.run(add.run(gpkgPoint(2600200, 1200200, 0), 'Ort', 'Kleinweiler', '< 20').lastInsertRowid, 2600200, 2600200, 1200200, 1200200);
    idx.run(add.run(gpkgPoint(2600300, 1200300, 0), 'Quartierteil', 'Unterfeld', '100 bis 999').lastInsertRowid, 2600300, 2600300, 1200300, 1200300);
    t.close();
    // two fictional municipalities: one named like a settlement point inside it, one (a city) without such a point
    const b = path.join(dir, 'boundaries.gpkg');
    const db = new DatabaseSync(b);
    db.exec("CREATE TABLE tlm_hoheitsgebiet (id INTEGER PRIMARY KEY, geom BLOB, objektart TEXT, icc TEXT, name TEXT, einwohnerzahl INTEGER, kantonsnummer INTEGER)");
    const m = db.prepare("INSERT INTO tlm_hoheitsgebiet (geom, objektart, icc, name, einwohnerzahl) VALUES (?, 'Gemeindegebiet', 'CH', ?, ?)");
    m.run(gpkgPolygon([[[2600000, 1200000], [2601000, 1200000], [2601000, 1201000], [2600000, 1201000], [2600000, 1200000]]]), FIXTURE_PLACE_NAMES[0], 1500);
    m.run(gpkgPolygon([[[2602000, 1200000], [2604000, 1200000], [2604000, 1202000], [2602000, 1202000], [2602000, 1200000]]]), 'Grossstadt', 120000);
    db.close();
    const file = buildCountryPlaces(b, tlm);
    assert.deepEqual(file.origin, PLACE_OVERVIEW_ORIGIN);
    const named = (n: string) => file.places.filter((p) => p[0] === n);
    const town = PLACE_KINDS.indexOf('town');
    // at the settlement point of its name, ranked by its population, listed once
    assert.deepEqual(named(FIXTURE_PLACE_NAMES[0]), [[FIXTURE_PLACE_NAMES[0], town, 2600500 - PLACE_OVERVIEW_ORIGIN.e0, PLACE_OVERVIEW_ORIGIN.n0 - 1200500, populationRank(1500)]]);
    // the city at its middle, top rank
    assert.deepEqual(named('Grossstadt'), [['Grossstadt', town, 2603000 - PLACE_OVERVIEW_ORIGIN.e0, PLACE_OVERVIEW_ORIGIN.n0 - 1201000, 8]]);
    assert.equal(named('Kleinweiler').length, 0);
    assert.equal(named('Unterfeld').length, 0);
    // the other settlements and the stations stay
    assert.equal(named(FIXTURE_PLACE_NAMES[1]).length, 1);
    assert.equal(named(`${FIXTURE_PLACE_NAMES[1]} Bahnhof`)[0]?.[1], PLACE_KINDS.indexOf('station'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
