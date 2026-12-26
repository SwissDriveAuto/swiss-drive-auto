import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32 as zlibCrc, deflateSync } from 'node:zlib';
import { CATEGORIES, isStrip } from './object-catalog.ts';
import { areasInView, bareObject, checkRecipe, nearest, OTHER_OPTIONS, PICTURE_BYTES, PICTURE_OPTIONS, pictureOptions, readRecipe, RECIPE_BYTES, RECIPE_FORMAT, RecipeError, writeRecipe, type PictureRecipe, type RecipeProblem } from './picture-recipe.ts';
import { crc32, withPngText } from './png-text.ts';
import { DEFAULT_OPTIONS } from './settings.ts';

const chunk = (type: string, data: Uint8Array): Buffer => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length);
  body.copy(out, 4);
  out.writeUInt32BE(zlibCrc(body), body.length + 4);
  return out;
};
/** A grey picture of 2 × 1 pixels. */
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 0, 0, 0, 0])), chunk('IDAT', deflateSync(Buffer.from([0, 90, 200]))), chunk('IEND', Buffer.alloc(0))]);
const blob = (...parts: Uint8Array[]): Blob => new Blob(parts as Uint8Array<ArrayBuffer>[]);
const bytes = async (b: Blob): Promise<Buffer> => Buffer.from(await b.arrayBuffer());

/** A recipe with something in every part, at a made-up place. */
const FULL: PictureRecipe = {
  format: RECIPE_FORMAT,
  version: 1,
  versions: { engine: '1.2.3', game: 'A game – Spiel', host: 'abc1234', map: { data: 'swissALTI3D 2020', blocks: { '2600-1200': { revision: 'r-1', layers: { roads: '0123abcd' } }, '2616-1200': { revision: 'r-2' } } } },
  coordinates: { horizontal: 'EPSG:2056', vertical: 'LN02' },
  picture: { format: '1:1', width: 1080, height: 1080 },
  camera: { e: 2601000.123456789, n: 1200990.987654321, height: 512.3456789, heading: 271.5, pitch: -12.25, fov: 55.5, aspect: 1, distance: 7.5 },
  player: { e: 2601001, n: 1200991, height: 510, mode: 'drive' },
  vehicles: [
    { kind: 'bike', model: 'naked', paint: 0x123456, e: 2601001, n: 1200991, height: 510, heading: 10, pitch: 3, roll: -20, driven: true, speed: 22, steer: 4, wheels: 98765.4, braking: true, grounded: false, bike: { wheelie: 12, ground: 2, compress: 0.5, thrown: { e: 2601002, n: 1200992, height: 511, side: 'left', tumble: 700 } } },
    { kind: 'kart', paint: -1, e: 2601005, n: 1200991, height: 510, heading: 0, pitch: 0, roll: 0, driven: false, speed: 0, steer: 0, wheels: 0, braking: false, grounded: true },
  ],
  options: pictureOptions(DEFAULT_OPTIONS),
  moment: { lights: 12.5, water: 11 },
  world: {
    removed: { trees: [[2601010.5, 1201000.25]], buildings: [{ e: 2601020, n: 1201000, ref: 'b-1' }, { e: 2601030, n: 1201000 }] },
    objects: [
      { kind: 'object', type: 'bench', at: [2601003, 1201003], heading: 90, size: [2, 0.6], options: { back: true, colour: '#ff0000' } },
      { kind: 'line', type: 'fence', points: [[2601003, 1201003], [2601009, 1201003]], closed: false, height: 1.2 },
      { kind: 'area', type: 'vine', points: [[2601003, 1201003], [2601009, 1201003], [2601009, 1201013]], every: 2, heading: 0, scatter: 0.5, seed: 7 },
    ],
    roads: [
      { kind: 'style', layout: 1, surface: 2, paint: 3, parts: [{ line: [[2601000, 1201000, 500], [2601050, 1201000, 501]], cls: 'road_4m', flags: 0, against: true, phase: 1.5 }] },
      { kind: 'crossing', at: { line: [[2601000, 1201000, 500], [2601004, 1201000, 500]], cls: 'road_4m', flags: 0 } },
    ],
    trains: [{ kind: 'regional', e: 2601100, n: 1201100, height: 505, heading: 45, speed: -12 }],
    race: {
      rules: 'arcade',
      gates: [{ e: 2601200, n: 1201000, height: 503, heading: 90, width: 14, look: 'warning', state: 'next' }],
      ramps: [{ e: 2601150, n: 1201000, height: 503, heading: 90, length: 10, width: 5, angle: 15, top: 503.5, boost: true }],
      starts: [{ e: 2601000, n: 1201000, height: 500, heading: 90, width: 14, name: 'Test race', drivable: true }],
      ghost: { kind: 'car', e: 2601120, n: 1201000, height: 502, heading: 90, pitch: 0, roll: 0 },
    },
  },
  leftOut: { trees: 12, house: true, models: 1 },
};
const copy = (): any => structuredClone(FULL);
const problem = (expected: RecipeProblem, about?: RegExp) => (err: unknown): boolean => {
  assert.ok(err instanceof RecipeError, String(err));
  assert.equal(err.problem, expected, err.message);
  if (about) assert.match(err.message, about);
  return true;
};

