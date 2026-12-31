import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signedArea } from '../lib/geometry.ts';
import { buildingNode } from '../map/buildings.ts';
import { parseMember } from '../map/citygml.ts';
import { FACADE_UNIT, GRAND_CODE, GRAND_STOREY, unpackStyle } from '../map/facade-style.ts';
import { addFacades } from '../map/facades.ts';
import { buildingModel, cityGml, courtyardRoof, facadeOf, isGrand, likelyStoreys, mansardRoof, outlineKind, pitchedRoof } from './buildings.ts';
import { applyLooks, parseLooks } from './looks.ts';
import type { OsmExtract } from './pbf.ts';

type P2 = [number, number];
const box = (w: number, d: number, e = 0, n = 0): P2[] => [[e, n], [e + w, n], [e + w, n + d], [e, n + d]];
const file = (...buildings: unknown[]): string => JSON.stringify({ format: 'yourmap-looks', version: 1, buildings });
const entry = { osm: 'way/12', source: 'a photo', tags: { 'building:colour': '#e6cf98', 'building:levels': '3' } };

test('looks go over the tags of their buildings, and those outside the area are named', () => {
  const osm = {
    positions: new Map(),
    nodes: [],
    ways: new Map([[12, { id: 12, tags: { building: 'yes', 'building:levels': '1' }, refs: [] }]]),
    relations: [{ id: 12, tags: { building: 'yes' }, members: [] }],
  } as OsmExtract;
  const looks = parseLooks(file(entry, { ...entry, osm: 'relation/99' }));
  assert.deepEqual(applyLooks(osm, looks), { found: 1, missing: ['relation/99'] });
  assert.deepEqual(osm.ways.get(12)!.tags, { building: 'yes', 'building:levels': '3', 'building:colour': '#e6cf98' });
  // a way and a relation of the same number are two buildings
  assert.deepEqual(osm.relations[0]!.tags, { building: 'yes' });
});

test('a mistake in a file of looks stops the import and says where it is', () => {
  const wrong: [string, RegExp][] = [
    [JSON.stringify({ format: 'other', version: 1, buildings: [] }), /format/],
    [JSON.stringify({ format: 'yourmap-looks', version: 2, buildings: [] }), /version 2/],
    [file({ ...entry, osm: 'node/1' }), /building 1/],
    [file(entry, entry), /way\/12 is there twice/],
    [file({ ...entry, source: ' ' }), /way\/12 has no "source"/],
    [file({ ...entry, tags: {} }), /way\/12 has no "tags"/],
    [file({ ...entry, tags: { building: 'church' } }), /"building" is not one of/],
    [file({ ...entry, tags: { constructor: 'x' } }), /"constructor" is not one of/],
    [file({ ...entry, tags: { 'building:colour': 'yellow' } }), /"building:colour" cannot be "yellow"/],
    [file({ ...entry, tags: { height: 17 } }), /"height" cannot be 17/],
  ];
  for (const [text, message] of wrong) assert.throws(() => parseLooks(text), message);
});

test('palaces and old public buildings are representative, plain and modern ones are not', () => {
  const cases: [Record<string, string>, number, number, boolean][] = [
    [{ building: 'palace' }, 600, 0, true],
    [{ building: 'yes', historic: 'castle', castle_type: 'manor' }, 600, 0, true],
    [{ building: 'yes', historic: 'castle' }, 600, 0, false],
    [{ building: 'yes', amenity: 'townhall' }, 900, 1, true],
    // the town hall of a village
    [{ building: 'yes', amenity: 'townhall' }, 900, 0, false],
    [{ building: 'yes', amenity: 'townhall', start_date: '1974' }, 900, 1, false],
    [{ building: 'yes', amenity: 'theatre', 'building:levels': '9' }, 900, 1, false],
    [{ building: 'yes', heritage: '2' }, 500, 1, true],
    [{ building: 'house', heritage: '2' }, 160, 1, false],
    [{ building: 'yes', name: 'Palais Muster' }, 300, 1, true],
    [{ building: 'yes', name: 'Palatinus' }, 300, 1, false],
    [{ building: 'yes', architect: 'A. B.', start_date: 'C1905' }, 300, 1, false],
    [{ building: 'yes', architect: 'A. B.', start_date: '1905' }, 300, 1, true],
    [{ building: 'church', heritage: '2' }, 900, 1, false],
    [{ building: 'yes' }, 900, 1, false],
  ];
  for (const [tags, area, urban, grand] of cases) assert.equal(isGrand(tags, area, urban), grand, JSON.stringify(tags));
  assert.equal(facadeOf({ building: 'palace', 'building:levels': '4' }, 600, 18, 0, 7).grand, 4);
  assert.equal(facadeOf({ building: 'house' }, 160, 6.6, 1, 7).grand, undefined);
});

test('the storeys of a representative building go through CityGML to its walls', () => {
  const model = buildingModel('osm-w1', { building: 'palace', height: '17', 'building:levels': '3', 'building:colour': '#e6cf98' }, [box(40, 20)], () => 100)!;
  const xml = cityGml([model]);
  const b = parseMember(xml.slice(xml.indexOf('<core:cityObjectMember')))!;
  assert.deepEqual([b.grand, b.wallColour, b.facade], [3, '#e6cf98', 'town']);
  const wallsOf = () => buildingNode(b, { e0: 0, n0: 0 })!.node.children!.find((c) => c.extras?.kind === 'building-wall')!.mesh!;
  const [walls, plain] = [wallsOf(), wallsOf()];
  addFacades(b.id, walls, undefined, [230, 207, 152], undefined, b.facade, b.floor, undefined, undefined, b.grand);
  addFacades(b.id, plain, undefined, [230, 207, 152], undefined, b.facade, b.floor);
  const values = (m: typeof walls, name: string) => m.attributes![name]!.values;
  // a negative length and a storey code of their own, three storeys below the eaves
  assert.ok(Math.min(...Array.from(values(walls, '_FACADE')).filter((_, i) => i % 4 === 3)) <= -40 / FACADE_UNIT + 1);
  const { storey } = unpackStyle(values(walls, '_FACADE_SHAPE')[3]!);
  assert.ok(storey >= GRAND_CODE);
  assert.equal(Math.floor(17 / (GRAND_STOREY.least + (storey - GRAND_CODE) * GRAND_STOREY.step)), 3);
  assert.ok(Array.from(values(plain, '_FACADE')).every((v, i) => i % 4 !== 3 || v >= 0));
});

