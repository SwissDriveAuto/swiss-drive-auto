/** The check of 3D objects: the example passes, and one broken object for each rule fails it. All broken files are made here. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { zipSync, type Zippable } from 'fflate';
import { testFolder } from '../lib/test-folder.ts';
import { isCalming, OBJECT_KINDS } from '../map/world/objects-format.ts';
import { checkFiles, checkZip, KINDS, LICENCES, mapFor, metresBetween, OBJECT_JSON, PACKAGE_LIMITS, placeAt, realityToShow, type ObjectReport, type Rule } from './check.ts';
import { checkPath } from './files.ts';
import { imageHeader } from './image-size.ts';
import { run } from './main.ts';
import { bytesText } from './report.ts';

const EXAMPLE = path.resolve(import.meta.dirname, '../../examples/objects/wooden-fountain');
type Json = Record<string, any>;

const enc = new TextEncoder();
const fields = JSON.parse(readFileSync(path.join(EXAMPLE, 'object.json'), 'utf8')) as Json;
const glb = new Uint8Array(readFileSync(path.join(EXAMPLE, 'model.glb')));
const text = (o: unknown): Uint8Array => enc.encode(JSON.stringify(o));
const folder = (o: unknown = fields, model: Uint8Array = glb, more: Record<string, Uint8Array> = {}): Map<string, Uint8Array> => new Map([['object.json', text(o)], ['model.glb', model], ...Object.entries(more)]);

const u32 = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);
/** The model with a changed description, and more bytes at its end. */
function edited(change: (json: Json, bin: Uint8Array) => void, extra: Uint8Array = new Uint8Array(0)): Uint8Array {
  const n = u32(glb).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n))) as Json;
  const old = glb.slice(28 + n);
  const bin = new Uint8Array(old.length + Math.ceil(extra.length / 4) * 4);
  bin.set(old);
  bin.set(extra, old.length);
  json.buffers[0].byteLength = bin.length;
  if (extra.length) json.bufferViews.push({ buffer: 0, byteOffset: old.length, byteLength: extra.length });
  change(json, bin);
  let head = JSON.stringify(json);
  while (enc.encode(head).length % 4) head += ' ';
  const h = enc.encode(head);
  const out = new Uint8Array(28 + h.length + bin.length);
  const dv = u32(out);
  [0x46546c67, 2, out.length, h.length, 0x4e4f534a].forEach((v, i) => dv.setUint32(i * 4, v, true));
  out.set(h, 20);
  dv.setUint32(20 + h.length, bin.length, true);
  dv.setUint32(24 + h.length, 0x004e4942, true);
  out.set(bin, 28 + h.length);
  return out;
}
/** The first bytes of a PNG that says it has this size. */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  u32(b).setUint32(16, width);
  u32(b).setUint32(20, height);
  return b;
}
const withImage = (bytes: Uint8Array, mimeType = 'image/png'): Uint8Array =>
  edited((j) => {
    j.images = [{ bufferView: j.bufferViews.length - 1, mimeType }];
    j.textures = [{ source: 0 }];
    j.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
  }, bytes);

const rules = (r: ObjectReport): Rule[] => [...new Set(r.problems.map((p) => p.rule))];
/** Broken in this way only, and refused. */
function breaks(report: ObjectReport, rule: Rule, problem?: RegExp): void {
  assert.deepEqual(rules(report), [rule], JSON.stringify(report.problems));
  assert.equal(report.object, undefined);
  assert.equal(report.files, undefined);
  for (const p of report.problems) assert.ok(p.where && p.problem && p.fix);
  if (problem) assert.match(report.problems[0]!.problem, problem);
}
const passes = (report: ObjectReport): void => assert.deepEqual([report.problems, !!report.object, !!report.files], [[], true, true]);

test('the example object passes, as a folder and as a zip', async () => {
  const report = await checkPath(EXAMPLE);
  passes(report);
  assert.deepEqual(report.notes, []);
  assert.equal(report.object!.id, 'wooden-fountain');
  assert.equal(report.model!.triangles, 156);
  const inside: Zippable = { 'wooden-fountain/object.json': text(fields), 'wooden-fountain/model.glb': glb, 'wooden-fountain/source/make.mjs': enc.encode('//'), '__MACOSX/wooden-fountain/._model.glb': enc.encode('x') };
  const zipped = checkZip(zipSync(inside));
  passes(zipped);
  assert.deepEqual([...zipped.files!.keys()], ['object.json', 'model.glb', 'source/make.mjs']);
  passes(checkZip(zipSync({ 'object.json': text(fields), 'model.glb': [glb, { level: 0 }] })));
});

test("the example's script makes its model", () => {
  const file = path.join(testFolder('object-kit-'), 'model.glb');
  execFileSync(process.execPath, [path.join(EXAMPLE, 'source', 'make.mjs'), file]);
  assert.ok(readFileSync(file).equals(glb));
});

test('the check has no Node imports, so a page can use it', () => {
  const seen = new Set<string>();
  const open = [path.join(import.meta.dirname, 'check.ts')];
  while (open.length) {
    const file = open.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, from] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s(?!type)[^;]*?from '([^']+)'/gm)) {
      if (from!.startsWith('.')) open.push(path.resolve(path.dirname(file), from!));
      else assert.equal(from, 'fflate', `${path.basename(file)} imports ${from}`);
    }
  }
  assert.ok(seen.size >= 7);
});

test('the kinds of the map are kinds of objects too, except the painted crossing', () => {
  for (const kind of OBJECT_KINDS) assert.equal(Object.hasOwn(KINDS, kind), kind !== 'crossing' && !isCalming(kind));
});