test('every option is in one of the two lists, and in one only', () => {
  // a new setting: does one see it in a picture? Then it belongs into PICTURE_OPTIONS, else into OTHER_OPTIONS
  assert.deepEqual([...PICTURE_OPTIONS, ...OTHER_OPTIONS].sort(), Object.keys(DEFAULT_OPTIONS).sort());
});

test('a recipe comes back from the file as it was, to the last digit; the picture stays the same', async () => {
  const file = await writeRecipe(blob(PNG), FULL);
  assert.equal(file.type, 'image/png');
  assert.deepEqual(await readRecipe(file), FULL);
  const out = await bytes(file);
  // the signature and the size, the text, and all else byte for byte
  assert.deepEqual(out.subarray(0, 33), PNG.subarray(0, 33));
  assert.deepEqual(out.subarray(-(PNG.length - 33)), PNG.subarray(33));
  const length = out.readUInt32BE(33);
  assert.equal(out.toString('latin1', 37, 41), 'iTXt');
  assert.equal(out.length, PNG.length + length + 12);
  assert.equal(out.readUInt32BE(41 + length), zlibCrc(out.subarray(37, 41 + length)), 'the check sum');
  assert.ok(out.includes('A game – Spiel'), 'UTF-8');
});

test('the check sum is that of PNG', () => {
  assert.equal(crc32(Buffer.from('IEND')), 0xae426082);
});

test('a second recipe takes the place of the first; the text of another program stays', async () => {
  const other = Buffer.concat([PNG.subarray(0, 33), chunk('iTXt', Buffer.from('Title\0\0\0\0\0Mine')), PNG.subarray(33)]);
  const first = await writeRecipe(blob(other), FULL);
  const next = { ...copy(), moment: { lights: 1, water: 2 } } as PictureRecipe;
  const second = await writeRecipe(first, next);
  assert.deepEqual((await readRecipe(second)).moment, { lights: 1, water: 2 });
  const out = await bytes(second);
  assert.equal(out.toString('latin1').split(`iTXt${RECIPE_FORMAT}`).length, 2, 'one recipe');
  assert.ok(out.includes('Title\0\0\0\0\0Mine'));
  assert.deepEqual(await writeRecipe(blob(PNG), next).then(bytes), await writeRecipe(await writeRecipe(blob(PNG), FULL), next).then(bytes));
});

test('a text that another program has moved or given a language is read, too', async () => {
  const text = Buffer.concat([Buffer.from(`${RECIPE_FORMAT}\0\0\0en\0Rezept\0`), Buffer.from(JSON.stringify(FULL))]);
  const end = PNG.length - 12;
  assert.deepEqual(await readRecipe(blob(PNG.subarray(0, end), chunk('iTXt', text), PNG.subarray(end))), FULL);
});

test('a file that is no picture of the game says what is wrong', async () => {
  const good = await bytes(await writeRecipe(blob(PNG), FULL));
  await assert.rejects(readRecipe(blob(Buffer.from('GIF89a'))), problem('not-png'));
  await assert.rejects(readRecipe(blob(new Uint8Array(0))), problem('not-png'));
  await assert.rejects(readRecipe(blob(good.subarray(0, 500))), problem('not-png', /cut off/));
  await assert.rejects(readRecipe(blob(PNG)), problem('no-recipe'));
  const damaged = Buffer.from(good);
  damaged[200]! ^= 1;
  await assert.rejects(readRecipe(blob(damaged)), problem('broken', /damaged/));
  const text = (data: string | Uint8Array) => blob(PNG.subarray(0, 33), chunk('iTXt', Buffer.concat([Buffer.from(`${RECIPE_FORMAT}\0\0\0\0\0`), Buffer.from(data as string)])), PNG.subarray(33));
  await assert.rejects(readRecipe(text('{"format":')), problem('broken', /JSON/));
  await assert.rejects(readRecipe(text(new Uint8Array([0xff, 0xfe]))), problem('broken', /UTF-8/));
  await assert.rejects(readRecipe(text('['.repeat(200_000))), problem('broken'));
  await assert.rejects(readRecipe(text(' '.repeat(RECIPE_BYTES + 200))), problem('broken', /too long/));
  await assert.rejects(readRecipe(blob(PNG.subarray(0, 33), chunk('iTXt', Buffer.from(`${RECIPE_FORMAT}\0\x01\0\0\0x`)), PNG.subarray(33))), problem('broken', /compressed/));
  // (not one byte of a file that is too large is read)
  const huge = { size: PICTURE_BYTES + 1, arrayBuffer: () => assert.fail('it was read') } as unknown as Blob;
  await assert.rejects(readRecipe(huge), problem('too-large'));
});

