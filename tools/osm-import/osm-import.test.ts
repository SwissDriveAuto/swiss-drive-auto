import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { fromArrayBuffer, writeArrayBuffer } from 'geotiff';
import { LV95, tmercConverter } from '../lib/crs.ts';
import { parseBlockId } from '../lib/blocks.ts';
import { readManifest } from '../swisstopo-download/manifest.ts';
import { blocksOfCells, LN02_OFFSET, lv95Area, parseCells, squareArea } from './area.ts';
import { localToWgs84, utmNorth, utmOfEpsg, wgs84ToLocal, type LocalFrame } from '../lib/tmerc.ts';
import { boundingRect, signedArea } from '../lib/geometry.ts';
import { buildingNode } from '../map/buildings.ts';
import { churchOf } from '../map/churches.ts';
import { parseMember } from '../map/citygml.ts';
import { addFacades } from '../map/facades.ts';
import { featuresInRect, parseGpkg } from '../map/geopackage.ts';
import { shiftCarriageways } from '../map/road-shift.ts';
import { classifyRoad, hasOldImportLines, type RoadAttributes, type RoadLine } from '../map/roads.ts';
import { readRoads } from '../map/road-rows.ts';
import { tubeSection } from '../map/tunnels.ts';
import { buildingModel, cityGml, cleanRing, courtyardRoof, eaveHeight, extendWalls, facadeOf, inset, isBuilding, outlineKind, pitchedRoof, roofStructures, storeys, swissModel, urbanity } from './buildings.ts';
import { joinRings, landTables, LocalMap, maskPolygons, maskRings, type Row } from './features.ts';
import { cutBlocks, cutOf, EXTRACT_COLLECTION, type Osmium } from './cut.ts';
import { builtCover, checkOutput, namedScene, readAround, readBlock, run } from './main.ts';
import { heightTiff, SourcePackage, writeGeoPackage, zipOne } from './package.ts';
import { extractDate, mergeExtracts, Pbf, readExtract, type OsmExtract, type Tags } from './pbf.ts';
import { bareGround, frameBbox, hasData, imageCell, mosaic, pickScenes, retrying, type Raster, type SceneColour, type SceneItem } from './rasters.ts';
import { landEnds, MAX_GRADE } from './grades.ts';
import { crossing, pavements, roadClass, roadTables, TUNNEL_DEPTH } from './roads.ts';

/** A fictional square in the Atlantic. */
const FRAME: LocalFrame = { kind: 'tmerc', lat0: 40, lon0: -30, e0: 5_500_000, n0: 5_200_000 };

/** An extract from nodes given in metres from the frame's centre. */
function extract(nodes: Record<number, [number, number]>, ways: { id: number; refs: number[]; tags: Tags }[]): OsmExtract {
  const positions = new Map<number, [number, number]>();
  for (const [id, [x, y]] of Object.entries(nodes)) {
    const g = localToWgs84(FRAME, { e: FRAME.e0 + x, n: FRAME.n0 + y });
    positions.set(Number(id), [g.lon, g.lat]);
  }
  return { positions, nodes: [], ways: new Map(ways.map((w) => [w.id, w])), relations: [] };
}

test('the local frame goes there and back, and matches UTM', () => {
  for (const [e, n] of [[5_500_000, 5_200_000], [5_530_000, 5_170_000]] as const) {
    const p = wgs84ToLocal(FRAME, localToWgs84(FRAME, { e, n }));
    assert.ok(Math.hypot(p.e - e, p.n - n) < 1e-3);
  }
  // the CN Tower, a published example: zone 17, 630084 E, 4833438 N
  const t = wgs84ToLocal(utmNorth(17), { lat: 43.642567, lon: -79.387139 });
  assert.ok(Math.abs(t.e - 630084) < 1 && Math.abs(t.n - 4833438) < 1, JSON.stringify(t));
  // the southern zones count their northings from 10 000 km south of the equator; one degree is 110.6 km of meridian
  assert.deepEqual(utmOfEpsg(32617), utmNorth(17));
  const south = utmOfEpsg(32756)!;
  assert.ok(Math.abs(wgs84ToLocal(south, { lat: -1, lon: 153 }).n - (10_000_000 - 110_574 * 0.9996)) < 5);
  assert.equal(utmOfEpsg(2056), undefined);
});

// ---- a tiny .osm.pbf

const varint = (v: number): number[] => {
  const out: number[] = [];
  for (; v >= 128; v = Math.floor(v / 128)) out.push((v % 128) | 128);
  return [...out, v];
};
const zigzag = (v: number): number[] => varint(v < 0 ? -v * 2 - 1 : v * 2);
const bytes = (no: number, b: readonly number[]): number[] => [...varint(no * 8 + 2), ...varint(b.length), ...b];
const text = (s: string): number[] => [...Buffer.from(s)];
const deltas = (v: readonly number[]): number[] => v.flatMap((x, i) => zigzag(x - (i ? v[i - 1]! : 0)));
const blob = (type: string, data: readonly number[]): Buffer => {
  const body = [...varint(2 * 8), ...varint(data.length), ...bytes(3, [...deflateSync(Uint8Array.from(data))])];
  const head = [...bytes(1, text(type)), ...varint(3 * 8), ...varint(body.length)];
  const size = Buffer.alloc(4);
  size.writeUInt32BE(head.length);
  return Buffer.concat([size, Buffer.from(head), Buffer.from(body)]);
};