test('the guide has the limits, the licences and the example of the standard', () => {
  const guide = readFileSync(path.resolve(import.meta.dirname, '../../docs/make-an-object.md'), 'utf8');
  for (const [kind, l] of Object.entries(KINDS)) {
    const row = guide.split('\n').find((line) => line.startsWith('|') && line.split('|')[1]!.includes(`\`${kind}\``) && line.includes('px'));
    assert.ok(row?.endsWith(`| ${l.triangles.toLocaleString('en')} | ${l.materials} | ${l.images} | ${l.imageSide} px | ${bytesText(l.bytes)} |`), `${kind}: ${row}`);
  }
  for (const id of Object.keys(LICENCES)) assert.ok(guide.includes(`\`${id}\``), id);
  assert.ok(guide.includes(readFileSync(path.join(EXAMPLE, 'object.json'), 'utf8').trim()));
  assert.ok(guide.includes(`at most ${bytesText(PACKAGE_LIMITS.bytes)} and ${PACKAGE_LIMITS.files} files`));
});

test('files: a missing one, one that does not belong, two names that differ in capitals, too many bytes', () => {
  breaks(checkFiles(new Map([['object.json', text(fields)]])), 'files', /missing/);
  breaks(checkFiles(new Map([['model.glb', glb]])), 'files', /missing/);
  breaks(checkFiles(folder(fields, glb, { 'run.exe': new Uint8Array(1) })), 'files', /does not belong/);
  breaks(checkFiles(folder(fields, glb, { 'source/a.py': new Uint8Array(1), 'source/A.py': new Uint8Array(1) })), 'path');
  breaks(checkFiles(folder(fields, glb, { 'source/big': new Uint8Array(PACKAGE_LIMITS.bytes) })), 'files', /more than/);
  breaks(checkFiles(folder(fields, glb, Object.fromEntries(Array.from({ length: PACKAGE_LIMITS.files }, (_, i) => [`source/${i}`, new Uint8Array(1)])))), 'files', /more than/);
  assert.match(checkFiles(folder(), 'another').notes[0]!.problem, /another/);
});

test('paths that leave the folder are refused, given as files and in a zip', () => {
  for (const p of ['../evil', '/etc/evil', 'source/../../evil', 'C:/evil', 'source\\..\\evil', 'source//evil', 'source/./evil', 'source/evil\u0000', 'source/evil.']) {
    breaks(checkFiles(folder(fields, glb, { [p]: new Uint8Array(1) })), 'path');
    breaks(checkZip(zipSync({ 'object.json': text(fields), 'model.glb': glb, [p]: new Uint8Array(1) })), 'path');
  }
});

/** Where the signature stands in the zip, the last time. */
const lastOf = (b: Uint8Array, signature: number): number => {
  for (let i = b.length - 4; i >= 0; i--) if (u32(b).getUint32(i, true) === signature) return i;
  throw new Error('not found');
};
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;

test('zip: it stops at too much data, also when the zip lies about it', () => {
  const zeros = new Uint8Array(PACKAGE_LIMITS.bytes + 1);
  const bomb = zipSync({ 'object.json': text(fields), 'source/bomb': zeros }, { level: 9 });
  assert.ok(bomb.length < 100_000);
  breaks(checkZip(bomb), 'zip-size');
  // it says that the file is small: the bytes are counted while they come
  for (const [signature, field] of [[LOCAL, 22], [CENTRAL, 24]] as const) u32(bomb).setUint32(lastOf(bomb, signature) + field, 100, true);
  const from = performance.now();
  breaks(checkZip(bomb), 'zip-size');
  assert.ok(performance.now() - from < 5000);
  // less than the limit, but not what it says
  const liar = zipSync({ 'object.json': text(fields), 'source/a': new Uint8Array(5000) });
  u32(liar).setUint32(lastOf(liar, CENTRAL) + 24, 100, true);
  breaks(checkZip(liar), 'zip');
  breaks(checkZip(zipSync(Object.fromEntries(Array.from({ length: PACKAGE_LIMITS.files + 1 }, (_, i) => [`source/${i}`, new Uint8Array(0)])))), 'zip-size');
  breaks(checkZip(new Uint8Array(PACKAGE_LIMITS.bytes + 1)), 'zip-size');
});

test('zip: not a zip, cut off, and a file that its list does not name', () => {
  breaks(checkZip(enc.encode('hello')), 'zip');
  const zip = zipSync({ 'object.json': text(fields), 'model.glb': glb });
  breaks(checkZip(zip.subarray(0, zip.length - 60)), 'zip');
  const hidden = zipSync({ 'object.json': text(fields), 'model.glb': glb, 'source/a': new Uint8Array(1) });
  // the name in front of the data is another one than in the list
  hidden.set(enc.encode('source/b'), lastOf(hidden, LOCAL) + 30);
  breaks(checkZip(hidden), 'zip', /own list/);
});

const TAKEN = { use: 'model', title: 'A bench', author: 'Somebody', url: 'https://example.org/bench', licence: 'CC-BY-3.0' };
const without = (field: string): Json => Object.fromEntries(Object.entries(fields).filter(([k]) => k !== field));
const PLACE = { map: 'lv95', at: [2_600_000, 1_200_000], heading: 90 };

