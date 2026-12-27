/** Opening a saved picture again (game-open-picture.ts). */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { readRecipe, writeRecipe, type PictureRecipe } from '../src/picture-recipe.ts';
import { OBJECTS_FORMAT, OBJECTS_VERSION } from '../src/object-doc.ts';
import { emptyDoc, newRemoval } from '../src/removals.ts';
import type { OpenPictureResult } from '../src/game-open-picture.ts';
import { FIXTURE_CENTRE, fixtureHeight } from '../../tools/map/test-helpers.ts';
import { expect, test, text, type Game } from './game.ts';
import { userFolder } from './places.ts';

const opened = (game: Game) => game.page.locator('#opened-picture');
const box = (game: Game) => game.page.locator('#pause-picture');
const blobOf = (png: Buffer): Blob => new Blob([new Uint8Array(png)], { type: 'image/png' });

/** Where the camera stands and what it sees: the framing. */
const framing = (game: Game): Promise<number[]> =>
  game.vt((vt) => {
    const { camera } = vt;
    const { origin } = vt.village.manifest;
    camera.updateWorldMatrix(true, false);
    const e = camera.matrixWorld.elements;
    return [origin.e0 + e[12], origin.n0 - e[14], e[13], ...e.slice(0, 11), camera.fov, camera.aspect];
  });
function same(found: number[], expected: number[], what: string): void {
  expect(found, what).toHaveLength(expected.length);
  found.forEach((v, i) => expect(v, `${what}, value ${i}`).toBeCloseTo(expected[i]!, 6));
}

/** The cameras of two recipes, but for the last digits of a turn into degrees and back. */
function sameCamera(found: PictureRecipe['camera'], expected: PictureRecipe['camera']): void {
  expect(Object.keys(found)).toEqual(Object.keys(expected));
  for (const k of Object.keys(expected) as (keyof typeof expected)[]) expect(found[k], k).toBeCloseTo(expected[k], 6);
}

async function pause(game: Game): Promise<void> {
  await game.press('KeyJ');
  await game.until('paused', (vt) => vt.pause.on);
}
/** Turns the free camera away from its first place. */
async function turn(game: Game): Promise<void> {
  await game.page.mouse.move(640, 300);
  await game.page.mouse.down();
  await game.page.mouse.move(760, 330, { steps: 5 });
  await game.page.mouse.up();
}
async function save(game: Game): Promise<{ png: Buffer; recipe: PictureRecipe }> {
  if (!(await box(game).isVisible())) await game.press('Enter');
  await game.page.waitForTimeout(1200);
  const download = game.page.waitForEvent('download');
  await box(game).getByRole('button', { name: text('game.picture.save'), exact: true }).click();
  const png = await readFile(await (await download).path());
  return { png, recipe: await readRecipe(blobOf(png)) };
}
/** Opens a recipe with the call of a host. */
const openRecipe = (game: Game, recipe: PictureRecipe): Promise<OpenPictureResult> => game.vt((vt, r) => vt.openPicture.open(r), recipe) as Promise<OpenPictureResult>;
const whats = (r: OpenPictureResult): string[] => (r.opened ? r.differences.map((d) => d.what) : [r.problem]);

/** Drops a file on the middle of the game. */
async function drop(game: Game, bytes: Uint8Array, type = 'image/png'): Promise<void> {
  await game.page.evaluate(([data, kind]) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([Uint8Array.from(atob(data!), (c) => c.charCodeAt(0))], 'a.png', { type: kind! }));
    const under = document.elementFromPoint(640, 200)!;
    for (const name of ['dragover', 'drop']) if (under.dispatchEvent(new DragEvent(name, { dataTransfer, bubbles: true, cancelable: true }))) throw new Error(`nobody takes the ${name}`);
  }, [Buffer.from(bytes).toString('base64'), type] as const);
}

/** The share of the pixels that differ in two pictures. */
const differ = (game: Game, a: Buffer, b: Buffer): Promise<number> =>
  game.page.evaluate(async (files) => {
    const [x, y] = await Promise.all(files.map(async (data) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]));
      const pen = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      pen.drawImage(image, 0, 0);
      return pen.getImageData(0, 0, image.width, image.height).data;
    }));
    if (x!.length !== y!.length) return 1;
    let n = 0;
    for (let i = 0; i < x!.length; i += 4) if (Math.max(...[0, 1, 2].map((k) => Math.abs(x![i + k]! - y![i + k]!))) > 24) n++;
    return n / (x!.length / 4);
  }, [a.toString('base64'), b.toString('base64')]);

