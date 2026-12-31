/** Workshop objects, from a small release (test-release.ts) that is served on this computer. */
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileKey } from '../blocks/publish-format.ts';
import { testFolder } from '../lib/test-folder.ts';
import { garageKey } from '../object/garage-format.ts';
import { CASTELLO } from '../object/test-garages.ts';
import { checkObjectJson } from '../object/object-json.ts';
import { Findings } from '../object/report.ts';
import { readObjects, removeObjects } from './folder.ts';
import { ALL, checkChoice, chooser, LIST_LIMITS, parseList } from './list.ts';
import { run } from './main.ts';
import { creditsText, parseWithdrawn, RELEASE_LIMITS } from './release-format.ts';
import { listWithdrawn, sha256, webSource, type Source } from './source.ts';
import { FIELDS, GLB, LICENCE, model, modelKey, PLACE, Site, type Json, type Made } from './test-release.ts';
import { updateObjects, type Progress, type UpdateOptions } from './update.ts';

const enc = new TextEncoder();
const sites: Site[] = [];
after(() => sites.forEach((site) => site.close()));

const OBJECTS: Record<string, Made> = {
  'a-fountain': {},
  'b-tower': { fields: { kind: 'landmark', real: true, collision: 'none' }, place: PLACE },
  'c-bench': {
    fields: { kind: 'bench', name: 'Bench \u202eone', author: 'Person One', licence: 'MIT', sources: [{ use: 'model', title: 'Old bench', author: 'Person Two', url: 'https://example.test/bench', licence: 'MIT' }, { use: 'measure', title: 'My photos', author: { not: 'text' } }] },
    licence: LICENCE,
  },
};

const QUICK = { retry: { retries: 1, baseDelayMs: 1 }, idleMs: 300 };
/** A site with these objects, a source for it and a new folder. */
async function setup(objects: Record<string, Made> = OBJECTS, change?: (index: Json) => void) {
  const site = new Site();
  const first = site.release(objects, change);
  sites.push(site);
  const address = await site.serve();
  const source: Source = webSource(address, QUICK);
  const dir = path.join(testFolder('ymyr-workshop-'), 'objects');
  const update = (options: Partial<UpdateOptions> = {}) => updateObjects({ dir, source, ...options });
  return { site, first, address, source, dir, update };
}
const ids = (now: { objects: { object: { id: string } }[] } | undefined): string[] | undefined => now?.objects.map((o) => o.object.id);
const files = (dir: string): string[] => readdirSync(dir).sort();
const code = (wanted: string, message: RegExp) => (err: Error & { code?: string }) => {
  assert.equal(err.code, wanted, err.message);
  assert.match(err.message, message);
  return true;
};
const bytesOf = (value: unknown): Uint8Array => enc.encode(typeof value === 'string' ? value : JSON.stringify(value));

// ---- the list file ----

const LIST = { format: 'ymyr-object-list', version: 1 };

test('a list names objects, countries and kinds, or all', () => {
  const choice = parseList(bytesOf({ ...LIST, objects: ['a-fountain'], countries: ['ch'], kinds: ['bench'] }));
  assert.deepEqual(choice, { objects: ['a-fountain'], countries: ['ch'], kinds: ['bench'] });
  const takes = chooser(choice);
  const object = { id: 'x', kind: 'fountain' };
  assert.deepEqual([takes(object), takes({ ...object, id: 'a-fountain' }), takes({ ...object, kind: 'bench' }), takes({ ...object, country: 'ch' }), takes({ ...object, country: 'it' })], [false, true, true, true, false]);
  assert.deepEqual(parseList(bytesOf({ ...LIST, objects: 'all' })), ALL);
  assert.ok(chooser(ALL)(object));
});

test('a broken list is refused with the reason', () => {
  const cases: [unknown, RegExp][] = [
    ['{', /not JSON/],
    ['[]', /not a list of fields/],
    [{ objects: ['a'] }, /"format" must be/],
    [{ ...LIST, version: 2, objects: ['a'] }, /"version" 1/],
    [LIST, /names no object/],
    [{ ...LIST, objects: ['../x'] }, /"objects": entry 1 is not the id/],
    [{ ...LIST, objects: ['a', 'A b'] }, /entry 2/],
    [{ ...LIST, objects: 'some' }, /"objects" is not a list/],
    [{ ...LIST, countries: ['CH'] }, /country of two small letters/],
    [{ ...LIST, objects: 'all', kinds: ['bench'] }, /leave them out/],
    [{ ...LIST, objects: ['a'], more: 1 }, /may only have the fields/],
    [{ ...LIST, objects: ['a'], from: 'https://example.test/' }, /has an address in it/],
    [{ ...LIST, objects: ['https://example.test/a'] }, /has an address in it/],
    [`{"format":"ymyr-object-list","version":1,"objects":["a"],"from":"https:\\/\\/example.test"}`, /has an address in it/],
    [{ ...LIST, objects: ['a'], from: '//example.test' }, /may only have the fields/],
    [' '.repeat(LIST_LIMITS.bytes + 1), /larger than 1 MB/],
    [{ ...LIST, objects: Array.from({ length: LIST_LIMITS.entries + 1 }, () => 'a') }, /at most 10000/],
  ];
  for (const [list, reason] of cases) assert.throws(() => parseList(bytesOf(list)), code('list', reason));
});

// ---- made-up and former buildings ----

const building = { kind: 'landmark', real: false, collision: 'replaced' };
const replacing = { ...PLACE, replaces: [{ id: 'B1', at: PLACE.at, size: [12, 8] }] };
const outline = { use: 'measure', title: 'Outlines of the map', licence: 'LicenseRef-swisstopo' };