test('an extract keeps the ways that touch the box whole, and the tagged nodes inside', async () => {
  const strings = ['', 'highway', 'residential', 'natural', 'tree'];
  const dense = [...bytes(1, deltas([10, 11, 12, 13])), ...bytes(8, deltas([400000000, 400000000, 400100000, 450000000])), ...bytes(9, deltas([-300000000, -299990000, -299000000, -250000000])), ...bytes(10, [3, 4, 0, 0, 0, 0])];
  const way = (id: number, refs: number[]): number[] => bytes(3, [...varint(8), ...varint(id), ...bytes(2, [1]), ...bytes(3, [2]), ...bytes(8, deltas(refs))]);
  const block = [...bytes(1, strings.flatMap((s) => bytes(1, text(s)))), ...bytes(2, bytes(2, dense)), ...bytes(2, [...way(7, [11, 12]), ...way(8, [12, 13])])];
  const dir = await mkdtemp(path.join(tmpdir(), 'osm-import-'));
  try {
    const file = path.join(dir, 'tiny.osm.pbf');
    await writeFile(file, Buffer.concat([blob('OSMHeader', []), blob('OSMData', block)]));
    const x = await readExtract(file, [-30.01, 39.99, -29.99, 40.01]);
    assert.deepEqual([...x.ways.values()], [{ id: 7, refs: [11, 12], tags: { highway: 'residential' } }]);
    // node 12 lies outside the box but belongs to way 7; node 13 is not used
    assert.deepEqual([...x.positions.keys()].sort(), [10, 11, 12]);
    assert.ok(Math.abs(x.positions.get(12)![0] + 29.9) < 1e-9);
    assert.deepEqual(x.nodes.map((n) => [n.id, n.tags]), [[10, { natural: 'tree' }]]);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('the rails of a tram lie flush in paving, unless the map gives them a bed of their own', () => {
  const nodes: Record<number, [number, number]> = {};
  const ways = [{ railway: 'tram' }, { railway: 'tram', surface: 'grass' }, { railway: 'tram', surface: 'ballast' }, { railway: 'tram', embedded: 'no' }, { railway: 'tram', bridge: 'yes' }, { railway: 'rail' }] as Tags[];
  const lines = ways.map((tags, i) => {
    const refs = [2 * i + 1, 2 * i + 2];
    nodes[refs[0]!] = [0, 100 * i];
    nodes[refs[1]!] = [50, 100 * i];
    return { id: i + 1, refs, tags };
  });
  const tables = landTables(new LocalMap(extract(nodes, lines), tmercConverter(FRAME)));
  assert.deepEqual(tables.tlm_oev_eisenbahn!.map((r) => [r.values.auf_strasse, r.values.kunstbaute]), [['Wahr', 'Keine'], ['Wahr', 'Keine'], ['Falsch', 'Keine'], ['Falsch', 'Keine'], ['Falsch', 'Bruecke'], ['Falsch', 'Keine']]);
  assert.deepEqual(tables.tlm_areale_verkehrsareal!.map((r) => r.values.objektart), ['Verkehrsflaeche', 'Gleisareal', 'Gleisareal', 'Gleisareal']);
});

test('an extract keeps what crosses or holds the box without a node in it, not what only passes near', async () => {
  const strings = ['', 'type', 'multipolygon', 'outer', 'inner', 'highway', 'primary', 'natural', 'water', 'boundary', 'administrative', 'admin_level', '4', '8', 'tunnel', 'yes', 'railway', 'rail'];
  const nodes: [number, number][] = [];
  /** Adds the nodes of a line, in thousandths of a degree from the middle of the box, which reaches 10 to each side; a closed line ends on its first node. */
  const line = (...pts: [number, number][]): number[] => {
    const first = nodes.length + 1;
    const closed = pts.length > 2 && String(pts[0]) === String(pts.at(-1));
    const own = closed ? pts.slice(0, -1) : pts;
    nodes.push(...own);
    return [...own.map((_, i) => first + i), ...(closed ? [first] : [])];
  };
  const square = (r: number): [number, number][] => [[-r, -r], [r, -r], [r, r], [-r, r], [-r, -r]];
  const around = line(...square(40));
  const way = (id: number, refs: number[], tags: number[] = []): number[] => bytes(3, [...varint(8), ...varint(id), ...bytes(2, tags.filter((_, i) => i % 2 === 0)), ...bytes(3, tags.filter((_, i) => i % 2 === 1)), ...bytes(8, deltas(refs))]);
  const [road, water] = [[5, 6], [7, 8]];
  const ways = [
    way(1, line([-50, 0], [50, 3]), road), // crosses
    way(2, line([-50, 20], [50, 20]), road), // passes north of the box
    way(3, line([-50, 0], [0, 50]), road), // passes a corner
    way(4, line([-50, -5], [-5, -50]), road), // passes another corner
    way(5, line([-15, 0], [0, 15]), road), // cuts a corner off
    way(6, line(...square(30)), water), // holds the box
    way(7, line([-30, -30], [30, -30], [30, 30], [-30, 30], [-30, 20], [20, 20], [20, -20], [-30, -20], [-30, -30]), water), // bends round the box
    way(8, line([-30, -30], [30, -30], [30, 30], [-30, 30]), road), // runs round the box, no area
    way(11, around.slice(0, 3)), // the two halves of an outline round the box
    way(12, around.slice(2)),
    way(13, line(...square(20))), // the hole of the second lake; closed, so it counts as an area that holds the box
    way(14, line([0, 0], [100, 0]), road), // a node inside
    way(15, line([-50, 1], [50, 1]), [...road, 14, 15]), // a road tunnel: the ground at its mouths is not known
    way(16, line([-50, 2], [50, 2]), [16, 17, 14, 15]), // a railway tunnel
    way(17, [...line([-50, 5]), 998, 999, ...line([50, 5])], [16, 17]), // crosses only where the extract lacks its nodes
  ];
  const area = (id: number, keys: number[], values: number[], members: [number, number][]): number[] => bytes(4, [...varint(8), ...varint(id), ...bytes(2, keys), ...bytes(3, values), ...bytes(8, members.map(([, role]) => role)), ...bytes(9, deltas(members.map(([ref]) => ref))), ...bytes(10, members.map(() => 1))]);
  const block = [
    ...bytes(1, strings.flatMap((s) => bytes(1, text(s)))),
    ...bytes(2, bytes(2, [...bytes(1, deltas(nodes.map((_, i) => i + 1))), ...bytes(8, deltas(nodes.map(([, y]) => 400000000 + y * 10000))), ...bytes(9, deltas(nodes.map(([x]) => -300000000 + x * 10000)))])),
    ...bytes(2, ways.flat()),
    ...bytes(2, [
      ...area(20, [1, 7], [2, 8], [[11, 3], [12, 3]]), // a lake that holds the box
      ...area(21, [1, 7], [2, 8], [[11, 3], [12, 3], [13, 4]]), // a lake with the box in its hole
      ...area(22, [1, 9, 11], [9, 10, 12], [[11, 3], [12, 3]]), // a canton
      ...area(23, [1, 9, 11], [9, 10, 13], [[11, 3], [12, 3]]), // a municipality
      ...area(24, [1, 7], [2, 8], [[11, 3], [99, 3]]), // a lake that the extract has only a part of
    ]),
  ];
  const dir = await mkdtemp(path.join(tmpdir(), 'osm-import-'));
  try {
    const file = path.join(dir, 'tiny.osm.pbf');
    await writeFile(file, Buffer.concat([blob('OSMHeader', []), blob('OSMData', block)]));
    const x = await readExtract(file, [-30.01, 39.99, -29.99, 40.01]);
    assert.deepEqual([...x.ways.keys()].sort((a, b) => a - b), [1, 5, 6, 11, 12, 13, 14, 16]);
    assert.deepEqual(x.relations.map((r) => r.id), [20, 23]);
    assert.deepEqual(new Set(x.positions.keys()), new Set([...x.ways.values()].flatMap((w) => w.refs)), 'every node of what is kept, and no other');
    const map = new LocalMap(x, { id: 'test', fromWgs84: (g) => ({ e: g.lon, n: g.lat }), toWgs84: (p) => ({ lon: p.e, lat: p.n }) });
    assert.deepEqual([...map.areas((t) => t.natural === 'water')].map((a) => [a.id, a.polygons.length]), [['w6', 1], ['r20', 1]]);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('an extract that is not ordered by id gets one warning', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'osm-import-'));
  try {
    for (const [ids, warnings] of [[[1, 2, 3, 4], 0], [[3, 1, 4, 2], 1]] as const) {
      const dense = [...bytes(1, deltas(ids)), ...bytes(8, deltas([0, 1, 2, 3])), ...bytes(9, deltas([0, 1, 2, 3]))];
      const file = path.join(dir, `${warnings}.osm.pbf`);
      await writeFile(file, Buffer.concat([blob('OSMHeader', []), blob('OSMData', [...bytes(1, bytes(1, [])), ...bytes(2, bytes(2, dense))])]));
      const lines: string[] = [];
      await readExtract(file, [-1, -1, 1, 1], (l) => lines.push(l));
      assert.equal(lines.filter((l) => l.startsWith('warning: ')).length, warnings, lines.join('\n'));
    }
  } finally {
    await rm(dir, { recursive: true });
  }
});

// ---- areas

test('ways join into rings whichever way they run; open ones are left out', () => {
  assert.deepEqual(joinRings([[1, 2, 3], [1, 4, 3]]).map((r) => r.length), [5]);
  assert.deepEqual(joinRings([[1, 2, 3], [3, 4]]), []);
});

test('mask outlines enclose the mask, holes included', () => {
  const size = 6;
  const mask = new Uint8Array(size * size);
  for (let r = 1; r < 5; r++) for (let c = 1; c < 5; c++) mask[r * size + c] = 1;
  mask[2 * size + 2] = 0;
  const rings = maskRings(mask, size, { minE: 0, minN: 0, maxE: 60, maxN: 60 });
  assert.equal(rings.length, 2);
  const [big, hole] = rings.map((r) => signedArea(r)).sort((a, b) => Math.abs(b) - Math.abs(a));
  // four corners cut off by half a pixel each
  assert.equal(Math.abs(big!), 1600 - 4 * 12.5);
  assert.ok(Math.sign(big!) === -Math.sign(hole!));
  assert.deepEqual(maskPolygons(rings).map((p) => p.length), [2]);
  // two separate woods are two polygons
  const two = new Uint8Array(size * size);
  two[7] = two[28] = 1;
  assert.deepEqual(maskPolygons(maskRings(two, size, { minE: 0, minN: 0, maxE: 60, maxN: 60 })).map((p) => p.length), [1, 1]);
});

// ---- buildings

const square = (w: number, d: number): [number, number][] => [[0, 0], [w, 0], [w, d], [0, d], [0, 0]];

test('storeys and heights come from the tags, else from the kind and size', () => {
  assert.equal(storeys('P+4'), 5);
  assert.equal(storeys('3'), 3);
  assert.deepEqual(eaveHeight({ building: 'yes', height: '12.5 m' }, 200, 1), { eave: 12.5, estimated: false });
  assert.equal(eaveHeight({ building: 'apartments', 'building:levels': '10' }, 400, 1).eave, 30.6);
  // a storey count in the height field
  assert.equal(eaveHeight({ building: 'apartments', height: '4' }, 400, 1).eave, 12.6);
  assert.equal(eaveHeight({ building: 'garage' }, 20, 1).estimated, true);
});

test('outlines lose doubled and straight points and run counter-clockwise', () => {
  const r = cleanRing([[0, 0], [0, 8], [10, 8], [10, 0], [5, 0], [5, 0.01], [0, 0]]);
  assert.equal(r.length, 4);
  assert.ok(signedArea(r) > 0);
  assert.equal(signedArea(inset(r, 1)!), 48);
  assert.equal(inset(r, 4.5), undefined);
});

test('a pitched roof covers the outline and faces up', () => {
  const l: [number, number][] = [[0, 0], [12, 0], [12, 6], [6, 6], [6, 14], [0, 14]];
  for (const [outline, shape] of [[square(12, 8).slice(0, 4), 'gabled'], [square(12, 8).slice(0, 4), 'hipped'], [l, undefined]] as const) {
    const { roofs } = pitchedRoof(outline, 100, shape);
    const plan = roofs.map((f) => signedArea(f.map(([e, n]) => [e, n] as const)));
    assert.ok(plan.every((a) => a > 0), `${shape}: ${plan}`);
    assert.ok(Math.abs(plan.reduce((s, a) => s + a, 0) - signedArea(outline)) < 1e-6);
  }
});

test('a building survives the way through CityGML with its roof colour', () => {
  const model = buildingModel('osm-w1', { building: 'house', 'roof:colour': 'red' }, [square(12, 8)], () => 130)!;
  const xml = cityGml([model]);
  const b = parseMember(xml.slice(xml.indexOf('<core:cityObjectMember')))!;
  assert.equal(b.id, 'osm-w1');
  assert.equal(b.roofColour, '#a4453a');
  assert.equal(b.wallColour, model.wallColour);
  assert.equal(b.facade, model.facade);
  const heights = b.surfaces.flatMap((s) => s.polygons.flat(2)).filter((_, i) => i % 3 === 2);
  assert.equal(Math.min(...heights), 129.65);
  assert.ok(Math.max(...heights) > 133);
  assert.equal(b.floor, 130);
});

test('chimneys stand on houses and lift houses on blocks, inside the outline', () => {
  const l: [number, number][] = [[0, 0], [60, 0], [60, 12], [0, 12]];
  const block = roofStructures(l, [], false, 14, 114, 1);
  assert.equal(block.roofs.length, 3);
  assert.equal(block.walls.length, 12);
  for (const [e, n, z] of block.walls.flat()) assert.ok(e > 0 && e < 60 && n > 0 && n < 12 && z >= 114 && z <= 116.5);
  assert.equal(roofStructures(l, [], false, 6, 106, 1).roofs.length, 0, 'not on low halls');
  const roof = pitchedRoof(square(12, 8), 100, 'gabled').roofs;
  const high = Math.max(...roof.flat().map((p) => p[2]));
  const house = roofStructures(square(12, 8), roof, true, 4, 100, 1);
  assert.equal(house.roofs.length, 1);
  assert.ok(Math.abs(house.roofs[0]![0]![2] - high - 0.9) < 1e-9);
  for (const [a, b, c] of [...block.roofs, ...house.roofs]) assert.ok((b![0] - a![0]) * (c![1] - a![1]) - (b![1] - a![1]) * (c![0] - a![0]) > 0, 'faces up');
});

test('pavements run along the paved streets of a town', () => {
  const road = (objektart: string, belagsart = 'Hart'): Row => ({ values: { objektart, belagsart, kunstbaute: 'Keine', verkehrsbeschraenkung: 'Keine', richtungsgetrennt: 'Falsch' }, line: [0, 0, 5, 40, 0, 5, 400, 0, 5] });
  const town = (e: number): number => (e < 100 ? 0.2 : 0);
  const p = pavements([road('4m Strasse'), road('4m Strasse', 'Natur'), road('Autobahn'), road('1m Weg')], town);
  assert.equal(Math.max(...p.flatMap((r) => r.polygons![0]![0]!.map(([e]) => e))), 100, 'only the part of the street inside the town');
  const north = Math.max(...p.flatMap((r) => r.polygons![0]![0]!.map(([, n]) => n)));
  assert.ok(north > 4 && north < 6, `${north}`);
});

test('on a slope the ground floor stands above most of the ground and the walls reach below it everywhere', () => {
  // a block of 60 m on ground that rises 1.2 m along it, with a dip of half a metre in the middle
  const ground = (e: number): number => 130 + (e / 60) * 1.2 - (e > 25 && e < 35 ? 0.5 : 0);
  const model = buildingModel('osm-w2', { building: 'apartments', 'building:levels': '4' }, [square(60, 12)], ground)!;
  assert.ok(model.floor! > 130.6 && model.floor! <= 131.2, `floor at ${model.floor}`);
  // (the four outer walls; the rest stand on the roof)
  for (const [a, b] of model.walls.slice(0, 4))
    for (let k = 0; k <= 20; k++) {
      const t = k / 20;
      const foot = a![2] + (b![2] - a![2]) * t;
      assert.ok(foot < ground(a![0] + (b![0] - a![0]) * t), 'no gap under the wall');
    }
});

test('a wall reaches down to the ground of a road beside it, where the map build digs the slope away', () => {
  // the hillside climbs by a third from a road along n = 0; the house stands 10 to 18 m from it
  const slope = (_: number, n: number): number => 100 + n / 3;
  const m = buildingModel('w1', { building: 'house' }, [square(12, 8).map(([e, n]) => [e, n + 10] as [number, number])], slope)!;
  const flat = buildingModel('w1', { building: 'house' }, [square(12, 8)], () => 100)!;
  for (const [a, b] of m.walls.filter((w) => w.length === 4 && w[0]![2] < 104)) for (const p of [a!, b!]) assert.ok(p[2] < 100 + Math.max(0, p[1] - 15) / 3, `${p[2]} at ${p[1]}`);
  assert.ok(flat.walls.every((w) => w[0]![2] >= 100 - 0.36), 'no deeper on flat ground');
  assert.ok(m.floor! > 104, 'the ground floor stays where it was');
});

test('a wall reaches down to a hollow in front of its middle, and to a road lowered later', () => {
  const hollow = (e: number, n: number): number => 100 - (Math.abs(e - 40) < 12 && n < -3 ? 3 : 0);
  const m = buildingModel('w1', { building: 'warehouse' }, [square(80, 30)], hollow)!;
  const south = m.walls.find((w) => w[0]![1] === 0 && w[1]![1] === 0)!;
  assert.ok((south[0]![2] + south[1]![2]) / 2 < 97, `${south[0]![2]} and ${south[1]![2]}`);

  const house = buildingModel('w2', { building: 'house' }, [square(12, 8)], () => 100)!;
  const before = house.walls.map((w) => w.map((p) => p[2]));
  extendWalls([house], (e) => (e < 1 ? 97 : 100));
  const low = house.walls.map((w, i) => w.some((p, k) => p[2] < before[i]![k]! - 2));
  assert.equal(low.filter(Boolean).length, 3, 'the wall beside the road and those that start there');
  assert.ok(low.slice(4).every((v) => !v), 'nothing on the roof');
});

test('a roof round a courtyard leaves the yard open', () => {
  const outer = square(30, 24).slice(0, 4);
  const yard: [number, number][] = [[10, 9], [20, 9], [20, 15], [10, 15]];
  const faces = courtyardRoof(outer, [yard], 100)!;
  const plan = faces.flatMap((f) => f.map((r) => signedArea(r.map(([e, n]) => [e, n] as const))));
  assert.ok(Math.abs(plan.reduce((s, a) => s + a, 0) - (30 * 24 - 60)) < 1e-6, String(plan));
  assert.ok(Math.max(...faces.flat(2).map((p) => p[2])) > 102);
  // wings too narrow for two slopes
  assert.equal(courtyardRoof(outer, [[[0.5, 0.5], [29.5, 0.5], [29.5, 23.5], [0.5, 23.5]]], 100), undefined);
});

test('closed streets get town houses, blocks their own facade', () => {
  const blocks = Array.from({ length: 81 }, (_, i): [number, number][][] => [square(60, 80).map(([e, n]) => [e + (i % 9) * 100, n + Math.floor(i / 9) * 100])]);
  const urban = urbanity(blocks);
  assert.equal(urban(450, 450), 1);
  assert.equal(urban(5000, 5000), 0);
  assert.ok([1, 400, 800].map((seed) => eaveHeight({ building: 'yes' }, 200, seed, 1).eave).every((e, i, all) => e >= 3 && e >= (all[i - 1] ?? 0)));
  assert.equal(facadeOf({ building: 'yes' }, 200, 6.6, 1, 7).facade, 'town');
  assert.equal(facadeOf({ building: 'apartments' }, 400, 12.6, 0, 7).facade, 'block');
  assert.equal(facadeOf({ building: 'apartments', 'building:colour': '#AABBCC' }, 400, 12.6, 0, 7).wallColour, '#aabbcc');
  assert.deepEqual(facadeOf({ building: 'garage' }, 20, 2.6, 1, 7), {});
});

test('churches, chapels and bell towers get the outlines by which the map build knows them, other sacred buildings do not', () => {
  const kinds: [Record<string, string>, string][] = [
    [{ building: 'church' }, 'Sakrales Gebaeude'],
    [{ building: 'yes', amenity: 'place_of_worship', religion: 'christian' }, 'Sakrales Gebaeude'],
    [{ building: 'chapel' }, 'Kapelle'],
    [{ building: 'campanile' }, 'Sakraler Turm'],
    [{ man_made: 'tower', 'tower:type': 'bell_tower' }, 'Sakraler Turm'],
    [{ building: 'yes', amenity: 'place_of_worship', religion: 'muslim' }, 'Gebaeude'],
    [{ building: 'yes', amenity: 'place_of_worship' }, 'Gebaeude'],
    [{ building: 'house' }, 'Gebaeude'],
  ];
  for (const [tags, kind] of kinds) assert.equal(outlineKind(tags), kind, JSON.stringify(tags));
  assert.ok(isBuilding({ man_made: 'tower', 'tower:type': 'bell_tower' }));
  assert.ok(!isBuilding({ man_made: 'tower', 'tower:type': 'communication' }));
  // the map build chooses plaster or stone; a mapped colour stays, and plaster shows it
  assert.deepEqual(facadeOf({ building: 'church' }, 400, 10, 1, 7), {});
  assert.deepEqual(facadeOf({ building: 'church', 'building:colour': '#AABBCC' }, 400, 10, 1, 7), { facade: 'plaster', wallColour: '#aabbcc' });
});

test('a bell tower is tall also without a mapped height, with a pointed roof', () => {
  const tower = (tags: Record<string, string>) => buildingModel('osm-w5', { building: 'bell_tower', ...tags }, [square(5, 5)], () => 100)!;
  const [guess, mapped] = [tower({}), tower({ height: '31' })];
  assert.deepEqual([guess.estimated, mapped.estimated], [true, false]);
  assert.equal(Math.max(...guess.walls.flat().map((p) => p[2])), 125);
  assert.equal(Math.max(...mapped.walls.flat().map((p) => p[2])), 131);
  assert.ok(Math.max(...guess.roofs.flat(2).map((p) => p[2])) > 126);
  // the map build finds the tower by its outline and puts a clock on each side
  const xml = cityGml([guess]);
  const b = parseMember(xml.slice(xml.indexOf('<core:cityObjectMember')))!;
  const polygon = [square(5, 5)];
  const { church } = churchOf(b, [{ kind: 'tower', polygon, rect: boundingRect([polygon]) }]);
  assert.equal(church?.kind, 'church');
  const { node } = buildingNode(b, { e0: 0, n0: 0 })!;
  const walls = node.children!.find((c) => c.extras?.kind === 'building-wall')!.mesh!;
  assert.equal(addFacades(b.id, walls, undefined, [230, 225, 214], undefined, b.facade, b.floor, { towers: church!.towers.map((r) => r.map(([e, n]) => [e, -n])), clock: true }).clocks, 4);
});

test('beside Swiss buildings the roofs are grey and brown and the map build chooses the walls, what is mapped stays', () => {
  const ground = () => 130;
  const make = (tags: Record<string, string>, id = 'osm-w3') => swissModel(id, tags, [square(12, 8)], ground, 1)!;
  const house = make({ building: 'house' });
  assert.equal(house.facade, undefined);
  assert.equal(house.wallColour, undefined);
  const mapped = make({ building: 'house', 'roof:colour': 'red', 'building:colour': '#aabbcc' });
  assert.equal(mapped.roofColour, '#a4453a');
  assert.equal(mapped.wallColour, '#aabbcc');
  assert.equal(mapped.facade, 'plaster', 'a material that shows the mapped colour');
  assert.equal(make({ building: 'church' }, 'osm-w1').roofColour, buildingModel('osm-w1', { building: 'church' }, [square(12, 8)], ground, 1)!.roofColour, 'a church keeps its roof');
  const big = (tags: Record<string, string>) => swissModel('osm-w4', { 'roof:shape': 'gabled', ...tags }, [square(40, 20)], ground, 1)!;
  assert.equal(big({ building: 'yes' }).facade, 'plaster', 'a large house is no hall');
  assert.equal(big({ building: 'house', 'roof:shape': 'flat' }).facade, 'plaster', 'also with a flat roof');
  assert.equal(big({ building: 'warehouse' }).facade, undefined, 'a hall the map build chooses');
  const many = Array.from({ length: 200 }, (_, i) => make({ building: 'house' }, `osm-w${i}`));
  const flat = many.filter((m) => m.roofs.every((r) => r[0]!.every((p) => p[2] === r[0]![0]![2]))).length;
  assert.ok(flat > 10 && flat < 55, `${flat} flat roofs of 200`);
  const reds = many.filter((m) => {
    const [r, g] = [1, 3].map((i) => Number.parseInt(m.roofColour!.slice(i, i + 2), 16));
    return r! - g! > 35;
  });
  assert.equal(reds.length, 0, 'no tile red');
});

// ---- roads

test('road classes', () => {
  assert.equal(roadClass({ highway: 'primary' })!.objektart, '8m Strasse');
  assert.equal(roadClass({ highway: 'primary', oneway: 'yes', lanes: '3' })!.objektart, '10m Strasse');
  assert.equal(roadClass({ highway: 'footway', footway: 'sidewalk' }), undefined);
  assert.equal(roadClass({ highway: 'construction' }), undefined);
  assert.equal(crossing([0, 0], [10, 0], [4, -1], [4, 1]), 0.4);
  assert.equal(crossing([0, 0], [10, 0], [14, -1], [14, 1]), undefined);
});

test('a motorway exit stays joined to its carriageway after the carriageway is moved to its line', () => {
  // a carriageway eastwards with a slight bend at node 2, where an exit leaves to the south-east
  const osm = extract({ 1: [-300, 0], 2: [0, 0], 3: [300, 20], 4: [150, -100] }, [
    { id: 1, refs: [1, 2, 3], tags: { highway: 'motorway', oneway: 'yes' } },
    { id: 2, refs: [2, 4], tags: { highway: 'motorway_link', oneway: 'yes' } },
  ]);
  const { tables } = roadTables(new LocalMap(osm, tmercConverter(FRAME)), () => 100, () => undefined);
  const lines = tables.tlm_strassen_strasse!.map((r) => r.line!);
  const ends = lines.flatMap((l) => [[l[0]!, l[1]!], [l[l.length - 3]!, l[l.length - 2]!]] as const);
  // node 2 is an end of all three lines: one place, 5 m left of the carriageway (north)
  const at2 = ends.filter(([e, n]) => Math.hypot(e - FRAME.e0, n - FRAME.n0) < 10);
  assert.equal(at2.length, 3);
  for (const [e, n] of at2) assert.ok(Math.hypot(e - at2[0]![0], n - at2[0]![1]) < 0.01 && n - FRAME.n0 > 4.9, `${e - FRAME.e0} ${n - FRAME.n0}`);
  // the exit's other end stays where it is
  assert.ok(ends.some(([e, n]) => Math.hypot(e - FRAME.e0 - 150, n - FRAME.n0 + 100) < 0.01));
});

test('the build draws an imported motorway where OpenStreetMap has it, up to the slip road or the expressway it becomes', () => {
  // a carriageway in a slight curve, in two ways, that becomes a slip road in the east and starts from a trunk road in the west
  const nodes: Record<number, [number, number]> = { 1: [-700, 40], 2: [-400, 10], 3: [0, 0], 4: [400, 10], 5: [600, -10], 6: [200, 2] };
  const osm = extract(nodes, [
    { id: 1, refs: [1, 2], tags: { highway: 'trunk', oneway: 'yes' } },
    { id: 2, refs: [2, 3, 6], tags: { highway: 'motorway' } },
    { id: 3, refs: [6, 4], tags: { highway: 'motorway' } },
    { id: 4, refs: [4, 5], tags: { highway: 'motorway_link' } },
  ]);
  const map = new LocalMap(osm, tmercConverter(FRAME));
  const { tables } = roadTables(map, () => 100, () => undefined);
  const lines = tables.tlm_strassen_strasse!.map((r) => ({ ...(classifyRoad(r.values as unknown as RoadAttributes) as RoadLine), points: r.line! }));
  const drawn = shiftCarriageways(lines);
  // each way's own points lie on the drawn line, and in between it stays on the way
  const at = (id: number): readonly [number, number] => map.at(id)!;
  for (const [i, refs] of [[0, [1, 2]], [1, [2, 3, 6]], [2, [6, 4]], [3, [4, 5]]] as const) {
    const p = drawn[i]!.points;
    for (let k = 0; k < p.length; k += 3) {
      const off = Math.min(...refs.slice(1).map((r, j) => {
        const [a, b] = [at(refs[j]!), at(r)];
        const [de, dn] = [b[0] - a[0], b[1] - a[1]];
        const t = Math.max(0, Math.min(1, ((p[k]! - a[0]) * de + (p[k + 1]! - a[1]) * dn) / (de * de + dn * dn)));
        return Math.hypot(p[k]! - a[0] - t * de, p[k + 1]! - a[1] - t * dn);
      }));
      assert.ok(off < 0.05, `line ${i} is ${off} m beside its way`);
    }
    const [a, b] = [at(refs[0]!), at(refs[refs.length - 1]!)];
    assert.ok(Math.hypot(p[0]! - a[0], p[1]! - a[1]) < 0.02 && Math.hypot(p[p.length - 3]! - b[0], p[p.length - 2]! - b[1]) < 0.02, `line ${i} ends at its nodes`);
  }
  // in the tables the motorway lies on its inner edge, but where the other roads are it does not move
  assert.ok(Math.abs(lines[1]!.points[0]! - at(2)[0]) < 0.01 && Math.abs(lines[2]!.points[1]! - at(6)[1] - 5) < 0.1);
});

test('the build draws an imported motorway where OpenStreetMap has it at forks, bends and roundabouts', () => {
  const ways = {
    fork: { nodes: { 1: [0, 0], 2: [300, 90], 3: [300, -90], 4: [420, -140] }, refs: [[[1, 2], 'motorway'], [[1, 3], 'motorway'], [[3, 4], 'motorway_link']] },
    // a fork behind a carriageway, whose arm soon becomes a slip road
    exit: { nodes: { 1: [-400, 0], 2: [0, 0], 3: [400, 10], 4: [80, -12], 5: [200, -50] }, refs: [[[1, 2], 'motorway'], [[2, 3], 'motorway'], [[2, 4], 'motorway'], [[4, 5], 'motorway_link']] },
    bend: { nodes: { 1: [-300, 0], 2: [0, 0], 3: [200, 80], 4: [330, 60] }, refs: [[[1, 2], 'motorway'], [[2, 3], 'motorway'], [[3, 4], 'motorway_link']] },
    ring: { nodes: { 1: [-400, 0], 2: [0, 0], 3: [40, 40], 4: [80, 0], 5: [40, -40] }, refs: [[[1, 2], 'motorway'], [[2, 5, 4, 3, 2], 'motorway', 'circular']] },
  } as Record<string, { nodes: Record<number, [number, number]>; refs: [number[], string, string?][] }>;
  for (const [name, { nodes, refs }] of Object.entries(ways)) {
    const map = new LocalMap(extract(nodes, refs.map(([r, highway, junction], i) => ({ id: i + 1, refs: r, tags: { highway, ...(junction ? { junction } : {}) } }))), tmercConverter(FRAME));
    const { tables } = roadTables(map, () => 100, () => undefined);
    const drawn = shiftCarriageways(tables.tlm_strassen_strasse!.map((r) => ({ ...(classifyRoad(r.values as unknown as RoadAttributes) as RoadLine), points: r.line! })));
    // every node of the ways is on the lines that hold it
    const ends = drawn.flatMap(({ points: p }) => [[p[0]!, p[1]!], [p[p.length - 3]!, p[p.length - 2]!]] as const);
    for (const [e, n] of ends) {
      const off = Math.min(...Object.keys(nodes).map((id) => Math.hypot(e - map.at(Number(id))![0], n - map.at(Number(id))![1])));
      assert.ok(off < 0.02, `${name}: an end ${off} m from its node`);
    }
  }
});

test('the build knows an import with the motorway lines of an earlier version', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'vt-osm-'));
  try {
    const row = (objektart: string): Row => ({ values: { objektart, richtungsgetrennt: 'Wahr' }, line: [5_500_000, 5_200_000, 1, 5_500_100, 5_200_000, 1] });
    for (const [name, objektart, old] of [['motorway', 'Autobahn', true], ['street', '6m Strasse', false]] as const) {
      const file = path.join(dir, `${name}.gpkg`);
      writeGeoPackage(file, { tlm_strassen_strasse: [row(objektart)] });
      assert.equal(hasOldImportLines(file), false, 'a new import');
      const db = new DatabaseSync(file);
      db.exec('PRAGMA user_version = 0');
      db.close();
      assert.equal(hasOldImportLines(file), old, `${name} of before`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a tunnel lies deep enough for the build to leave the ground above it closed', () => {
  const osm = extract({ 1: [-320, 0], 2: [-40, 0], 3: [40, 0], 4: [320, 0] }, [
    { id: 1, refs: [1, 2], tags: { highway: 'secondary' } },
    { id: 2, refs: [2, 3], tags: { highway: 'secondary', tunnel: 'yes', layer: '-1' } },
    { id: 3, refs: [3, 4], tags: { highway: 'secondary' } },
  ]);
  const { tables, stats } = roadTables(new LocalMap(osm, tmercConverter(FRAME)), () => 100, () => undefined);
  assert.equal(stats.tunnels, 1);
  const tunnel = tables.tlm_strassen_strasse!.find((r) => r.values.kunstbaute === 'Tunnel')!;
  const heights = (tunnel as { line: number[] }).line.filter((_, i) => i % 3 === 2);
  // tunnel-portals.ts: covered where the ground is more than 2 m above the roof
  assert.ok(heights.every((h) => Math.abs(h - (100 - TUNNEL_DEPTH)) < 1e-6 && 100 > h + tubeSection(7, 0.45).height + 2), String(heights));
});

test('a tunnel of several lines goes evenly from mouth to mouth, and does not follow the hill over it', () => {
  // a hill of 60 m, and a valley of 30 m that the second tunnel passes under
  const hill = (x: number): number => 100 + 60 * Math.max(0, 1 - Math.abs(x) / 150);
  const chain = (ground: (x: number) => number): Row[] => {
    const osm = extract({ 1: [-500, 0], 2: [-200, 0], 3: [-20, 0], 4: [0, 0], 5: [200, 0], 6: [500, 0] }, [
      { id: 1, refs: [1, 2], tags: { highway: 'secondary' } },
      ...[[2, 3], [3, 4], [4, 5]].map((refs, i) => ({ id: i + 2, refs, tags: { highway: 'secondary', tunnel: 'yes', layer: '-1' } })),
      { id: 5, refs: [5, 6], tags: { highway: 'secondary' } },
    ]);
    return roadTables(new LocalMap(osm, tmercConverter(FRAME)), (e) => ground(e - FRAME.e0), () => undefined).tables.tlm_strassen_strasse!.filter((x) => x.values.kunstbaute === 'Tunnel');
  };
  const through = chain(hill).flatMap((x) => x.line!);
  assert.equal(chain(hill).length, 3);
  for (let i = 0; i < through.length; i += 3) assert.ok(Math.abs(through[i + 2]! - (100 - TUNNEL_DEPTH)) < 0.01, `${through[i + 2]} at ${through[i]! - FRAME.e0}`);
  // under the valley it goes down, so the ground over it stays closed
  const valley = (x: number): number => 100 - 30 * Math.max(0, 1 - Math.abs(x) / 150);
  const under = chain(valley);
  for (const [k, x] of [[0, -20], [1, 0]] as const) assert.ok(under[k]!.line!.at(-1)! <= valley(x) - TUNNEL_DEPTH + 0.01);
  assert.ok(under[2]!.line!.at(-1)! > 100 - TUNNEL_DEPTH - 0.01);
});

test('a bridge clears the road below, its ramps come down to the ground, and the map build reads the lines', async () => {
  // a bridge from x = −20 to 20 over a road along y, with 300 m of road on both sides
  const osm = extract({ 1: [-320, 0], 2: [-20, 0], 3: [20, 0], 4: [320, 0], 5: [0, -200], 6: [0, 200] }, [
    { id: 1, refs: [1, 2], tags: { highway: 'secondary', name: 'High Road' } },
    { id: 2, refs: [2, 3], tags: { highway: 'secondary', bridge: 'yes', layer: '1', name: 'High Road' } },
    { id: 3, refs: [3, 4], tags: { highway: 'secondary', name: 'High Road' } },
    { id: 4, refs: [5, 6], tags: { highway: 'residential' } },
  ]);
  const { tables, stats } = roadTables(new LocalMap(osm, tmercConverter(FRAME)), () => 100, () => undefined);
  assert.deepEqual(stats, { segments: 4, bridges: 1, raised: 2, tunnels: 0 });
  const dir = await mkdtemp(path.join(tmpdir(), 'osm-import-'));
  try {
    const file = path.join(dir, 'roads.gpkg');
    writeGeoPackage(file, { ...tables, tlm_bb_bodenbedeckung: [{ values: { objektart: 'Wald' }, polygons: [[square(10, 10)]] }], empty_table: [] });
    const rect = { minE: FRAME.e0 - 500, minN: FRAME.n0 - 500, maxE: FRAME.e0 + 500, maxN: FRAME.n0 + 500 };
    const { lines } = readRoads(file, rect, { tunnels: true });
    assert.equal(lines.length, 4);
    const z = (l: (typeof lines)[number]): number[] => l.points.filter((_, i) => i % 3 === 2);
    const [west, bridge, , under] = lines as [(typeof lines)[number], (typeof lines)[number], (typeof lines)[number], (typeof lines)[number]];
    assert.ok(bridge.carried && west.carried && !under.carried);
    assert.ok(z(bridge).every((h) => Math.abs(h - 105.5) < 1e-6));
    assert.ok(z(under).every((h) => h === 100));
    assert.equal(z(west)[0], 100);
    assert.deepEqual(parseGpkg(featuresInRect(file, 'tlm_bb_bodenbedeckung', ['objektart'], { minE: -1, minN: -1, maxE: 11, maxN: 11 })[0]!.geom as Uint8Array).polygons, [[square(10, 10)]]);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('a raised pedestrian street does not carry a ramp for cars on', () => {
  // the ramp ends 25 m from the bridge, 4 m up, at another street
  const kinds = (highway: string): (string | null | undefined)[] => {
    const osm = extract({ 1: [-320, 0], 2: [-20, 0], 3: [20, 0], 4: [45, 0], 5: [45, 200], 6: [0, -200], 7: [0, 200] }, [
      { id: 1, refs: [1, 2], tags: { highway: 'secondary' } },
      { id: 2, refs: [2, 3], tags: { highway: 'secondary', bridge: 'yes', layer: '1' } },
      { id: 3, refs: [3, 4], tags: { highway: 'secondary' } },
      { id: 4, refs: [4, 5], tags: { highway } },
      { id: 5, refs: [6, 7], tags: { highway: 'residential' } },
    ]);
    const roads = roadTables(new LocalMap(osm, tmercConverter(FRAME)), () => 100, () => undefined).tables.tlm_strassen_strasse!;
    assert.ok(roads[2]!.ramp && roads[3]!.ramp && roads[2]!.line!.at(-1)! > 103.9);
    return landEnds(roads, () => 100).slice(1, 4).map((r) => r.values.kunstbaute);
  };
  assert.deepEqual(kinds('residential'), ['Bruecke', 'Bruecke', 'Bruecke']);
  assert.deepEqual(kinds('pedestrian'), ['Bruecke', 'Keine', 'Bruecke']);
});

test('a road follows the ground near a bridge, not only at its own nodes', () => {
  // 300 m of road without a node in between, over a rise of 5 m, down to a footbridge at ground height
  const osm = extract({ 1: [-300, 0], 2: [0, 0], 3: [20, 0], 4: [2000, 0], 5: [2300, 0] }, [
    { id: 1, refs: [1, 2], tags: { highway: 'residential' } },
    { id: 2, refs: [2, 3], tags: { highway: 'footway', bridge: 'yes' } },
    { id: 3, refs: [4, 5], tags: { highway: 'residential' } },
  ]);
  const ground = (e: number): number => 100 + 5 * Math.sin((Math.PI * (e - FRAME.e0)) / 300) ** 2;
  const { tables } = roadTables(new LocalMap(osm, tmercConverter(FRAME)), ground, () => undefined);
  const [road, , far] = tables.tlm_strassen_strasse! as { line: number[] }[];
  assert.equal(road!.line.length, 31 * 3);
  for (let i = 0; i < road!.line.length; i += 3) assert.ok(Math.abs(road!.line[i + 2]! - ground(road!.line[i]!)) < 1e-6);
  assert.equal(far!.line.length, 2 * 3, 'a road away from structures keeps its points');
});

test('a link that moves with its motorway keeps its shape near a bridge', () => {
  // the link leaves the motorway's node to the north-east, with a point only every 10 m or more; the node moves 5 m north
  const osm = extract({ 1: [-300, 0], 2: [0, 0], 3: [300, 0], 4: [4, 9.28], 5: [40, 92.8], 6: [60, 92.8] }, [
    { id: 1, refs: [1, 2, 3], tags: { highway: 'motorway' } },
    { id: 2, refs: [2, 4, 5], tags: { highway: 'motorway_link' } },
    { id: 3, refs: [5, 6], tags: { highway: 'motorway_link', bridge: 'yes' } },
  ]);
  const { tables } = roadTables(new LocalMap(osm, tmercConverter(FRAME)), () => 100, () => undefined);
  const { line } = tables.tlm_strassen_strasse!.find((r) => r.values.uuid === 'w2-2') as unknown as { line: number[] };
  assert.ok(Math.abs(line[1]! - FRAME.n0 - 5) < 0.01, 'its end moves with the motorway');
  for (let i = 4; i < line.length; i += 3) assert.ok(line[i]! > line[i - 3]!, 'and it never turns back');
});

test('a motorway keeps its bend when it moves to its line near a bridge', () => {
  // 150 m east, 6 m to the north-east, then a bridge the same way: the first leg must not set the bend's direction alone
  const osm = extract({ 1: [-150, 0], 2: [0, 0], 3: [4.24, 4.24], 4: [60, 60] }, [
    { id: 1, refs: [1, 2, 3], tags: { highway: 'motorway', oneway: 'yes' } },
    { id: 2, refs: [3, 4], tags: { highway: 'motorway', oneway: 'yes', bridge: 'yes' } },
  ]);
  const { tables } = roadTables(new LocalMap(osm, tmercConverter(FRAME)), () => 100, () => undefined);
  const lines = tables.tlm_strassen_strasse!.map((r) => (r as unknown as { line: number[] }).line);
  const line = lines.find((l) => l[0]! < FRAME.e0 - 100)!;
  const turns = Array.from({ length: line.length / 3 - 2 }, (_, i) => {
    const at = (k: number): number => Math.atan2(line[(k + 1) * 3 + 1]! - line[k * 3 + 1]!, line[(k + 1) * 3]! - line[k * 3]!);
    return (Math.abs(at(i + 1) - at(i)) * 180) / Math.PI;
  });
  assert.ok(Math.max(...turns) < 60, `a turn of ${Math.max(...turns).toFixed(0)} degrees`);
});

test('a damaged extract stops with an error, not a loop', () => {
  assert.throws(() => new Pbf(Uint8Array.from([0x80])).varint(), /runs past its end/);
  assert.throws(() => new Pbf(Uint8Array.from(Array(11).fill(0xff))).varint(), /runs past its end/);
  assert.throws(() => new Pbf(Uint8Array.from([5, 1, 2])).message(), /runs past its end/);
  assert.equal(new Pbf(Uint8Array.from([0xac, 0x02])).varint(), 300);
});

// ---- terrain

test('the bare ground loses a block of buildings but keeps a slope', () => {
  const n = 30;
  const slope = (c: number, r: number): number => 100 + c * 2 + r;
  const roof = (c: number, r: number): number => (c >= 13 && c <= 15 && r >= 13 && r <= 15 ? 15 : 0);
  const data = Float32Array.from({ length: n * n }, (_, i) => slope(i % n, Math.floor(i / n)) + roof(i % n, Math.floor(i / n)));
  const r: Raster = { x0: 0, y0: 0, dx: 1, dy: 1, width: n, height: n, bands: 1, data };
  const g = bareGround(r, (c, w) => (c >= 11 && c <= 17 && w >= 11 && w <= 17 ? 1 : 0));
  assert.ok(Math.abs(g.data[14 * n + 14]! - slope(14, 14)) < 4, String(g.data[14 * n + 14]));
  assert.ok(Math.abs(g.data[5 * n + 5]! - slope(5, 5)) < 0.01);
});

test('the roof mask covers every part of a footprint', () => {
  // a 200 × 100 m warehouse south-west of the centre, on 1" pixels
  const osm = extract({ 1: [-200, -100], 2: [0, -100], 3: [0, 0], 4: [-200, 0] }, [{ id: 1, refs: [1, 2, 3, 4, 1], tags: { building: 'warehouse' } }]);
  const sw = localToWgs84(FRAME, { e: FRAME.e0 - 400, n: FRAME.n0 - 400 });
  const d = 1 / 3600;
  const width = 40;
  const surface: Raster = { x0: sw.lon, y0: sw.lat + width * d, dx: d, dy: d, width, height: width, bands: 1, data: new Float32Array(width * width) };
  const built = builtCover(new LocalMap(osm, tmercConverter(FRAME)), surface, FRAME.lat0);
  const pixelArea = d * d * 111_320 ** 2 * Math.cos((FRAME.lat0 * Math.PI) / 180);
  assert.ok(Math.abs(built.reduce((s, v) => s + v, 0) - 20_000 / pixelArea) < 1e-3);
  const at = (x: number, y: number): number => {
    const g = localToWgs84(FRAME, { e: FRAME.e0 + x, n: FRAME.n0 + y });
    return built[Math.floor((surface.y0 - g.lat) / d) * width + Math.floor((g.lon - surface.x0) / d)]!;
  };
  // under the far corner as under the first one (near the walls the 3 × 3 spread reaches outside), nothing a block away
  assert.ok(at(-20, -20) > 0.3 && at(-180, -80) > 0.3, `${at(-20, -20)} ${at(-180, -80)}`);
  assert.equal(at(150, 150), 0);
});

test('height parts of different widths join on the finest grid, the sea at 0', () => {
  // heights rising eastwards: a southern part of 1 unit pixels and a northern one of 1.5 (as north of 50°)
  const part = (y0: number, dx: number, width: number): Raster => ({ x0: 0, y0, dx, dy: 1, width, height: 2, bands: 1, data: Float32Array.from({ length: width * 2 }, (_, i) => ((i % width) + 0.5) * dx) });
  const m = mosaic([part(2, 1, 6), part(4, 1.5, 4)], [0, 0, 8, 4]);
  assert.deepEqual([m.x0, m.y0, m.dx, m.width, m.height], [0, 4, 1, 8, 4]);
  const row = (r: number): number[] => [...m.data.subarray(r * 8, r * 8 + 8)];
  assert.deepEqual(row(3), [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 0, 0]);
  // the northern part spans the same width, not two thirds of it
  assert.ok(Math.abs(row(0)[2]! - 2.5) < 1e-6 && row(0)[5]! > 5 && row(0)[6] === 0, String(row(0)));
});

test('height tiles say where they lie', async () => {
  const bytes = heightTiff(5_500_000, 5_201_000, 10, 100, (e, n) => (e - 5_500_000) / 10 + (n - 5_200_000) / 1000);
  const image = await (await fromArrayBuffer(bytes.slice().buffer)).getImage();
  assert.deepEqual(image.getBoundingBox(), [5_500_000, 5_200_000, 5_501_000, 5_201_000]);
  const [data] = (await image.readRasters()) as unknown as [Float32Array];
  assert.ok(Math.abs(data[0]! - 1.495) < 1e-3);
});

test('writes only into a new folder or one it made before', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'osm-out-'));
  try {
    const src = path.join(dir, 'swisstopo');
    await checkOutput(src);
    await mkdir(src);
    await checkOutput(src);
    await writeFile(path.join(src, 'manifest.json'), JSON.stringify({ source: 'osm-import', entries: [] }));
    await checkOutput(src);
    // the swisstopo downloads of a data folder
    await writeFile(path.join(src, 'manifest.json'), JSON.stringify({ source: 'swisstopo-download', entries: [] }));
    await assert.rejects(checkOutput(src), /did not make/);
    await rm(path.join(src, 'manifest.json'));
    await writeFile(path.join(src, 'tile.tif'), '');
    await assert.rejects(checkOutput(src), /did not make/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

/** A catalogue scene of a fictional grid whose data covers [west, south, east, north] in degrees. */
function item(tile: string, date: string, cloud: number, [w, so, e, n]: [number, number, number, number]): SceneItem {
  return { id: `${tile}_${date}`, url: `https://example.test/${tile}_${date}/TCI.tif`, date: `${date}T10:00:00Z`, tile, cloud, footprint: [[[w, so], [e, so], [e, n], [w, n], [w, so]]] };
}
/** Tiles A (south) and B (north), overlapping between 0.9° and 1°, and W over both. */
const SOUTH: [number, number, number, number] = [0, 0, 2, 1];
const NORTH: [number, number, number, number] = [0, 0.9, 2, 2];

test('the imagery comes from one scene whose data covers the box, else from the scenes of one day and then the clearest for the rest', () => {
  const box: [number, number, number, number] = [0.5, 0.8, 1.5, 1.2];
  const ids = (items: SceneItem[]): string[] => pickScenes(items, box).map((s) => s.id);
  // a whole cover wins, a winter one never
  assert.deepEqual(ids([item('A', '2026-07-01', 0, SOUTH), item('W', '2026-08-01', 3, [0, 0, 2, 2]), item('W', '2026-01-01', 0, [0, 0, 2, 2])]), ['W_2026-08-01']);
  // data that covers only part of the box (a slanted or cut edge) is no whole cover: the strip it leaves comes from the others
  assert.deepEqual(ids([item('W', '2026-08-01', 0, [0, 0, 1.4, 2]), item('A', '2026-08-01', 1, SOUTH), item('B', '2026-08-01', 1, NORTH)]), ['W_2026-08-01', 'B_2026-08-01', 'A_2026-08-01']);
  // across the tiles: the day that has both, though each tile has a clearer scene on another day
  assert.deepEqual(ids([item('A', '2026-07-01', 0, SOUTH), item('B', '2026-06-01', 0, NORTH), item('A', '2026-08-01', 2, SOUTH), item('B', '2026-08-01', 1, NORTH)]), ['B_2026-08-01', 'A_2026-08-01']);
  // no day with both: the day that covers the most, then the clearest scene for the rest; a scene beside the box is left out
  assert.deepEqual(ids([item('A', '2026-07-01', 1, SOUTH), item('A', '2026-08-01', 0.5, SOUTH), item('B', '2026-06-01', 2, NORTH), item('B', '2026-06-02', 3, NORTH), item('E', '2026-08-01', 0, [1.6, 0, 3, 2])]), ['B_2026-06-01', 'A_2026-08-01']);
  // a scene with data over part of its tile: another one fills the rest
  assert.deepEqual(ids([item('A', '2026-08-01', 0, SOUTH), item('B', '2026-08-01', 0, [0, 0.9, 1.3, 2]), item('B', '2026-07-01', 2, NORTH)]), ['B_2026-08-01', 'A_2026-08-01', 'B_2026-07-01']);
  assert.deepEqual(ids([item('A', '2026-01-01', 0, SOUTH)]), []);
});

test('a narrow gap between the scenes of one day is found, and a scene of another day fills it', () => {
  // a box of 0.1°: two scenes of a day leave a strip of 0.002° (about 150 m) between them
  const box: [number, number, number, number] = [9, 46, 9.1, 46.05];
  const ids = pickScenes([item('A', '2026-08-01', 0, [8.9, 45.9, 9.05, 46.1]), item('B', '2026-08-01', 0, [9.052, 45.9, 9.2, 46.1]), item('C', '2026-07-01', 5, [9.04, 45.9, 9.06, 46.1])], box).map((s) => s.id);
  assert.deepEqual(ids, ['A_2026-08-01', 'B_2026-08-01', 'C_2026-07-01']);
});

test('a scene named by its URL takes its id and date from it', () => {
  assert.deepEqual(namedScene('https://example.test/32/T/MS/2026/7/S2B_32TMS_20260724_0_L2A/TCI.tif'), { url: 'https://example.test/32/T/MS/2026/7/S2B_32TMS_20260724_0_L2A/TCI.tif', id: 'S2B_32TMS_20260724_0_L2A', date: '2026-07-24' });
  assert.equal(namedScene('https://example.test/scene/TCI.tif').date, '');
});

test('a true-colour raster has data inside its edge and away from its empty part, black shadows included', () => {
  // 10 × 10 pixels of 10 m: the western 4 columns empty (black), one black pixel of shadow at column 7, row 7
  const data = new Uint8Array(10 * 10 * 3).fill(100);
  for (let w = 0; w < 10; w++) data.fill(0, w * 30, w * 30 + 12);
  data.fill(0, (7 * 10 + 7) * 3, (7 * 10 + 8) * 3);
  const r: Raster = { x0: 0, y0: 100, dx: 10, dy: 10, width: 10, height: 10, bands: 3, data };
  assert.equal(hasData(r, 65, 55), true);
  assert.equal(hasData(r, 75, 25), true, 'on the shadow');
  assert.equal(hasData(r, 20, 55), false, 'in the empty part');
  assert.equal(hasData(r, 40, 55), false, 'next to the empty part');
  assert.equal(hasData(r, 98, 55), false, 'beyond the last pixel centre');
  assert.equal(hasData(r, 120, 55), false, 'outside');
});

test('an image cell fills what no scene covers with its mean colour, and is left out when none covers it', () => {
  // in a cell of 8 × 8 pixels of 5 m: scene 0 gives the 3 western columns in green, scene 1 the fourth in red, none the eastern half
  const colour = (e: number): SceneColour | undefined => (e < 15 ? [0, 200, 0, 0] : e < 20 ? [200, 0, 0, 1] : undefined);
  const cell = imageCell(colour, 0, 40, 5, 8)!;
  assert.equal(cell.empty, 32);
  assert.equal(cell.covered, 32);
  assert.deepEqual(cell.scenes, [0, 1]);
  assert.deepEqual(cell.mean, [50, 150, 0]);
  assert.deepEqual([...cell.data.slice(0, 3)], [0, 200, 0]);
  assert.deepEqual([...cell.data.slice(3 * 3, 4 * 3)], [200, 0, 0]);
  assert.deepEqual([...cell.data.slice(7 * 3, 8 * 3)], [50, 150, 0], 'the eastern half: the mean');
  assert.equal(imageCell(() => undefined, 0, 40, 5, 8), undefined);
});

test('a network read is tried again when its connection drops, not when the server answers with an error', async () => {
  let calls = 0;
  const flaky = async (): Promise<string> => {
    if (++calls < 3) throw new TypeError('fetch failed');
    return 'read';
  };
  assert.equal(await retrying(flaky, 1), 'read');
  assert.equal(calls, 3);
  calls = 0;
  await assert.rejects(
    retrying(async () => {
      calls++;
      throw new Error('HTTP 500');
    }, 1),
    /HTTP 500/,
  );
  assert.equal(calls, 1);
  calls = 0;
  await assert.rejects(
    retrying(async () => {
      calls++;
      throw new TypeError('fetch failed');
    }, 1),
    /fetch failed/,
  );
  assert.equal(calls, 4, 'three times again, then it gives up');
  // the connection drops while the body comes
  calls = 0;
  assert.equal(
    await retrying(async () => {
      if (++calls < 2) throw new TypeError('terminated');
      return 'read';
    }, 1),
    'read',
  );
  assert.equal(calls, 2);
});

// ---- cells of the Swiss grid

test('cells are named one by one, by a box or by a block, and stay on the Swiss grid', () => {
  assert.deepEqual(parseCells({ cells: '2601-1200, 2600-1200' }), ['2600,1200', '2601,1200']);
  // every cell that shares ground with the box, together with the ones named
  assert.deepEqual(parseCells({ box: '2600500,1200000,2602000,1200001', cells: '2600-1200,2605-1201' }), ['2600,1200', '2601,1200', '2605,1201']);
  assert.equal(parseCells({ blocks: '2592-1200' }).length, 256);
  assert.throws(() => parseCells({ cells: '2600' }), /not a cell/);
  assert.throws(() => parseCells({ box: '2600000,1200000,2600000,1201000' }), /--box/);
  assert.throws(() => parseCells({ box: '2600000,1200000,,1201000' }), /--box/);
  assert.throws(() => parseCells({ box: '0,0,5500000,5200000' }), /outside the Swiss block grid/);
  assert.throws(() => parseCells({ cells: '5500-5200' }), /outside the Swiss block grid/);
  assert.deepEqual(blocksOfCells(['2608,1200', '2607,1200', '2607,1201']).map((b) => b.id), ['2592-1200', '2608-1200']);
});

test('an LV95 area keeps its cells apart and rings them; a square has a frame of its own', () => {
  const a = lv95Area(['2600,1200', '2604,1201']);
  assert.equal(a.crs, LV95);
  assert.equal(a.lift, LN02_OFFSET);
  assert.deepEqual(a.rect, { minE: 2600000, minN: 1200000, maxE: 2605000, maxN: 1202000 });
  assert.equal(a.cells.length, 2);
  // nine cells round each, and nothing between them
  assert.equal(a.ring.length, 18);
  assert.ok(!a.ring.some((r) => r.minE === 2602000));
  assert.deepEqual(a.file, { aoi: { center_lv95_e: 2602500, center_lv95_n: 1201000, size_m: 5000 }, cells: ['2600,1200', '2604,1201'] });
  const s = squareArea(40, -30, 3);
  assert.deepEqual(s.crs.frame, FRAME);
  assert.deepEqual([s.cells.length, s.ring.length, s.lift], [16, 36, 0]);
  assert.deepEqual(s.rect, { minE: 5498000, minN: 5198000, maxE: 5502000, maxN: 5202000 });
  assert.deepEqual(s.file, { aoi: { center_lv95_e: 5500000, center_lv95_n: 5200000, size_m: 4000 } });
  assert.throws(() => squareArea(40, -30, 0), /--size/);
  assert.throws(() => squareArea(40, -30, Infinity), /--size/);
});

test('the box in degrees holds a wide area, also between its corners', () => {
  const r = { minE: 2480000, minN: 1080000, maxE: 2840000, maxN: 1300000 };
  const [w, s, e, n] = frameBbox(LV95, r);
  for (let x = r.minE; x <= r.maxE; x += 5000)
    for (const y of [r.minN, r.maxN]) {
      const g = LV95.toWgs84({ e: x, n: y });
      assert.ok(g.lon >= w && g.lon <= e && g.lat >= s - 5e-4 && g.lat <= n + 5e-4, `${x},${y}`);
    }
});

test('the frames do not mix their options', async () => {
  const lines: string[] = [];
  const log = (l: string): void => void lines.push(l);
  await assert.rejects(run(['--frame', 'lv95', '--cells', '2600-1200', '--center', '40,-30', '--out', 'x'], log), /--center/);
  await assert.rejects(run(['--osm', 'x', '--center', '40,-30', '--size', '2', '--cells', '2600-1200', '--out', 'x'], log), /need --frame lv95/);
  await assert.rejects(run(['--frame', 'utm', '--out', 'x'], log), /--frame/);
  assert.equal(await run(['--frame', 'lv95', '--out', 'x'], log), 1);
  assert.match(lines.join('\n'), /Usage/);
});

test('extracts of neighbouring blocks merge into one, whatever their order', () => {
  const a: OsmExtract = { date: '2020-01-02', positions: new Map([[1, [0, 0]], [2, [1, 0]]]), nodes: [{ id: 2, tags: {}, lon: 1, lat: 0 }], ways: new Map([[8, { id: 8, tags: {}, refs: [1, 2] }]]), relations: [{ id: 5, tags: {}, members: [] }] };
  const b: OsmExtract = { date: '2020-01-01', positions: new Map([[2, [1, 0]], [3, [2, 0]]]), nodes: [{ id: 2, tags: {}, lon: 1, lat: 0 }, { id: 1, tags: {}, lon: 0, lat: 0 }], ways: new Map([[8, { id: 8, tags: {}, refs: [1, 2] }], [7, { id: 7, tags: {}, refs: [2, 3] }]]), relations: [{ id: 5, tags: {}, members: [] }] };
  const m = mergeExtracts([a, b]);
  assert.equal(m.date, '2020-01-01');
  assert.deepEqual([[...m.ways.keys()], m.nodes.map((n) => n.id), m.relations.length, m.positions.size], [[7, 8], [1, 2], 1, 3]);
  // of an object in both, the newest version, its place and its tags together
  const moved: OsmExtract = { ...a, positions: new Map([[2, [1.5, 0]]]), nodes: [{ id: 2, tags: { ref: '9' }, lon: 1.5, lat: 0 }] };
  for (const parts of [[moved, b], [b, moved]]) {
    const x = mergeExtracts(parts);
    assert.deepEqual([[...x.ways.keys()], x.positions.get(2), x.nodes.find((n) => n.id === 2)!.tags], [[7, 8], [1.5, 0], { ref: '9' }]);
  }
});

test('the objects of a block have the date of its own extract', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'osm-dates-'));
  try {
    const file = path.join(dir, 'x.osm.pbf');
    await writeFile(file, blob('OSMHeader', [...varint(32 * 8), ...varint(1577836800)]));
    const extracts = [{ file, date: '2026-02-03', block: '2592-1200' }, { file, date: '2026-02-05', block: '2608-1200' }];
    const dateOf = async (list: { file: string; date?: string; block?: string }[], block: string) => (await readBlock(list, block, [0, 0, 1, 1], LV95)).date;
    assert.deepEqual([await dateOf(extracts, '2592-1200'), await dateOf(extracts, '2608-1200'), await dateOf([{ file }], '2608-1200')], ['2026-02-03', '2026-02-05', '2020-01-01T00:00:00.000Z']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the lanes of a border block are cut with the roads as far around it as its build reads them', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'osm-around-'));
  try {
    const rect = { minE: 2592000, minN: 1200000, maxE: 2608000, maxN: 1216000 };
    // a road 1 km west of the block
    const nodes = [0, 100].map((n) => LV95.toWgs84({ e: rect.minE - 1000, n: rect.minN + 8000 + n }));
    const strings = ['', 'highway', 'primary'];
    const dense = [...bytes(1, deltas([1, 2])), ...bytes(8, deltas(nodes.map((p) => Math.round(p.lat * 1e7)))), ...bytes(9, deltas(nodes.map((p) => Math.round(p.lon * 1e7))))];
    const way = bytes(3, [...varint(8), ...varint(7), ...bytes(2, [1]), ...bytes(3, [2]), ...bytes(8, deltas([1, 2]))]);
    const file = path.join(dir, 'x.osm.pbf');
    await writeFile(file, Buffer.concat([blob('OSMHeader', []), blob('OSMData', [...bytes(1, strings.flatMap((s) => bytes(1, text(s)))), ...bytes(2, bytes(2, dense)), ...bytes(2, way)])]));
    assert.deepEqual([...(await readAround([{ file }], { name: '2592-1200', rect }, LV95)).map.osm.ways.keys()], [7]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a cut per block is recorded with its checksum, keeps the other entries and never replaces an older file', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'osm-cut-'));
  try {
    // a header with the date 2020-01-01 (field 32)
    const osm = path.join(dir, 'country.osm.pbf');
    await writeFile(osm, blob('OSMHeader', [...varint(32 * 8), ...varint(1577836800)]));
    assert.equal(await extractDate(osm), '2020-01-01T00:00:00.000Z');
    const src = path.join(dir, 'swisstopo');
    await mkdir(src);
    const other = { dataset: 'terrain', collection: 'x', item: 'x', itemDate: '', asset: 'x.tif', size: 1, path: 'x/x.tif', href: '' };
    await writeFile(path.join(src, 'manifest.json'), JSON.stringify({ source: 'swisstopo-download', updated: '', entries: [other] }));
    let round = 'first';
    const boxes: Record<string, number[]> = {};
    const osmium: Osmium = async (args) => {
      const c = JSON.parse(await readFile(args[args.indexOf('--config') + 1]!, 'utf8')) as { directory: string; extracts: { output: string; bbox: number[] }[] };
      assert.equal(args.at(-1), osm);
      for (const x of c.extracts) {
        boxes[x.output] = x.bbox;
        await writeFile(path.join(c.directory, x.output), `${x.output} ${x.output.startsWith('2592') ? round : ''}`);
      }
    };
    const blocks = ['2592-1200', '2608-1200'].map(parseBlockId);
    // a cut that fails in a new folder can be run again
    const fresh = path.join(dir, 'fresh');
    await assert.rejects(cutBlocks(osm, blocks, fresh, undefined, () => Promise.reject(new Error('no osmium'))), /no osmium/);
    assert.equal((await cutBlocks(osm, blocks, fresh, undefined, osmium)).length, 2);
    const [a, b] = await cutBlocks(osm, blocks, src, undefined, osmium);
    // the block and a margin round it
    const p = LV95.toWgs84({ e: 2592000, n: 1200000 });
    const [w, s, e, n] = boxes['2592-1200.osm.pbf']!;
    assert.ok(w! < p.lon && s! < p.lat && e! > p.lon && n! > p.lat);
    round = 'second';
    const [a2, b2] = await cutBlocks(osm, blocks, src, undefined, osmium);
    assert.notEqual(a2!.sha256, a!.sha256);
    assert.equal(b2!.sha256, b!.sha256);
    const m = await readManifest(src);
    assert.equal(m!.source, 'swisstopo-download');
    assert.equal(m!.entries.length, 3);
    assert.deepEqual(m!.entries.find((x) => x.path === other.path), other);
    assert.deepEqual(cutOf(m, '2592-1200'), a2);
    assert.equal(cutOf(m, '2624-1200'), undefined);
    assert.deepEqual((await readdir(path.join(src, EXTRACT_COLLECTION))).sort(), [a!.asset, a2!.asset, b!.asset].sort());
    // files without a manifest are not this tool's to list
    const loose = path.join(dir, 'loose');
    await mkdir(loose);
    await writeFile(path.join(loose, 'tile.tif'), '');
    await assert.rejects(cutBlocks(osm, blocks, loose, undefined, osmium), /no manifest/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('the source files keep the cuts in their manifest, and a zip of the same contents has the same bytes', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'osm-pkg-'));
  try {
    const kept = { dataset: 'openstreetmap', collection: EXTRACT_COLLECTION, item: 'osm_2592-1200', itemDate: '', asset: 'c', size: 1, path: 'c', href: '' };
    const pkg = new SourcePackage(dir);
    await pkg.add('a', 'a', 'a.bin', Uint8Array.of(1), '2020-01-01');
    await pkg.finish({ source: 'osm-import' }, () => [kept]);
    assert.deepEqual((await readManifest(dir))!.entries.map((e) => e.item), ['osm_2592-1200', 'a']);
    // the date and time in the zip's header: 1 January 1980, 0:00, whenever it is written
    assert.equal(Buffer.from(zipOne('a', Uint8Array.of(1, 2))).readUInt32LE(10), 0x00210000);
  } finally {
    await rm(dir, { recursive: true });
  }
});

// ---- the whole import, with made-up rasters in the place of the network

test('an import limits the grade of its bridges, the walls go down to the roads this lowers, and a road runs through a building over it', async (t) => {
  const [lat, lon] = [40.2, -27];
  const { crs } = squareArea(lat, lon, 2);
  const at = (e: number, n: number): { lon: number; lat: number } => crs.toWgs84({ e: middle.e + e, n: middle.n + n });
  const middle = crs.fromWgs84({ lon, lat });
  // a bank of 15 m under a bridge of 40 m, a house beside the road on its high side, and one over the road
  const places: [number, number][] = [[-600, 0], [-20, 0], [20, 0], [600, 0], [40, 7], [52, 7], [52, 16], [40, 16], [200, -9], [212, -9], [212, 9], [200, 9]];
  const strings = ['', 'highway', 'primary', 'bridge', 'yes', 'layer', '1', 'building', 'house'];
  const degrees = places.map(([e, n]) => at(e, n));
  const nodes = [...bytes(1, deltas(places.map((_, i) => i + 1))), ...bytes(8, deltas(degrees.map((g) => Math.round(g.lat * 1e7)))), ...bytes(9, deltas(degrees.map((g) => Math.round(g.lon * 1e7))))];
  const way = (id: number, refs: number[], tags: [number, number][]): number[] => bytes(3, [...varint(8), ...varint(id), ...bytes(2, tags.map((x) => x[0])), ...bytes(3, tags.map((x) => x[1])), ...bytes(8, deltas(refs))]);
  const ways = [way(1, [1, 2], [[1, 2]]), way(2, [2, 3], [[1, 2], [3, 4], [5, 6]]), way(3, [3, 4], [[1, 2]]), way(4, [5, 6, 7, 8, 5], [[7, 8]]), way(5, [9, 10, 11, 12, 9], [[7, 8]])];
  const block = [...bytes(1, strings.flatMap((s) => bytes(1, text(s)))), ...bytes(2, bytes(2, nodes)), ...bytes(2, ways.flat())];

  const pixels = <T extends Float32Array | Uint8Array>(data: T, value: (x: number, y: number) => number, x0: number, y0: number, step: number, size: number): T => {
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) data[r * size + c] = value(x0 + (c + 0.5) * step, y0 - (r + 0.5) * step);
    return data;
  };
  const degree = (step: number, half: number, value: (x: number, y: number) => number, float: boolean): ArrayBuffer => {
    const size = Math.round((2 * half) / step);
    const place = { width: size, height: size, ModelPixelScale: [step, step, 0], ModelTiepoint: [0, 0, 0, lon - half, lat + half, 0], GeographicTypeGeoKey: 4326, GTModelTypeGeoKey: 2, GTRasterTypeGeoKey: 1 };
    return writeArrayBuffer(pixels(float ? new Float32Array(size * size) : new Uint8Array(size * size), value, lon - half, lat + half, step, size), { ...place, ...(float ? { SampleFormat: [3], BitsPerSample: [32] } : { BitsPerSample: [8] }) }) as ArrayBuffer;
  };
  const scale = 111320 * Math.cos((lat * Math.PI) / 180);
  const heights = degree(0.0001, 0.03, (x) => 100 + 15 * Math.max(0, Math.min(1, ((x - lon) * scale + 20) / 40)), true);
  const cover = degree(0.001, 0.05, () => 30, false);
  const utm = wgs84ToLocal(utmNorth(26), { lon, lat });
  const image = writeArrayBuffer(new Uint8Array(400 * 400 * 3).fill(90), { width: 400, height: 400, SamplesPerPixel: 3, PhotometricInterpretation: 2, BitsPerSample: [8, 8, 8], ModelPixelScale: [20, 20, 0], ModelTiepoint: [0, 0, 0, utm.e - 4000, utm.n + 4000, 0], ProjectedCSTypeGeoKey: 32626, GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 1 }) as ArrayBuffer;
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const file = new Uint8Array(url.includes('copernicus') ? heights : url.includes('worldcover') ? cover : image);
    if (init?.method === 'HEAD') return new Response(null);
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get('range') ?? '')!;
    const part = file.slice(Number(from), Number(to) + 1);
    return new Response(part, { status: 206, headers: { 'content-range': `bytes ${from}-${Number(from) + part.length - 1}/${file.length}`, 'content-length': String(part.length) } });
  });

  const dir = await mkdtemp(path.join(tmpdir(), 'osm-run-'));
  try {
    const osm = path.join(dir, 'made-up.osm.pbf');
    await writeFile(osm, Buffer.concat([blob('OSMHeader', []), blob('OSMData', block)]));
    const out = path.join(dir, 'out');
    assert.equal(await run(['--osm', osm, '--center', `${lat},${lon}`, '--size', '2', '--imagery', 'https://example.test/S2A_26TMK_20260701_0_L2A/TCI.tif', '--out', out], () => {}), 0);
    const { entries } = (await readManifest(path.join(out, 'swisstopo')))!;
    const unzipped = async (dataset: string): Promise<Uint8Array> => Object.values(unzipSync(new Uint8Array(await readFile(path.join(out, 'swisstopo', entries.find((e) => e.dataset === dataset)!.path)))))[0]!;
    const gpkg = path.join(dir, 'roads.gpkg');
    await writeFile(gpkg, await unzipped('roads'));
    const everywhere = { minE: middle.e - 2000, minN: middle.n - 2000, maxE: middle.e + 2000, maxN: middle.n + 2000 };
    const roads = featuresInRect(gpkg, 'tlm_strassen_strasse', ['kunstbaute'], everywhere).map((r) => ({ bridge: r.kunstbaute === 'Bruecke', line: parseGpkg(r.geom as Uint8Array).lines[0]! }));
    const { line } = roads.find((r) => r.bridge)!;
    assert.ok(Math.abs(line.at(-1)! - line[2]!) / 40 <= MAX_GRADE.main + 0.001, `${line[2]} to ${line.at(-1)}`);
    // the road goes down at the high side, by the house
    const east = roads.find((r) => !r.bridge && r.line.some((v, i) => i % 3 === 0 && v > middle.e + 100))!.line;
    let road = Infinity;
    for (let i = 0; i < east.length; i += 3) if (east[i]! > middle.e + 38 && east[i]! < middle.e + 54) road = Math.min(road, east[i + 2]!);
    assert.ok(road < 113, `${road}`);
    const gml = new TextDecoder().decode(await unzipped('buildings'));
    const walls = [...gml.matchAll(/<bldg:WallSurface>.*?<\/bldg:WallSurface>/gs)].flatMap((w) => [...w[0].matchAll(/<gml:posList[^>]*>([^<]*)</g)].map((p) => p[1]!.split(' ').map(Number)));
    assert.ok(Math.min(...walls.map((w) => w[2]!)) < road, 'no gap between the wall and the cutting');
    const over = walls.filter((w) => w.every((v, i) => i % 3 !== 0 || v > middle.e + 190));
    const free = over.filter((w) => { const n = w.filter((_, i) => i % 3 === 1); return Math.min(...n) < middle.n + 1 && Math.max(...n) > middle.n - 1; });
    assert.ok(over.length > free.length && free.length > 0);
    assert.ok(free.every((w) => Math.min(...w.filter((_, i) => i % 3 === 2)) > 119), 'the road is free');
  } finally {
    await rm(dir, { recursive: true });
  }
});
