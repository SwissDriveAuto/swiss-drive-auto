/** A landmark in the place of a plain building: an invented one stands for a house on the street of the test map. */
import { BoxGeometry, Vector3 } from 'three';
import { FIXTURE_CENTRE, fixtureHeight } from '../../tools/map/test-helpers.ts';
import { MakeNode, writeGlb } from '../../tools/object/write-glb.ts';
import { expect, test, type Game, type Vt } from './game.ts';

/** The first house on the north side of the street (make-map.ts), its middle in metres from the centre of the map. */
const HOUSE = { x: 356, y: 37, w: 12, d: 10 };
const AT = [FIXTURE_CENTRE.e + HOUSE.x, FIXTURE_CENTRE.n + HOUSE.y] as const;
const ID = 'old-mill';

function model(): Buffer {
  const node = new MakeNode('mill', new Vector3());
  const g = new BoxGeometry(HOUSE.w, 9, HOUSE.d).translate(0, 4.5, 0);
  g.deleteAttribute('uv');
  node.surface('stone', g);
  return Buffer.from(writeGlb([node], { stone: { colour: 0xcc2222 } }, 'test'));
}

const RECORD = {
  format: 'yourmap-object', version: 1, id: ID, kind: 'landmark', name: 'Old Mill', size: { width: HOUSE.w, length: HOUSE.d, height: 9 }, author: 'A test', licence: 'CC0-1.0', sources: [], real: true, collision: 'replaced',
  place: { map: 'lv95', at: AT, heading: 180, height: fixtureHeight(AT[0], AT[1]) - 0.2, replaces: [{ id: 'not-its-number', at: AT, size: [HOUSE.w, HOUSE.d] }] },
};

/** The server gives this landmark instead of the engine's own; the model only once `give` is called. */
async function serve(game: Game): Promise<{ give(): void; asked: string[] }> {
  let give = (): void => undefined;
  const ready = new Promise<void>((r) => (give = r));
  const asked: string[] = [];
  await game.page.route('**/models/landmarks/**', async (route) => {
    const file = new URL(route.request().url()).pathname.split('/models/landmarks/')[1]!;
    asked.push(file);
    if (file === 'index.json') return route.fulfill({ json: [{ id: ID, at: AT }] });
    if (file === `${ID}/object.json`) return route.fulfill({ json: RECORD });
    await ready;
    return route.fulfill({ body: model(), contentType: 'model/gltf-binary' });
  });
  return { give, asked };
}

const shown = (vt: Vt) => vt.worldStreamer.landmarks?.shown.length === 1;
const solid = (vt: Vt, p: { x: number; y: number }) => !!vt.worldStreamer.buildingAt(p.x, -p.y);

test('a landmark takes the place of a house once its model is there, and is as solid', async ({ game }) => {
  const { give, asked } = await serve(game);
  // the start screen waits for the model, so it is given before the game is open
  const opened = game.open({ x: 356, y: 20 });
  await expect.poll(() => asked).toContain(`${ID}/model.glb`);
  expect(await game.vt(shown), 'the plain house stays while the model loads').toBe(false);
  give();
  await opened;
  await game.until('the landmark stands there', shown);
  expect(await game.vt(solid, HOUSE), 'the house is still what stops people').toBe(true);
  // from the street to the north, into its south wall at y = 32
  await game.hold('KeyW', 'the player comes to the wall', (vt) => vt.walker.position.z < -31);
  await game.page.keyboard.down('KeyW');
  await game.page.waitForTimeout(700);
  await game.page.keyboard.up('KeyW');
  expect(await game.vt((vt) => vt.walker.position.z), 'and not through it').toBeGreaterThan(-32.2);
  expect(asked.filter((f) => f.endsWith('model.glb')), 'asked for once').toHaveLength(1);
});

test('with ?landmarks=0 every building is plain and nothing is asked for', async ({ game }) => {
  const { asked } = await serve(game);
  await game.open({ x: 356, y: 20 }, { landmarks: '0' });
  expect(await game.vt((vt) => vt.worldStreamer.landmarks.ready.length)).toBe(0);
  expect(asked).toEqual([]);
});

test('a landmark on free ground stops people also when its model cannot be read, and its shapes are seen', async ({ game }) => {
  const at = [FIXTURE_CENTRE.e + 356, FIXTURE_CENTRE.n + 25];
  await game.page.route('**/models/landmarks/**', (route) =>
    route.request().url().endsWith('index.json')
      ? route.fulfill({ json: [{ id: ID, at, heading: 180, collision: [{ shape: 'box', at: [0, 0], width: 3, length: 2, height: 5 }] }] })
      : route.fulfill({ body: 'no model' }));
  await game.open({ x: 356, y: 19 });
  await game.until('its shapes are drawn', (vt) => vt.worldStreamer.landmarks?.root.children.some((c: { name: string; visible: boolean }) => c.name.startsWith('shapes') && c.visible) === true);
  // to the north, into its south side at y = 24
  await game.hold('KeyW', 'the player comes to it', (vt) => vt.walker.position.z < -23);
  await game.page.keyboard.down('KeyW');
  await game.page.waitForTimeout(700);
  await game.page.keyboard.up('KeyW');
  expect(await game.vt((vt) => vt.walker.position.z), 'and not through it').toBeGreaterThan(-24.2);
});
