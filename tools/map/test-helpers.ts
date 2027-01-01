/**
 * Tiny synthetic swisstopo data at fictional coordinates around
 * E 2'600'000 / N 1'200'000, written to a temporary folder: four 1 km
 * terrain and imagery tiles, one zipped CityGML sheet and a zipped GeoPackage
 * with a few roads. Never real tiles.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { zipSync } from 'fflate';
import { writeArrayBuffer } from 'geotiff';
import type { ManifestEntry } from '../swisstopo-download/manifest.ts';

export const FIXTURE_CENTRE = { e: 2601000, n: 1201000 };
/** Terrain of the fixture: a tilted plane. */
export const fixtureHeight = (e: number, n: number): number => 500 + 0.01 * (e - 2600000) + 0.02 * (n - 1200000);
/** Moves the whole fixture (whole kilometres, metres): its landscape moves along with it. */
export interface FixtureOffset {
  e: number;
  n: number;
}
const NO_OFFSET: FixtureOffset = { e: 0, n: 0 };
export const fixtureCentre = (o: FixtureOffset = NO_OFFSET): { e: number; n: number } => ({ e: FIXTURE_CENTRE.e + o.e, n: FIXTURE_CENTRE.n + o.n });
const shiftedHeight = (o: FixtureOffset) => (e: number, n: number) => fixtureHeight(e - o.e, n - o.n);
export const TERRAIN_GSD = 50;
export const IMAGERY_GSD = 25;

export function heightTiff(minE: number, maxN: number, gsd: number, size: number, height: (e: number, n: number) => number): ArrayBuffer {
  const data = new Float32Array(size * size);
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) data[row * size + col] = height(minE + (col + 0.5) * gsd, maxN - (row + 0.5) * gsd);
  return writeArrayBuffer(data, {
    width: size,
    height: size,
    ModelPixelScale: [gsd, gsd, 0],
    ModelTiepoint: [0, 0, 0, minE, maxN, 0],
    ProjectedCSTypeGeoKey: 2056,
    GTModelTypeGeoKey: 1,
    GTRasterTypeGeoKey: 1,
    SampleFormat: [3],
    BitsPerSample: [32],
    GDAL_NODATA: '-9999',
  });
}

/** RGB image whose red channel grows to the east and green channel to the north (per km tile), blue constant. */
export function rgbTiff(minE: number, maxN: number, gsd: number, size: number): ArrayBuffer {
  const data = new Uint8Array(size * size * 3);
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const o = (row * size + col) * 3;
      data[o] = Math.round((col / (size - 1)) * 200);
      data[o + 1] = Math.round(((size - 1 - row) / (size - 1)) * 200);
      data[o + 2] = 90;
    }
  return writeArrayBuffer(data, {
    width: size,
    height: size,
    SamplesPerPixel: 3,
    PhotometricInterpretation: 2,
    BitsPerSample: [8, 8, 8],
    ModelPixelScale: [gsd, gsd, 0],
    ModelTiepoint: [0, 0, 0, minE, maxN, 0],
    ProjectedCSTypeGeoKey: 2056,
    GTModelTypeGeoKey: 1,
    GTRasterTypeGeoKey: 1,
  });
}

const ring = (pts: number[][]) => [...pts, pts[0]!].map((p) => p.join(' ')).join(' ');
const polygon = (id: string, pts: number[][]) =>
  `<gml:surfaceMember><gml:Polygon gml:id="${id}"><gml:exterior><gml:LinearRing><gml:posList srsDimension="3">${ring(pts)}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember>`;
const surface = (type: string, id: string, polys: number[][][]) =>
  `<bldg:boundedBy><bldg:${type} gml:id="${id}"><bldg:lod2MultiSurface><gml:MultiSurface>${polys.map((p, i) => polygon(`${id}-${i}`, p)).join('')}</gml:MultiSurface></bldg:lod2MultiSurface></bldg:${type}></bldg:boundedBy>`;