test('a made-up and a former building keep their mark through a release, an update and the credits', async () => {
  const note = 'Here \u202euntil 1962. <b onclick="alert(1)">Colours</b> are a guess.';
  const { dir, update } = await setup({
    ...OBJECTS,
    'd-made-up': { fields: { ...building, name: 'Tower', sources: [outline, { use: 'measure', title: 'A dream' }], reality: { outside: 'made-up', inside: 'made-up' } }, place: replacing },
    'e-former': { fields: { ...building, name: 'Hall', collision: 'none', sources: [{ use: 'measure', title: 'A postcard' }], reality: { outside: 'former', inside: 'made-up', note, more: '\u202e' } }, place: PLACE },
    'f-inside': { fields: { kind: 'landmark', real: true, collision: 'none', reality: { outside: 'real', inside: 'made-up' } }, place: PLACE },
    // each says something that is not possible: left out, never shown as real
    'g-unmarked': { fields: building, place: replacing },
    'h-real': { fields: { ...building, real: true, reality: { outside: 'made-up' } }, place: replacing },
    'i-nowhere': { fields: { ...building, collision: 'none', reality: { outside: 'made-up' } } },
  });
  const now = await update();
  assert.deepEqual(ids(now), ['a-fountain', 'b-tower', 'c-bench', 'd-made-up', 'e-former', 'f-inside']);
  assert.deepEqual(now.notes.map(({ id, kind }) => [id, kind]), [['g-unmarked', 'standard'], ['h-real', 'standard'], ['i-nowhere', 'standard']]);
  const clean = note.replace('\u202e', '');
  assert.deepEqual(now.objects.map(({ object }) => object.reality), [undefined, undefined, undefined, { outside: 'made-up', inside: 'made-up' }, { outside: 'former', inside: 'made-up', note: clean }, { outside: 'real', inside: 'made-up' }]);
  assert.deepEqual(now.objects.map(({ object }) => 'reality' in object), [false, false, false, true, true, true]);
  // what is kept passes the check again: a host checks it once more
  for (const { object } of now.objects.slice(3)) {
    const out = new Findings();
    assert.ok(checkObjectJson(object, false, out), JSON.stringify(out.problems));
  }
  assert.ok(now.credits.includes('Tower (d-made-up)\n  Made-up building\n  Author'), now.credits);
  assert.ok(now.credits.includes('  Outline and height from: Outlines of the map\n  Measured with: A dream\n'));
  assert.ok(now.credits.includes(`Hall (e-former)\n  Former building\n  The inside is made up\n  Note: ${clean}\n`));
  assert.ok(now.credits.includes('  The inside is made up\n  Author'));
  assert.equal(now.credits.match(/Made-up|Former|made up|Note/g)!.length, 5);
  assert.deepEqual((await readObjects(dir))!.objects.map(({ object }) => object.reality), now.objects.map(({ object }) => object.reality));
  assert.deepEqual((await update()).changes, { new: [], changed: [], removed: [] });
});

test('an older program refuses a folder with a building that is made up or gone, and reads every other one', async () => {
  const { site, dir, update } = await setup({ ...OBJECTS, 'f-inside': { fields: { kind: 'landmark', real: true, collision: 'none', reality: { outside: 'real', inside: 'made-up' } }, place: PLACE } });
  // (what the reader from before the mark asks of the file)
  const old = (): boolean => saved(dir).format === 'yourmap-workshop-objects' && saved(dir).version === 1;
  await update();
  assert.ok(old());
  const marked = { fields: { ...building, reality: { outside: 'made-up' } }, place: replacing };
  site.release({ ...OBJECTS, 'd-made-up': marked });
  await update();
  assert.ok(!old());
  assert.deepEqual(ids(await readObjects(dir)), ['a-fountain', 'b-tower', 'c-bench', 'd-made-up']);
  assert.deepEqual((await update()).changes, { new: [], changed: [], removed: [] });
  // gone again, withdrawn, and removed
  site.release(OBJECTS);
  await update();
  assert.ok(old());
  site.release({ 'd-made-up': marked });
  await update();
  assert.ok(!old());
  site.withdraw(sha256(model('d-made-up')));
  await update();
  assert.deepEqual([old(), ids(await readObjects(dir))], [true, []]);
  await removeObjects(dir);
  assert.deepEqual(files(dir), []);
});

// ---- downloading ----

test('OpenStreetMap as a source stays in the data and in the credits; a place abroad is taken', async () => {
  const { site, update } = await setup();
  const osm = { use: 'measure', title: 'OpenStreetMap, way 1', author: 'OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', licence: 'ODbL-1.0' };
  const photos = { use: 'measure', title: 'My photos', author: 'Me', licence: 'none' };
  const abroad = { map: 'wgs84', at: [7.3586, 48.0779], heading: 90 };
  site.release({ ...OBJECTS, 'd-tower': { fields: { kind: 'landmark', real: true, collision: 'none', licence: 'CC-BY-4.0', sources: [osm, photos] }, place: abroad } });
  const now = await update();
  assert.deepEqual([ids(now), now.notes], [['a-fountain', 'b-tower', 'c-bench', 'd-tower'], []]);
  assert.deepEqual(now.objects.filter(({ object }) => object.sources.some((s) => s.licence === 'ODbL-1.0')).map(({ object }) => [object.id, object.sources, object.place]), [['d-tower', [osm, { use: 'measure', title: 'My photos' }], abroad]]);
  assert.match(now.credits, /Measured with: OpenStreetMap, way 1, OpenStreetMap contributors, ODbL 1\.0 \(.*\), https:\/\/www\.openstreetmap\.org\/copyright\n {2}Measured with: My photos\n/);
});

test('the garage of an object goes through a release unchanged, with its key; a broken one is left out', async () => {
  const { site, dir, update } = await setup();
  const { place, garage } = CASTELLO;
  const fields = { kind: 'landmark', real: true, collision: 'none' };
  site.release({ ...OBJECTS, 'd-hall': { fields: { ...fields, garage }, place }, 'e-hall': { fields: { ...fields, garage: { ...garage, ways: [] } }, place } });
  const now = await update();
  assert.deepEqual(now.notes.map(({ id, kind }) => [id, kind]), [['e-hall', 'standard']]);
  for (const { objects } of [now, (await readObjects(dir))!]) {
    const { object } = objects.find((o) => o.object.id === 'd-hall')!;
    assert.deepEqual([object.garage, object.place], [garage, place]);
    assert.equal(garageKey(object), garageKey({ garage, place }));
  }
  // only its garage is new: the object has changed
  site.release({ ...OBJECTS, 'd-hall': { fields: { ...fields, garage: { ...garage, parapet: 1 } }, place } });
  assert.deepEqual((await update()).changes, { new: [], changed: ['d-hall'], removed: [] });
});

