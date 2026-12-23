/** Street objects of a fictional village: matched with their roads, cut into a file, placed on the drawn roads. */
import assert from 'node:assert/strict';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { blockRect, parseBlockId } from '../lib/blocks.ts';
import { EXTRACT_COLLECTION } from '../osm-import/cut.ts';
import { readManifest, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { OSM_CREDIT } from '../lib/source-terms.ts';
import { parseGpkgLines } from '../map/geopackage.ts';
import { roadsOf, type RoadAttributes } from '../map/roads.ts';
import { buildRoadNetwork } from '../map/road-network.ts';
import { fingerprint, readSwisstopoFiles } from '../map/sources.ts';
import { FIXTURE_CENTRE, fixtureHeight, gpkgLine, writeFixture } from '../map/test-helpers.ts';
import { buildWorld, type WorldBuildOptions } from '../map/world/build.ts';
import { placeObjects, type Placing } from '../map/world/objects.ts';
import type { ObjectsFile } from '../map/world/objects-format.ts';
import { STATE_FILE } from '../map/world/schedule.ts';
import type { WorldManifest } from '../map/world/types.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { OsmExtract, Tags } from '../osm-import/pbf.ts';
import { writeCut } from '../survey/cut.ts';
import { CUT_VERSION, emptyCoverage } from '../survey/format.ts';
import { additionsOf, compassOf, cutAdditions, cutBlockAdditions, isMarked } from './cut.ts';
import { readObjects, type MappedObject } from './format.ts';
import { osmRoads, RoadMatcher, tlmLines } from './match.ts';

type XY = readonly [number, number];
const { e: E, n: N } = FIXTURE_CENTRE;
/** 200 m round the centre; positions below are metres from the centre. */
const RECT = { minE: E - 200, minN: N - 200, maxE: E + 200, maxN: N + 200 };

/** An extract whose degrees are LV95 metres already. Nodes with tags are its objects. */
function osm(nodes: Record<number, readonly [number, number, Tags?]>, ways: { id: number; refs: number[]; tags: Tags }[] = []): LocalMap {
  const all = Object.entries(nodes).map(([id, [x, y, tags]]) => ({ id: Number(id), at: [E + x, N + y] as [number, number], tags }));
  const extract: OsmExtract = {
    positions: new Map(all.map((x) => [x.id, x.at])),
    nodes: all.flatMap(({ id, tags }) => (tags ? [{ id, tags }] : [])) as OsmExtract['nodes'],
    ways: new Map(ways.map((w) => [w.id, w])),
    relations: [],
  };
  return new LocalMap(extract, { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1]);
}

/** A row of swissTLM3D. */
const row = (uuid: string, points: readonly XY[], more: Partial<RoadAttributes> = {}, height = 500): Record<string, unknown> => ({ uuid, geom: gpkgLine(points.map(([x, y]) => [E + x, N + y, height] as const)), objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', kreisel: 'Falsch', verkehrsbedeutung: 'k_W', ...more });

const CROSSING: Tags = { highway: 'crossing', crossing: 'uncontrolled' };
const LAMP: Tags = { highway: 'street_lamp' };
const street = (id: number, refs: number[], more: Tags = {}) => ({ id, refs, tags: { highway: 'residential', ...more } });

/** The way matched at the middle of each line, or undefined. */
function matches(map: LocalMap, rows: Record<string, unknown>[]): Record<string, number | undefined> {
  const matcher = new RoadMatcher(osmRoads(map));
  return Object.fromEntries(tlmLines(rows).map((l) => [l.uuid, matcher.at(l, l.length / 2)?.road.way]));
}

test('parallel roads: the nearest of the same kind, never one across or farther than the reach', () => {
  const map = osm({ 1: [-100, 1], 2: [100, 1], 3: [-100, 8], 4: [100, 8], 5: [0, -100], 6: [0, 100], 7: [-100, 3], 8: [100, 3] }, [street(10, [1, 2]), street(11, [3, 4], { highway: 'service' }), street(12, [5, 6]), street(13, [7, 8], { highway: 'footway' })]);
  assert.deepEqual(matches(map, [row('main', [[-100, 0], [100, 0]]), row('side', [[-100, 7], [100, 7]]), row('foot', [[-100, 4], [100, 4]], { objektart: '2m Weg' }), row('far', [[-100, -8], [100, -8]])]), { main: 10, side: 11, foot: 13, far: undefined });
});

test('a bridge and a tunnel match the road at their own level only', () => {
  const map = osm({ 1: [-100, 0], 2: [100, 0], 3: [-100, 1], 4: [100, 1], 5: [-100, 2], 6: [100, 2] }, [street(10, [1, 2]), street(11, [3, 4], { bridge: 'yes' }), street(12, [5, 6], { tunnel: 'yes' })]);
  const line: XY[] = [[-100, 0], [100, 0]];
  assert.deepEqual(matches(map, [row('open', line), row('bridge', line, { kunstbaute: 'Bruecke' }), row('tunnel', line, { kunstbaute: 'Tunnel' })]), { open: 10, bridge: 11, tunnel: 12 });
});

test('a divided road: each carriageway finds the one with its direction of travel', () => {
  const map = osm({ 1: [-100, 2], 2: [100, 2], 3: [-100, -2], 4: [100, -2] }, [street(10, [2, 1], { oneway: 'yes' }), street(11, [3, 4], { oneway: 'yes' })]);
  const divided = { richtungsgetrennt: 'Wahr' };
  assert.deepEqual(matches(map, [row('west', [[100, 0], [-100, 0]], divided), row('east', [[-100, 0], [100, 0]], divided)]), { west: 10, east: 11 });
});

test('a line that osm-import made has its own way, wherever it lies', () => {
  const map = osm({ 1: [-100, 50], 2: [100, 50], 3: [-100, 0], 4: [100, 0] }, [street(10, [1, 2]), street(11, [3, 4])]);
  assert.deepEqual(matches(map, [row('w10-0', [[-100, 0], [100, 0]])]), { 'w10-0': 10 });
});

test('a crossing near a junction belongs to the road whose node it is; what is on no street or in a tunnel is left out', () => {
  // the main street runs east, the side street north from its middle; the crossings are 4 m from the junction
  const map = osm(
    { 1: [-100, 0], 2: [0, 0], 3: [100, 0], 4: [0, 4, CROSSING], 5: [0, 100], 6: [4, 0, { highway: 'crossing', crossing: 'unmarked' }], 7: [50, 50, CROSSING], 8: [-50, -80], 9: [0, -80, CROSSING], 10: [50, -80], 11: [-50, 60], 12: [0, 60, CROSSING], 13: [50, 60], 14: [1, -81, LAMP], 15: [30, 5, { ...LAMP, direction: 'SE' }] },
    [street(20, [1, 2, 6, 3]), street(21, [2, 4, 5]), street(22, [8, 9, 10], { tunnel: 'yes' }), street(23, [11, 12, 13], { highway: 'footway' })],
  );
  const cut = additionsOf(map, [row('main', [[-100, 0], [100, 0]]), row('side', [[0, 0], [0, 100]])], RECT);
  assert.deepEqual(cut.objects.map((o) => [o.kind, o.osm, o.uuid, o.direction, o.marked]), [['crossing', 'n4', 'side', 0, true], ['crossing', 'n6', 'main', 90, false], ['street-lamp', 'n15', null, 135, null]]);
  assert.deepEqual(cut.stats, { crossing: { kept: 2, matched: 2, dropped: { 'no-road': 2, tunnel: 1 } }, 'street-lamp': { kept: 1, matched: 0, dropped: { tunnel: 1 } } });
});

test('paint and compass directions from the tags', () => {
  assert.deepEqual([{}, { crossing: 'traffic_signals' }, { crossing: 'unmarked' }, { crossing: 'unmarked', 'crossing:markings': 'zebra' }, { crossing: 'uncontrolled', 'crossing:markings': 'no' }].map((t) => isMarked(t as Tags)), [true, true, false, true, false]);
  assert.deepEqual(['N', 'ssw', '90', '360', '370', 'forward', undefined].map(compassOf), [0, 202.5, 90, 0, null, null, null]);
});

// ------------------------------------------------------------------ placing

const at = (kind: MappedObject['kind'], id: number, x: number, y: number, more: Partial<MappedObject> = {}): MappedObject => ({ kind, osm: `n${id}`, e: E + x, n: N + y, uuid: null, direction: null, marked: kind === 'crossing' ? true : null, ...more });

/** Places objects on the drawn roads of these rows; the origin is the centre, so x is east and −z north of it. */
function place(rows: Record<string, unknown>[], objects: MappedObject[], more: Partial<Placing> = {}) {
  const net = buildRoadNetwork(roadsOf(rows, { tunnels: true }).lines, { minE: E - 400, minN: N - 400, maxE: E + 400, maxN: N + 400 }, { heightAt: (e: number, n: number) => fixtureHeight(e, n) } as unknown as Parameters<typeof buildRoadNetwork>[2]);
  const sources = new Map(rows.map((r) => [r.uuid as string, parseGpkgLines(r.geom as Uint8Array).map((l) => ({ pts: Array.from({ length: l.length / 3 }, (_, i) => [l[i * 3]!, l[i * 3 + 1]!] as const), zs: Array.from({ length: l.length / 3 }, (_, i) => l[i * 3 + 2]!) }))]));
  return placeObjects({ rect: RECT, origin: { e0: E, n0: N }, objects, lines: net.lines, sources, buildings: [], ...more });
}
const EAST = row('east', [[-150, 0], [150, 0]]);

test('a crossing moves to the middle of its drawn road and lies along it', () => {
  const r = place([EAST, row('north', [[30, 0], [30, 150]])], [at('crossing', 1, -20, 2.5, { uuid: 'east', direction: 90 }), at('crossing', 2, 27, 8, { uuid: 'north', direction: 0, marked: false })]);
  assert.deepEqual(r.objects, [{ kind: 'crossing', osm: 'n1', x: -20, z: 0, heading: 1.57 }, { kind: 'crossing', osm: 'n2', x: 30, z: -8, heading: 0, marked: false }]);
  assert.deepEqual(r.counts, { crossing: { placed: 2, moved: 2, unmarked: 1, left: {} } });
});

test('a crossing whose road is not drawn stays away from the street beside it', () => {
  // on a driveway that leaves the street: not on the street; on a road without a match that runs the same way: there
  const r = place([EAST], [at('crossing', 1, 0, 5, { direction: 0 }), at('crossing', 2, 50, 3, { direction: 92 })]);
  assert.deepEqual(r.objects.map((o) => o.osm), ['n2']);
  assert.deepEqual(r.counts.crossing!.left, { 'no-road': 1 });
  // two streets that could be meant: neither
  assert.deepEqual(place([EAST, row('second', [[-150, 9], [150, 9]])], [at('crossing', 1, 0, 4, { direction: 90 })]).counts.crossing!.left, { 'no-road': 1 });
  // never on a road in a tunnel under it, never on a field track
  assert.deepEqual(place([row('t', [[-150, 0], [150, 0]], { kunstbaute: 'Tunnel' })], [at('crossing', 1, 0, 1, { direction: 90 })]).counts.crossing!.left, { 'no-road': 1 });
  assert.deepEqual(place([row('gravel', [[-150, 0], [150, 0]], { belagsart: 'Natur' })], [at('crossing', 1, 0, 1, { uuid: 'gravel', direction: 90 })]).counts.crossing!.left, { unpaved: 1 });
});

test('a road mapped as two carriageways and drawn as one has one crossing, the painted one', () => {
  const r = place([EAST], [at('crossing', 1, 0, 3, { uuid: 'east', direction: 90, marked: false }), at('crossing', 2, 1, -3, { uuid: 'east', direction: 90 })]);
  assert.deepEqual(r.objects.map((o) => o.osm), ['n2']);
  assert.deepEqual(r.counts.crossing!.left, { double: 1 });
});

test('a crossing under a bridge stays on its own road, whichever is drawn first', () => {
  const ground = row('ground', [[0, -150], [0, 150]]);
  const under = [at('crossing', 1, 0, 0, { uuid: 'ground', direction: 0 })];
  // over it across, and over it along the same line
  for (const over of [row('bridge', [[-150, 0], [150, 0]], { kunstbaute: 'Bruecke' }, 508), row('bridge', [[0.5, -100], [0.5, 100]], { kunstbaute: 'Bruecke' }, 508)])
    for (const rows of [[over, ground], [ground, over]]) assert.deepEqual(place(rows, under).objects.map((o) => [o.x, o.z, o.heading]), [[0, 0, 0]]);
  // on a junction the other roads start at the same place
  const corner = [row('side', [[0, 0], [150, 0]]), row('south', [[0, -150], [0, 0]]), row('north', [[0, 0], [0, 150]])];
  assert.deepEqual(place(corner, [at('crossing', 1, 0, 0.5, { uuid: 'north', direction: 0 })]).objects.map((o) => o.heading), [0]);
});

test('a crossing whose road is not drawn does not go up to the bridge over it, and two roads above each other keep one each', () => {
  const ground = row('ground', [[0, -150], [0, 150]]);
  const bridge = row('bridge', [[0.5, -150], [0.5, 150]], { kunstbaute: 'Bruecke' }, 508);
  const one = at('crossing', 1, 0, 0, { uuid: 'ground', direction: 0 });
  const zs = [500, 500];
  const sources = new Map([['ground', [{ pts: [[E, N - 150], [E, N + 150]] as const, zs }]]]);
  assert.deepEqual(place([bridge], [one], { sources }).counts.crossing!.left, { 'no-road': 1 });
  assert.deepEqual(place([row('level', [[0.5, -150], [0.5, 150]])], [one], { sources: new Map([['ground', [{ pts: [[E - 2, N - 150], [E - 2, N + 150]], zs }]]]) }).objects.length, 1);
  const r = place([ground, bridge], [one, at('crossing', 2, 0.5, 1, { uuid: 'bridge', direction: 0 })]);
  assert.deepEqual([r.objects.map((o) => o.osm), r.counts.crossing!.left], [['n1', 'n2'], {}]);
  // a road that is cut in two between them is still one
  assert.deepEqual(place([row('a', [[0, -150], [0, 0]]), row('b', [[0, 0], [0, 150]], { objektart: '4m Strasse' })], [at('crossing', 1, 0, -1, { uuid: 'a', direction: 0 }), at('crossing', 2, 0, 1, { uuid: 'b', direction: 0 })]).counts.crossing!.left, { double: 1 });
});

test('two roads that meet keep a crossing each, and one that is left out takes no other with it', () => {
  const r = place([row('west', [[-150, 0], [0, 0]]), row('east', [[0, 0], [150, 0]]), row('north', [[0, 0], [0, 150]])], [at('crossing', 1, 2, 0, { uuid: 'east', direction: 90 }), at('crossing', 2, 0, 2, { uuid: 'north', direction: 0 })]);
  assert.deepEqual([r.objects.map((o) => o.osm), r.counts.crossing!.left], [['n1', 'n2'], {}]);
  const row3 = [0, 2, 4].map((x, i) => at('crossing', i + 1, x, 0, { uuid: 'east', direction: 90 }));
  assert.deepEqual(place([EAST], row3).objects.map((o) => o.osm), ['n1', 'n3']);
  // the same decision in both tiles where the edge runs between them, wherever it is
  for (const edge of [1, 2, 3, 4]) {
    const both = [{ ...RECT, maxE: E + edge }, { ...RECT, minE: E + edge }].flatMap((rect) => place([EAST], row3, { rect }).objects.map((o) => o.osm));
    assert.deepEqual(both, ['n1', 'n3'], `edge at ${edge}`);
  }
});

test('a lamp stands beside the drawn road and looks at it, or where OpenStreetMap says; not in a building', () => {
  const house = [[[E + 40, N + 10], [E + 60, N + 10], [E + 60, N + 30], [E + 40, N + 30], [E + 40, N + 10]]] as unknown as Placing['buildings'][number];
  const r = place([EAST], [at('street-lamp', 1, 0, 2), at('street-lamp', 2, 10, -6), at('street-lamp', 3, 20, 7, { direction: 90 }), at('street-lamp', 4, 50, 20), at('street-lamp', 5, 0, 100)], { buildings: [house] });
  assert.deepEqual(r.objects.map((o) => [o.osm, o.x, o.heading]), [['n1', 0, 3.14], ['n2', 10, 0], ['n3', 20, 1.57], ['n5', 0, undefined]]);
  const width = -r.objects[0]!.z;
  assert.ok(width > 3 && width < 5, `just beside a road of 6 m: ${width}`);
  assert.deepEqual(r.counts, { 'street-lamp': { placed: 4, moved: 1, left: { 'in-building': 1 } } });
});

test('an object at the edge of two tiles is in one of them, whichever way it moves', () => {
  const rows = [row('edge', [[0, -150], [0, 150]])];
  const west = { ...RECT, maxE: E };
  const east = { ...RECT, minE: E };
  const objects = [at('crossing', 1, -2, 10, { uuid: 'edge', direction: 0 }), at('crossing', 2, 2, 50, { uuid: 'edge', direction: 0 }), at('street-lamp', 3, -0.001, -40)];
  const [a, b] = [west, east].map((rect) => place(rows, objects, { rect }));
  const ids = [a!, b!].map((r) => r.objects.map((o) => o.osm));
  assert.deepEqual(ids.flat().sort(), ['n1', 'n2', 'n3']);
  assert.ok(ids[1]!.includes('n1') && ids[1]!.includes('n2'), 'the west edge belongs to the tile');
});

// ------------------------------------------------------------------ the whole way

test('cut, build, build again without it', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: E - 1250, minN: N - 1250, maxE: E + 1250, maxN: N + 1250 };
  const pads = { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, pads);
  // the paved road of the fixture runs from (-300, -5) over (-100, -5) to (100, 20)
  const map = osm({ 1: [-300, -4], 2: [-200, -4, CROSSING], 3: [-110, -4], 4: [-150, -12, LAMP] }, [street(20, [1, 2, 3])]);
  const cut = async () => (await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-03T00:00:00Z' }) }], roads: (await read()).roads[0]!, lv95: true, log: () => {} }))[0]!;

  const base: WorldBuildOptions = { files: await read(), origin: { e0: E, n0: N }, area, out: path.join(fx.dataDir, 'world'), shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z') };
  const plain = (await buildWorld({ ...base, out: path.join(fx.dataDir, 'plain') })).manifest;
  assert.deepEqual(['objects' in plain, 'osm' in plain, plain.attribution], [false, false, '© swisstopo']);
  await assert.rejects(buildWorld({ ...base, osm: true }), /no OpenStreetMap additions for all of the area/);

  const first = await cut();
  const again = await cut();
  assert.equal(again.sha256, first.sha256, 'the same input gives the same bytes');
  assert.equal((await readManifest(fx.swisstopoDir))!.entries.filter((e) => e.dataset === 'osm-additions').length, 1);
  assert.deepEqual(readObjects(path.join(fx.swisstopoDir, first.path), area).map((o) => [o.osm, o.uuid]), [['n2', '{ROAD 1}'], ['n4', null]]);

  // additions alone change nothing: they need --osm
  const files = await read();
  const lines: string[] = [];
  assert.equal('objects' in (await buildWorld({ ...base, files })).manifest, false);
  const opts = { ...base, files, osm: true, log: (l: string) => void lines.push(l) };
  const withObjects = await buildWorld(opts);
  const m = withObjects.manifest;
  assert.deepEqual(m.osm, { objects: ['2026-02-03'] });
  assert.equal(m.attribution, `© swisstopo; ${OSM_CREDIT}`);
  assert.deepEqual(m.sources, plain.sources);
  assert.ok(plain.raceBuild?.[0]?.groups.roads);
  const { objects: objectsId, ...others } = m.raceBuild![0]!.groups;
  assert.match(objectsId!, /^[0-9a-f]{8}$/);
  assert.deepEqual(others, plain.raceBuild[0].groups, 'the ids of the other layers stay');
  assert.equal(m.objects!.tiles.reduce((s, x) => s + x[4]!, 0), 2);
  const [x, y] = m.objects!.tiles[0]!;
  const file = path.join(base.out, `objects/${x}_${y}.json`);
  const text = await readFile(file, 'utf8');
  const made = JSON.parse(text) as ObjectsFile;
  assert.deepEqual([made.format, made.version, made.objects[0]], ['yourmap-objects', 1, { kind: 'crossing', osm: 'n2', x: -200, z: 5, heading: 1.57 }]);
  assert.ok(lines.some((l) => /objects: 1 of kind crossing, 1 of them moved/.test(l)), lines.join('\n'));
  // nothing else differs from a package without the layer
  for (const f of m.roads!.tiles.map((r) => m.roads!.files.replace('{x}', String(r[0])).replace('{y}', String(r[1])))) assert.deepEqual(await readFile(path.join(base.out, f)), await readFile(path.join(fx.dataDir, 'plain', f)));

  assert.equal((await buildWorld({ ...opts, dryRun: true })).preview!.objects!.build, 0, 'built once');
  // with the widths of a survey cut too: both sources stay up to date
  const surveyFile = path.join(fx.dataDir, 'survey.gpkg');
  const roadsPrint = fingerprint(files.roads[0]!);
  writeCut(surveyFile, { features: { cover: [], wall_area: [], wall_line: [] }, coverage: emptyCoverage(area), cantons: ['XX'] }, { rows: [{ uuid: '{ROAD 1}', width: 6.4, share: 0.9, source: 'measured' }], roads: roadsPrint, cantons: ['XX'] });
  const both = { ...opts, out: path.join(fx.dataDir, 'both'), survey: { file: surveyFile, cut: { version: CUT_VERSION, cantons: [{ canton: 'XX', date: '2026-12-02', sha256: 's', terms: 't' }], tables: { road_width: 'sum' }, widths: { roads: roadsPrint, cantons: ['XX'] } } } };
  assert.deepEqual((await buildWorld(both)).manifest.osm, { objects: ['2026-02-03'] });
  // the same objects from a newer extract: nothing to build, but the date is the one of the extract
  const later = await (async () => {
    await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map, date: '2026-02-09T00:00:00Z' }) }], roads: files.roads[0]!, lv95: true, log: () => {} });
    return buildWorld({ ...opts, files: await read() });
  })();
  assert.deepEqual([later.run.perKind.objects!.built, later.manifest.osm], [0, { objects: ['2026-02-09'] }]);
  const laterBoth = await buildWorld({ ...both, files: await read() });
  assert.deepEqual([laterBoth.run.built, laterBoth.manifest.osm, laterBoth.manifest.survey?.roads], [0, { objects: ['2026-02-09'] }, [{ canton: 'XX', date: '2026-12-02' }]]);
  assert.match(laterBoth.manifest.attribution, /XX.*OpenStreetMap/);
  await buildWorld(opts);
  // the layer alone: on the roads of the package only
  const alone = { ...opts, layers: ['objects' as const] };
  assert.deepEqual((await buildWorld(alone)).manifest.objects, m.objects);
  await rename(path.join(base.out, '.cache', 'roads'), path.join(base.out, '.cache', 'roads-away'));
  await assert.rejects(buildWorld(alone), /the objects need the current roads/);
  await rename(path.join(base.out, '.cache', 'roads-away'), path.join(base.out, '.cache', 'roads'));
  await assert.rejects(buildWorld({ ...alone, out: path.join(fx.dataDir, 'no-roads') }), /the objects need the current roads/);
  // the network was made again for the terrain, the drawn roads are older
  const stateFile = path.join(base.out, STATE_FILE);
  const stateNow = await readFile(stateFile, 'utf8');
  const older = JSON.parse(stateNow) as { jobs: Record<string, { hash: string }> };
  for (const [id, j] of Object.entries(older.jobs)) if (id.startsWith('roads:')) j.hash = 'older';
  await writeFile(stateFile, JSON.stringify(older));
  await assert.rejects(buildWorld(alone), /the objects need the current roads/);
  await writeFile(stateFile, stateNow);
  // a build of other layers keeps it, with its credit
  const kept = (await buildWorld({ ...base, files, layers: ['buildings'] })).manifest;
  assert.deepEqual([kept.objects, kept.osm, kept.attribution], [m.objects, m.osm, m.attribution]);
  // the same build without --osm takes it out, and gives the package it would have been
  const out = (await buildWorld({ ...base, files })).manifest;
  assert.deepEqual(out, plain);
  assert.deepEqual(JSON.parse(await readFile(path.join(base.out, 'manifest.json'), 'utf8')) as WorldManifest, plain);
  await assert.rejects(stat(file), /ENOENT/);

  // the last object is gone from OpenStreetMap: the layer goes too
  await buildWorld(opts);
  await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map: osm({ 1: [-300, -4], 3: [-110, -4] }, [street(20, [1, 3])]), date: '2026-02-10T00:00:00Z' }) }], roads: files.roads[0]!, lv95: true, log: () => {} });
  assert.deepEqual((await buildWorld({ ...opts, files: await read() })).manifest, plain);

  // a new edition of swissTLM3D: the matches are of the old one
  const [tlm] = files.roads;
  await assert.rejects(buildWorld({ ...opts, files: { ...files, roads: [{ ...tlm!, entry: { ...tlm!.entry, sha256: 'new', itemDate: '2027' } }] } }), /made from another swissTLM3D file: cut it again/);
  // a world of open data has the layer without --osm
  const open = (await buildWorld({ ...base, out: path.join(fx.dataDir, 'open'), files: { ...files, open: { attribution: OSM_CREDIT, datasets: {} } } })).manifest;
  assert.deepEqual([open.objects!.tiles.length, open.osm, open.attribution], [1, { objects: ['2026-02-03'] }, OSM_CREDIT]);
});