for (const [name, rule, o] of [
  ['not a list of fields', 'json', []],
  ['the format', 'format', { ...fields, format: 'something' }],
  ['a later version', 'format', { ...fields, version: 2 }],
  ['the id', 'id', { ...fields, id: 'My Bench' }],
  ['an unknown kind', 'kind', { ...fields, kind: 'spaceship' }],
  ['a kind from the prototype', 'kind', { ...fields, kind: 'constructor' }],
  ['no name', 'name', without('name')],
  ['a name with a control character', 'name', { ...fields, name: 'a\u001b[2Jb' }],
  ['no author', 'author', { ...fields, author: ' ' }],
  ['no size', 'size', without('size')],
  ['a size that is not a number', 'size', { ...fields, size: { width: '2', length: 1, height: 1 } }],
  ['a licence that does not fit', 'licence', { ...fields, licence: 'CC-BY-ND-4.0' }],
  ['no derivatives and non-commercial', 'licence', { ...fields, licence: 'CC-BY-NC-ND-4.0' }],
  ['own work that is non-commercial', 'licence', { ...fields, licence: 'CC-BY-NC-4.0' }],
  ['a free model from a non-commercial source', 'licence', { ...fields, licence: 'CC-BY-4.0', sources: [TAKEN, { ...TAKEN, licence: 'CC-BY-NC-4.0' }] }],
  ['a non-commercial source with share-alike', 'licence', { ...fields, licence: 'CC-BY-NC-4.0', sources: [{ ...TAKEN, licence: 'CC-BY-NC-4.0' }, { ...TAKEN, licence: 'CC-BY-NC-SA-4.0' }] }],
  ['share-alike and non-commercial', 'licence', { ...fields, licence: 'CC-BY-SA-4.0', sources: [{ ...TAKEN, licence: 'CC-BY-SA-4.0' }, { ...TAKEN, licence: 'CC-BY-NC-4.0' }] }],
  ['a source without derivatives', 'sources', { ...fields, licence: 'CC-BY-4.0', sources: [{ ...TAKEN, licence: 'CC-BY-ND-4.0' }] }],
  ["another's licence without a source", 'licence', { ...fields, licence: 'CC-BY-3.0' }],
  ['a source with share-alike', 'licence', { ...fields, licence: 'CC-BY-4.0', sources: [{ ...TAKEN, licence: 'CC-BY-SA-4.0' }] }],
  ['two share-alike licences', 'licence', { ...fields, licence: 'LAL-1.3', sources: [{ ...TAKEN, licence: 'CC-BY-SA-4.0' }, { ...TAKEN, licence: 'LAL-1.3' }] }],
  ['CC0 over a source that asks for a credit', 'licence', { ...fields, sources: [TAKEN] }],
  ['MIT without its text', 'licence', { ...fields, licence: 'MIT', sources: [{ ...TAKEN, licence: 'MIT' }] }],
  ['no sources', 'sources', without('sources')],
  ['a source without its use', 'sources', { ...fields, sources: [{ title: 'A map' }] }],
  ['a source without an open licence', 'sources', { ...fields, sources: [{ ...TAKEN, licence: 'all rights reserved' }] }],
  ['a model without its author', 'sources', { ...fields, licence: 'CC-BY-4.0', sources: [{ ...TAKEN, author: undefined }] }],
  ['an address that is no web address', 'sources', { ...fields, sources: [{ use: 'measure', title: 'A', url: 'javascript:alert(1)' }] }],
  ['Google Maps as a source', 'sources', { ...fields, sources: [{ use: 'measure', title: 'Street View', url: 'https://www.google.ch/maps/@1,2' }] }],
  ['real or invented', 'real', without('real')],
  ['an invented object with a place', 'place', { ...fields, place: PLACE }],
  ['a place outside the Swiss coordinates', 'place', { ...fields, real: true, place: { ...PLACE, at: [1_200_000, 2_600_000] } }],
  ['a place without a heading', 'place', { ...fields, real: true, place: { map: 'lv95', at: PLACE.at } }],
  ['no collision', 'collision', without('collision')],
  ['an unknown shape', 'collision', { ...fields, collision: [{ shape: 'cone', at: [0, 0], radius: 1, height: 1 }] }],
  ['a shape larger than the object', 'collision', { ...fields, collision: [{ shape: 'cylinder', at: [0, 0], radius: 20, height: 1 }] }],
] as const satisfies readonly (readonly [string, Rule, unknown])[])
  test(`object.json: ${name}`, () => breaks(checkFiles(folder(o)), rule));

test('object.json: what may be', () => {
  passes(checkFiles(folder({ ...fields, real: true, place: PLACE, collision: 'box' })));
  passes(checkFiles(folder({ ...fields, collision: 'none', licence: 'CC-BY-SA-4.0', sources: [{ ...TAKEN, licence: 'CC-BY-SA-4.0' }, { use: 'measure', title: 'My own photos' }] })));
  passes(checkFiles(folder({ ...fields, licence: 'CC-BY-4.0', sources: [TAKEN] })));
  for (const [licence, ...more] of [['CC-BY-NC-4.0', 'CC-BY-3.0'], ['CC-BY-NC-3.0'], ['CC-BY-NC-SA-4.0', 'CC-BY-NC-4.0', 'CC0-1.0'], ['CC-BY-NC-SA-3.0']] as const) {
    const { object, problems } = checkFiles(folder({ ...fields, licence, sources: [licence, ...more].map((id) => ({ ...TAKEN, licence: id })) }));
    assert.deepEqual([problems, !!LICENCES[object!.licence]!.nonCommercial], [[], true], licence);
  }
  passes(checkFiles(folder({ ...fields, licence: 'MIT', sources: [{ ...TAKEN, licence: 'MIT' }] }, glb, { 'LICENSE.txt': enc.encode('MIT') })));
  // a field of a later version is only noted
  const later = checkFiles(folder({ ...fields, wheels: 4 }));
  passes(later);
  assert.equal(later.notes.length, 1);
  for (const id of Object.keys(LICENCES)) assert.match(id, /^[A-Za-z0-9.-]+$/);
});

const inWorld = (at: Json, place: Json = {}, more: Json = {}): Json => ({ ...fields, real: true, ...more, place: { map: 'wgs84', at, heading: 0, ...place } });