test('all objects are downloaded, and are there without a connection', async () => {
  const { site, first, dir, update } = await setup();
  const seen: Progress[] = [];
  const now = await update({ onProgress: (p) => seen.push(p) });
  assert.equal(now.release, first);
  assert.deepEqual(ids(now), ['a-fountain', 'b-tower', 'c-bench']);
  assert.deepEqual([now.changes.new.length, now.notes, now.downloaded.files, site.models], [3, [], 4, 3]);
  assert.ok(seen.every((p, i) => !i || p.bytes >= seen[i - 1]!.bytes));
  assert.deepEqual(seen.at(-1), { files: 4, allFiles: 4, bytes: now.downloaded.bytes, allBytes: now.downloaded.bytes });

  site.asked.length = 0;
  const { changes: _c, downloaded: _d, ...same } = now;
  assert.deepEqual(await readObjects(dir), same);
  assert.equal(site.asked.length, 0);
  const [fountain, tower, bench] = now.objects;
  assert.deepEqual(new Uint8Array(readFileSync(fountain!.model.path)), model('a-fountain'));
  assert.deepEqual([tower!.object.place, tower!.country], [PLACE, 'ch']);
  assert.deepEqual([fountain!.object.place, fountain!.country], [undefined, undefined]);
  // the words of strangers: no signs that turn the text, no field that the standard did not look at
  assert.deepEqual([bench!.object.name, bench!.object.author, bench!.object.sources[1]], ['Bench one', 'Person One', { use: 'measure', title: 'My photos' }]);
  assert.deepEqual(new Uint8Array(readFileSync(bench!.licenceText!.path)), LICENCE);
  assert.match(now.credits, /Bench one \(c-bench\)\n {2}Author: Person One\n {2}Licence: MIT .*\n {2}Text of the licence: [0-9a-f]{64}\.txt\n {2}Made from: Old bench, Person Two, MIT .*, https:\/\/example\.test\/bench\n {2}Measured with: My photos\n/);
  assert.match(now.credits, /Where the objects stand: .*ODbL/);
  assert.equal(await readObjects(path.join(dir, 'nothing-here')), undefined);
});

test('a second update without a change asks for no model and writes nothing', async () => {
  const { site, dir, update } = await setup();
  await update();
  const written = files(dir).map((f) => statSync(path.join(dir, f)).mtimeMs);
  site.asked.length = 0;
  const again = await update();
  // the list of the withdrawn models, the list of releases, the index and the places
  assert.deepEqual([site.asked.length, site.asked[0]], [4, 'withdrawn.json']);
  assert.equal(site.models, 0);
  assert.deepEqual([again.downloaded, again.changes], [{ files: 0, bytes: 0 }, { new: [], changed: [], removed: [] }]);
  assert.deepEqual(files(dir).map((f) => statSync(path.join(dir, f)).mtimeMs), written);
});

test('a new release: only the changed model comes, and what is gone goes away', async () => {
  const { site, first, dir, update } = await setup();
  await update();
  const { 'a-fountain': _a, ...rest } = OBJECTS;
  site.release({ ...rest, 'b-tower': { ...OBJECTS['b-tower'], place: { ...PLACE, heading: 91 } }, 'c-bench': { ...OBJECTS['c-bench'], glb: model('better') }, 'd-new': {} });
  site.asked.length = 0;
  const now = await update();
  assert.deepEqual(now.changes, { new: ['d-new'], changed: ['b-tower', 'c-bench'], removed: ['a-fountain'] });
  assert.equal(site.models, 2);
  assert.deepEqual(files(dir), ['objects.json', `${sha256(LICENCE)}.txt`, ...['b-tower', 'better', 'd-new'].map((m) => `${sha256(model(m))}.glb`)].sort());

  // back to the older release, by the start of its id, and by its whole id without the list of the releases
  assert.deepEqual(ids(await update({ release: first.slice(0, 8) })), ['a-fountain', 'b-tower', 'c-bench']);
  site.files.delete('releases.json');
  site.asked.length = 0;
  assert.equal((await update({ release: first })).release, first);
  assert.ok(!site.asked.includes('releases.json'));
  await assert.rejects(update(), code('release', /there is no release at/));
  await assert.rejects(update({ release: '../x' }), code('release', /name a release with its id/));
});

test('a list takes its objects only; one that it does not name any more goes away', async () => {
  const { site, dir, update } = await setup();
  const mixed = await update({ choice: checkChoice({ countries: ['ch'], objects: ['a-fountain', 'gone'] }) });
  assert.deepEqual(ids(mixed), ['a-fountain', 'b-tower']);
  assert.deepEqual(mixed.notes, [{ kind: 'unknown', id: 'gone', text: 'the release does not have it' }]);
  assert.doesNotMatch(mixed.credits, /c-bench/);
  const less = await update({ choice: checkChoice({ kinds: ['landmark'] }) });
  assert.deepEqual([ids(less), less.changes.removed], [['b-tower'], ['a-fountain']]);
  assert.equal(site.models, 2);
  const none = await update({ choice: checkChoice({ countries: ['it'] }) });
  assert.deepEqual([ids(none), none.notes.map((n) => n.kind), none.credits, files(dir)], [[], ['nothing'], '', ['objects.json']]);
});

test('two objects with the same model: it comes once and stays while one needs it', async () => {
  const { site, dir, update } = await setup({ 'a-one': { glb: GLB }, 'a-two': { glb: GLB } });
  await update();
  assert.equal(site.models, 1);
  assert.deepEqual(ids(await update({ choice: checkChoice({ objects: ['a-two'] }) })), ['a-two']);
  assert.ok(existsSync(path.join(dir, `${sha256(GLB)}.glb`)));
});

// ---- bad objects ----