/** A flat-roofed box building in CityGML, footprint [e0, e1] × [n0, n1] from height h0 to h1, rings counter-clockwise seen from outside. */
export function boxBuilding(id: string, e0: number, n0: number, e1: number, n1: number, h0: number, h1: number, egid?: number): string {
  const walls = [
    [[e0, n0, h0], [e1, n0, h0], [e1, n0, h1], [e0, n0, h1]],
    [[e1, n0, h0], [e1, n1, h0], [e1, n1, h1], [e1, n0, h1]],
    [[e1, n1, h0], [e0, n1, h0], [e0, n1, h1], [e1, n1, h1]],
    [[e0, n1, h0], [e0, n0, h0], [e0, n0, h1], [e0, n1, h1]],
  ];
  const roof = [[[e0, n0, h1], [e1, n0, h1], [e1, n1, h1], [e0, n1, h1]]];
  const ground = [[[e0, n0, h0], [e0, n1, h0], [e1, n1, h0], [e1, n0, h0]]];
  const attr = egid === undefined ? '' : `<gen:intAttribute name="EGID"><gen:value>${egid}</gen:value></gen:intAttribute>`;
  return `<core:cityObjectMember><bldg:Building gml:id="${id}">${attr}<gen:stringAttribute name="OBJEKTART"><gen:value>Gebaeude Einzelhaus</gen:value></gen:stringAttribute>${surface('GroundSurface', `${id}-g`, ground)}${surface('WallSurface', `${id}-w`, walls)}${surface('RoofSurface', `${id}-r`, roof)}</bldg:Building></core:cityObjectMember>`;
}