test('an old tower without a type is a clock tower, one of a fortress or a water works is not', () => {
  assert.equal(outlineKind({ building: 'yes', historic: 'tower' }), 'Sakraler Turm');
  assert.equal(outlineKind({ building: 'yes', 'tower:type': 'clock' }), 'Sakraler Turm');
  assert.equal(outlineKind({ building: 'yes', historic: 'tower', 'tower:type': 'defensive' }), 'Gebaeude');
  assert.equal(outlineKind({ building: 'yes', historic: 'tower', man_made: 'water_tower' }), 'Gebaeude');
});

test('a tower with eight corners has a pointed roof', () => {
  const ring: P2[] = [[2, 0], [5, 0], [7, 2], [7, 5], [5, 7], [2, 7], [0, 5], [0, 2]];
  const { roofs, gables } = pitchedRoof(ring, 40, 'pyramidal');
  assert.deepEqual([roofs.length, gables.length], [8, 0]);
  assert.ok(Math.abs(plan(roofs.map((r) => [r])) - signedArea(ring)) < 1e-6);
  assert.ok(Math.max(...roofs.flat().map((p) => p[2])) > 42);
  // the middle of an L lies beside its walls: a slope for each wall, up to a ridge
  const wings = pitchedRoof([[0, 0], [20, 0], [20, 4], [4, 4], [4, 20], [0, 20]], 40, 'pyramidal').roofs;
  assert.equal(wings.length, 6);
  assert.ok(wings.every((f) => f.some((p) => p[2] > 41)));
});

/** The area of the faces in the plan, all turned up. */
const plan = (roof: [number, number, number][][][]): number =>
  roof.reduce((sum, [ring, ...holes]) => sum + signedArea(ring!.map(([e, n]): P2 => [e, n])) + holes.reduce((s, h) => s + signedArea(h.map(([e, n]): P2 => [e, n])), 0), 0);

test('a mansard roof covers the outline without its yard, steep below and low above', () => {
  const yard = box(20, 10, 15, 15);
  const roof = mansardRoof(box(50, 40), [yard], 10)!;
  assert.ok(Math.abs(plan(roof) - (50 * 40 - 20 * 10)) < 0.5);
  const heights = [...new Set(roof.flat(2).map((p) => Math.round(p[2] * 10) / 10))].sort((a, b) => a - b);
  assert.deepEqual(heights.slice(0, 2), [10, 12.8]);
  assert.ok(heights.length === 3 && heights[2]! <= 14.5);
  // wings too narrow for it
  assert.equal(mansardRoof(box(50, 3), [], 10), undefined);
});

test('a representative building with small steps in its walls still gets a roof with slopes', () => {
  // along the street, piers 0.8 m wide that stand out by half a metre
  const street: P2[] = Array.from({ length: 9 }, (_, i): P2[] => [[i * 5 + 5, 0], [i * 5 + 5, -0.5], [i * 5 + 5.8, -0.5], [i * 5 + 5.8, 0]]).flat();
  const outer: P2[] = [[0, 0], ...street, [50.8, 0], [50.8, 40], [0, 40]];
  const yard = box(20, 10, 15, 15);
  assert.equal(mansardRoof(outer, [yard], 14), undefined);
  // the edge of the roof runs straight over the piers, with a flat part under it that closes them
  const [under, ...over] = courtyardRoof(outer, [yard], 14)!;
  assert.equal(under!.length, 2);
  assert.ok(under!.flat().every((p) => p[2] === 14));
  assert.ok(over.length < 12, `${over.length} faces, not one for each side of each pier`);
  for (const tags of [{}, { 'roof:shape': 'mansard' }] as Record<string, string>[]) {
    const m = buildingModel('osm-r1', { building: 'palace', height: '14', ...tags }, [outer, [...yard].reverse()], () => 0)!;
    const tops = m.roofs.flat(2).map((p) => p[2]);
    assert.ok(Math.max(...tops) > Math.min(...tops) + 1.5, JSON.stringify(tags));
  }
});

test('a block of flats without storeys gets those of the block nearby that is most like it', () => {
  const flats = (levels: string | undefined, outline: P2[]) => ({ tags: { building: 'apartments', ...(levels ? { 'building:levels': levels } : {}) }, outline });
  const likely = likelyStoreys([
    flats('P+9', box(22, 20)),
    flats('4', box(60, 12, 60, 0)),
    // neither a house nor a block without storeys says anything
    { tags: { building: 'house', 'building:levels': '2' }, outline: box(22, 20, 30, 40) },
    flats(undefined, box(21, 20, 30, 80)),
  ]);
  assert.equal(likely(box(21, 21, 120, 60)), 10, 'a tower as the tower, though the long block is nearer');
  assert.equal(likely(box(13, 55, 0, 60)), 4, 'a long block as the long one, also turned by a right angle');
  assert.equal(likely(box(22, 20, 400, 0)), undefined, 'nothing within reach');
});
