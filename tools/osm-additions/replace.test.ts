/** Roads of OpenStreetMap in the place of older ones of swissTLM3D, on made-up junctions. */
import assert from 'node:assert/strict';
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { parseGpkgLines } from '../map/geopackage.ts';
import { editedRows, useNewerRoads } from '../map/newer-roads.ts';
import { readSwisstopoFiles } from '../map/sources.ts';
import { FIXTURE_CENTRE, fixtureHeight, gpkgLine, writeFixture } from '../map/test-helpers.ts';
import { readAddressRoads } from '../map/world/address.ts';
import { buildWorld, type WorldBuildOptions } from '../map/world/build.ts';
import { extractFirstEntry } from '../map/zip.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { OsmExtract, Tags } from '../osm-import/pbf.ts';
import { cutAdditions, editsOfCut, newerCutOf } from './cut.ts';
import { readRoadGroups } from './format.ts';
import { newerRoads, type GroupResult, type ReplaceInput } from './replace.ts';

type XY = readonly [number, number];
const [E, N] = [2600000, 1200000];
const day = (d: string): number => Date.parse(d) / 1000;

/** Nodes from this number on were made in 2026. */
const NEW = 14e9;
/** An extract whose degrees are LV95 metres already, all of it edited on one day, with nodes from `first` on. */
function osm(nodes: Record<number, XY>, ways: Record<number, readonly [Tags, readonly number[]]>, edited = '2026-05-01', [e0, n0]: XY = [E, N], first = NEW): LocalMap {
  const extract = {
    positions: new Map(Object.entries(nodes).map(([id, [x, y]]) => [first + Number(id), [e0 + x, n0 + y]])),
    nodes: [],
    ways: new Map(Object.entries(ways).map(([id, [tags, refs]]) => [Number(id), { id: Number(id), tags, refs: refs.map((id) => first + id), edited: day(edited) }])),
    relations: [],
    editedNodes: new Map(Object.keys(nodes).map((id) => [first + Number(id), day(edited)])),
  } as unknown as OsmExtract;
  return new LocalMap(extract, { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1]);
}
const row = (uuid: string, points: readonly XY[], more: Record<string, unknown> = {}): Record<string, unknown> => ({ uuid, geom: gpkgLine(points.map(([x, y]) => [E + x, N + y, 500] as const)), objektart: '8m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', kreisel: 'Falsch', verkehrsbedeutung: 'Hauptstrasse', herkunft_jahr: 2019, herkunft_monat: 6, revision_jahr: null, revision_monat: null, strassenname: 'Dorfstrasse', ...more });
const AROUND = { minE: E - 500, minN: N - 500, maxE: E + 500, maxN: N + 500 };
const run = (map: LocalMap, rows: Record<string, unknown>[], ground = (_e: number, _n: number): number => 500, more: Partial<ReplaceInput> = {}): Promise<GroupResult[]> => newerRoads({ map, rows, groundIn: async () => ground, date: '2026-06-01', ...more }, AROUND);
const keptOf = async (...of: Parameters<typeof run>): Promise<(string | undefined)[]> => (await run(...of)).map((x) => x.group.kept);
const lineOf = (r: Record<string, unknown>): number[] => [...parseGpkgLines(r.geom as Uint8Array)[0]!];
const node = (l: readonly number[], end: boolean): string => (end ? l.slice(-3, -1) : l.slice(0, 2)).map((v) => v.toFixed(2)).join(' ');
/** How many lines end at each node. */
const degrees = (lines: readonly number[][]): Map<string, number> => {
  const out = new Map<string, number>();
  for (const l of lines) for (const end of [false, true]) out.set(node(l, end), (out.get(node(l, end)) ?? 0) + 1);
  return out;
};