export function cityGml(members: string[], env: { minE: number; minN: number; maxE: number; maxN: number }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<core:CityModel xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:core="http://www.opengis.net/citygml/2.0" xmlns:gen="http://www.opengis.net/citygml/generics/2.0" xmlns:gml="http://www.opengis.net/gml">
<gml:boundedBy><gml:Envelope srsName="EPSG:2056" srsDimension="3"><gml:lowerCorner>${env.minE} ${env.minN} 0</gml:lowerCorner><gml:upperCorner>${env.maxE} ${env.maxN} 1000</gml:upperCorner></gml:Envelope></gml:boundedBy>
${members.join('\n')}
</core:CityModel>
`;
}

/** A building for `dxfText`: its kind (the layer), its corners, and its faces as corner numbers from 0, counter-clockwise seen from outside. */
export interface DxfBuilding {
  kind?: string;
  points: readonly (readonly [number, number, number])[];
  faces: readonly (readonly number[])[];
}

/** A box for a DXF file, as `boxBuilding`. */
export const dxfBox = (e0: number, n0: number, e1: number, n1: number, h0: number, h1: number, kind?: string): DxfBuilding => ({
  ...(kind ? { kind } : {}),
  points: [h0, h1].flatMap((h) => [[e0, n0, h], [e1, n0, h], [e1, n1, h], [e0, n1, h]] as [number, number, number][]),
  faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]],
});

/** A DXF file as swissBUILDINGS3D 2.0 has them: a header with the extent, and a polyface mesh of triangles for each building. */
export function dxfText(buildings: readonly DxfBuilding[]): string {
  const all = buildings.flatMap((b) => b.points);
  const corner = (pick: (...v: number[]) => number): string[] => [0, 1, 2].flatMap((k) => [` ${k + 1}0`, String(pick(...all.map((p) => p[k]!)))]);
  const mesh = ({ kind = 'Gebaeude Einzelhaus', points, faces }: DxfBuilding): string[] => {
    const triangles = faces.flatMap((f) => f.slice(2).map((c, i) => [f[0]!, f[i + 1]!, c]));
    const record = (type: string, rest: string[]): string[] => ['  0', type, '  5', '1F', '100', 'AcDbEntity', '  8', kind, ...rest];
    return [
      ...record('POLYLINE', ['100', 'AcDbPolyFaceMesh', ' 66', '     1', ' 10', '0.0', ' 20', '0.0', ' 30', '0.0', ' 70', '    64', ' 71', String(points.length), ' 72', String(triangles.length)]),
      ...points.flatMap(([e, n, h]) => record('VERTEX', ['100', 'AcDbPolyFaceMeshVertex', ' 10', String(e), ' 20', String(n), ' 30', String(h), ' 70', '   192'])),
      ...triangles.flatMap(([a, b, c]) => record('VERTEX', ['100', 'AcDbFaceRecord', ' 10', '0.0', ' 20', '0.0', ' 30', '0.0', ' 70', '   128', ' 71', String(a! + 1), ' 72', String(b! + 1), ' 73', String(c! + 1)])),
      ...record('SEQEND', []),
    ];
  };
  return [
    '  0', 'SECTION', '  2', 'HEADER', '  9', '$EXTMIN', ...corner(Math.min), '  9', '$EXTMAX', ...corner(Math.max), '  0', 'ENDSEC',
    '  0', 'SECTION', '  2', 'ENTITIES', ...buildings.flatMap(mesh), '  0', 'ENDSEC', '  0', 'EOF', '',
  ].join('\r\n');
}

export const zipText = (name: string, text: string): Uint8Array => zipSync({ [name]: new TextEncoder().encode(text) });

/** A GeoPackage geometry blob (little-endian, XY envelope) of a LineString Z. */
export function gpkgLine(points: readonly (readonly [number, number, number])[]): Uint8Array {
  const out = new Uint8Array(8 + 32 + 9 + points.length * 24);
  const dv = new DataView(out.buffer);
  out.set([0x47, 0x50, 0, 0b011], 0); // "GP", version 0, envelope code 1 (XY), little endian
  dv.setInt32(4, 2056, true);
  const es = points.map((p) => p[0]);
  const ns = points.map((p) => p[1]);
  [Math.min(...es), Math.max(...es), Math.min(...ns), Math.max(...ns)].forEach((v, i) => dv.setFloat64(8 + i * 8, v, true));
  out[40] = 1;
  dv.setUint32(41, 1002, true); // ISO LineString Z
  dv.setUint32(45, points.length, true);
  points.forEach((p, i) => p.forEach((v, k) => dv.setFloat64(49 + i * 24 + k * 8, v, true)));
  return out;
}

/** A GeoPackage geometry blob (little-endian, no envelope) of a 2D Polygon (rings closed by the caller) or a Point Z. */
export function gpkgPolygon(rings: readonly (readonly (readonly [number, number])[])[]): Uint8Array {
  const n = rings.reduce((s, r) => s + r.length, 0);
  const out = new Uint8Array(8 + 9 + rings.length * 4 + n * 16);
  const dv = new DataView(out.buffer);
  out.set([0x47, 0x50, 0, 0b001], 0); // "GP", version 0, no envelope, little endian
  dv.setInt32(4, 2056, true);
  out[8] = 1;
  dv.setUint32(9, 3, true);
  dv.setUint32(13, rings.length, true);
  let o = 17;
  for (const r of rings) {
    dv.setUint32(o, r.length, true);
    o += 4;
    for (const [e, nn] of r) {
      dv.setFloat64(o, e, true);
      dv.setFloat64(o + 8, nn, true);
      o += 16;
    }
  }
  return out;
}

export function gpkgPoint(e: number, n: number, h: number): Uint8Array {
  const out = new Uint8Array(8 + 5 + 24);
  const dv = new DataView(out.buffer);
  out.set([0x47, 0x50, 0, 0b001], 0);
  dv.setInt32(4, 2056, true);
  out[8] = 1;
  dv.setUint32(9, 1001, true); // ISO Point Z
  [e, n, h].forEach((v, i) => dv.setFloat64(13 + i * 8, v, true));
  return out;
}

/** Adds a feature table with an R-tree index to a GeoPackage, with `objektart` and the given rows (geometry blob and its box). */
function writeTable(db: DatabaseSync, table: string, rows: readonly { geom: Uint8Array; objektart: string; box: [number, number, number, number] }[]): void {
  db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB, objektart TEXT);
    CREATE VIRTUAL TABLE rtree_${table}_geom USING rtree(id, minx, maxx, miny, maxy);`);
  const insert = db.prepare(`INSERT INTO ${table} (geom, objektart) VALUES (?, ?)`);
  const index = db.prepare(`INSERT INTO rtree_${table}_geom VALUES (?, ?, ?, ?, ?)`);
  for (const r of rows) index.run(insert.run(r.geom, r.objektart).lastInsertRowid, ...r.box);
}

