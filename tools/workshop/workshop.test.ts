/** Workshop objects, from a small release that this file makes and serves on this computer. All objects are invented. */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileKey } from '../blocks/publish-format.ts';
import { testFolder } from '../lib/test-folder.ts';
import { readObjects, removeObjects } from './folder.ts';
import { ALL, checkChoice, chooser, LIST_LIMITS, parseList } from './list.ts';
import { run } from './main.ts';
import { creditsText } from './release-format.ts';
import { sha256, webSource, type Source } from './source.ts';
import { updateObjects, type Progress, type UpdateOptions } from './update.ts';

type Json = Record<string, any>;
const EXAMPLE = path.resolve(import.meta.dirname, '../../examples/objects/wooden-fountain');
const { format: _f, version: _v, ...FIELDS } = JSON.parse(readFileSync(path.join(EXAMPLE, 'object.json'), 'utf8')) as Json;
const GLB = new Uint8Array(readFileSync(path.join(EXAMPLE, 'model.glb')));
const enc = new TextEncoder();
const PLACE = { map: 'lv95', at: [2600000, 1200000], heading: 90 };
const LICENCE = enc.encode('MIT License. Copyright Person Two');

/** The model with another name in it: the same shape, other bytes. */
function model(name: string): Uint8Array {
  const old = new DataView(GLB.buffer, GLB.byteOffset, GLB.byteLength);
  const n = old.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(GLB.subarray(20, 20 + n))) as Json;
  json.asset.generator = name;
  let text = JSON.stringify(json);
  while (enc.encode(text).length % 4) text += ' ';
  const head = enc.encode(text);
  const out = new Uint8Array(GLB.length - n + head.length);
  out.set(GLB.subarray(0, 20));
  out.set(head, 20);
  out.set(GLB.subarray(20 + n), 20 + head.length);
  const view = new DataView(out.buffer);
  view.setUint32(8, out.length, true);
  view.setUint32(12, head.length, true);
  return out;
}

interface Made {
  fields?: Json;
  glb?: Uint8Array;
  licence?: Uint8Array;
  place?: Json;
}
const OBJECTS: Record<string, Made> = {
  'a-fountain': {},
  'b-tower': { fields: { kind: 'landmark', real: true, collision: 'none' }, place: PLACE },
  'c-bench': {
    fields: { kind: 'bench', name: 'Bench \u202eone', author: 'Person One', licence: 'MIT', sources: [{ use: 'model', title: 'Old bench', author: 'Person Two', url: 'https://example.test/bench', licence: 'MIT' }, { use: 'measure', title: 'My photos', author: { not: 'text' } }] },
    licence: LICENCE,
  },
};

/** What the server has, by path. A function answers by itself. */
class Site {
  files = new Map<string, Uint8Array | RequestListener>();
  asked: string[] = [];
  releases: Json[] = [];

  file(bytes: Uint8Array, name: string): { sha256: string; size: number } {
    this.files.set(fileKey(sha256(bytes), name), bytes);
    return { sha256: sha256(bytes), size: bytes.length };
  }
  /** Adds a release; `change` makes its index a wrong one, with the right hash. */
  release(objects: Record<string, Made>, change: (index: Json) => void = () => {}): string {
    const places = Object.entries(objects).flatMap(([id, { place }]) => (place ? [{ id, country: 'ch', place }] : []));
    const index: Json = {
      format: 'ymyr-object-release',
      version: 1,
      credits: this.file(enc.encode('Credits'), 'credits.txt'),
      ...(places.length ? { places: this.file(enc.encode(JSON.stringify({ format: 'ymyr-object-places', version: 1, places })), 'places.json') } : {}),
      objects: Object.entries(objects).map(([id, { fields, glb, licence }]) => ({ ...FIELDS, id, ...fields, files: { 'model.glb': this.file(glb ?? model(id), 'model.glb'), ...(licence ? { 'LICENSE.txt': this.file(licence, 'LICENSE.txt') } : {}) } })),
    };
    change(index);
    const bytes = enc.encode(JSON.stringify(index));
    const id = sha256(bytes);
    this.files.set(`releases/${id}.json`, bytes);
    this.releases.push({ id, changes: { new: [], changed: [], removed: [] } });
    this.files.set('releases.json', enc.encode(JSON.stringify({ format: 'ymyr-object-releases', version: 1, releases: this.releases })));
    return id;
  }
  get models(): number {
    return this.asked.filter((key) => key.endsWith('.glb')).length;
  }
}
const modelKey = (id: string): string => fileKey(sha256(model(id)), 'model.glb');

const servers: ReturnType<typeof createServer>[] = [];
after(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});
async function serve(site: Site): Promise<string> {
  const server = createServer((req, res) => {
    const key = req.url!.replace(/^\/objects\//, '');
    site.asked.push(key);
    const found = site.files.get(key);
    if (typeof found === 'function') found(req, res);
    else res.writeHead(found ? 200 : 404).end(found);
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/objects`;
}

const QUICK = { retry: { retries: 1, baseDelayMs: 1 }, idleMs: 300 };
/** A site with these objects, a source for it and a new folder. */
async function setup(objects: Record<string, Made> = OBJECTS, change?: (index: Json) => void) {
  const site = new Site();
  const first = site.release(objects, change);
  const address = await serve(site);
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

// ---- downloading ----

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
  // the list of releases, the index and the places
  assert.equal(site.asked.length, 3);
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
  const { address, dir } = await setup();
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
  assert.equal((await command({}, 'x', dir))[0], 1);
  assert.equal((await command({}, '--help'))[0], 0);
});