test('a place: Swiss coordinates in their rectangle, degrees everywhere else', () => {
  // in Switzerland, outside of its border but in the rectangle, and far away: Colmar, the Pacific, and where the Swiss formulas give nonsense
  for (const [lat, lon, map] of [[46.95108, 7.43864, 'lv95'], [45.83967, 9.07438, 'lv95'], [48.0779, 7.3586, 'wgs84'], [45.4642, 9.19, 'wgs84'], [-17.5, -179.99, 'wgs84'], [90, 180, 'wgs84']] as const) {
    assert.equal(mapFor(lat, lon), map, `${lat}, ${lon}`);
    passes(checkFiles(folder({ ...fields, real: true, place: { ...placeAt(lat, lon), heading: 0 } })));
  }
  assert.deepEqual(placeAt(48.0779, 7.3586), { map: 'wgs84', at: [7.3586, 48.0779] });
  assert.ok(Math.abs(metresBetween('wgs84', [7.3586, 48.0779], [7.3686, 48.0779]) - 744) < 3);
  assert.ok(metresBetween('wgs84', [179.9999, 0], [-179.9999, 0]) < 23);
  assert.equal(metresBetween('lv95', [2_600_000, 1_200_000], [2_600_003, 1_200_004]), 5);
  for (const [lat, lon] of [[91, 0], [0, 181], [NaN, 0], [0, Infinity]] as const) assert.equal(placeAt(lat, lon), undefined);
  // no point of the world but those in the rectangle gets Swiss coordinates
  for (let lat = -90; lat <= 90; lat += 0.5) for (let lon = -180; lon <= 180; lon += 0.5) if (mapFor(lat, lon) === 'lv95') assert.ok(lat > 45.7 && lat < 47.9 && lon > 5.8 && lon < 10.7, `${lat}, ${lon}`);
});

test('a place at the edge of the Swiss coordinates has one form, and what it names may lie over the edge', () => {
  // the point is a millimetre inside; rounded, its longitude is outside
  const edge = [5.862517328947056, 46.94] as const;
  assert.deepEqual(placeAt(edge[1], edge[0]), { map: 'lv95', at: [2_480_000, 1_199_975.43] });
  breaks(checkFiles(folder(inWorld(edge as never))), 'place');
  for (let k = 0; k < 200; k++) passes(checkFiles(folder({ ...fields, real: true, place: { ...placeAt(edge[1], edge[0] - 1e-7 + k * 1e-9), heading: 0 } })));
  const over = [2_479_999, 1_200_000];
  const landmark = (at: number[], place: Json = {}): Json => ({ ...fields, kind: 'landmark', real: true, collision: 'replaced', place: { map: 'lv95', at: [2_480_001, 1_200_000], heading: 0, height: 400, replaces: [{ id: 'B1', at, size: [12, 8] }], ...place } });
  passes(checkFiles(folder(landmark(over, { clears: { buildings: [{ id: 'B2', at: over, size: [5, 5] }], pitches: [{ at: over, size: [5, 5] }] } }))));
  breaks(checkFiles(folder(landmark([2_479_400, 1_200_000]))), 'place');
  breaks(checkFiles(folder(landmark(over, { at: over }))), 'place');
});

test('object.json: a place in degrees', () => {
  const one = { id: 'osm-w1', at: [7.3587, 48.078], size: [12, 8] };
  const replacing = { kind: 'landmark', collision: 'replaced' };
  passes(checkFiles(folder(inWorld([7.3586, 48.0779], { height: 190, replaces: [one] }, replacing))));
  // over the line of the date
  passes(checkFiles(folder(inWorld([179.9999, -17], { height: 1, replaces: [{ ...one, at: [-179.9999, -17] }] }, replacing))));
  for (const [name, o, where, words] of [
    ['in Switzerland', inWorld([7.43864, 46.95108]), /place\.map/, /"map": "lv95" and "at": \[(2599|2600)\d{3}(\.\d+)?, (1199|1200)\d{3}(\.\d+)?\]/],
    ['in the strip outside the border', inWorld([9.07438, 45.83967]), /place\.map/, /"lv95"/],
    ['no degrees', inWorld([190, 10]), /place\.at/, /longitude/],
    ['latitude too large', inWorld([10, 100]), /place\.at/, /latitude/],
    ['metres', inWorld([2_600_000, 1_200_000]), /place\.at/, /longitude/],
    ['another system', inWorld([7.3586, 48.0779], { map: 'utm' }), /place$/, /wgs84/],
    ['a building far away', inWorld([7.3586, 48.0779], { height: 190, replaces: [{ ...one, at: [7.3686, 48.078] }] }, replacing), /replaces\[0\]/, /./],
    ['a building in metres', inWorld([7.3586, 48.0779], { height: 190, replaces: [{ ...one, at: [2_600_000, 1_200_000] }] }, replacing), /replaces\[0\]/, /longitude, latitude/],
  ] as const) {
    const { problems } = checkFiles(folder(o));
    assert.ok(problems.length === 1 && problems[0]!.rule === 'place' && where.test(problems[0]!.where) && words.test(problems[0]!.fix), `${name}: ${JSON.stringify(problems)}`);
  }
});

