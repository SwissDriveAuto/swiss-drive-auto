/** The files that a player drops on the game (own-object-file.ts), and what the game gets of them (try-object.ts). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { zipSync } from 'fflate';
import { BoxGeometry, Vector3 } from 'three';
import { MakeNode, writeGlb } from '../../tools/object/write-glb.ts';
import { checkExtraObject } from './extra-object-file.ts';
import { readOwnFile, type OwnFile, type OwnProblem } from './own-object-file.ts';
import { entryOf, problemText } from './try-object.ts';

const EXAMPLE = path.resolve(import.meta.dirname, '../../examples/objects/wooden-fountain');
const fields = JSON.parse(readFileSync(path.join(EXAMPLE, 'object.json'), 'utf8')) as Record<string, unknown>;
const fountain = new Uint8Array(readFileSync(path.join(EXAMPLE, 'model.glb')));
const enc = new TextEncoder();
const zip = (json: unknown = fields, model: Uint8Array = fountain): Uint8Array => zipSync({ 'object.json': enc.encode(JSON.stringify(json)), 'model.glb': model });

/** A box on the ground, w × h × l m, in `sides` pieces across. */
function boxGlb(w = 4, h = 6, l = 2, at: [number, number, number] = [0, h / 2, 0], sides = 1): Uint8Array {
  const node = new MakeNode('box', new Vector3());
  const g = new BoxGeometry(w, h, l, sides, sides).translate(...at);
  g.deleteAttribute('uv');
  node.surface('stone', g);
  return writeGlb([node], { stone: { colour: 0x888888 } }, 'test');
}
const why = (f: OwnFile): OwnProblem[] => ('problems' in f ? f.problems : []);
const good = (f: OwnFile) => ('problems' in f ? assert.fail(f.details.join('\n')) : f);

test('a GLB alone needs nothing else: its name is that of the file, its size that of the model', async () => {
  const f = good(await readOwnFile('my_old-Mill.GLB', boxGlb()));
  assert.deepEqual([f.object, f.landmark], [{ kind: 'other', name: 'my old Mill', size: { width: 4, length: 2, height: 6 }, sources: [] }, undefined]);
  assert.equal(good(await readOwnFile('.glb', boxGlb())).object.name, 'model.glb');
  // what the game gets of it passes the check of the game
  const entry = checkExtraObject(entryOf({ ...f.object, id: 'own-1', place: { map: 'lv95', at: [2_600_000, 1_200_000], heading: 90 }, sha256: 'a'.repeat(64), glb: f.glb.buffer, added: '' }, 'blob:http://localhost/1'));
  assert.ok(typeof entry !== 'string', String(entry));
  assert.deepEqual([entry.entry.state, entry.entry.collision, entry.solid], ['preview', 'none', undefined]);
});

test('a GLB with the detail of a landmark is shown, and says so', async () => {
  const f = good(await readOwnFile('tower.glb', boxGlb(4, 6, 2, [0, 3, 0], 40)));
  assert.deepEqual([f.object.kind, f.landmark], ['landmark', true]);
  assert.deepEqual(why(await readOwnFile('tower.glb', boxGlb(4, 6, 2, [0, 3, 0], 100))), [{ why: 'triangles', max: 30_000 }]);
});

test('the zip of an object: its name and its author, but not its place', async () => {
  const f = good(await readOwnFile('x.zip', zip({ ...fields, real: true, place: { map: 'lv95', at: [2_600_000, 1_200_000], heading: 0 } })));
  assert.deepEqual([f.object.name, f.object.author, 'place' in f.object], [fields.name, fields.author, false]);
});