/** Building outlines of a swissTLM3D-like GeoPackage: rectangles [min E, min N, max E, max N], each a "Gebaeude" or what is named. */
export function writeFootprints(file: string, rects: readonly { box: readonly [number, number, number, number]; objektart?: string }[]): void {
  const db = new DatabaseSync(file);
  writeTable(
    db,
    'tlm_bauten_gebaeude_footprint',
    rects.map(({ box: [e0, n0, e1, n1], objektart = 'Gebaeude' }) => ({ geom: gpkgPolygon([[[e0, n0], [e1, n0], [e1, n1], [e0, n1], [e0, n0]]]), objektart, box: [e0, e1, n0, n1] })),
  );
  db.close();
}

/** Railway lines and stations of a swissTLM3D-like GeoPackage. */
export function writeRailway(file: string, lines: readonly [number, number, number][][], stations: readonly { name: string; e: number; n: number; h?: number }[]): void {
  const db = new DatabaseSync(file);
  writeTable(
    db,
    'tlm_oev_eisenbahn',
    lines.map((l) => {
      const [es, ns] = [l.map((p) => p[0]), l.map((p) => p[1])];
      return { geom: gpkgLine(l), objektart: 'Normalspur', box: [Math.min(...es), Math.max(...es), Math.min(...ns), Math.max(...ns)] };
    }),
  );
  writeTable(db, 'tlm_oev_haltestelle', stations.map(({ e, n, h }) => ({ geom: gpkgPoint(e, n, h ?? 0), objektart: 'Haltestelle Bahn', box: [e, e, n, n] })));
  db.exec('ALTER TABLE tlm_oev_haltestelle ADD COLUMN name TEXT');
  stations.forEach((s, i) => db.prepare('UPDATE tlm_oev_haltestelle SET name = ? WHERE id = ?').run(s.name, i + 1));
  db.close();
}

/** Fictional names of the fixture's places, one per 1 km cell (west to east, south to north). */
export const FIXTURE_PLACE_NAMES = ['Eckdorf', 'Nordeck', 'Ostweiler', 'Kantenhof'] as const;

/**
 * Places of the fixture (`writeFixture({ places: true })`): in the middle of each of its four 1 km cells a settlement
 * (`FIXTURE_PLACE_NAMES`) and, 100 m east of it, its railway station ("<name> Bahnhof").
 */