test('a bad object is left out with a note, and the others go on', async () => {
  const flipped = model('a-hash');
  flipped[flipped.length - 1]! ^= 1;
  const bad: [string, Made, (site: Site) => void, string, RegExp][] = [
    ['a-hash', {}, (s) => s.files.set(modelKey('a-hash'), flipped), 'file', /wrong hash/],
    ['a-short', {}, (s) => s.files.set(modelKey('a-short'), model('a-short').subarray(0, -4)), 'file', /wrong size/],
    ['a-long', {}, (s) => s.files.set(modelKey('a-long'), (_req, res) => endless(res)), 'file', /larger than/],
    ['a-missing', {}, (s) => s.files.delete(modelKey('a-missing')), 'file', /missing/],
    ['a-moved', {}, (s) => s.files.set(modelKey('a-moved'), (_req, res) => res.writeHead(302, { location: `/objects/${modelKey('good')}` }).end()), 'file', /leads to another address/],
    ['a-refused', {}, (s) => s.files.set(modelKey('a-refused'), (_req, res) => res.writeHead(403).end()), 'file', /answered 403/],
    ['a-broken', { glb: enc.encode('glTF and then nothing') }, () => {}, 'standard', /model\.glb/],
    ['a-text', { fields: { licence: 'none' } }, () => {}, 'standard', /licence/],
    ['a-name', { fields: { name: 'two\nlines' } }, () => {}, 'standard', /name/],
    ['a-size', { fields: { size: { width: 40, length: 1, height: 1 } } }, () => {}, 'standard', /./],
    ['a-large', { fields: { kind: 'bench' }, glb: new Uint8Array(600 * 1024) }, () => {}, 'standard', /model\.glb has 600 kB, more than 500 kB/],
    ['a-fields', { fields: { name: 'x'.repeat(70_000) } }, () => {}, 'standard', /fields have more than/],
  ];
  const { site, dir, update } = await setup({ good: {}, ...Object.fromEntries(bad.map(([id, made]) => [id, made])) });
  for (const [, , change] of bad) change(site);
  const now = await update();
  assert.deepEqual(ids(now), ['good']);
  assert.deepEqual(now.notes.map((n) => n.id), bad.map(([id]) => id));
  bad.forEach(([id, , , kind, text], i) => {
    assert.equal(now.notes[i]!.kind, kind, id);
    assert.match(now.notes[i]!.text, text, id);
  });
  // what is wrong in its fields was not even asked for, and a wrong file never lies in the folder
  assert.ok(!site.asked.includes(fileKey(sha256(new Uint8Array(600 * 1024)), 'model.glb')));
  const there = files(dir).filter((f) => f.endsWith('.glb'));
  for (const name of there) assert.equal(`${sha256(readFileSync(path.join(dir, name)))}.glb`, name);
  assert.ok(!there.includes(`${sha256(model('a-hash'))}.glb`));
  // a file that is right in an object that is not: it does not come again each time
  site.asked.length = 0;
  await update();
  assert.ok(!site.asked.includes(fileKey(sha256(enc.encode('glTF and then nothing')), 'model.glb')));
});
/** Sends more than it said, and never ends. */
function endless(res: ServerResponse): void {
  res.writeHead(200);
  const timer = setInterval(() => res.write(new Uint8Array(64 * 1024)), 1);
  res.on('close', () => clearInterval(timer));
}

test('when a new version is bad, the one from before stays', async () => {
  const { site, update } = await setup({ 'a-one': {}, 'a-two': {} });
  await update();
  const better = model('better');
  site.release({ 'a-one': { glb: better, fields: { name: 'Better' } }, 'a-two': { glb: enc.encode('broken') } });
  site.files.set(fileKey(sha256(better), 'model.glb'), GLB.subarray(0, better.length));
  const now = await update();
  assert.deepEqual([ids(now), now.objects.map((o) => o.object.name)], [['a-one', 'a-two'], ['Wooden fountain', 'Wooden fountain']]);
  assert.deepEqual(now.notes.map(({ id, kind, kept }) => [id, kind, kept]), [['a-one', 'file', true], ['a-two', 'standard', true]]);
  assert.deepEqual(new Uint8Array(readFileSync(now.objects[0]!.model.path)), model('a-one'));
  // the good file came: now it changes
  site.files.set(fileKey(sha256(better), 'model.glb'), better);
  assert.deepEqual((await update()).changes.changed, ['a-one']);
});

test('a wrong index or list of releases stops the update, and the objects stay', async () => {
  const { site, dir, update } = await setup();
  const before = await update();
  const unchanged = async (reason: RegExp): Promise<void> => {
    await assert.rejects(update(), code('release', reason));
    assert.deepEqual(ids(await readObjects(dir)), ids(before));
  };
  const cases: [(index: Json) => void, RegExp][] = [
    [(i) => (i.objects[0].id = '../x'), /object 1: "id" is not an id/],
    [(i) => (i.objects[0].id = 'x/../../y'), /"id" is not an id/],
    [(i) => (i.objects[0].files['../x.glb'] = i.objects[0].files['model.glb']), /only model\.glb and LICENSE\.txt/],
    [(i) => (i.objects[0].files['model.glb'].sha256 = '../../x'), /not a SHA-256/],
    [(i) => (i.objects[0].files['model.glb'].size = 1e12), /not a number of bytes/],
    [(i) => i.objects.push(i.objects[0]), /in it twice/],
    [(i) => (i.objects[0].place = PLACE), /do not belong into the index/],
    [(i) => (i.version = 2), /newer program/],
    [(i) => (i.objects = {}), /not a list/],
    [(i) => (i.objects = Array.from({ length: 10_001 }, () => ({}))), /at most 10000/],
    [(i) => (i.places.sha256 = 'a'.repeat(64)), /places is missing/],
    [(i) => (i.places.size = 3), /larger than/],
    [(i) => i.objects.splice(1, 1), /has no object "b-tower"/],
  ];
  for (const [change, reason] of cases) {
    site.release(OBJECTS, change);
    await unchanged(reason);
  }
  const last = `releases/${site.release(OBJECTS)}.json`;
  site.files.set(last, enc.encode('{}'));
  await unchanged(/another hash than its name/);
  site.files.delete(last);
  await unchanged(/no index of the release/);
  site.files.set('releases.json', enc.encode('<html>'));
  await unchanged(/releases\.json is not valid: it is not JSON/);
  site.files.set('releases.json', bytesOf({ format: 'ymyr-object-releases', version: 1, releases: [{ id: '../x', changes: {} }] }));
  await unchanged(/release 1: "id" is not a SHA-256/);
  site.files.set('releases.json', (_req, res) => res.writeHead(301, { location: 'https://example.test/' }).end());
  await unchanged(/leads to another address/);
});