const MAIN: Tags = { highway: 'primary', name: 'Dorfstrasse' };
/** A straight street with a side road, where a roundabout with three roads was built a little to the north. */
const CROSSROADS = [row('west', [[-400, 0], [0, 0]]), row('east', [[0, 0], [400, 0]]), row('side', [[0, 0], [0, -400]], { objektart: '6m Strasse', verkehrsbedeutung: 'Verbindungsstrasse' })];
const ring = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [10 + i, [18 * Math.cos((i * Math.PI) / 6), 25 + 18 * Math.sin((i * Math.PI) / 6)] as const]));
const roundabout = (edited?: string, centre?: XY, arm: Tags = {}, whole: Tags = {}) =>
  osm({ ...ring, 1: [-400, 0], 2: [-100, 0], 3: [-60, 10], 4: [400, 0], 5: [100, 0], 6: [60, 10], 7: [0, -400], 8: [0, -40] }, { 1: [{ ...MAIN, ...arm }, [1, 2, 3, 16]], 2: [MAIN, [10, 6, 5, 4]], 3: [{ highway: 'tertiary' }, [19, 8, 7]], 4: [{ ...MAIN, junction: 'roundabout', ...whole }, [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 10]] }, edited, centre);

test('a crossroads that became a roundabout: its ring and its arms come, and each old road meets its arm in one node', async () => {
  const [only, ...more] = await run(roundabout(), CROSSROADS);
  assert.deepEqual([more.length, only!.group.kept], [0, undefined]);
  const { old, roads } = only!.replacement!;
  assert.deepEqual(old.map((id) => id.split(' ')[0]), ['east', 'west'], 'the side road goes on to the ring from its end');
  const lines = [...roads.map((r) => r.line), lineOf(CROSSROADS[2]!)];
  const ends = [...degrees(lines)].filter(([, n]) => n === 1).map(([k]) => k.split(' ').map((v, i) => Math.round(Number(v) - [E, N][i]!)));
  assert.deepEqual(ends.sort((a, b) => a[0]! - b[0]!), [[-400, 0], [0, -400], [400, 0]], 'only the far ends of the three streets are loose');
  assert.equal([...degrees(lines).values()].filter((n) => n === 3).length, 3, 'three roads at the ring');
  const rings = roads.filter((r) => r.values.kreisel === 'Wahr');
  assert.equal(rings.length, 3, 'the ring from arm to arm');
  assert.ok(roads.every((r) => r.values.uuid!.startsWith('osm') || r.line.every((v, i) => i % 3 !== 1 || v <= N + 0.01)), 'nothing old is left at the ring');
  const arm = roads.find((r) => r.values.uuid!.startsWith('osm1-'))!;
  assert.deepEqual([arm.values.verkehrsbedeutung, arm.values.strassenname, arm.values.richtungsgetrennt], ['Durchgangsstrasse', 'Dorfstrasse', 'Falsch']);
});

test('the older source gives way: an old edit, a road under construction or a detour abroad change nothing', async () => {
  assert.deepEqual((await run(roundabout('2015-01-01'), CROSSROADS)).map((x) => [x.group.kept, x.replacement]), [['swissTLM3D is newer', undefined]]);
  const planned = osm({ 1: [-400, 0], 4: [400, 0], 7: [0, -400], 8: [0, 0], 9: [200, 200] }, { 1: [MAIN, [1, 8, 4]], 3: [{ highway: 'tertiary' }, [8, 7]], 5: [{ highway: 'construction', construction: 'primary' }, [8, 9]] });
  assert.deepEqual(await run(planned, CROSSROADS), []);
  const abroad = osm({ 1: [-400, 0], 4: [400, 0], 7: [0, -400], 8: [0, 0], 9: [0, 300], 10: [300, 400] }, { 1: [MAIN, [1, 8, 4]], 3: [{ highway: 'tertiary' }, [8, 7]], 5: [MAIN, [9, 10]] });
  assert.match((await run(abroad, CROSSROADS))[0]!.group.kept!, /no road of swissTLM3D near it/);
});

test('a place stays as it is when the ground does not fit the new road, or is not known', async () => {
  assert.match((await run(roundabout(), CROSSROADS, (_e, n) => (n > N + 5 ? 520 : 500)))[0]!.group.kept!, /too steep/);
  assert.match((await run(roundabout(), CROSSROADS, () => Number.NaN))[0]!.group.kept!, /no heights/);
});