test('object.json: OpenStreetMap as a source', () => {
  const osm = { use: 'measure', title: 'OpenStreetMap, way 1', author: 'OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', licence: 'ODbL-1.0' };
  // measured only: the model keeps a licence of its own, also CC0
  for (const licence of ['CC-BY-4.0', 'CC0-1.0']) passes(checkFiles(folder({ ...fields, licence, sources: [osm] })));
  // as before: without a licence, with any words in its place, and without an author
  for (const more of [{ licence: undefined, author: undefined }, { licence: 'my own words', author: 7 }, { author: undefined }]) passes(checkFiles(folder({ ...fields, sources: [{ ...osm, ...more }] })));
  for (const [rule, o] of [
    ['sources', { ...fields, licence: 'CC-BY-4.0', sources: [{ ...osm, use: 'model' }] }],
    ['sources', { ...fields, licence: 'CC-BY-4.0', sources: [{ ...osm, use: 'texture' }] }],
    ['sources', { ...fields, sources: [{ ...osm, author: 7 }] }],
    ['licence', { ...fields, licence: 'ODbL-1.0', sources: [osm] }],
  ] as const) breaks(checkFiles(folder(o)), rule);
  assert.ok(!checkFiles(folder({ ...fields, sources: [{ ...osm, use: 'model', licence: 'x' }] })).problems[0]!.fix.includes('ODbL'));
});

/** An invented landmark that stands for one plain building. */
const LANDMARK = { ...fields, kind: 'landmark', real: true, place: { ...PLACE, height: 400, replaces: [{ id: 'B1', at: PLACE.at, size: [12, 8] }] }, collision: 'replaced' };
const SWISSTOPO = { use: 'model', title: 'A sheet of buildings, 2020', author: 'swisstopo', url: 'https://example.org/buildings', licence: 'LicenseRef-swisstopo' };
const placed = (place: Json, more: Json = {}): Json => ({ ...LANDMARK, ...more, place: { ...LANDMARK.place, ...place } });

test('object.json: a landmark in the place of buildings', () => {
  passes(checkFiles(folder(LANDMARK)));
  passes(checkFiles(folder({ ...LANDMARK, licence: 'CC-BY-4.0', sources: [SWISSTOPO] })));
  // without a height it stands on the ground
  passes(checkFiles(folder(placed({ height: undefined }))));
  // on free ground: the shapes are in the list of the game, so they must be known without the model
  passes(checkFiles(folder({ ...LANDMARK, place: PLACE, collision: [{ shape: 'cylinder', at: [0, 0], radius: 0.5, height: 1 }, { shape: 'ramp', at: [0, 0], width: 1, length: 1, low: 0, height: 1, up: '-z' }] })));
  passes(checkFiles(folder({ ...LANDMARK, place: { ...LANDMARK.place, clears: { buildings: LANDMARK.place.replaces, pitches: [{ at: PLACE.at, size: [5, 5] }] } } })));
  passes(checkFiles(folder({ ...LANDMARK, place: { ...PLACE, height: 400 }, collision: 'none' })));
  const one = LANDMARK.place.replaces[0]!;
  const [e, n] = PLACE.at as [number, number];
  for (const [name, rule, o, problem] of [
    ['a height in the sky', 'place', placed({ height: 9000 }), /height/],
    ['an empty list', 'place', placed({ replaces: [] }), /list/],
    ['too many', 'place', placed({ replaces: Array.from({ length: 33 }, () => one) }), /list/],
    ['a building without a size', 'place', placed({ replaces: [{ id: 'B1', at: one.at }] }), /not a building/],
    ['a number that is no text', 'place', placed({ replaces: [{ ...one, id: 7 }] }), /not a building/],
    ['a building outside Switzerland', 'place', placed({ replaces: [{ ...one, at: [0, 0] }] }), /not a building/],
    ['a building far away', 'place', placed({ replaces: [{ ...one, at: [e + 400, n + 400] }] }), /far/],
    ['a bench that replaces a building', 'place', { ...LANDMARK, kind: 'bench' }, /landmark/],
    ['nothing that is gone', 'place', { ...LANDMARK, place: { ...LANDMARK.place, clears: {} } }, /what is gone/],
    ['a building that is gone, without its number', 'place', { ...LANDMARK, place: { ...LANDMARK.place, clears: { buildings: [{ at: PLACE.at, size: [5, 5] }] } } }, /not a building/],
    ['a pitch that is gone, far off', 'place', { ...LANDMARK, place: { ...LANDMARK.place, clears: { pitches: [{ at: [e + 3000, n], size: [5, 5] }] } } }, /far from/],
    ['a ramp that goes nowhere', 'collision', { ...LANDMARK, place: PLACE, collision: [{ shape: 'ramp', at: [0, 0], width: 1, length: 1, low: 0, height: 1, up: 'north' }] }, /not a shape/],
    ['another collision', 'collision', { ...LANDMARK, collision: 'box' }, /collision/],
    ['the box of a model that may not be there', 'collision', { ...LANDMARK, place: PLACE, collision: 'box' }, /shapes/],
    ['the collision of nothing', 'collision', { ...LANDMARK, place: PLACE }, /replaces no building/],
    ['the terms of open data for a model', 'licence', { ...LANDMARK, licence: 'LicenseRef-swisstopo', sources: [SWISSTOPO] }, /./],
  ] as const) {
    const r = checkFiles(folder(o));
    assert.ok(r.problems.some((p) => p.rule === rule && problem.test(p.problem)), `${name}: ${JSON.stringify(r.problems)}`);
    assert.equal(r.object, undefined, name);
  }
});

/** The two examples of the guide, with the size of the model that the tests have. */
const [MADE_UP, FORMER] = [...readFileSync(path.resolve(import.meta.dirname, '../../docs/make-an-object.md'), 'utf8').matchAll(/```json\n(\{\n {2}"format"[^`]*"reality"[^`]*)```/g)].map(([, json]) => ({ ...(JSON.parse(json!) as Json), size: fields.size })) as Json[] as [Json, Json];
MADE_UP.collision = 'replaced';
FORMER.collision = 'none';

