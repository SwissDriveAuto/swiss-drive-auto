/**
 * The map and navigation layer on invented features at fictional coordinates
 * (around E 2'600'000 / N 1'200'000); every name is made up.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import type { Ring } from '../../lib/geometry.ts';
import { parseGpkg } from '../geopackage.ts';
import { gpkgLine } from '../test-helpers.ts';
import { mapBlocks, writeMergedManifest } from './build.ts';
import { deltaDecode, EDGE_FIELDS, foldName, NAV_CLASSES, NAV_FLAG, PLACE_KINDS, type MapTileFile } from './nav-format.ts';
import { borderLines } from './national.ts';
import { borderFeatures, borderTile, buildGraph, buildMapTiles, buildPlaces, classifyNavRoad, clipRing, componentSizes, mapRoadClass, readGraphLines, readMapFeatures, readPlaces, ringArea, simplify, simplifyRing, streetPlaces, type MapFeature } from './navmap.ts';
import { readState, writeState } from './schedule.ts';
import { WORLD_FORMAT, type WorldManifest } from './types.ts';

const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };

describe('classifying roads for the graph and the map', () => {
  it('lets cars drive on roads, one way on separated carriageways and roundabouts, and walkers off the motorways', () => {
    const motorway = classifyNavRoad({ objektart: 'Autobahn', richtungsgetrennt: 'Wahr' })!;
    assert.equal(motorway.cls, 'motorway');
    assert.equal(motorway.flags & (NAV_FLAG.car | NAV_FLAG.oneway | NAV_FLAG.foot), NAV_FLAG.car | NAV_FLAG.oneway);
    assert.equal(classifyNavRoad({ objektart: '4m Strasse', kreisel: 'Wahr' })!.flags, NAV_FLAG.car | NAV_FLAG.oneway | NAV_FLAG.foot | NAV_FLAG.roundabout);
    const road = classifyNavRoad({ objektart: '4m Strasse', kunstbaute: 'Bruecke' })!;
    assert.equal(road.flags, NAV_FLAG.car | NAV_FLAG.foot | NAV_FLAG.bridge);
    const path = classifyNavRoad({ objektart: '2m Weg', kunstbaute: 'Tunnel' })!;
    assert.equal(path.flags, NAV_FLAG.foot | NAV_FLAG.tunnel);
    assert.equal(classifyNavRoad({ objektart: '3m Strasse', befahrbarkeit: 'Falsch' })!.flags & NAV_FLAG.car, 0);
    assert.equal(classifyNavRoad({ objektart: '3m Strasse', verkehrsbeschraenkung: 'Gesperrt' })!.flags & NAV_FLAG.car, 0);
    assert.equal(classifyNavRoad({ objektart: '4m Strasse', kunstbaute: 'Treppe' })!.flags & NAV_FLAG.car, 0);
    assert.equal(classifyNavRoad({ objektart: 'Klettersteig' }), undefined);
    assert.equal(classifyNavRoad({ objektart: 'Faehre' }), undefined);
  });

  it('draws roads by class and surface, tunnels apart', () => {
    assert.equal(mapRoadClass({ objektart: '6m Strasse' }), 'main');
    assert.equal(mapRoadClass({ objektart: '3m Strasse', belagsart: 'Natur' }), 'track');
    assert.equal(mapRoadClass({ objektart: '3m Strasse', belagsart: 'Hart' }), 'minor');
    assert.equal(mapRoadClass({ objektart: 'Autobahn', kunstbaute: 'Tunnel' }), 'tunnel');
    assert.equal(mapRoadClass({ objektart: '1m Weg', kunstbaute: 'Tunnel' }), undefined);
    assert.equal(mapRoadClass({ objektart: 'Klettersteig' }), 'trail');
    // a motorway access road is a main road for the map and the router; a service road of an OpenStreetMap import is not
    const access = { objektart: 'Zufahrt', verkehrsbedeutung: 'Hochleistungsstrasse' };
    assert.equal(mapRoadClass(access), 'main');
    assert.deepEqual(classifyNavRoad({ ...access, richtungsgetrennt: 'Wahr' }), { cls: 'road6', flags: NAV_FLAG.car | NAV_FLAG.oneway | NAV_FLAG.foot });
    assert.equal(mapRoadClass({ objektart: 'Zufahrt', verkehrsbedeutung: 'k_W' }), 'minor');
    assert.equal(classifyNavRoad({ objektart: 'Zufahrt' })!.cls, 'access');
  });
});

describe('geometry', () => {
  it('simplifies a polyline within the tolerance and keeps its ends', () => {
    const pts = [0, 0, 1, 0.05, 2, -0.05, 3, 0, 3, 5];
    assert.deepEqual(simplify(pts, 2, 0.1), [0, 0, 3, 0, 3, 5]);
    assert.deepEqual(simplify(pts, 2, 0.01), pts);
  });

  it('simplifies a closed ring and drops it when it collapses', () => {
    const square: Ring = [[0, 0], [5, 0.01], [10, 0], [10, 10], [0, 10], [0, 0]];
    const s = simplifyRing(square, 0.1)!;
    assert.equal(s.length, 4);
    assert.equal(Math.abs(ringArea(s)), 100);
    assert.equal(simplifyRing([[0, 0], [1, 0], [2, 0.001]], 0.1), undefined);
  });

  it('clips a ring to a rectangle', () => {
    const c = clipRing([[-5, -5], [5, -5], [5, 5], [-5, 5]], { minE: 0, minN: 0, maxE: 10, maxN: 10 });
    assert.equal(Math.abs(ringArea(c)), 25);
    assert.deepEqual(clipRing([[20, 20], [30, 20], [30, 30]], { minE: 0, minN: 0, maxE: 10, maxN: 10 }), []);
  });
});

describe('the road graph', () => {
  // a fictional crossroads: a two-way road west-east through a junction, a one-way road north from it, and a path south
  const lines = [
    { cls: 'road6' as const, flags: NAV_FLAG.car | NAV_FLAG.foot, name: 'Invented Road', points: [E - 100, N, 400, E, N, 401] },
    { cls: 'road6' as const, flags: NAV_FLAG.car | NAV_FLAG.foot, name: 'Invented Road', points: [E, N, 401, E + 50, N + 0.3, 401, E + 100, N, 402] },
    { cls: 'road4' as const, flags: NAV_FLAG.car | NAV_FLAG.oneway | NAV_FLAG.foot, points: [E, N, 401, E, N + 80, 405] },
    { cls: 'path2' as const, flags: NAV_FLAG.foot, points: [E + 0.01, N - 0.01, 401, E, N - 60, 398] },
    { cls: 'road3' as const, flags: NAV_FLAG.car, points: [E + 500, N + 500, 0, E + 600, N + 500, 0] },
  ];
  const g = buildGraph(lines, origin);

  it('joins line ends that meet into nodes and keeps one edge per line', () => {
    assert.equal(g.edges.length / EDGE_FIELDS, 5);
    // west end, junction, east end, north end, south end (the path's end 1.4 cm away snaps to the junction), and the two ends of the far road
    assert.equal(g.nodes.length / 2, 7);
    const e = (i: number) => g.edges.slice(i * EDGE_FIELDS, (i + 1) * EDGE_FIELDS);
    assert.equal(e(0)[1], e(1)[0]);
    assert.equal(e(2)[0], e(0)[1]);
    assert.equal(e(3)[0], e(0)[1]);
    assert.deepEqual(g.names, ['Invented Road']);
    assert.equal(e(1)[4], 0);
    assert.equal(e(2)[4], -1);
    assert.equal(NAV_CLASSES[e(2)[2]!], 'road4');
    assert.equal(e(2)[3]! & NAV_FLAG.oneway, NAV_FLAG.oneway);
    // the length on the ground, decimetres: 80 m along and 4 m up
    assert.equal(e(2)[5], Math.round(Math.hypot(80, 4) * 10));
  });

  it('stores the simplified geometry in the world frame, delta-encoded in decimetres', () => {
    // edge 1: the 0.3 m bend is within the 1 m tolerance, so only its ends remain
    assert.deepEqual(g.counts, [2, 2, 2, 2, 2]);
    // each edge starts absolute: edge 2 (points 4 and 5) runs north, so z decreases
    const pts = deltaDecode(g.geom.slice(12, 18), 3, 0.1);
    assert.deepEqual([...pts].map((v) => Math.round(v * 10) / 10), [0, 0, 401, 0, -80, 405]);
  });

  it('measures the connected parts', () => {
    assert.deepEqual(componentSizes(g), [4, 1]);
  });
});

describe('places', () => {
  it('puts places in the world frame, sorted, without near duplicates, inside the area only', () => {
    const area = { minE: E - 1000, minN: N - 1000, maxE: E + 1000, maxN: N + 1000 };
    const p = buildPlaces(
      [
        { name: 'Zed Halt', kind: 'stop', e: E + 10, n: N - 20, rank: 0 },
        { name: 'Alpha Town', kind: 'town', e: E, n: N, rank: 3 },
        { name: 'Zed Halt', kind: 'stop', e: E + 30, n: N - 20, rank: 0 },
        { name: 'Far Away', kind: 'town', e: E + 5000, n: N, rank: 3 },
      ],
      origin,
      area,
    );
    assert.deepEqual(p.places, [
      ['Alpha Town', PLACE_KINDS.indexOf('town'), 0, 0, 3],
      ['Zed Halt', PLACE_KINDS.indexOf('stop'), 10, 20, 0],
    ]);
  });

  it('places a street at the middle of its longest line and ranks it by its length', () => {
    const s = streetPlaces([
      { id: 'a', name: 'Invented Lane', area: 'Nowhere', points: [E, N, 0, E + 10, N, 0] },
      { id: 'a', name: 'Invented Lane', area: 'Nowhere', points: [E + 10, N, 0, E + 10, N + 40, 0] },
    ]);
    assert.deepEqual(s, [{ name: 'Invented Lane', kind: 'street', e: E + 10, n: N + 20, rank: 50, area: 'Nowhere' }]);
  });

  it('folds names for search: case, accents and punctuation', () => {
    assert.equal(foldName("  Piazza dell'Été – Nord "), 'piazza dell ete nord');
  });
});

describe('map tiles', () => {
  const grid = { originE: E - 8000, originN: N + 8000 };
  const block = { minE: E - 8000, minN: N, maxE: E, maxN: N + 8000 };
  // a main road crossing two 1 km tiles near the block's south-east corner, a lake and a building
  const features: MapFeature[] = [
    { kind: 'line', cls: 'main', minLevel: 0, points: [E - 1500, N + 500, E - 500, N + 500] },
    { kind: 'area', cls: 'water', minLevel: 0, polygon: [[[E - 900, N + 100], [E - 100, N + 100], [E - 100, N + 900], [E - 900, N + 900]]] },
    { kind: 'area', cls: 'building', minLevel: 2, polygon: [[[E - 200, N + 200], [E - 190, N + 200], [E - 190, N + 210], [E - 200, N + 210]]] },
  ];
  const tiles = buildMapTiles(features, block, grid, origin);

  it('cuts features into the tiles of every level, the buildings only into the close ones', () => {
    assert.deepEqual([...tiles.keys()].sort(), ['0/0_0', '1/3_3', '2/6_7', '2/7_7']);
    const close = tiles.get('2/7_7')!.tile;
    assert.ok(close.areas.building && close.areas.water && close.lines.main);
    assert.equal(tiles.get('2/6_7')!.tile.areas.building, undefined);
    assert.equal(tiles.get('0/0_0')!.tile.areas.building, undefined);
  });

  it('stores tile-relative coordinates in the level unit, clipped with a small margin', () => {
    const t: MapTileFile = tiles.get('2/7_7')!.tile;
    assert.deepEqual([t.x0, t.z0, t.q], [-1000, -1000, 0.1]);
    const road = deltaDecode(t.lines.main![0]!, 2, t.q, [t.x0, t.z0]);
    // from the tile's west edge less the 1 m margin to the line's end, 500 m north of the origin (z −500)
    assert.deepEqual([...road].map((v) => Math.round(v * 10) / 10), [-1001, -500, -500, -500]);
    const lake = deltaDecode(t.areas.water![0]![0]!, 2, t.q, [t.x0, t.z0]);
    assert.equal(lake.length, 8);
  });

  it('cuts the area into blocks of the overview tiles on the grid', () => {
    assert.deepEqual(
      mapBlocks(grid, { minE: E - 9000, minN: N - 100, maxE: E - 1000, maxN: N + 7000 }).map((b) => b.id),
      ['-1_0', '0_0', '-1_1', '0_1'],
    );
  });
});

/** A GeoPackage blob of points (Point) or polygons (Polygon) at little endian, XY. */
function gpkgBlob(type: 1 | 3, coords: number[][][]): Uint8Array {
  const parts: number[] = [];
  const bytes: Uint8Array[] = [];
  const header = new Uint8Array(8);
  header.set([0x47, 0x50, 0, 0b001]);
  new DataView(header.buffer).setInt32(4, 2056, true);
  bytes.push(header);
  const u32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    bytes.push(b);
  };
  const f64 = (v: number) => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, true);
    bytes.push(b);
  };
  bytes.push(new Uint8Array([1]));
  u32(type);
  if (type === 1) {
    f64(coords[0]![0]![0]!);
    f64(coords[0]![0]![1]!);
  } else {
    u32(coords.length);
    for (const ring of coords) {
      u32(ring.length);
      for (const p of ring) {
        f64(p[0]!);
        f64(p[1]!);
      }
    }
  }
  void parts;
  const out = new Uint8Array(bytes.reduce((t, b) => t + b.length, 0));
  let o = 0;
  for (const b of bytes) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