test('a new ramp ends beside its carriageway, with a connector to it, and its other end joins the street', async () => {
  const motorway = { objektart: 'Autobahn', richtungsgetrennt: 'Wahr', verkehrsbedeutung: 'Hochleistungsstrasse' };
  const rows = [row('m', [[-450, 100], [450, 100]], motorway), row('a', [[-450, 0], [100, 0]]), row('b', [[100, 0], [450, 0]])];
  const map = osm({ 1: [-450, 95], 2: [-100, 95], 3: [450, 95], 4: [-60, 85], 5: [0, 50], 6: [60, 10], 7: [100, 0], 8: [-450, 0], 9: [450, 0] }, { 1: [{ highway: 'motorway', oneway: 'yes' }, [1, 2, 3]], 2: [{ highway: 'motorway_link', oneway: 'yes' }, [2, 4, 5, 6, 7]], 3: [MAIN, [8, 7, 9]] });
  const [{ group, replacement }] = (await run(map, rows)) as [GroupResult];
  assert.equal(group.kept, undefined);
  const ramp = replacement!.roads.find((r) => r.values.objektart === 'Ausfahrt')!;
  const connector = replacement!.roads.find((r) => r.values.objektart === 'Verbindung')!;
  assert.equal(ramp.values.richtungsgetrennt, 'Wahr');
  assert.equal(node(ramp.line, false), node(connector.line, true), 'from the ramp');
  assert.equal(connector.line[1], N + 100, 'to the line of the carriageway');
  assert.equal(node(ramp.line, true), `${(E + 100).toFixed(2)} ${N.toFixed(2)}`, 'at the node of the street');
  assert.deepEqual(new Set(replacement!.old.map((id) => id.split(' ')[0])), new Set(['m']), 'only the carriageway is cut, at the connector');
});

/** A street that was moved to the north between two of its points, `off` metres. */
const bent = (off: number, tags: Tags = MAIN, first = NEW, level: Tags = {}): LocalMap => osm({ 1: [-400, 0], 2: [-150, 0], 3: [-100, off], 4: [100, off], 5: [150, 0], 6: [400, 0] }, { 1: [MAIN, [1, 2]], 2: [tags, [2, 3]], 3: [{ ...tags, ...level }, [3, 4]], 4: [tags, [4, 5]], 5: [MAIN, [5, 6]] }, undefined, undefined, first);
const STREET = [row('street', [[-400, 0], [400, 0]])];

test('an edit alone is no new road: it has new nodes, or the old road is gone', async () => {
  // (a second road beside the old one, which stays)
  const second = (first: number) => osm({ 1: [-400, 0], 2: [-150, 0], 3: [-100, 40], 4: [100, 40], 5: [150, 0], 6: [400, 0] }, { 1: [MAIN, [1, 2, 5, 6]], 2: [MAIN, [2, 3, 4, 5]] }, undefined, undefined, first);
  assert.deepEqual(await keptOf(second(NEW), STREET), [undefined]);
  assert.deepEqual(await keptOf(second(1e9), STREET), ['only an edit of a road that was there before']);
  assert.deepEqual(await keptOf(bent(40, MAIN, 1e9), STREET), [undefined], 'the old one is gone');
});

test('a road that OpenStreetMap itself is not sure of, or that is closed, is not taken', async () => {
  const doubt = /not sure, not open or not for all/;
  const arm = async (tags: Tags): Promise<string | undefined> => (await keptOf(roundabout(undefined, undefined, tags), CROSSROADS))[0];
  for (const tags of [{ fixme: 'adjust the shape with newer imagery' }, { access: 'private' }, { motor_vehicle: 'no' }, { temporary: 'yes' }, { opening_date: '2026-11' }] as Tags[]) assert.match((await arm(tags)) ?? 'taken', doubt, JSON.stringify(tags));
  for (const tags of [{ fixme: 'name?' }, { opening_date: '2026-03-01' }, { access: 'yes' }] as Tags[]) assert.equal(await arm(tags), undefined, JSON.stringify(tags));
  assert.match((await keptOf(roundabout(undefined, undefined, {}, { fixme: 'position' }), CROSSROADS))[0]!, doubt, 'also the ring');
});

