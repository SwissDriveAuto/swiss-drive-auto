import { gunzipSync, gzipSync } from 'node:zlib';
import { decodeGround, encodeGround } from '../../tools/map/world/ground-format.ts';
import { expect, test } from './game.ts';

test('a vineyard of the map: its rows stand near the player, and the settings switch them', async ({ game }) => {
  // the test map has no vineyards: all its grass is one here, with rows that run from the south-west to the north-east
  await game.page.route('**/ground/*/*.bin*', async (route) => {
    const response = await route.fetch();
    const body = await response.body();
    const packed = body[0] === 0x1f && body[1] === 0x8b;
    const tile = decodeGround(new Uint8Array(packed ? gunzipSync(body) : body));
    const n = tile.size ** 2;
    const vines = new Uint8Array(2 * n).fill(64, n);
    for (let k = 0; k < n; k++) vines[k] = 255 - Math.min(255, [0, 1, 2, 3].reduce((s, c) => s + tile.a[k * 4 + c]! + tile.b[k * 4 + c]!, 0));
    const file = encodeGround({ ...tile, vines });
    await route.fulfill({ response, body: Buffer.from(packed ? gzipSync(file) : file) });
  });
  await game.open({ x: 405, y: -180 }, { quality: 'medium' });
  await game.until('the rows stand', (vt) => vt.worldStreamer.vines?.count.pieces > 300 && !vt.worldStreamer.vines.count.waiting);
  const near = await game.vt((vt) => [vt.worldStreamer.vines.reach.value, vt.worldStreamer.vines.count.pieces] as [number, number]);
  // from high above only the ground shows them
  await game.open({ x: 405, y: -180, up: 400 }, { quality: 'medium' });
  await game.until('the ground is drawn', (vt) => vt.world.loading === 0 && vt.worldStreamer.vines !== undefined);
  expect(await game.vt((vt) => vt.worldStreamer.vines.count.pieces)).toBe(0);
  // a lower level reaches less far, and the lowest quality has only the ground
  await game.open({ x: 405, y: -180 }, { quality: 'low' });
  await game.until('fewer rows stand', (vt) => vt.worldStreamer.vines?.count.pieces > 100 && !vt.worldStreamer.vines.count.waiting);
  const low = await game.vt((vt) => [vt.worldStreamer.vines.reach.value, vt.worldStreamer.vines.count.pieces] as [number, number]);
  expect(low[0]).toBeLessThan(near[0]);
  expect(low[1]).toBeLessThan(near[1]);
  await game.open({ x: 405, y: -180 });
  await game.until('the ground is drawn', (vt) => vt.world.loading === 0 && vt.worldStreamer.vines !== undefined);
  expect(await game.vt((vt) => [vt.worldStreamer.vines.reach.value, vt.worldStreamer.vines.count.pieces])).toEqual([0, 0]);
});