describe('reading the GeoPackage', () => {
  it('reads roads with names, settlements, stops, streets, land cover and footprints, and skips what is missing', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vt-navmap-'));
    try {
      const file = path.join(dir, 'tlm.gpkg');
      const db = new DatabaseSync(file);
      const table = (name: string, cols: string) => db.exec(`CREATE TABLE ${name} (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB${cols}); CREATE VIRTUAL TABLE rtree_${name}_geom USING rtree(id, minx, maxx, miny, maxy);`);
      const add = (name: string, cols: string[], values: unknown[], blob: Uint8Array, box: number[]) => {
        const r = db.prepare(`INSERT INTO ${name} (geom${cols.map((c) => `, ${c}`).join('')}) VALUES (?${cols.map(() => ', ?').join('')})`).run(blob, ...(values as string[]));
        db.prepare(`INSERT INTO rtree_${name}_geom VALUES (?, ?, ?, ?, ?)`).run(r.lastInsertRowid, box[0]!, box[1]!, box[2]!, box[3]!);
      };
      table('tlm_strassen_strasse', ', uuid TEXT, objektart TEXT, belagsart TEXT, kunstbaute TEXT, strassenname TEXT');
      add('tlm_strassen_strasse', ['uuid', 'objektart', 'belagsart', 'kunstbaute', 'strassenname'], ['{r1}', '4m Strasse', 'Hart', 'Keine', 'Invented Road'], gpkgLine([[E, N, 400], [E + 100, N, 400]]), [E, E + 100, N, N]);
      add('tlm_strassen_strasse', ['uuid', 'objektart', 'belagsart', 'kunstbaute'], ['{r2}', '1m Weg', 'Natur', 'Keine'], gpkgLine([[E + 100, N, 400], [E + 100, N + 50, 410]]), [E + 100, E + 100, N, N + 50]);
      db.exec('CREATE TABLE tlm_strassen_strassenname_strasse (id INTEGER PRIMARY KEY, tlm_strasse_uuid TEXT, tlm_strassenname_uuid TEXT); CREATE TABLE tlm_strassen_strassenname (id INTEGER PRIMARY KEY, uuid TEXT, name TEXT, gdename TEXT);');
      db.prepare('INSERT INTO tlm_strassen_strassenname_strasse (tlm_strasse_uuid, tlm_strassenname_uuid) VALUES (?, ?)').run('{r1}', '{s1}');
      db.prepare('INSERT INTO tlm_strassen_strassenname (uuid, name, gdename) VALUES (?, ?, ?)').run('{s1}', 'Invented Road', 'Nowhere');
      table('tlm_namen_siedlungsname_zentrum', ', objektart TEXT, name TEXT, einwohnerkategorie TEXT');
      add('tlm_namen_siedlungsname_zentrum', ['objektart', 'name', 'einwohnerkategorie'], ['Ort', 'Alpha Town', '100 bis 999'], gpkgBlob(1, [[[E + 50, N + 50]]]), [E + 50, E + 50, N + 50, N + 50]);
      table('tlm_oev_haltestelle', ', objektart TEXT, name TEXT');
      add('tlm_oev_haltestelle', ['objektart', 'name'], ['Haltestelle Bahn', 'Alpha Town Station'], gpkgBlob(1, [[[E + 10, N + 5]]]), [E + 10, E + 10, N + 5, N + 5]);
      table('tlm_bb_bodenbedeckung', ', objektart TEXT');
      add('tlm_bb_bodenbedeckung', ['objektart'], ['Wald'], gpkgBlob(3, [[[E, N], [E + 300, N], [E + 300, N + 300], [E, N + 300], [E, N]]]), [E, E + 300, N, N + 300]);
      db.close();

      assert.equal(parseGpkg(gpkgBlob(3, [[[0, 0], [1, 0], [1, 1], [0, 0]]])).polygons[0]![0]!.length, 4);
      const lines = readGraphLines(file, { minE: E - 10, minN: N - 10, maxE: E + 200, maxN: N + 200 });
      assert.deepEqual(
        lines.map((l) => [l.cls, l.name]),
        [
          ['road4', 'Invented Road'],
          ['path1', undefined],
        ],
      );
      const rect = { minE: E - 10, minN: N - 10, maxE: E + 400, maxN: N + 400 };
      const { places, counts } = readPlaces(file, rect);
      assert.deepEqual(counts, { town: 1, station: 1, street: 1 });
      assert.deepEqual(places.find((p) => p.kind === 'street'), { name: 'Invented Road', kind: 'street', e: E + 50, n: N, rank: 100, area: 'Nowhere' });
      const features = readMapFeatures(file, rect);
      assert.deepEqual(
        features.map((f) => f.cls),
        ['forest', 'road', 'trail'],
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('sharing a package with another build', () => {
  it('keeps manifest entries and build-state jobs written by another build', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'vt-merge-'));
    try {
      await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ format: WORLD_FORMAT, other: { file: 'other/x.json' }, version: 1 }));
      const m = await writeMergedManifest(dir, { format: WORLD_FORMAT, version: 1, attribution: 'x' } as unknown as WorldManifest);
      assert.deepEqual((m as unknown as Record<string, unknown>).other, { file: 'other/x.json' });
      const onDisk = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
      assert.equal(onDisk.attribution, 'x');
      assert.deepEqual(onDisk.other, { file: 'other/x.json' });

      const mine = await readState(dir);
      await writeState(dir, { version: 1, jobs: { theirs: { hash: 'a', result: { files: [], bytes: 0 }, at: '', ms: 1 } } });
      mine.jobs.mine = { hash: 'b', result: { files: [], bytes: 0 }, at: '', ms: 1 };
      await writeState(dir, mine);
      assert.deepEqual(Object.keys((await readState(dir)).jobs).sort(), ['mine', 'theirs']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('the national border on the map', () => {
  // an invented country of two parts that share an edge, with an enclave; its east side winds every 40 m, across the blocks' common edge at N
  const east: Ring = Array.from({ length: 1001 }, (_, i) => [E + 5000 + 30 * Math.sin(i / 7), N - 20000 + i * 40]);
  const west: Ring = [[E - 20000, N + 20000], [E - 20000, N - 20000]];
  const enclave: Ring = [[E - 6000, N + 3000], [E - 5000, N + 3000], [E - 5000, N + 4000], [E - 6000, N + 4000], [E - 6000, N + 3000]];
  const main: Ring = [...east, ...west, east[0]!];
  const annex: Ring = [west[1]!, west[0]!, [E - 30000, N + 20000], [E - 30000, N - 20000], west[1]!];
  const lines = borderLines([[main, enclave], [annex]]);
  const block = (e: number, n: number) => {
    const rect = { minE: e, minN: n, maxE: e + 16000, maxN: n + 16000 };
    const tiles = buildMapTiles(borderFeatures(lines, rect), rect, { originE: e, originN: n + 16000 }, { e0: e + 8000, n0: n + 8000 });
    /** The border's points on a level, E and N. */
    const at = (level: number): [number, number][][] =>
      [...tiles.values()].filter((t) => t.level === level).flatMap((t) =>
        (t.tile.lines.border ?? []).map((l) => {
          const p = deltaDecode(l, 2, t.tile.q, [t.tile.x0, t.tile.z0]);
          return Array.from({ length: p.length / 2 }, (_, i): [number, number] => [e + 8000 + p[i * 2]!, n + 8000 - p[i * 2 + 1]!]);
        }),
      );
    return { tiles, at, tile: borderTile(lines, rect, { e0: e + 8000, n0: n + 8000 }) };
  };

  it('is the outer line of the country with its enclaves, without the edge two of its parts share', () => {
    const has = (e: number, n: number) => lines.some((l) => l.some((v, i) => i % 2 === 0 && v === e && l[i + 1] === n));
    assert.ok(has(E - 30000, N) === false && has(E - 30000, N + 20000) && has(E - 5000, N + 4000));
    const length = lines.reduce((s, l) => s + l.reduce((t, v, i) => (i >= 2 && i % 2 === 0 ? t + Math.hypot(v - l[i - 2]!, l[i + 1]! - l[i - 1]!) : t), 0), 0);
    const ring = (r: Ring) => r.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - r[i]![0], p[1] - r[i]![1]), 0);
    assert.ok(Math.abs(length - (ring(main) + ring(annex) + ring(enclave) - 80000)) < 1e-6, 'each edge once, the shared one of 40 km not at all');
    // the pieces follow each other
    const pieces = lines.filter((l) => l[0]! > E + 4000);
    assert.ok(pieces.length > 3);
    for (let i = 1; i < pieces.length; i++) assert.deepEqual(pieces[i]!.slice(0, 2), pieces[i - 1]!.slice(-2));
  });

  it('goes on from one block to the next at every zoom level', () => {
    const [south, north] = [block(E, N - 16000), block(E, N)];
    for (const [level, unit] of [[0, 2], [1, 0.5], [2, 0.1]] as const) {
      // where each block's line crosses their common edge
      const crossing = (parts: [number, number][][]) =>
        parts.flatMap((l) => l.slice(1).flatMap((b, i) => {
          const a = l[i]!;
          return a[1] <= N !== b[1] <= N ? [a[0] + ((b[0] - a[0]) * (N - a[1])) / (b[1] - a[1])] : [];
        }));
      const [a, b] = [crossing(south.at(level)), crossing(north.at(level))];
      assert.deepEqual([a.length, b.length], [1, 1], `level ${level}`);
      assert.ok(Math.abs(a[0]! - b[0]!) <= unit * 2, `level ${level}: ${a[0]} and ${b[0]}`);
    }
    assert.ok(south.tile?.lines.border && north.tile?.lines.border);
    assert.deepEqual(Object.keys(north.tile.lines), ['border']);
  });

  it('is absent from the minimap file of a narrow package it passes beside', () => {
    // 4 km wide and 8 km tall, about 1 km west of the border: only the square around it would reach the line
    const narrow = { minE: E, minN: N, maxE: E + 4000, maxN: N + 8000 };
    assert.equal(borderTile(lines, narrow, { e0: E, n0: N }), undefined);
    assert.ok(borderTile(lines, { ...narrow, maxE: E + 6000 }, { e0: E, n0: N })?.lines.border);
  });

  it('is absent from a block it does not cross', () => {
    const inside = block(E - 19000, N - 16000);
    assert.equal(inside.tiles.size, 0);
    assert.equal(inside.tile, undefined);
    const beyond = block(E + 6000, N);
    assert.equal(beyond.tiles.size, 0);
    assert.equal(beyond.tile, undefined);
  });
});