test('a divided street that OpenStreetMap has in the middle of its carriageway is no changed road', async () => {
  const divided = (uuid: string, points: readonly XY[]) => row(uuid, points, { objektart: '10m Strasse', richtungsgetrennt: 'Wahr' });
  // the lines are the inner edges, OpenStreetMap has the middles, 9 m beside them on this wide street
  const map = osm({ 1: [-400, -9], 2: [400, -9], 3: [400, 11], 4: [-400, 11] }, { 1: [{ ...MAIN, oneway: 'yes' }, [1, 2]], 2: [{ ...MAIN, oneway: 'yes' }, [3, 4]] });
  assert.deepEqual(await run(map, [divided('east', [[-400, 0], [400, 0]]), divided('west', [[400, 2], [-400, 2]])]), []);
});

/** Rows at a height of their own. */
const at = (z: number, uuid: string, points: readonly XY[], more: Record<string, unknown>) => ({ ...row(uuid, points, more), geom: gpkgLine(points.map(([x, y]) => [E + x, N + y, z] as const)) });
const MOTORWAY = { objektart: 'Autobahn', richtungsgetrennt: 'Wahr', verkehrsbedeutung: 'Hochleistungsstrasse' };

test('a street under a motorway joins no bridge above it', async () => {
  // where the new road goes on in the old one, a bridge lies nearer than the old one
  const rows = [row('street', [[-400, 2], [400, 2]]), at(508, 'bridge', [[-300, 5], [-140, 5]], { ...MOTORWAY, kunstbaute: 'Bruecke' })];
  const [{ group, replacement }] = (await run(bent(40), rows)) as [GroupResult];
  assert.equal(group.kept, undefined);
  assert.deepEqual(replacement!.old.map((id) => id.split(' ')[0]), ['street'], 'the bridge is not cut');
  assert.ok(replacement!.roads.every((r) => r.values.objektart !== 'Verbindung' && r.line.every((v, i) => i % 3 !== 2 || v === 500)));
});

test('the arm that a roundabout had before goes where the new one leads there', async () => {
  // a ring on a street, with its middle beside it: its arms leave the street and end where the old one does not
  const ring = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [10 + i, [14 * Math.cos((i * Math.PI) / 6), -5 + 14 * Math.sin((i * Math.PI) / 6)] as const]));
  const map = osm({ ...ring, 1: [-400, 0], 2: [-46, 0], 3: [46, 0], 4: [400, 0], 5: [0, -150], 8: [-12, 60] }, { 1: [MAIN, [1, 2]], 2: [{ ...MAIN, oneway: 'yes' }, [2, 17]], 3: [{ ...MAIN, oneway: 'yes' }, [21, 3]], 4: [MAIN, [3, 4]], 6: [{ highway: 'tertiary' }, [19, 5]], 7: [{ highway: 'service', name: 'Hof' }, [15, 8]], 5: [{ ...MAIN, junction: 'roundabout' }, [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 10]] });
  const rows = STREET;
  const [{ group, replacement }] = (await run(map, rows)) as [GroupResult];
  assert.equal(group.kept, undefined);
  const after = editedRows(rows, editsOfCut({ groups: [], ...replacement! }, 2056)!, ['uuid', 'kreisel'], AROUND);
  const atRing = new Set(after.filter((r) => r.kreisel === 'Wahr').flatMap((r) => [node(lineOf(r), false), node(lineOf(r), true)]));
  assert.deepEqual(after.filter((r) => r.kreisel !== 'Wahr' && [false, true].some((end) => atRing.has(node(lineOf(r), end)))).map((r) => (r.uuid as string).split('-')[0]).sort(), ['osm2', 'osm3', 'osm6']);
});