test('object.json: a made-up and a former building, the examples of the guide', () => {
  for (const [o, shown] of [
    [MADE_UP, { outside: 'made-up', inside: 'made-up' }],
    [FORMER, { outside: 'former', inside: 'made-up', note: FORMER.reality.note }],
  ] as const) {
    const report = checkFiles(folder(o));
    passes(report);
    assert.deepEqual([report.notes, realityToShow(report.object!)], [[], shown]);
    // a program that does not know the field: it refuses the object, so it never shows it as real
    breaks(checkFiles(folder({ ...o, reality: undefined })), 'place', /invented/);
  }
  // nothing measured, no source, no inside; and one that is gone in the place of what stands there today
  passes(checkFiles(folder({ ...MADE_UP, sources: [], reality: { outside: 'made-up' } })));
  passes(checkFiles(folder({ ...FORMER, place: MADE_UP.place, collision: 'replaced', reality: { ...FORMER.reality, inside: 'former' } })));
  // any source is possible, also a measured one
  passes(checkFiles(folder({ ...MADE_UP, sources: [{ use: 'measure', title: 'My tape' }] })));
  // today's building is gone from the picture, and the one from before has other walls
  passes(checkFiles(folder({ ...FORMER, place: { ...PLACE, clears: { buildings: MADE_UP.place.replaces } } })));
  // only the inside: the outside stays real
  const inside = { ...LANDMARK, reality: { outside: 'real', inside: 'made-up' } };
  assert.deepEqual(realityToShow(checkFiles(folder(inside)).object!), inside.reality);
  passes(checkFiles(folder({ ...inside, sources: [{ use: 'measure', title: 'My photos' }] })));
  for (const o of [LANDMARK, fields, { ...LANDMARK, reality: { outside: 'real', inside: 'real' } }]) {
    const { object } = checkFiles(folder(o));
    assert.ok(object);
    assert.equal(realityToShow(object), undefined);
  }
  // a field of a later version, or a typing mistake
  assert.equal(checkFiles(folder({ ...MADE_UP, reality: { ...MADE_UP.reality, more: 1 } })).notes.length, 1);
});

test('object.json: what does not fit together in "reality" is said in one clear sentence', () => {
  const made = (reality: unknown, more: Json = {}): Json => ({ ...MADE_UP, reality, ...more });
  const gone = (reality: Json, more: Json = {}): Json => ({ ...FORMER, reality: { ...FORMER.reality, ...reality }, ...more });
  for (const [name, o, where, problem] of [
    ['no fields', made('made-up'), 'reality', /not a list of fields/],
    ['an unknown word', made({ outside: 'invented' }), 'reality.outside', /"invented" is not a word/],
    ['a word of every object', made({ outside: 'constructor' }), 'reality.outside', /not a word/],
    ['an unknown word inside', made({ outside: 'made-up', inside: 7 }), 'reality.inside', /"?7"? is not a word/],
    ['made up and real', { ...MADE_UP, real: true }, 'real', /a made-up building is not real/],
    ['gone and real', { ...FORMER, real: true }, 'real', /a former building is not real/],
    ['real outside and not real', { ...LANDMARK, real: false, reality: { outside: 'real', inside: 'made-up' } }, 'real', /real outside is real/],
    ['real outside, and nothing more', { ...LANDMARK, reality: { outside: 'real' } }, 'reality.inside', /does not say/],
    ['a real inside in made-up walls', made({ outside: 'made-up', inside: 'real' }), 'reality.inside', /made-up building cannot be real/],
    ['a real inside in walls that are gone', gone({ inside: 'real' }), 'reality.inside', /former building cannot be real/],
    ['gone without a note', gone({ note: undefined }), 'reality.note', /needs a note/],
    ['the inside gone without a note', { ...LANDMARK, sources: [{ use: 'measure', title: 'A book' }], reality: { outside: 'real', inside: 'former' } }, 'reality.note', /needs a note/],
    ['an empty note', gone({ note: ' ' }), 'reality.note', /not a note/],
    ['a note of two lines', gone({ note: 'a\nb' }), 'reality.note', /not a note/],
    ['a long note', gone({ note: 'x'.repeat(301) }), 'reality.note', /not a note/],
    ['gone without a source', { ...FORMER, sources: [] }, 'sources', /needs a source/],
    ['null', made(null), 'reality', /not a list of fields/],
    ['a note that nobody can see', gone({ note: '\u200b\u2060 \u3164\u202e' }), 'reality.note', /not a note/],
    ['made up, and another building is gone', { ...MADE_UP, place: { ...MADE_UP.place, clears: { buildings: MADE_UP.place.replaces } } }, 'place.clears', /takes no other thing/],
    ['made up without a place', { ...MADE_UP, place: undefined, collision: 'none' }, 'place', /needs its place/],
    ['made up on free ground', { ...MADE_UP, place: PLACE, collision: 'none' }, 'place.replaces', /in the place of a building/],
    ['a bench', { ...MADE_UP, kind: 'bench', place: PLACE, collision: 'none' }, 'reality', /only a building/],
    ['a vehicle', { ...fields, kind: 'vehicle', vehicle: 'car', collision: 'none', reality: { outside: 'made-up' } }, 'reality', /only a building/],
  ] as const) {
    const { problems, object } = checkFiles(folder(o));
    const found = problems.filter((p) => p.rule !== 'part' && p.rule !== 'vehicle-size' && p.rule !== 'paint' && p.rule !== 'wheel');
    assert.equal(object, undefined, name);
    assert.ok(found.length === 1 && found[0]!.rule === 'reality' && found[0]!.where === `object.json: ${where}` && problem.test(found[0]!.problem) && found[0]!.fix, `${name}: ${JSON.stringify(problems)}`);
  }
});