test('a choice over the limits is refused before anything is downloaded', async () => {
  const { site, update } = await setup();
  await assert.rejects(update({ limits: { objects: 2 } }), code('limit', /3 object\(s\).*At most 2/));
  await assert.rejects(update({ limits: { bytes: 5000 } }), code('limit', /choose fewer/));
  assert.equal(site.models, 0);
});

// ---- withdrawn by the workshop ----

const hash = (name: string): string => sha256(model(name));
const glb = (name: string): string => `${hash(name)}.glb`;
const saved = (dir: string): Json => JSON.parse(readFileSync(path.join(dir, 'objects.json'), 'utf8')) as Json;
const notesOf = (now: { notes: { kind: string; id?: string }[] } | undefined) => now?.notes.map(({ kind, id }) => [kind, id]);

test('the list of the withdrawn models: strict, but a reason that is not known is fine', async () => {
  const entry = { sha256: 'a'.repeat(64), objects: ['a-bench'], date: '2026-01-31', reason: 'a reason of tomorrow' };
  const listOf = (...entries: unknown[]) => bytesOf({ format: 'ymyr-object-withdrawn', version: 1, files: entries });
  assert.deepEqual(parseWithdrawn(listOf(entry, { ...entry, sha256: 'b'.repeat(64), reason: 'ä'.repeat(200), more: 1 })), [entry, { ...entry, sha256: 'b'.repeat(64), reason: 'ä'.repeat(200) }]);
  const cases: [unknown, RegExp][] = [
    ['{', /withdrawn\.json is not valid: it is not JSON/],
    [{ format: 'ymyr-object-withdrawn', version: 2, files: [] }, /newer program/],
    [{ format: 'ymyr-object-releases', version: 1, files: [] }, /it is not "ymyr-object-withdrawn"/],
    [{ format: 'ymyr-object-withdrawn', version: 1 }, /"files" is not a list/],
    [listOf(...Array.from({ length: RELEASE_LIMITS.withdrawn + 1 }, () => entry)), /at most 10000/],
    [listOf('x'), /file 1 is not a list of fields/],
    [listOf({ ...entry, sha256: '../x' }), /not a SHA-256/],
    [listOf(entry, entry), /in it twice/],
    [listOf({ ...entry, objects: [] }), /"objects" is empty/],
    [listOf({ ...entry, objects: ['../x'] }), /"id" is not an id/],
    [listOf({ ...entry, date: '2026-02-31' }), /"date"/],
    [listOf({ ...entry, reason: 'x'.repeat(201) }), /"reason"/],
    [listOf({ ...entry, reason: 'two\nlines' }), /"reason"/],
    [listOf({ ...entry, reason: undefined }), /"reason"/],
  ];
  for (const [bad, reason] of cases) assert.throws(() => parseWithdrawn(bad instanceof Uint8Array ? bad : bytesOf(bad)), code('release', reason));

  const { site, source } = await setup();
  assert.deepEqual(await listWithdrawn(source), [], 'no such file');
  site.withdraw(hash('a-fountain'));
  assert.deepEqual((await listWithdrawn(source)).map((f) => f.sha256), [hash('a-fountain')]);
});

test('a list of the withdrawn models that cannot be read: nothing changes and nothing is downloaded', async () => {
  const { site, first, dir, update } = await setup();
  await update();
  const before = [files(dir), saved(dir)];
  site.release({ 'd-new': {} });
  const answers = (status: number) => (_req: unknown, res: ServerResponse) => res.writeHead(status, { location: 'https://example.test/' }).end();
  const cases: [Parameters<typeof site.files.set>[1], string, RegExp][] = [
    [answers(403), 'release', /withdrawn\.json: the server answered 403/],
    [answers(301), 'release', /leads to another address/],
    [answers(500), 'connection', /did not come/],
    [(_req, res) => res.destroy(), 'connection', /did not come/],
    [enc.encode('<html>'), 'release', /not JSON/],
    [new Uint8Array(RELEASE_LIMITS.bytes + 1), 'release', /larger than/],
  ];
  for (const [answer, kind, message] of cases) {
    site.files.set('withdrawn.json', answer);
    for (const release of [undefined, first]) {
      site.asked.length = 0;
      await assert.rejects(update({ release }), code(kind, message));
      assert.ok(site.asked.every((key) => key === 'withdrawn.json'));
      assert.deepEqual([files(dir), saved(dir)], before);
    }
  }
  site.files.delete('withdrawn.json');
  assert.deepEqual(ids(await update()), ['d-new']);
});

test('a withdrawn object goes, with the newest release and with a fixed one, and stays away without a connection', async () => {
  for (const fixed of [false, true]) {
    const { site, first, dir, update } = await setup();
    const release = fixed ? first : undefined;
    await update({ release });
    site.withdraw(hash('b-tower'));
    site.files.delete(modelKey('b-tower'));
    const now = await update({ release });
    assert.deepEqual([ids(now), notesOf(now), now.changes.removed], [['a-fountain', 'c-bench'], [['withdrawn', 'b-tower']], ['b-tower']]);
    assert.ok(!files(dir).includes(glb('b-tower')));
    assert.doesNotMatch(now.credits, /b-tower/);
    // only the hash is kept, and a second update writes nothing
    assert.deepEqual(saved(dir).withdrawn, [hash('b-tower')]);
    assert.doesNotMatch(JSON.stringify(saved(dir)), /an-object|removed on request/);
    const { mtimeMs } = statSync(path.join(dir, 'objects.json'));
    assert.deepEqual(notesOf(await update({ release })), [['withdrawn', 'b-tower']]);
    assert.equal(statSync(path.join(dir, 'objects.json')).mtimeMs, mtimeMs);
    site.close();
    await assert.rejects(update({ release }), code('connection', /./));
    assert.deepEqual([ids(await readObjects(dir)), notesOf(await readObjects(dir))], [['a-fountain', 'c-bench'], [['withdrawn', 'b-tower']]]);
  }
});