test('a ramp far below its carriageway, and a farm track that would end, keep the place as it is', async () => {
  const link = osm({ 1: [-450, 95], 2: [-100, 95], 3: [450, 95], 4: [-60, 85], 5: [0, 50], 6: [60, 10], 7: [100, 0], 8: [-450, 0], 9: [450, 0] }, { 1: [{ highway: 'motorway', oneway: 'yes' }, [1, 2, 3]], 2: [{ highway: 'motorway_link', oneway: 'yes' }, [2, 4, 5, 6, 7]], 3: [MAIN, [8, 7, 9]] });
  const rows = [row('m', [[-450, 100], [450, 100]], MOTORWAY), row('a', [[-450, 0], [100, 0]]), row('b', [[100, 0], [450, 0]])];
  assert.match((await keptOf(link, rows, (_e, n) => (n > N + 60 ? 496 : 500)))[0] ?? 'taken', /not at the same height|no road to join/);
  // the track begins in the middle of the piece that goes, too far from the new road
  const track = row('track', [[0, 0], [0, -200]], { objektart: '3m Strasse', belagsart: 'Natur', verkehrsbedeutung: 'k_W' });
  const halves = [row('west', [[-400, 0], [0, 0]]), row('east', [[0, 0], [400, 0]]), track];
  assert.match((await keptOf(bent(60), halves))[0] ?? 'taken', /lose its connection/);
});

test('the old road does not stay beside the new one where the two lie a few metres apart before they part', async () => {
  const map = osm({ 1: [-400, 0], 2: [-250, 0], 3: [-100, 3.9], 4: [-60, 40], 5: [60, 40], 6: [100, 3.9], 7: [250, 0], 8: [400, 0] }, { 1: [MAIN, [1, 2, 3, 4, 5, 6, 7, 8]] });
  const [{ group, replacement }] = (await run(map, STREET)) as [GroupResult];
  assert.equal(group.kept, undefined);
  const long = replacement!.roads.map((r) => [r.line[0]! - E, r.line.at(-3)! - E].sort((a, b) => a - b) as [number, number]);
  for (const x of [-150, -120, 120, 150]) assert.equal(long.filter(([a, b]) => a < x && b > x).length, 1, `one road at ${x}`);
});

test('a new bridge rises until there is room over a track, a path and a railway', async () => {
  const track = (kind: string) => at(498, 'under', [[0, -100], [0, 100]], { objektart: kind, belagsart: 'Natur', verkehrsbedeutung: 'k_W' });
  const rail = (kunstbaute: string) => ({ kunstbaute, geom: gpkgLine([[E, N - 100, 498], [E, N + 100, 498]]) });
  const top = async (rows: Record<string, unknown>[], rails: Record<string, unknown>[] = []): Promise<number | string> => {
    const [{ group, replacement }] = (await run(bent(40, MAIN, NEW, { bridge: 'yes' }), [...STREET, ...rows], undefined, { rails })) as [GroupResult];
    if (group.kept) return group.kept;
    const deck = replacement!.roads.find((r) => r.values.kunstbaute === 'Bruecke')!.line;
    return Math.round(10 * Math.max(...deck.filter((_, i) => i % 3 === 2))) / 10;
  };
  assert.deepEqual([await top([]), await top([], [rail('Tunnel')])], [500, 500]);
  assert.deepEqual([await top([track('3m Strasse')]), await top([track('1m Weg')])], [503.5, 501.5]);
  assert.equal(await top([], [rail('Keine')]), 'no room under a new bridge', 'it would be too steep');
});

test('blocks beside each other change the same, and the rows are those of the table with the changes', async () => {
  const rowsIn = () => CROSSROADS;
  const cuts = await Promise.all([{ minE: E - 5000, maxE: E, minN: N - 2500, maxN: N + 2500 }, { minE: E, maxE: E + 5000, minN: N - 2500, maxN: N + 2500 }].map((rect) => newerCutOf(roundabout(), rowsIn, rect, [])));
  assert.deepEqual(cuts[0], cuts[1]);
  assert.match(cuts[0]!.groups[0]!.kept!, /no heights/, 'without a terrain file nothing is taken');
  assert.equal(editsOfCut(cuts[0]!, 2056), undefined);
  const [{ replacement }] = (await run(roundabout(), CROSSROADS)) as [GroupResult];
  const edits = editsOfCut({ groups: [], ...replacement! }, 2056)!;
  const rows = editedRows([...CROSSROADS, row('other', [[0, 200], [100, 200]])], edits, ['uuid', 'kreisel', 'extra'], AROUND);
  assert.deepEqual(rows.filter((r) => ['west', 'other'].includes(r.uuid as string)).length, 2, 'the rest of the old street, and what no change touches');
  assert.ok(rows.filter((r) => (r.uuid as string).startsWith('osm')).every((r) => r.extra === null && lineOf(r).length >= 6));
  assert.deepEqual(editedRows(CROSSROADS, undefined, [], AROUND), CROSSROADS);
});

