import { gunzipSync, gzipSync } from 'node:zlib';
import { decodeGround, encodeGround } from '../../tools/map/world/ground-format.ts';
import { expect, test, type Game } from './game.ts';

/** The test map has no vineyards: all its grass is one here, with rows that run from the south-west to the north-east. */
const plantGrass = (game: Game): Promise<unknown> =>
  game.page.route('**/ground/*/*.bin*', async (route) => {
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

test('a vineyard of the map: its rows stand near the player, and the settings switch them', async ({ game }) => {
  await plantGrass(game);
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

test('vines that stood before the railway tracks were loaded leave their ballast', async ({ game }) => {
  await plantGrass(game);
  await game.page.route('**/manifest.json*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), rails: { files: ['rails/rails.json'], paths: 1, length: 400, tunnel: 0, stations: 0 } } });
  });
  let load = (): void => undefined;
  const asked = new Promise<void>((resolve) => (load = resolve));
  // a track from west to east through the place of the player, longer than the vines reach
  await game.page.route('**/rails/rails.json*', async (route) => {
    await asked;
    await route.fulfill({ json: { format: 'yourmap-rails', version: 1, x0: 205, z0: 180, paths: [{ points: [0, 45000, 0, 40000, 45000, 0], kind: 'main', spans: [], switches: [] }], stations: [] } });
  });
  /** The pieces of rows whose middle lies on the bed of the track. */
  const onTrack = () =>
    game.vt((vt) => {
      let on = 0;
      for (const mesh of vt.worldStreamer.vines.group.children) {
        const [from, to] = [mesh.geometry.getAttribute('vtFrom'), mesh.geometry.getAttribute('vtTo')];
        for (let i = 0; i < from.count; i++) if (Math.abs(from.getZ(i) + to.getZ(i) / 2 - 180) < 1) on++;
      }
      return on;
    });
  await game.open({ x: 405, y: -180 }, { quality: 'medium' });
  await game.until('the rows stand', (vt) => vt.world.loading === 0 && vt.worldStreamer.vines?.count.pieces > 300 && !vt.worldStreamer.vines.count.waiting);
  expect(await onTrack()).toBeGreaterThan(5);
  load();
  await expect.poll(onTrack).toBe(0);
  expect(await game.vt((vt) => vt.worldStreamer.vines.count.pieces)).toBeGreaterThan(300);
});