/** Everything that the server and the browser keep for the player. */
const kept = async (game: Game): Promise<unknown> => {
  const files: Record<string, string> = {};
  const read = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir, { withFileTypes: true })) f.isDirectory() ? read(path.join(dir, f.name)) : (files[path.join(dir, f.name)] = readFileSync(path.join(dir, f.name), 'utf8'));
  };
  read(userFolder(test.info().parallelIndex));
  return { files, browser: await game.page.evaluate(() => Object.fromEntries(Object.entries(localStorage))) };
};
/** What the player has in the running game. */
const mine = (game: Game): Promise<unknown> =>
  game.vt((vt) => ({
    options: { ...vt.settings.options },
    quality: vt.graphics.quality,
    car: vt.driving && [vt.driving.x, vt.driving.y, vt.driving.z, vt.driving.yaw],
    walker: [vt.walker.position.x, vt.walker.position.y, vt.walker.position.z],
    fov: vt.camera.fov,
    near: vt.camera.near,
    removed: vt.removals?.applied.map((r: { id: string }) => r.id),
    roads: vt.roadEditor?.layer.changes.map((r: { id: string }) => r.id),
  }));

test('saved, opened in another place by dropping the file, saved again: the same framing and picture; then the own game', async ({ game }) => {
  test.slow();
  const { page } = game;
  await game.open({ x: 420, y: 20 }, { quality: 'medium' });
  await game.drive();
  await page.keyboard.down('KeyW');
  await game.until('the car drives', (vt) => vt.driving.speedKmh > 30);
  await page.keyboard.down('KeyD');
  await game.until('the car leans in the bend', (vt) => Math.abs(vt.driving.drawn.steer) > 0.02);
  await pause(game);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyD');
  await turn(game);
  const from = await framing(game);
  const first = await save(game);

  // another day: on foot, far away, with other settings
  await game.open({ x: -500, y: 200 }, { quality: 'lowest' });
  // (they come down onto the ground first)
  await game.until('the player stands', (vt) => vt.walker.position.y < 529.001);
  const [own, stored] = [await mine(game), await kept(game)];
  await drop(game, first.png);
  await expect(opened(game)).toBeVisible();
  await expect(box(game)).toBeVisible();
  await game.until('the place is loaded', () => !document.querySelector('.input-held'));
  same(await framing(game), from, 'the camera');
  const again = await save(game);
  same(await framing(game), from, 'the camera after saving');
  expect(await differ(game, first.png, again.png), 'the share of other pixels').toBeLessThan(0.02);
  const { versions, ...rest } = again.recipe;
  expect(versions).toEqual(first.recipe.versions);
  const { camera, ...seen } = rest;
  const { camera: camera0, versions: _, ...seen0 } = first.recipe;
  expect(seen).toEqual(seen0);
  sameCamera(camera, camera0);
  await expect(opened(game).locator('li')).toHaveCount(0);

  // Escape closes the box for saving, then the picture: the player goes on where they were
  await game.press('Escape');
  await expect(box(game)).toHaveCount(0);
  await expect(opened(game)).toBeVisible();
  await game.press('Escape');
  await game.until('the game goes on', (vt) => !vt.pause.on);
  await expect(opened(game)).toHaveCount(0);
  expect(await mine(game)).toEqual(own);
  expect(await kept(game), 'nothing is saved').toEqual(stored);
  await game.hold('KeyW', 'the player walks', (vt) => vt.walker.position.z < -205);

  // the page goes away in the middle: the last place is still the player's own
  await pause(game);
  const last = await kept(game);
  await openRecipe(game, first.recipe);
  await page.evaluate(() => void window.dispatchEvent(new Event('pagehide')));
  await page.waitForTimeout(2500);
  expect(await kept(game)).toEqual(last);
});