test('a withdrawn model is not asked for and does not count for the limits', async () => {
  const { site, dir, update } = await setup();
  site.withdraw(hash('b-tower'));
  const now = await update({ limits: { objects: 2 } });
  assert.deepEqual([ids(now), notesOf(now)], [['a-fountain', 'c-bench'], [['withdrawn', 'b-tower']]]);
  assert.ok(!site.asked.includes(modelKey('b-tower')));
  assert.ok(!files(dir).includes(glb('b-tower')));
});

test('a withdrawn model never stays as the version from before, and a new one is taken', async () => {
  const { site, dir, update } = await setup({ 'a-one': {}, 'a-two': {} });
  await update();
  const better = model('better');
  site.release({ 'a-one': { glb: better }, 'a-two': {} });
  site.withdraw(hash('a-one'));
  site.files.delete(fileKey(sha256(better), 'model.glb'));
  const now = await update();
  // one note for the object
  assert.deepEqual([ids(now), notesOf(now), files(dir).includes(glb('a-one'))], [['a-two'], [['withdrawn', 'a-one']], false]);
  assert.deepEqual(notesOf(await update()), [['file', 'a-one']]);
  site.files.set(fileKey(sha256(better), 'model.glb'), better);
  const taken = await update();
  assert.deepEqual([ids(taken), taken.notes, taken.objects[0]!.model.sha256], [['a-one', 'a-two'], [], sha256(better)]);
});

test('a new version comes in the same update as the withdrawal: no note', async () => {
  const { site, dir, update } = await setup({ 'a-one': {} });
  await update();
  site.release({ 'a-one': { glb: model('better') } });
  site.withdraw(hash('a-one'));
  const now = await update();
  assert.deepEqual([ids(now), now.notes, now.changes.changed, files(dir)], [['a-one'], [], ['a-one'], ['objects.json', glb('better')].sort()]);
});

test('a withdrawal counts also when the rest of the update fails or is stopped', async () => {
  const { site, dir, update } = await setup();
  await update();
  site.release({ ...OBJECTS, 'd-new': {} });
  site.withdraw(hash('a-fountain'));
  const releases = site.files.get('releases.json')!;
  site.files.set('releases.json', enc.encode('<html>'));
  await assert.rejects(update(), code('release', /not JSON/));
  const isGone = async (kind: string, id: string, left: string[]): Promise<void> => {
    const there = await readObjects(dir);
    assert.deepEqual([ids(there), notesOf(there)?.at(-1)], [left, [kind, id]]);
    assert.ok(!files(dir).includes(glb(id)));
  };
  await isGone('withdrawn', 'a-fountain', ['b-tower', 'c-bench']);

  // stopped while a new model comes, and the list has lost an entry since
  site.files.set('releases.json', releases);
  site.withdraw(hash('b-tower'));
  const stop = new AbortController();
  site.files.set(modelKey('d-new'), (_req, res) => {
    res.writeHead(200).write('glTF');
    stop.abort();
  });
  await assert.rejects(update({ signal: stop.signal }), code('stopped', /./));
  await isGone('withdrawn', 'b-tower', ['c-bench']);
  site.files.set(modelKey('d-new'), model('d-new'));
  site.files.delete('withdrawn.json');
  const now = await update();
  assert.deepEqual([ids(now), notesOf(now)], [['c-bench', 'd-new'], [['withdrawn', 'a-fountain'], ['withdrawn', 'b-tower']]]);
  assert.deepEqual(saved(dir).withdrawn, [hash('a-fountain'), hash('b-tower')].sort());
});

test('killed after the state was written and before the file was deleted: the next update deletes it', async () => {
  const { site, dir, update } = await setup();
  await update();
  // (as the first write leaves it; the object is still in it, so that the reader has to look at the list itself)
  writeFileSync(path.join(dir, 'objects.json'), JSON.stringify({ ...saved(dir), withdrawn: [hash('b-tower')] }));
  writeFileSync(path.join(dir, `${glb('b-tower')}.123.tmp`), model('b-tower'));
  assert.deepEqual(ids(await readObjects(dir)), ['a-fountain', 'c-bench']);
  site.files.set('releases.json', enc.encode('<html>'));
  await assert.rejects(update(), code('release', /not JSON/));
  assert.deepEqual(files(dir).filter((f) => f.startsWith(hash('b-tower'))), []);
});

test('a file of somebody else, a link or a folder with the name of a withdrawn model stays', async () => {
  const { site, dir, update } = await setup();
  const outside = path.join(testFolder('ymyr-outside-'), 'precious.glb');
  writeFileSync(outside, 'precious');
  mkdirSync(dir);
  // right, but not written by this code
  writeFileSync(path.join(dir, glb('a-fountain')), model('a-fountain'));
  await update();
  // the withdrawn file is still there, and the new version is bad: also then it does not stay as the one from before
  site.release({ ...OBJECTS, 'a-fountain': { glb: enc.encode('broken') } });
  site.withdraw(hash('a-fountain'));
  assert.deepEqual(ids(await update()), ['b-tower', 'c-bench']);
  site.release(OBJECTS);
  for (const name of ['b-tower', 'c-bench']) rmSync(path.join(dir, glb(name)));
  symlinkSync(outside, path.join(dir, glb('b-tower')));
  mkdirSync(path.join(dir, glb('c-bench')));
  site.withdraw(...['a-fountain', 'b-tower', 'c-bench', 'never-here'].map(hash));
  const now = await update();
  assert.deepEqual([ids(now), notesOf(now)], [[], ['a-fountain', 'b-tower', 'c-bench'].map((id) => ['withdrawn', id])]);
  assert.deepEqual(files(dir), ['objects.json', ...['a-fountain', 'b-tower', 'c-bench'].map(glb)].sort());
  assert.ok(lstatSync(path.join(dir, glb('b-tower'))).isSymbolicLink());
  assert.deepEqual([readFileSync(outside, 'utf8'), new Uint8Array(readFileSync(path.join(dir, glb('a-fountain'))))], ['precious', model('a-fountain')]);
});