test('object.json: broken JSON, and too large', () => {
  breaks(checkFiles(new Map([['object.json', enc.encode('{"id": ')], ['model.glb', glb]])), 'json', /not valid JSON/);
  breaks(checkFiles(folder({ ...fields, note: 'x'.repeat(PACKAGE_LIMITS.json) })), 'json', /more than/);
});

const lie = (change: (dv: DataView, b: Uint8Array) => void): Uint8Array => {
  const b = glb.slice();
  change(u32(b), b);
  return b;
};
for (const [name, rule, model] of [
  ['not a GLB', 'glb', enc.encode('solid bench')],
  ['a wrong length of the file', 'glb', lie((dv) => dv.setUint32(8, 1e9, true))],
  ['a first part that is longer than the file', 'glb', lie((dv) => dv.setUint32(12, 0xfffffff0, true))],
  ['a second part that is longer than the file', 'glb', lie((dv) => dv.setUint32(20 + dv.getUint32(12, true), 0xfffffff0, true))],
  ['cut off', 'glb', glb.slice(0, 5000)],
  ['glTF 1', 'glb', edited((j) => (j.asset.version = '1.0'))],
  ['too many bytes', 'file-size', edited(() => {}, new Uint8Array(KINDS.fountain.bytes))],
  ['a link to an outside image', 'outside-link', edited((j) => (j.images = [{ uri: 'https://example.org/a.png' }]))],
  ['a link to an outside buffer', 'outside-link', edited((j) => (j.buffers[0].uri = '../../secret.bin'))],
  ['an animation', 'content', edited((j) => (j.animations = [{ channels: [], samplers: [] }]))],
  ['a camera', 'content', edited((j) => (j.cameras = [{ type: 'perspective' }]))],
  ['a skeleton', 'content', edited((j) => (j.skins = [{ joints: [0] }]))],
  ['shape keys', 'content', edited((j) => (j.meshes[0].primitives[0].targets = [{ POSITION: 0 }]))],
  ['a light', 'content', edited((j) => (j.nodes[0].extensions = { KHR_lights_punctual: { light: 0 } }))],
  ['copies that the file does not announce', 'content', edited((j) => (j.nodes[0].extensions = { EXT_mesh_gpu_instancing: { attributes: {} } }))],
  ['glass that costs too much', 'content', edited((j) => (j.materials[0].extensions = { KHR_materials_transmission: {} }))],
  ['a compressed mesh', 'compression', edited((j) => (j.extensionsUsed = ['KHR_draco_mesh_compression']))],
  ['a part that lies outside the data', 'geometry', edited((j) => (j.bufferViews[0].byteLength = 1e9))],
  ['more numbers than there are', 'geometry', edited((j) => (j.accessors[0].count = 1e9))],
  ['numbers without data', 'geometry', edited((j) => delete j.accessors[0].bufferView)],
  ['a triangle with a corner that does not exist', 'geometry', edited((j, bin) => u32(bin).setUint16(j.bufferViews[2].byteOffset, 60_000, true))],
  ['a corner that is not a number', 'geometry', edited((_, bin) => u32(bin).setFloat32(0, NaN, true))],
  ['nodes in a circle', 'geometry', edited((j) => (j.nodes[0].children = [0]))],
  ['too many nodes', 'geometry', edited((j) => { j.nodes = Array.from({ length: 3000 }, () => ({ mesh: 0 })); j.scenes[0].nodes = j.nodes.map((_: unknown, i: number) => i); })],
  ['no surface', 'geometry', edited((j) => (j.scenes[0].nodes = []))],
  ['lines', 'geometry', edited((j) => (j.meshes[0].primitives[0].mode = 1))],
  ['a material that does not exist', 'geometry', edited((j) => (j.meshes[0].primitives[0].material = 9))],
  ['too many triangles, by using one mesh many times', 'triangles', edited((j) => { j.nodes = Array.from({ length: 100 }, () => ({ mesh: 0 })); j.scenes[0].nodes = j.nodes.map((_: unknown, i: number) => i); })],
  ['too many materials', 'materials', edited((j) => { j.materials = Array.from({ length: 20 }, () => ({ pbrMetallicRoughness: { metallicFactor: 0 } })); j.meshes[0].primitives = j.materials.map((_: unknown, i: number) => ({ ...j.meshes[0].primitives[0], material: i })).concat(j.meshes[0].primitives.slice(1)); })],
  ['an image that is huge', 'image-size', withImage(png(60_000, 60_000))],
  ['an image that is not one', 'images', withImage(enc.encode('<svg onload="x"/>'))],
  ['an image of another type than it says', 'images', withImage(png(64, 64), 'image/jpeg')],
  ['too many images', 'images', edited((j) => (j.images = Array.from({ length: 20 }, () => ({ bufferView: j.bufferViews.length - 1, mimeType: 'image/png' }))), png(8, 8))],
  ['centimetres', 'model-size', edited((j) => (j.nodes[0].scale = [100, 100, 100]))],
  ['it floats', 'origin', edited((j) => (j.nodes[0].translation = [0, 0.5, 0]))],
  ['its middle is not at 0', 'origin', edited((j) => (j.nodes[0].translation = [3, 0, 0]))],
] as const satisfies readonly (readonly [string, Rule, Uint8Array])[])
  test(`model.glb: ${name}`, () => {
    const report = checkFiles(folder(fields, model));
    // (what floats is also higher than it says)
    if (name === 'it floats') assert.ok(rules(report).includes(rule));
    else breaks(report, rule);
  });