test('a chosen file with the best graphics, night, snow and without trees: the framing stays, and the own settings also after a reload in the middle', async ({ game }) => {
  test.slow();
  const { page } = game;
  await game.open({ x: 420, y: 20 });
  await game.drive();
  await pause(game);
  await turn(game);
  const from = await framing(game);
  const low = await save(game);
  expect(low.recipe.options.quality).toBe(0);
  const [own, stored] = [await mine(game), await kept(game)];
  const chooser = page.waitForEvent('filechooser');
  await box(game).getByRole('button', { name: text('game.picture.open') }).click();
  await (await chooser).setFiles({ name: 'view.png', mimeType: 'image/png', buffer: low.png });
  await expect(opened(game)).toBeVisible();
  await opened(game).getByRole('radio', { name: text('game.opened.graphics.best') }).click();
  await game.until('the best graphics', (vt) => vt.graphics.quality === 'high');
  await page.waitForTimeout(1500);
  same(await framing(game), from, 'with the best graphics');
  const best = await save(game);
  expect(best.recipe.options).toMatchObject({ quality: 3, shadows: true });
  expect(await differ(game, low.png, best.png)).toBeGreaterThan(0.02);
  await opened(game).locator('summary').click();
  const change = async (option: string, value: string | boolean) => {
    const field = opened(game).locator(`[data-option=${option}]`);
    if (typeof value === 'string') await field.selectOption(value);
    else await field.setChecked(value);
    await page.waitForTimeout(500);
    same(await framing(game), from, option);
  };
  await change('night', true);
  await change('snowing', true);
  await change('treeSeason', '1');
  await change('trees', false);
  const changed = await save(game);
  expect(changed.recipe.options).toMatchObject({ night: true, snowing: true, trees: false, treeSeason: 1 });
  expect(await differ(game, best.png, changed.png)).toBeGreaterThan(0.3);
  sameCamera(changed.recipe.camera, best.recipe.camera);
  expect(await kept(game), 'nothing is saved while it is open').toEqual(stored);

  await opened(game).getByRole('button', { name: text('game.opened.close') }).click();
  await game.until('the game goes on', (vt) => !vt.pause.on);
  const { fov: _, ...after } = (await mine(game)) as { fov: number };
  const { fov: __, ...before } = own as { fov: number };
  expect(after).toEqual(before);
  expect(await kept(game)).toEqual(stored);

  // the page goes away in the middle
  await openRecipe(game, changed.recipe);
  await game.reload();
  expect(await kept(game)).toEqual(stored);
  expect(await game.option('night')).toBe(false);
  expect(await game.option('trees')).toBe(true);
});

test('a file that is broken, newer, invented or no picture says so in a sentence and changes nothing', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await pause(game);
  const { png, recipe } = await save(game);
  const from = await framing(game);
  const own = await mine(game);
  const chunk = async (r: object) => Buffer.from(await (await writeRecipe(blobOf(png), r as PictureRecipe)).arrayBuffer());
  const at = png.indexOf('"version"') < 0 ? Math.floor(png.length / 2) : png.indexOf('"version"');
  const damaged = Buffer.from(png);
  damaged[at] = damaged[at]! ^ 0x55;
  const tell = async (bytes: Uint8Array, problem: string, type?: string) => {
    await drop(game, bytes, type);
    await expect(box(game).getByRole('status')).toHaveText(text(`game.opened.problem.${problem}` as Parameters<typeof text>[0]));
    await expect(opened(game)).toHaveCount(0);
    same(await framing(game), from, problem);
    expect(await mine(game)).toEqual(own);
  };
  await tell(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'not-png', 'image/svg+xml');
  await tell(png.subarray(0, png.length - 40), 'not-png');
  await tell(damaged, 'broken');
  await tell(Buffer.concat([png, Buffer.alloc(65 * 1024 * 1024)]), 'too-large');
  const refused = async (r: object): Promise<string> => {
    const result = await openRecipe(game, r as PictureRecipe);
    if (result.opened) throw new Error('it was opened');
    expect(result.text).toBe(text(`game.opened.problem.${result.problem}` as Parameters<typeof text>[0]));
    return result.problem;
  };
  expect(await refused({ ...recipe, version: 2 })).toBe('newer');
  expect(await refused({ ...recipe, camera: { ...recipe.camera, e: 'https://example.test/' } })).toBe('broken');
  expect(await refused({ hello: '<img src=x onerror=alert(1)>' })).toBe('broken');
  expect(await refused({ ...recipe, camera: { ...recipe.camera, e: recipe.camera.e + 90_000 }, player: { ...recipe.player, e: recipe.player.e + 90_000 } })).toBe('outside');
  expect(await refused({ ...recipe, coordinates: { horizontal: 'local', vertical: 'EGM2008', projection: { kind: 'tmerc', lat0: 1, lon0: 1, e0: 0, n0: 0 } } })).toBe('other-map');
  // a picture whose recipe a network took away
  await tell(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), 'no-recipe');
  expect(await game.vt((vt) => vt.pause.on)).toBe(true);
  // the same recipe again in its file is fine
  await drop(game, await chunk(recipe));
  await expect(opened(game)).toBeVisible();
});