test('the zip of a made-up building: what is made up stays with it, also where the player puts it', async () => {
  const reality = { outside: 'made-up', inside: 'made-up' };
  const at = [2_600_000, 1_200_000];
  const f = good(await readOwnFile('x.zip', zip({ ...fields, kind: 'landmark', real: false, reality, collision: 'replaced', place: { map: 'lv95', at, heading: 0, replaces: [{ id: 'B1', at, size: [12, 8] }] } })));
  assert.deepEqual(f.object.reality, reality);
  const checked = checkExtraObject(entryOf({ ...f.object, id: 'own-1', place: { map: 'lv95', at: [2_600_000, 1_200_000], heading: 90 }, sha256: 'a'.repeat(64), glb: f.glb.buffer, added: '' }, 'blob:http://localhost/1'));
  assert.ok(typeof checked === 'object', String(checked));
  assert.deepEqual(checked.entry.reality, reality);
});

test('a zip with a garage keeps it and its own place', async () => {
  const place = { map: 'lv95', at: [2_600_000, 1_200_000], heading: 180, height: 540 } as const;
  const garage = { parapet: 1, floors: [{ depth: 3.2, clear: 2.5, outline: [[-20, 10], [20, 10], [20, 30], [-20, 30]] }], ways: [{ shape: 'straight', from: [42, 20], to: [20, 20], width: 5, floor: 0 }] };
  const f = good(await readOwnFile('x.zip', zip({ ...fields, kind: 'landmark', real: true, collision: 'none', place, garage })));
  assert.deepEqual([f.home, f.object.garage], [place, garage]);
  const checked = checkExtraObject(entryOf({ ...f.object, id: 'own-1', place: f.home!, sha256: 'a'.repeat(64), glb: f.glb.buffer, added: '' }, 'blob:http://localhost/1'));
  assert.ok(typeof checked === 'object', String(checked));
  assert.deepEqual([checked.entry.garage, checked.entry.state], [garage, 'preview']);
  // one that stands for plain buildings of the map still does
  const replaces = [{ id: 'B1', at: place.at, size: [12, 8] as const }];
  const instead = good(await readOwnFile('x.zip', zip({ ...fields, kind: 'landmark', real: true, collision: 'replaced', place: { ...place, replaces }, garage })));
  const shown = checkExtraObject(entryOf({ ...instead.object, id: 'own-1', place: instead.home!, sha256: 'a'.repeat(64), glb: instead.glb.buffer, added: '' }, 'blob:http://localhost/1'));
  assert.ok(typeof shown === 'object', String(shown));
  assert.deepEqual([shown.entry.place.replaces, shown.solid], [replaces, undefined]);
  // without a garage the place of the file does not count
  assert.equal(good(await readOwnFile('x.zip', zip({ ...fields, kind: 'landmark', real: true, collision: 'none', place }))).home, undefined);
});

test('a file that cannot be shown says why, with the limit of its kind', async () => {
  const cases: [string, Uint8Array, OwnProblem[]][] = [
    ['a picture', enc.encode('<svg/>'), [{ why: 'type' }]],
    ['an empty file', new Uint8Array(0), [{ why: 'type' }]],
    ['a broken GLB', fountain.slice(0, 200), [{ why: 'glb' }]],
    ['a broken zip', zip().slice(0, 100), [{ why: 'zip' }]],
    ['a zip without a model', zipSync({ 'object.json': enc.encode(JSON.stringify(fields)) }), [{ why: 'files', where: 'model.glb' }]],
    ['a mistake', zip({ ...fields, author: '' }), [{ why: 'json', where: 'object.json: author' }]],
    ['a vehicle', zip({ ...fields, kind: 'vehicle', vehicle: 'car', collision: 'none' }), [{ why: 'vehicle' }]],
    ['beside its zero point', boxGlb(4, 6, 2, [20, 3, 0]), [{ why: 'origin' }]],
    ['in centimetres', boxGlb(900, 6, 2), [{ why: 'side', max: 500 }]],
    ['too much for a bench', zip({ ...fields, kind: 'bench', size: { width: 4, length: 2, height: 6 } }, boxGlb(4, 6, 2, [0, 3, 0], 40)), [{ why: 'triangles', max: 1500 }]],
  ];
  for (const [name, bytes, problems] of cases) {
    const f = await readOwnFile('x', bytes);
    assert.deepEqual(why(f), problems, name);
    for (const p of problems) assert.doesNotMatch(problemText(p), /edit\.own|[{}]/, name);
  }
});