test('what is not known is left out, at every depth', () => {
  const r = copy();
  r.account = 'somebody';
  r.camera.lens = 3;
  r.vehicles[0].owner = 'x';
  r.world.objects[0].name = 'my bench';
  r.world.objects[0].id = 'o-1';
  r.world.objects[1].at = { any: 'thing' };
  r.world.roads[0].parts[0].note = 'x';
  r.world.roads.push({ kind: 'later', what: 1 });
  r.versions.map.blocks['2600-1200'].url = 'https://example.org';
  r.options.minimap = true;
  assert.deepEqual(checkRecipe(r), FULL);
  const odd = JSON.parse(JSON.stringify(FULL).replace('"camera":{', '"__proto__":{"x":1},"camera":{"__proto__":{"fov":1},'));
  assert.deepEqual(checkRecipe(odd), FULL);
});

test('an option that the picture does not know yet is missing, not wrong', () => {
  const r = copy();
  delete r.options.shadows;
  assert.equal(checkRecipe(r).options.shadows, undefined);
});

test('a wrong value is refused, and the message names it', () => {
  const wrong: [string, unknown][] = [
    ['version', 0], ['version', '1'], ['versions.engine', 7], ['versions.host', 'a\nb'], ['versions.map.blocks', { a: { revision: '../x' } }], ['versions.map.blocks', []],
    ['coordinates.vertical', 'NN'], ['coordinates', { horizontal: 'local', vertical: 'EGM2008' }],
    ['picture.format', '4:3'], ['picture.width', 0], ['picture.width', 10.5],
    ['camera.e', null], ['camera.e', '2601000'], ['camera.height', 1e9], ['camera.pitch', 91], ['camera.fov', 0], ['camera.aspect', NaN], ['camera.heading', Infinity], ['camera.distance', undefined],
    ['player.mode', 'swim'], ['vehicles', {}], ['vehicles', new Array(5).fill(FULL.vehicles[1])], ['vehicles.0.kind', 'tank'], ['vehicles.0.model', '../../car'], ['vehicles.0.paint', 0x1000000], ['vehicles.0.bike.compress', 2], ['vehicles.0.bike.thrown.side', 1],
    ['options.night', 1], ['options.quality', 9], ['options.quality', 1.5], ['options.carModel', '<b>'],
    ['moment.water', -1], ['world.removed.trees.0', [1]], ['world.removed.trees.0', ['a', 1]], ['world.removed.trees', new Array(3001).fill([1, 1])], ['world.removed.buildings.0.ref', 'x'.repeat(81)],
    ['world.objects.0.size', [0, 1]], ['world.objects.0.type', 'https://example.org/x'], ['world.objects.0.options', { a: { b: 1 } }], ['world.objects.0.options', { 'on error': 'x' }], ['world.objects.1.points', [[1, 1]]], ['world.objects.2.seed', 0.5],
    ['world.roads.0.surface', -1], ['world.roads.0.parts', []], ['world.roads.1.at', undefined], ['world.trains.0.kind', 'steam'],
    ['world.race.gates.0.look', 'big'], ['world.race.gates.0.state', 'hidden'], ['world.race.ramps.0.angle', 90], ['world.race.starts.0.name', 5], ['world.race.ghost.kind', 'x'], ['world.race', undefined], ['leftOut.trees', -1],
  ];
  for (const [path, value] of wrong) {
    const r = copy();
    const keys = path.split('.');
    const last = keys.pop()!;
    keys.reduce((o, k) => o[k], r)[last] = value;
    assert.throws(() => checkRecipe(r), problem('broken'), `${path} = ${JSON.stringify(value)}`);
  }
  assert.throws(() => checkRecipe({ ...copy(), camera: { ...FULL.camera, fov: 0 } }), problem('broken', /recipe\.camera\.fov/));
  for (const no of [null, [], 'x', {}, { format: 'other' }]) assert.throws(() => checkRecipe(no), problem('broken'));
  assert.throws(() => checkRecipe({ format: RECIPE_FORMAT, version: 2 }), problem('newer'));
});