export function writePlacesGpkg(file: string, offset: FixtureOffset = NO_OFFSET): void {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE tlm_namen_siedlungsname_zentrum (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB, objektart TEXT, name TEXT, einwohnerkategorie TEXT);
    CREATE VIRTUAL TABLE rtree_tlm_namen_siedlungsname_zentrum_geom USING rtree(id, minx, maxx, miny, maxy);
    CREATE TABLE tlm_oev_haltestelle (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB, objektart TEXT, name TEXT);
    CREATE VIRTUAL TABLE rtree_tlm_oev_haltestelle_geom USING rtree(id, minx, maxx, miny, maxy);`);
  const town = db.prepare('INSERT INTO tlm_namen_siedlungsname_zentrum (geom, objektart, name, einwohnerkategorie) VALUES (?, ?, ?, ?)');
  const stop = db.prepare('INSERT INTO tlm_oev_haltestelle (geom, objektart, name) VALUES (?, ?, ?)');
  const townIndex = db.prepare('INSERT INTO rtree_tlm_namen_siedlungsname_zentrum_geom VALUES (?, ?, ?, ?, ?)');
  const stopIndex = db.prepare('INSERT INTO rtree_tlm_oev_haltestelle_geom VALUES (?, ?, ?, ?, ?)');
  let i = 0;
  for (const ek of [2600, 2601])
    for (const nk of [1200, 1201]) {
      const name = FIXTURE_PLACE_NAMES[i++]!;
      const e = ek * 1000 + offset.e + 500;
      const n = nk * 1000 + offset.n + 500;
      townIndex.run(town.run(gpkgPoint(e, n, 0), 'Ort', name, '100 bis 999').lastInsertRowid, e, e, n, n);
      stopIndex.run(stop.run(gpkgPoint(e + 100, n, 0), 'Haltestelle Bahn', `${name} Bahnhof`).lastInsertRowid, e + 100, e + 100, n, n);
    }
  db.close();
}

/** Land cover of the fixture: a forest square with a clearing north-east of the centre, a lake to the south-west, and two single trees (and `trees`, metres east and north of the centre). */
export function writeLandCover(file: string, offset: FixtureOffset = NO_OFFSET, trees: readonly (readonly [number, number])[] = []): void {
  const c = fixtureCentre(offset);
  const height = shiftedHeight(offset);
  const sq = (e0: number, n0: number, e1: number, n1: number): [number, number][] => [
    [c.e + e0, c.n + n0],
    [c.e + e1, c.n + n0],
    [c.e + e1, c.n + n1],
    [c.e + e0, c.n + n1],
    [c.e + e0, c.n + n0],
  ];
  const db = new DatabaseSync(file);
  writeTable(db, 'tlm_bb_bodenbedeckung', [
    { geom: gpkgPolygon([sq(100, 100, 400, 400), sq(200, 200, 300, 300)]), objektart: 'Wald', box: [c.e + 100, c.e + 400, c.n + 100, c.n + 400] },
    { geom: gpkgPolygon([sq(-400, -400, -200, -200)]), objektart: 'Stehende Gewaesser', box: [c.e - 400, c.e - 200, c.n - 400, c.n - 200] },
  ]);
  writeTable(
    db,
    'tlm_bb_einzelbaum',
    [
      [c.e - 50, c.n + 60],
      [c.e + 30, c.n - 40],
      ...trees.map(([e, n]) => [c.e + e, c.n + n]),
    ].map(([e, n]) => ({ geom: gpkgPoint(e!, n!, height(e!, n!)), objektart: 'Einzelbaum', box: [e!, e!, n!, n!] as [number, number, number, number] })),
  );
  db.close();
}

export interface RoadFeature {
  objektart: string;
  belagsart?: string;
  kunstbaute?: string;
  richtungsgetrennt?: string;
  kreisel?: string;
  verkehrsbedeutung?: string;
  verkehrsbeschraenkung?: string;
  /** The year of its survey (`herkunft_jahr`). */
  year?: number;
  /** The `name` column (default: a fictional street name). */
  name?: string;
  /** Default `{ROAD <number of the row>}`. */
  uuid?: string;
  /** The day it is to open (`eroeffnungsdatum`), for a planned road. */
  opens?: string;
  points: [number, number, number][];
}

/** A minimal swissTLM3D-like GeoPackage: the road table with its R-tree index (no gpkg_* metadata tables, which the reader does not need). */
export function writeRoadsGpkg(file: string, features: readonly RoadFeature[]): void {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE tlm_strassen_strasse (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB, objektart TEXT, belagsart TEXT, kunstbaute TEXT, richtungsgetrennt TEXT, kreisel TEXT, verkehrsbedeutung TEXT, verkehrsbeschraenkung TEXT, name TEXT, uuid TEXT, herkunft_jahr INTEGER, eroeffnungsdatum TEXT);
    CREATE VIRTUAL TABLE rtree_tlm_strassen_strasse_geom USING rtree(id, minx, maxx, miny, maxy);`);
  const insert = db.prepare('INSERT INTO tlm_strassen_strasse (geom, objektart, belagsart, kunstbaute, richtungsgetrennt, kreisel, verkehrsbedeutung, verkehrsbeschraenkung, name, uuid, herkunft_jahr, eroeffnungsdatum) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const index = db.prepare('INSERT INTO rtree_tlm_strassen_strasse_geom VALUES (?, ?, ?, ?, ?)');
  for (const [i, f] of features.entries()) {
    const r = insert.run(gpkgLine(f.points), f.objektart, f.belagsart ?? 'Hart', f.kunstbaute ?? 'Keine', f.richtungsgetrennt ?? 'Falsch', f.kreisel ?? 'Falsch', f.verkehrsbedeutung ?? 'k_W', f.verkehrsbeschraenkung ?? 'Keine', f.name ?? 'Fictional Street', f.uuid ?? `{ROAD ${i + 1}}`, f.year ?? null, f.opens ?? null);
    const es = f.points.map((p) => p[0]);
    const ns = f.points.map((p) => p[1]);
    index.run(r.lastInsertRowid, Math.min(...es), Math.max(...es), Math.min(...ns), Math.max(...ns));
  }
  db.close();
}