test('everything of the list is withdrawn: no error and no wrong word', async () => {
  const { site, dir, update } = await setup();
  const choice = checkChoice({ objects: ['a-fountain'] });
  site.withdraw(hash('a-fountain'));
  const never = await update({ choice });
  assert.deepEqual([ids(never), notesOf(never), never.credits], [[], [['withdrawn', 'a-fountain']], '']);
  // it was there, and the newest release does not name it any more: one note, and "nothing" is true
  site.withdraw(hash('b-tower'));
  await removeObjects(dir);
  await update({ choice });
  site.release({ 'c-bench': OBJECTS['c-bench']! });
  site.withdraw(hash('a-fountain'));
  assert.deepEqual(notesOf(await update({ choice })), [['nothing', undefined], ['withdrawn', 'a-fountain']]);
});

test('an objects.json from before has no list; a wrong one is refused; removing forgets it', async () => {
  const { site, dir, update } = await setup();
  await update();
  const old = saved(dir);
  assert.ok(!('withdrawn' in old));
  for (const withdrawn of ['x', ['../x'], [1], {}, null]) {
    writeFileSync(path.join(dir, 'objects.json'), JSON.stringify({ ...old, withdrawn }));
    await assert.rejects(readObjects(dir), code('folder', /Use another folder/));
    await assert.rejects(update(), code('folder', /Use another folder/));
  }
  writeFileSync(path.join(dir, 'objects.json'), JSON.stringify(old));
  site.withdraw(hash('a-fountain'));
  assert.equal((await update()).objects.length, 2);
  await removeObjects(dir);
  assert.deepEqual(files(dir), []);
});

// ---- the connection ----

test('only https, or this computer; no key in the address', () => {
  for (const address of ['http://example.test/', 'ftp://example.test/', 'file:///x', 'x', 'https://name:word@example.test/', 'https://example.test/?key=1', 'https://example.test/#x']) assert.throws(() => webSource(address), code('address', /address/));
  assert.equal(webSource('http://localhost:8000/a').name, 'http://localhost:8000/a/');
});

test('a server that breaks off or stops sending: the update stops, and the next one goes on from there', async () => {
  const { site, dir, update } = await setup();
  const good = site.files.get(modelKey('c-bench'))!;
  const part = GLB.subarray(0, 100);
  for (const broken of [
    (res: ServerResponse) => res.writeHead(200, { 'content-length': 5000 }).write(part, () => res.destroy()),
    (res: ServerResponse) => res.writeHead(200).write(part),
    (res: ServerResponse) => res.writeHead(503).end(),
  ]) {
    site.files.set(modelKey('c-bench'), (_req, res) => broken(res));
    await assert.rejects(update({ onProgress: ({ bytes, allBytes }) => assert.ok(bytes >= 0 && bytes <= allBytes) }), code('connection', /did not come/));
    assert.equal(await readObjects(dir), undefined);
    assert.ok(files(dir).every((f) => !f.endsWith('.tmp') && f !== 'update.lock'));
  }
  const came = files(dir).filter((f) => f.endsWith('.glb')).length;
  site.files.set(modelKey('c-bench'), good);
  site.asked.length = 0;
  assert.equal((await update()).objects.length, 3);
  assert.equal(site.models, 3 - came);

  // one failure is tried again
  const another = model('another');
  site.release({ another: {} });
  let tries = 0;
  site.files.set(modelKey('another'), (_req, res) => (tries++ ? res.end(another) : res.destroy()));
  assert.deepEqual(ids(await update()), ['another']);
});

test('nothing goes away when the update fails', async () => {
  const { site, dir, update } = await setup();
  await update();
  const before = files(dir);
  site.release({ 'd-new': {} });
  site.files.set(modelKey('d-new'), (_req, res) => res.destroy());
  await assert.rejects(update(), code('connection', /./));
  assert.deepEqual([ids(await readObjects(dir)), files(dir)], [['a-fountain', 'b-tower', 'c-bench'], before]);
});

test('the caller can stop it, and the next update goes on from there', async () => {
  const { site, dir, update } = await setup(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`a-${i}`, {}])));
  const stop = new AbortController();
  await assert.rejects(update({ signal: stop.signal, onProgress: (p) => p.files >= 3 && stop.abort() }), code('stopped', /stopped/));
  assert.equal(await readObjects(dir), undefined);
  const came = files(dir).filter((f) => f.endsWith('.glb')).length;
  assert.ok(came >= 3 && came < 12);
  site.asked.length = 0;
  assert.equal((await update()).objects.length, 12);
  assert.equal(site.models, 12 - came);
  await assert.rejects(update({ signal: AbortSignal.abort() }), code('stopped', /stopped/));
});

// ---- the folder ----

test('a damaged or missing file is fetched again', async () => {
  const { site, dir, update } = await setup();
  const [one, two] = (await update()).objects;
  writeFileSync(one!.model.path, 'x');
  writeFileSync(two!.model.path, new Uint8Array(two!.model.size));
  const seen = await readObjects(dir);
  // (without reading the files, only the size is seen; the engine compares the hash)
  assert.deepEqual([ids(seen), seen!.notes.map(({ kind, id }) => [kind, id])], [['b-tower', 'c-bench'], [['gone', 'a-fountain']]]);
  site.asked.length = 0;
  assert.equal((await update()).downloaded.files, 2);
  assert.equal(site.models, 2);
  assert.deepEqual(new Uint8Array(readFileSync(one!.model.path)), model('a-fountain'));
});

