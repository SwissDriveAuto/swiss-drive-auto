import { gunzipSync, gzipSync } from 'node:zlib';
import { decodeGround, encodeGround } from '../../tools/map/world/ground-format.ts';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import type { ObjectsDoc, PlacedObject } from '../src/object-doc.ts';
import { expect, test, text } from './game.ts';

// a playground of an invented park with its path and a bed of flowers, and a thing that nobody draws
const OBJECTS: MapObject[] = [
  { kind: 'park-ground', x: 420, z: 200, grounds: [{ surface: 'chips', guessed: true, pieces: [[-8, -6, 8, -6, 8, 6, -8, 6]] }, { surface: 'gravel', pieces: [[-20, 8, 20, 8, 20, 10, -20, 10]] }] },
  { kind: 'flower-bed', osm: 'w9', x: 420, z: 214, pieces: [[-4, -2, 4, -2, 4, 2, -4, 2]] },
  { kind: 'play-item', osm: 'n1', item: 'swing', x: 416, z: 200, heading: 0.5, width: 3.4, length: 3, seats: 2 },
  { kind: 'play-item', item: 'slide', x: 424, z: 200, heading: 1 },
  { kind: 'play-item', osm: 'n2', item: 'hovercraft' as never, x: 428, z: 200, heading: 1 },
];

test('a park of the map: its lawn, its paths, its flowers and its playground', async ({ game }) => {
  await game.page.route('**/manifest.json*', async (route) => {
    const manifest = await (await route.fetch()).json();
    if (manifest.roadLines) manifest.objects = { ...manifest.roadLines, files: 'objects/{x}_{y}.json' };
    await route.fulfill({ json: manifest });
  });
  let sent = false;
  await game.page.route('**/objects/*_*.json*', (route) => {
    const objects = sent ? [] : OBJECTS;
    sent = true;
    return route.fulfill({ json: { format: 'yourmap-objects', version: 1, objects } });
  });
  // the test map has no parks: all its grass is one here
  let mown = 0;
  await game.page.route('**/ground/*/*.bin*', async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    const packed = body[0] === 0x1f && body[1] === 0x8b;
    const tile = decodeGround(new Uint8Array(packed ? gunzipSync(body) : body));
    const file = encodeGround({ ...tile, lawn: new Uint8Array(tile.size ** 2).fill(255) });
    mown++;
    await route.fulfill({ response, body: Buffer.from(packed ? gzipSync(file) : file) });
  });
  await game.open({ x: 405, y: -180 });
  await game.until('the ground, the bed and the two pieces are drawn', (vt) => vt.pitches.count.objects === 4 && vt.pitches.count.laid === 2 && vt.pitches.count.standing > 2 && vt.pitches.count.waiting === 0);
  expect(await game.vt((vt) => [vt.pitches.bare(420, 200), vt.pitches.bare(420, 209), vt.pitches.bare(420, 214), vt.pitches.bare(420, 220)]), 'no blades of grass on the ground, the path and the bed').toEqual([true, true, true, false]);
  expect(mown).toBeGreaterThan(0);
});

test('the same equipment can be placed from the objects', async ({ game }) => {
  const saved = () => (game.saved<ObjectsDoc>('objects')[0]?.items ?? []) as PlacedObject[];
  await game.open({ x: 420, y: -200 });
  await game.openMap(420, -200, 0.1);
  await game.page.getByRole('button', { name: text('map.button.edit') }).click();
  await game.page.getByRole('menuitem', { name: text('edit.object.open') }).click();
  await game.page.locator('.object-editor').getByRole('button', { name: text('edit.object.type.playTower') }).click();
  await game.clickMap(420, -200);
  await expect.poll(() => saved().map((o) => o.type)).toEqual(['play-tower']);
  await game.until('it stands there', (vt) => vt.objects.count.objects === 1 && vt.objects.count.standing === 1 && vt.objects.count.waiting === 0);
});