/** The map as an older or a newer build of the same place: the newer one has a tower where the older one has nothing. */
async function version(game: Game, newer: boolean): Promise<void> {
  const at = [FIXTURE_CENTRE.e + 432, FIXTURE_CENTRE.n + 27];
  await game.page.unrouteAll();
  await game.page.route('**/models/landmarks/**', (route) =>
    route.request().url().endsWith('index.json')
      ? route.fulfill({ json: newer ? [{ id: 'new-tower', at, heading: 0, collision: [{ shape: 'box', at: [0, 0], width: 4, length: 4, height: 30 }] }] : [] })
      : route.fulfill({ body: 'no model' }));
  await game.page.route('**/manifest.json*', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    // (the ids of the layers that a build writes)
    for (const b of json.raceBuild ?? []) b.groups = Object.fromEntries(Object.entries(b.groups).map(([k, v]) => [k, `${newer ? 'a' : 'b'}${v}`]));
    await route.fulfill({ response, json });
  });
}

test('two versions of the map with one changed object: the same framing in both directions, and the player is told', async ({ game }) => {
  test.slow();
  for (const newer of [false, true]) {
    await version(game, newer);
    await game.open({ x: 420, y: 20 });
    await game.drive();
    await pause(game);
    const from = await framing(game);
    const then = await save(game);
    await version(game, !newer);
    await game.open({ x: -400, y: 20 });
    const result = await openRecipe(game, then.recipe);
    expect(whats(result)).toEqual(['map']);
    await expect(opened(game)).toContainText(text('game.opened.different.map'));
    same(await framing(game), from, newer ? 'newer to older' : 'older to newer');
    const now = await save(game);
    sameCamera(now.recipe.camera, then.recipe.camera);
    expect(now.recipe.versions.map, 'the version of the map as it is now').not.toEqual(then.recipe.versions.map);
    const other = await differ(game, then.png, now.png);
    expect(other, 'the tower').toBeGreaterThan(0.002);
    expect(other, 'and nothing else').toBeLessThan(0.3);
  }
});

test('the vehicle stays where it was, but not in the ground or above it; a jump stays in the air; the camera never moves', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await game.drive();
  await pause(game);
  const { recipe } = await save(game);
  const from = await framing(game);
  const [car] = recipe.vehicles;
  const show = async (change: Partial<typeof car>, camera: Partial<PictureRecipe['camera']> = {}) => {
    const result = await openRecipe(game, { ...recipe, vehicles: [{ ...car!, ...change }], camera: { ...recipe.camera, ...camera } });
    return { whats: whats(result), height: (await game.vt((vt) => vt.pause.recipe().vehicles[0].height)) as number, framing: await framing(game) };
  };
  const ground = car!.height;
  for (const [change, at, told] of [
    [{}, ground, []],
    [{ height: ground + 0.1 }, ground + 0.1, []],
    [{ height: ground - 3 }, ground, ['vehicle-moved']],
    [{ height: ground + 3 }, ground, ['vehicle-moved']],
    [{ height: ground + 3, grounded: false }, ground + 3, []],
    [{ height: ground - 3, grounded: false }, ground, ['vehicle-moved']],
  ] as const) {
    const r = await show(change);
    expect(r.whats, JSON.stringify(change)).toEqual(told);
    expect(r.height, JSON.stringify(change)).toBeCloseTo(at, 1);
    same(r.framing, from, JSON.stringify(change));
  }
  const below = await show({}, { height: recipe.camera.height - 30 });
  expect(below.whats).toEqual(['camera-below-ground']);
  expect(below.framing[2]).toBeCloseTo(from[2]! - 30, 6);
  // the first house on the north side of the street
  const [e, n] = [FIXTURE_CENTRE.e + 356, FIXTURE_CENTRE.n + 37];
  const inside = await show({}, { e, n, height: fixtureHeight(e, n) + 2 });
  expect(inside.whats).toEqual(['camera-in-building']);
  expect(inside.framing.slice(0, 2)).toEqual([e, n]);
  expect((await show({ model: 'no-such-car' })).whats).toEqual(['vehicle-model']);
  await expect(opened(game)).toContainText(text('game.opened.different.vehicleModel', { name: 'no-such-car' }));
});