test('files of others stay as they are, and links are not followed', async () => {
  const { site, dir, update } = await setup();
  const outside = path.join(testFolder('ymyr-outside-'), 'precious.glb');
  writeFileSync(outside, 'precious');
  mkdirSync(dir);
  const mine = path.join(dir, 'my-notes.txt');
  const likeOurs = path.join(dir, `${'b'.repeat(64)}.glb`);
  writeFileSync(mine, 'mine');
  writeFileSync(likeOurs, 'mine');
  writeFileSync(path.join(dir, `${sha256(model('a-fountain'))}.glb`), 'mine');
  symlinkSync(outside, path.join(dir, `${sha256(model('b-tower'))}.glb`));
  // right, but not written by this code
  writeFileSync(path.join(dir, `${sha256(model('c-bench'))}.glb`), model('c-bench'));
  const theirs = files(dir);
  const now = await update();
  assert.deepEqual([ids(now), now.notes.map(({ kind, id }) => [kind, id])], [['c-bench'], [['blocked', 'a-fountain'], ['blocked', 'b-tower']]]);
  site.release({ 'd-new': {} });
  const { path: added } = (await update()).objects[0]!.model;
  assert.ok(theirs.every((f) => files(dir).includes(f)));

  // an own file that became a link: neither the link nor what it leads to is touched
  rmSync(added);
  symlinkSync(outside, added);
  assert.deepEqual((await update()).notes.map((n) => n.kind), ['blocked']);
  await removeObjects(dir);
  assert.deepEqual(files(dir), [...theirs, path.basename(added)].sort());
  assert.equal(readFileSync(outside, 'utf8'), 'precious');
  await removeObjects(dir);
  await removeObjects(path.join(dir, 'nothing-here'));
});

test('a folder with another objects.json is refused', async () => {
  const { site, dir, update } = await setup();
  mkdirSync(dir);
  for (const text of ['mine', '{}', JSON.stringify({ format: 'yourmap-workshop-objects', version: 1, objects: [], notes: [], written: ['../x'] })]) {
    writeFileSync(path.join(dir, 'objects.json'), text);
    await assert.rejects(update(), code('folder', /Use another folder/));
    await assert.rejects(readObjects(dir), code('folder', /Use another folder/));
    await assert.rejects(removeObjects(dir), code('folder', /Use another folder/));
    assert.deepEqual([files(dir), readFileSync(path.join(dir, 'objects.json'), 'utf8')], [['objects.json'], text]);
  }
  assert.equal(site.asked.length, 0);
});

test('what a killed process left is cleaned up', async () => {
  const { dir, update } = await setup();
  const { objects } = await update();
  writeFileSync(`${objects[0]!.model.path}.123.tmp`, 'half');
  writeFileSync(path.join(dir, 'objects.json.123.tmp'), 'half');
  writeFileSync(path.join(dir, 'other.123.tmp'), 'not ours');
  writeFileSync(path.join(dir, 'update.lock'), JSON.stringify({ pid: 2 ** 30, host: 'elsewhere', since: 'then', id: 'x' }));
  await assert.rejects(update(), code('busy', /in use by process .* on elsewhere/));
  rmSync(path.join(dir, 'update.lock'));
  await update();
  assert.deepEqual(files(dir).filter((f) => f.endsWith('.tmp')), ['other.123.tmp']);
});

test('two updates at once: the second one is refused and harms nothing', async () => {
  const { dir, update } = await setup();
  const results = await Promise.allSettled([update(), update()]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  const refused = results.find((r) => r.status === 'rejected')!;
  code('busy', /in use/)(refused.reason);
  assert.equal((await readObjects(dir))!.objects.length, 3);
  assert.equal((await update()).downloaded.files, 0);
});

test('the credits of a whole release are those that the workshop writes', () => {
  const files = { 'model.glb': { sha256: 'a'.repeat(64), size: 1 }, 'LICENSE.txt': { sha256: 'c'.repeat(64), size: 1 } };
  const object = { ...FIELDS, ...OBJECTS['c-bench']!.fields, id: 'c-bench', files } as never;
  assert.equal(
    creditsText([object], true),
    `Credits of the 3D objects

Bench one (c-bench)
  Author: Person One
  Licence: MIT (https://spdx.org/licenses/MIT.html)
  Text of the licence: files/cc/${'c'.repeat(64)}.txt
  Made from: Old bench, Person Two, MIT (https://spdx.org/licenses/MIT.html), https://example.test/bench
  Measured with: My photos

Where the objects stand: Contains community map data from Your Map, Your Rules, ODbL 1.0 (https://opendatacommons.org/licenses/odbl/1-0/)
`,
  );
});

test('the command', async () => {
  const { site, address, dir } = await setup();
  const command = async (env: NodeJS.ProcessEnv, ...argv: string[]): Promise<[number, string]> => {
    const lines: string[] = [];
    return [await run(argv, (line) => lines.push(line), env), lines.join('\n')];
  };
  const list = path.join(testFolder('ymyr-list-'), 'list.json');
  writeFileSync(list, bytesOf({ ...LIST, kinds: ['bench'], objects: ['gone'] }));
  assert.deepEqual(await command({}, 'update', dir), [1, 'Error: no address: set WORKSHOP_URL, or use --from <address>']);
  assert.match((await command({}, 'show', dir))[1], /no objects were downloaded/);
  const [ok, text] = await command({ WORKSHOP_URL: address }, 'update', dir, '--list', list);
  assert.equal(ok, 0);
  assert.match(text, /2 of 2 files[\s\S]*c-bench: Bench one, Person One, MIT[\s\S]*note {2}gone: the release does not have it[\s\S]*1 new, 0 changed, 0 removed\. Downloaded: 2 file\(s\)/);
  assert.match((await command({}, 'update', dir, '--from', address))[1], /2 new, 0 changed/);
  assert.match((await command({}, 'show', dir))[1], /3 object\(s\)$/);
  assert.match((await command({}, 'credits', dir))[1], /^Credits of the 3D objects/);
  writeFileSync(list, bytesOf({ ...LIST, objects: 'all', from: address }));
  assert.match((await command({ WORKSHOP_URL: address }, 'update', dir, '--list', list))[1], /^Error: the list file is not valid: it has an address/);
  assert.equal((await command({}, 'remove', dir))[0], 0);
  assert.deepEqual(files(dir), []);
  site.withdraw(sha256(model('a-fountain')));
  assert.match((await command({}, 'update', dir, '--from', address))[1], /note {2}a-fountain: the workshop has withdrawn it\n2 object\(s\)/);
  assert.equal((await command({}, 'x', dir))[0], 1);
  assert.equal((await command({}, '--help'))[0], 0);
});