test('a cut made with an older swissTLM3D does not take the place of the newer one', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const file = path.join(fx.swisstopoDir, 'manifest.json');
  const block = parseBlockId('2592-1200');
  const area = blockRect(block);
  const edit = async (entries: (all: ManifestEntry[]) => ManifestEntry[]) => {
    const m = (await readManifest(fx.swisstopoDir))!;
    await writeFile(file, JSON.stringify({ ...m, entries: entries([...m.entries]) }));
  };
  // an extract without objects
  await writeFile(path.join(fx.swisstopoDir, 'x.osm.pbf'), '');
  await edit((all) => [...all, { dataset: 'osm-extract', collection: EXTRACT_COLLECTION, item: `osm_${block.id}`, itemDate: '2026-02-03T00:00:00Z', asset: 'x.osm.pbf', size: 0, sha256: 'x', path: 'x.osm.pbf', href: '' }]);
  const old = (await readSwisstopoFiles(fx.swisstopoDir, area)).roads[0]!;
  const lines: string[] = [];
  const cut = () => cutBlockAdditions({ swisstopoDir: fx.swisstopoDir, blocks: [block], roads: old, log: (l) => void lines.push(l) });
  assert.equal((await cut()).length, 1);
  // a new release arrives while a cut still runs with the one before, which stays listed
  await edit((all) => [...all, { ...old.entry, item: 'newer', itemDate: '2027', sha256: 'newer', path: 'newer.gpkg.zip' }]);
  assert.equal((await cut()).length, 0);
  assert.match(lines.at(-1)!, /not recorded/);
});