test('the window gets another shape: the format that the player chose stays, and the zoom goes on without a jump', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await pause(game);
  const { recipe } = await save(game);
  expect((await openRecipe(game, recipe)).opened).toBe(true);
  const chosen = box(game).locator('[aria-checked=true]');
  await expect(chosen).toHaveText(text('game.picture.screen'));
  await game.press('Digit3');
  await expect(chosen).toHaveText('1:1');
  // (from now on the angle of the window is far over that of a free camera)
  const before = await game.vt((vt) => vt.camera.fov);
  await game.page.setViewportSize({ width: 400, height: 844 });
  await game.until('the camera has the angle of the new window', (vt) => vt.camera.fov > 100);
  expect(before).toBeLessThan(90);
  await expect(chosen).toHaveText('1:1');
  const wide = await game.vt((vt) => vt.camera.fov);
  // (held for some frames: a tap between two of them zooms nothing)
  await game.page.keyboard.press('Equal', { delay: 100 });
  await game.until('it is zoomed', (vt, was) => vt.camera.fov < was, wide);
  expect(await game.vt((vt) => vt.camera.fov), 'without a jump').toBeGreaterThan(95);
});

test('a run in a race waits under the picture and goes on', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await game.drive();
  await pause(game);
  const { recipe } = await save(game);
  game.addRace({ id: 'street', name: 'Street race' });
  await game.open({ x: 420, y: 15 });
  await expect(game.page.locator('#race-prompt')).toContainText('Street race');
  await game.press('Enter');
  await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
  await game.hold('KeyW', 'the clock runs', (vt) => vt.races.run.elapsed > 0 && vt.driving.x > 430);
  await pause(game);
  const run = () => game.vt((vt) => [vt.races.racing, vt.races.run.elapsed, vt.driving.x, vt.driving.z, vt.driving.speedKmh]);
  const before = await run();
  expect((await openRecipe(game, recipe)).opened).toBe(true);
  await game.page.waitForTimeout(700);
  expect(await run()).toEqual(before);
  await opened(game).getByRole('button', { name: text('game.opened.close') }).click();
  await game.until('the game goes on', (vt) => !vt.pause.on);
  expect(await game.vt((vt) => vt.races.racing)).toBe(true);
  await game.hold('KeyW', 'the run goes on', (vt) => vt.driving.x > 520);
});

test('the changes of the picture show in place of the own ones, which are back after it', async ({ game }) => {
  const [e, n] = [FIXTURE_CENTRE.e, FIXTURE_CENTRE.n];
  const bench = (x: number) => ({ kind: 'object' as const, type: 'bench', at: [e + x, n + 26] as const, heading: 0, size: [1.8, 0.6] as const });
  game.put('objects', { format: OBJECTS_FORMAT, version: OBJECTS_VERSION, id: 'lv95', revision: 'r1', items: [{ ...bench(430), id: 'own' }] } as never);
  // the single tree at (30, -40) of the test map, taken away by the player
  game.put('removals', { ...emptyDoc('tree'), records: [newRemoval({ kind: 'tree', scope: 'map', e: e + 30, n: n - 40, tree: { species: 'broadleaf', scale: 1, rank: 0.5, grid: [0, 0] }, label: 'Tree' } as never, new Date('2020-01-02T00:00:00Z'))] } as never);
  await game.open({ x: 22, y: -40 });
  const now = () => game.vt((vt) => ({ objects: vt.objects?.drawnItems.map((o: { at: number[] }) => o.at[0]) ?? [], trunks: vt.trunksNear(30, 40, 3).length }));
  await expect.poll(now).toEqual({ objects: [e + 430], trunks: 0 });
  await pause(game);
  const { recipe } = await save(game);
  expect(recipe.world.objects).toHaveLength(1);
  expect(recipe.world.removed.trees).toHaveLength(1);
  const stored = await kept(game);
  const other = { ...recipe, world: { ...recipe.world, objects: [bench(440), bench(450)], removed: { trees: [], buildings: [] } } };
  expect(whats(await openRecipe(game, other as unknown as PictureRecipe))).toEqual([]);
  await expect.poll(now).toEqual({ objects: [e + 440, e + 450], trunks: 1 });
  expect((await game.vt((vt) => vt.pause.recipe().world)) as PictureRecipe['world']).toEqual(other.world);
  await opened(game).getByRole('button', { name: text('game.opened.close') }).click();
  await game.until('the game goes on', (vt) => !vt.pause.on);
  await expect.poll(now).toEqual({ objects: [e + 430], trunks: 0 });
  expect(await kept(game)).toEqual(stored);
});