test('a build with --osm has the new junction in the roads, the map and the route graph; without it nothing changes', async (t) => {
  const [e0, n0] = [FIXTURE_CENTRE.e, FIXTURE_CENTRE.n - 500];
  const at = (x: number, y: number): [number, number, number] => [e0 + x, n0 + y, fixtureHeight(e0 + x, n0 + y)];
  const old = { objektart: '8m Strasse', verkehrsbedeutung: 'Hauptstrasse', year: 2019 };
  const fx = await writeFixture({ roads: [{ ...old, points: [at(-400, 0), at(0, 0)] }, { ...old, points: [at(0, 0), at(400, 0)] }, { ...old, objektart: '6m Strasse', points: [at(0, 0), at(0, -400)] }] });
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const area = { minE: FIXTURE_CENTRE.e - 1000, minN: FIXTURE_CENTRE.n - 1000, maxE: FIXTURE_CENTRE.e + 1000, maxN: FIXTURE_CENTRE.n + 1000 };
  const read = () => readSwisstopoFiles(fx.swisstopoDir, area);
  await cutAdditions({ swisstopoDir: fx.swisstopoDir, areas: [{ name: 'area', rect: area, read: async () => ({ map: roundabout(undefined, [e0, n0], { ref: '13', int_ref: 'E 35' }), date: '2026-06-01T00:00:00Z' }) }], roads: (await read()).roads[0]!, lv95: true, log: () => {} });
  const files = await read();
  assert.deepEqual(readRoadGroups(files.additions[0]!.file).map((g) => [g.tlm, g.osm, g.kept]), [['2019-12', '2026-05', null]]);

  const out = path.join(fx.dataDir, 'world');
  const base: WorldBuildOptions = { files, origin: { e0: FIXTURE_CENTRE.e, n0: FIXTURE_CENTRE.n }, area, out, layers: ['terrain', 'roads', 'map', 'address'], shape: { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000, ground: 50 }, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z') };
  const contents = async () => {
    const names = (await readdir(out, { recursive: true })).filter((f) => /^(roads|terrain|nav|map|address)\/.*\.\w+$/.test(f)).sort();
    return new Map(await Promise.all(names.map(async (f) => [f, (await readFile(path.join(out, f))).toString('base64')] as const)));
  };
  const plain = await buildWorld(base);
  const before = await contents();
  const newer = await buildWorld({ ...base, osm: true });
  assert.deepEqual(newer.run.failed, []);
  const day = ['2026-06-01'];
  assert.deepEqual(newer.manifest.osm, { address: day, map: day, roadLines: day, roads: day, terrain: day, tunnels: day });
  assert.deepEqual(Object.keys(newer.manifest.osmFiles!).filter((k) => newer.manifest.osmFiles![k]!.length).sort(), Object.keys(newer.manifest.osm!).sort());
  const changed = new Set([...(await contents())].filter(([f, x]) => before.get(f) !== x).map(([f]) => f.split('/')[0]));
  for (const layer of ['roads', 'nav', 'map']) assert.ok(changed.has(layer), layer);
  const gpkg = await extractFirstEntry(files.roads[0]!.file);
  useNewerRoads(gpkg, [files.additions[0]!.file]);
  assert.ok(readAddressRoads(gpkg, area).some((r) => r.ref === '13 · E35'), 'the number of a new main road');
  useNewerRoads(gpkg, []);
  assert.equal((await buildWorld({ ...base, osm: true })).run.built, 0, 'built once');
  const again = await buildWorld(base);
  assert.deepEqual(await contents(), before);
  assert.deepEqual([again.manifest.osm, again.manifest.attribution], [undefined, plain.manifest.attribution]);
});