test('nothing wrong is written', async () => {
  await assert.rejects(writeRecipe(blob(PNG), { ...FULL, camera: { ...FULL.camera, fov: NaN } }), problem('broken'));
  await assert.rejects(writeRecipe(blob(Buffer.from('no')), FULL), problem('not-png'));
  assert.throws(() => withPngText(PNG.subarray(0, 40), 'x', 'y'));
});

test('every type of object that can be placed fits into a recipe, with its standard choices', () => {
  for (const type of CATEGORIES.flatMap((c) => c.types)) {
    const options = Object.fromEntries((type.options ?? []).map((o) => [o.id, 'on' in o ? !!o.on : true]));
    const item = isStrip(type) ? { id: 'x', kind: 'line', type: type.id, points: [[0, 0], [5, 0]], name: 'Mine', group: 'g', options } : { id: 'x', kind: 'object', type: type.id, at: [0, 0], heading: 0, size: type.presets[0], name: 'Mine', options };
    const bare = bareObject(item);
    assert.equal(bare?.type, type.id);
    assert.deepEqual(['id', 'name', 'group'].filter((k) => k in bare!), [], 'no id and no name of the player');
  }
  assert.equal(bareObject({ id: 'x', kind: 'group' }), undefined);
});

test('of many things the nearest are kept, in their order, and the rest is counted', () => {
  const at = [900, 10, 4000, 20, 6000, 30];
  assert.deepEqual(nearest(at, (d) => d, 3), { kept: [10, 20, 30], left: 2 }, 'the one beyond the reach is not part of the view');
  assert.deepEqual(nearest(at, (d) => d, 9), { kept: [900, 10, 4000, 20, 30], left: 0 });
  assert.deepEqual(nearest(['aaaaaaaaaa', 'b', 'c'], (t) => (t === 'c' ? 9 : 1), 9, 10), { kept: ['b', 'c'], left: 1 });
});

test('the fullest recipe fits into a file and is read', async () => {
  const many = <T,>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));
  const r = copy() as PictureRecipe;
  r.world.removed = { trees: many(3000, (i) => [2601000.12 + i, 1201000.34]), buildings: many(300, () => ({ e: 2601000.12, n: 1201000.34, ref: 'x'.repeat(40) })) };
  r.world.race.gates = many(210, () => ({ ...FULL.world.race.gates[0]!, e: 2601200.12, n: 1201000.34, height: 1503.12, heading: 190.12 }));
  r.world.race.ramps = many(200, () => ({ ...FULL.world.race.ramps[0]!, e: 2601200.12, n: 1201000.34, height: 1503.12, heading: 190.12, top: 1503.12 }));
  r.world.race.starts = many(100, () => ({ ...FULL.world.race.starts[0]!, name: 'ж'.repeat(80) }));
  r.world.trains = many(40, () => FULL.world.trains[0]!);
  r.versions.map.blocks = Object.fromEntries(many(64, (i) => [`${2600 + i}-1200`, { revision: 'r'.repeat(40), layers: Object.fromEntries(many(7, (k) => [`layer${'abcdefg'[k]}`, '0123456789abcdef'])) }]));
  // (game-recipe.ts gives the objects and the roads 150 and 80 kB)
  const size = Buffer.byteLength(JSON.stringify(r));
  assert.ok(size + 230_000 < RECIPE_BYTES, `${size} bytes without them`);
  assert.deepEqual(await readRecipe(await writeRecipe(blob(PNG), r)), r);
});

test('the blocks that a camera sees', () => {
  const block = (i: number, j: number) => ({ id: `${i} ${j}`, minE: i * 16000, minN: j * 16000, maxE: (i + 1) * 16000, maxN: (j + 1) * 16000 });
  const all = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => block(i, j)));
  const seen = (e: number, n: number, heading: number, aspect = 1) => areasInView({ e, n, heading, fov: 60, aspect }, all).map((b) => b.id).sort();
  assert.deepEqual(seen(8000, 8000, 0), ['0 0', '0 1', '1 1', '-1 1'].sort(), 'to the north');
  assert.deepEqual(seen(100, 8000, 90, 0.2), ['0 0', '1 0'], 'to the east, not the one behind');
});