/** Roads of the fixture: a paved road across the centre (cut by the chunk edges), a track, a path, a bridge, a tunnel and a ferry. */
export function fixtureRoads(offset: FixtureOffset = NO_OFFSET): RoadFeature[] {
  const c = fixtureCentre(offset);
  const height = shiftedHeight(offset);
  const g = (de: number, dn: number, up = 0): [number, number, number] => [c.e + de, c.n + dn, height(c.e + de, c.n + dn) + up];
  return [
    { objektart: '4m Strasse', points: [g(-300, -5), g(-100, -5), g(100, 20), g(300, 20)] },
    { objektart: '3m Strasse', belagsart: 'Natur', points: [g(-100, -5), g(-100, -200)] },
    { objektart: '1m Weg', belagsart: 'Natur', points: [g(50, 100), g(80, 150), g(60, 200)] },
    { objektart: '6m Strasse', kunstbaute: 'Bruecke', points: [g(200, -100, 30), g(260, -100, 30)] },
    { objektart: '4m Strasse', kunstbaute: 'Tunnel', points: [g(-300, 100, -20), g(-200, 100, -20)] },
    { objektart: 'Faehre', belagsart: 'k_W', points: [g(-300, 300), g(-200, 300)] },
  ];
}

export interface Fixture {
  dataDir: string;
  swisstopoDir: string;
  /** The centre of the fixture, LV95 m (FIXTURE_CENTRE moved by the offset). */
  centre: { e: number; n: number };
}

export interface FixtureOptions {
  offset?: FixtureOffset;
  places?: boolean;
  /** Beside those of `fixtureRoads`. */
  roads?: readonly RoadFeature[];
  /** Beside A, B and C: `boxBuilding`s. */
  buildings?: readonly string[];
  /** Height on top of the tilted plane, m (LV95): a hill. */
  relief?: (e: number, n: number) => number;
  /** Distance between the heights, m (default `TERRAIN_GSD`): finer for a small relief. */
  terrainGsd?: number;
  /** Single trees beside the two of `writeLandCover`, metres east and north of the centre. */
  trees?: readonly (readonly [number, number])[];
}

/**
 * Writes `<dataDir>/swisstopo/` with a manifest, 2 × 2 terrain and imagery
 * tiles around FIXTURE_CENTRE, one building sheet (building A (EGID 9000001)
 * near the centre, B without EGID, C outside the 1 km square), the land cover
 * of `writeLandCover` and the roads of
 * `fixtureRoads` (and with `places` those of `writePlacesGpkg`). With `offset` (whole kilometres) everything, heights
 * included, is moved by it; the default writes exactly the unmoved fixture.
 */