test('model.glb: a foot in the ground for slopes, and an arm that hangs over', () => {
  // 0.4 m of it are in the ground, 0.86 m over it
  passes(checkFiles(folder({ ...fields, size: { ...fields.size, height: 0.86 }, collision: 'none' }, edited((j) => (j.nodes[0].translation = [0, -0.4, 0], j.nodes[0].scale = [1, 1.26 / 1.36, 1])))));
  const deep = checkFiles(folder({ ...fields, size: { ...fields.size, height: 0.36 }, collision: 'none' }, edited((j) => (j.nodes[0].translation = [0, -1, 0]))));
  breaks(deep, 'origin', /into the ground/);
});

test('model.glb: notes for what is allowed and looks wrong', () => {
  const report = checkFiles(folder(fields, edited((j) => delete j.materials[0].pbrMetallicRoughness.metallicFactor)));
  passes(report);
  assert.match(report.notes[0]!.problem, /metal/);
});

test('nothing in a broken file makes the check throw', () => {
  // the same changes each time
  let seed = 7;
  const rand = (n: number): number => (seed = (seed * 16807) % 2147483647) % n;
  const zip = zipSync({ 'object.json': text(fields), 'model.glb': glb });
  for (let i = 0; i < 400; i++) {
    const [model, packed] = [glb.slice(), zip.slice()];
    for (let k = 0; k < 4; k++) {
      model[rand(i % 2 ? 3000 : model.length)] = rand(256);
      packed[rand(packed.length)] = rand(256);
    }
    checkFiles(folder(fields, model));
    checkZip(packed);
  }
  for (const v of [null, 1, 'x', [], {}, [1], { a: 1 }])
    for (const key of ['asset', 'scenes', 'nodes', 'meshes', 'materials', 'textures', 'images', 'accessors', 'bufferViews', 'buffers', 'extensionsUsed']) checkFiles(folder(fields, edited((j) => (j[key] = v))));
});

test('the size of an image from its header', () => {
  assert.deepEqual(imageHeader(png(640, 480)), { mimeType: 'image/png', width: 640, height: 480 });
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 1, 0xe0, 2, 0x80, 3]);
  assert.deepEqual(imageHeader(jpeg), { mimeType: 'image/jpeg', width: 640, height: 480 });
  const webp = (chunk: string, set: (dv: DataView) => void): Uint8Array => {
    const b = new Uint8Array(30);
    b.set(enc.encode('RIFF'));
    b.set(enc.encode(`WEBP${chunk}`), 8);
    set(u32(b));
    return b;
  };
  const size = { mimeType: 'image/webp', width: 640, height: 480 };
  assert.deepEqual(imageHeader(webp('VP8X', (dv) => (dv.setUint16(24, 639, true), dv.setUint16(27, 479, true)))), size);
  assert.deepEqual(imageHeader(webp('VP8L', (dv) => (dv.setUint8(20, 0x2f), dv.setUint32(21, 639 | (479 << 14), true)))), size);
  assert.deepEqual(imageHeader(webp('VP8 ', (dv) => (dv.setUint16(26, 640, true), dv.setUint16(28, 480, true)))), size);
  for (let n = 0; n < 17; n++) assert.equal(imageHeader(jpeg.subarray(0, n)), undefined);
});

test('the command line: exit codes, how to correct it, links in a folder', async () => {
  const lines: string[] = [];
  const go = (...argv: string[]) => run({ argv, log: (l) => lines.push(l), show: async () => void lines.push('shown') });
  assert.equal(await go('check', EXAMPLE), 0);
  assert.match(lines.at(-1)!, /^OK/);
  assert.equal(await go('show', EXAMPLE), 0);
  assert.equal(lines.at(-1), 'shown');

  const dir = path.join(testFolder('object-kit-'), 'broken');
  mkdirSync(dir);
  writeFileSync(path.join(dir, OBJECT_JSON), text({ ...fields, author: '' }));
  assert.equal(await go('check', dir), 1);
  assert.ok(lines.some((l) => l.includes('no author')) && lines.some((l) => l.includes('Put it into the folder')));
  lines.length = 0;
  assert.equal(await go('show', dir), 1);
  assert.ok(!lines.includes('shown'));
  symlinkSync('/etc/hostname', path.join(dir, 'model.glb'));
  assert.equal(await go('check', dir), 1);
  assert.match(lines.at(-1)!, /is a link/);
  for (const argv of [['check'], ['check', path.join(dir, 'nothing')], ['bake', dir], ['check', path.join(dir, OBJECT_JSON)]]) assert.equal(await go(...argv), 1);
});

test('a value that brings its own "toString" is named, not called', () => {
  const trap = { toString: 1, valueOf: 1 };
  const rules = (r: ObjectReport): Set<Rule> => new Set(r.problems.map((p) => p.rule));
  const report = rules(checkFiles(folder({ ...fields, kind: trap, licence: trap, sources: [{ use: 'model', title: 'x', author: 'x', url: 'https://example.org', licence: trap }] })));
  for (const rule of ['kind', 'licence', 'sources'] as const) assert.ok(report.has(rule), rule);
  assert.ok(rules(checkFiles(folder(fields, edited((j) => (j.asset.version = trap))))).has('glb'));
  assert.ok(rules(checkFiles(folder(fields, edited((j) => (j.accessors[0].componentType = trap))))).has('geometry'));
  assert.ok(rules(checkFiles(folder(fields, edited((j) => (j.extensionsUsed = [trap]))))).has('content'));
  checkFiles(folder(fields, edited((j) => Object.assign(j.materials[0], { name: trap }))));
});

test('a host gets the check of a folder as its own export, apart from the one for pages', async () => {
  const folder = await import('your-map-your-rules/tools/object-check-folder');
  assert.equal(folder.checkPath, checkPath);
  assert.ok(!('checkPath' in (await import('your-map-your-rules/tools/object-check'))));
});