export async function writeFixture(opts: FixtureOptions = {}): Promise<Fixture> {
  const offset = opts.offset ?? NO_OFFSET;
  const plane = shiftedHeight(offset);
  const height = opts.relief ? (e: number, n: number) => plane(e, n) + opts.relief!(e, n) : plane;
  const c = fixtureCentre(offset);
  const gsd = opts.terrainGsd ?? TERRAIN_GSD;
  const dataDir = await mkdtemp(path.join(tmpdir(), 'yourmap-test-'));
  const swisstopoDir = path.join(dataDir, 'swisstopo');
  const entries: ManifestEntry[] = [];
  const add = async (collection: string, dataset: string, asset: string, bytes: Uint8Array, year = '2020') => {
    await mkdir(path.join(swisstopoDir, collection), { recursive: true });
    await writeFile(path.join(swisstopoDir, collection, asset), bytes);
    entries.push({ dataset, collection, item: asset.replace(/\.(tif|citygml\.zip)$/, ''), itemDate: `${year}-01-01T00:00:00Z`, asset, size: bytes.byteLength, path: `${collection}/${asset}`, href: `https://example.invalid/${asset}` });
  };
  for (const ek of [2600 + offset.e / 1000, 2601 + offset.e / 1000])
    for (const nk of [1200 + offset.n / 1000, 1201 + offset.n / 1000]) {
      const minE = ek * 1000;
      const maxN = (nk + 1) * 1000;
      await add('ch.swisstopo.swissalti3d', 'terrain', `swissalti3d_2020_${ek}-${nk}_${gsd}_2056_5728.tif`, new Uint8Array(heightTiff(minE, maxN, gsd, 1000 / gsd, height)));
      await add('ch.swisstopo.swissimage-dop10', 'imagery', `swissimage-dop10_2021_${ek}-${nk}_${IMAGERY_GSD}_2056.tif`, new Uint8Array(rgbTiff(minE, maxN, IMAGERY_GSD, 1000 / IMAGERY_GSD)), '2021');
    }
  const h = height;
  const gml = cityGml(
    [
      boxBuilding('A', c.e + 10, c.n + 10, c.e + 22, c.n + 20, h(c.e + 10, c.n + 10) - 1, h(c.e + 10, c.n + 10) + 8, 9000001),
      boxBuilding('B', c.e - 200, c.n - 150, c.e - 190, c.n - 140, h(c.e - 200, c.n - 150) - 1, h(c.e - 200, c.n - 150) + 6),
      boxBuilding('C', c.e + 900, c.n, c.e + 910, c.n + 10, 600, 606, 9000002),
      ...(opts.buildings ?? []),
    ],
    opts.buildings ? { minE: c.e - 1000, minN: c.n - 1000, maxE: c.e + 1000, maxN: c.n + 1000 } : { minE: c.e - 200, minN: c.n - 150, maxE: c.e + 910, maxN: c.n + 20 },
  );
  await add('ch.swisstopo.swissbuildings3d_3_0', 'buildings', 'swissbuildings3d_3_0_2022_9999-11_2056_5728.citygml.zip', zipText('sheet.gml', gml), '2022');
  const gpkg = path.join(dataDir, 'roads.gpkg');
  writeRoadsGpkg(gpkg, [...fixtureRoads(offset), ...(opts.roads ?? [])]);
  writeLandCover(gpkg, offset, opts.trees);
  if (opts.places) writePlacesGpkg(gpkg, offset);
  await add('ch.swisstopo.swisstlm3d', 'roads', 'swisstlm3d_2024-03_2056_5728.gpkg.zip', zipSync({ 'SWISSTLM3D_2024.gpkg': new Uint8Array(await readFile(gpkg)) }), '2024');
  await rm(gpkg);
  await writeFile(path.join(swisstopoDir, 'manifest.json'), JSON.stringify({ source: 'fixture', updated: '2020-01-01T00:00:00Z', entries }, null, 2));
  return { dataDir, swisstopoDir, centre: c };
}
