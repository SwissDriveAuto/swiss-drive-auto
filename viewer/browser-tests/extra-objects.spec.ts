/** The extra objects of the example host (examples/custom-host), a fountain and a preview, and its entries of the menu. It has a server of its own. */
import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { BoxGeometry, Vector3 } from 'three';
import { build, preview, type Plugin } from 'vite';
import { FIXTURE_CENTRE } from '../../tools/map/test-helpers.ts';
import { MakeNode, writeGlb } from '../../tools/object/write-glb.ts';
import { viewerPackages } from '../package-server.ts';
import { gate, STAMP, text, type Vt } from './game.ts';
import { freePorts, SOFTWARE, TEST_DIR } from './places.ts';
import { newRace } from '../src/race-model.ts';

const root = path.resolve(import.meta.dirname, '../../examples/custom-host');

/** Builds the example host (with `plugins`, which can change it) and serves it with the test map; `open` waits for the game and both fountains. */
async function exampleHost(page: Page, plugins: Plugin[] = []) {
  const port = await freePorts(1);
  // (the tests run at the same time)
  const outDir = path.join(TEST_DIR, `example-${port}`);
  await build({ root, configFile: path.join(root, 'vite.config.ts'), logLevel: 'error', plugins, build: { outDir, emptyOutDir: true } });
  const server = await preview({ configFile: false, root, logLevel: 'warn', plugins: [viewerPackages({ map: path.join(TEST_DIR, 'map') })], build: { outDir }, preview: { host: '127.0.0.1', port, strictPort: true } });
  // no real gamepad of this computer (game.ts)
  await page.addInitScript(() => void (navigator.getGamepads = () => [null, null, null, null]));
  const vt = <R,>(fn: (vt: Vt) => R | Promise<R>): Promise<R> => page.evaluate(`(${fn.toString()})(window.example.handle.debug)`) as Promise<R>;
  const shown = (): Promise<string[]> => page.evaluate(() => (window as unknown as { example: Vt }).example.handle.shownExtraObjects().map((o: { id: string }) => o.id).sort());
  const timeout = SOFTWARE ? 80_000 : 20_000;
  const open = async (): Promise<void> => {
    await page.waitForFunction(() => 'example' in window);
    await vt((v) => v.ready);
    await page.getByRole('button', { name: 'Start playing' }).click();
    // the card lets the keys go in its `close` event, which comes a little after the click
    await expect(page.locator('#game')).not.toHaveClass(/input-held/);
    await expect.poll(shown, { timeout }).toEqual(['fountain', 'fountain-preview']);
  };
  return { server, url: `http://127.0.0.1:${port}/`, vt, shown, open, timeout };
}

test('a host shows a fountain and a preview; the preview says so, and is gone during a race', async ({ page }, info) => {
  const { server, url, vt, shown, open, timeout } = await exampleHost(page);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const models: string[] = [];
  page.on('request', (r) => r.url().endsWith('.glb') && r.url().includes('/assets/') && models.push(r.url()));
  try {
    await page.goto(url);
    await open();
    const mark = page.locator('#preview-mark');
    await expect(mark).toHaveText(text('game.preview', { name: 'New wooden fountain' }));
    await page.screenshot({ path: info.outputPath('extra-objects.png') });

    const menuButton = page.locator('#settings-button');
    // a picture of the pause goes to the host with its button
    await page.keyboard.press('KeyJ');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Digit3');
    await page.locator('#pause-picture').getByRole('button', { name: 'Share' }).click();
    await expect(page.locator('#pause-picture').getByRole('button', { name: 'Shared 1' })).toBeEnabled({ timeout });
    expect(await page.evaluate(() => (window as unknown as { example: Vt }).example.pictures.map((p: Vt) => [p.blob.type, p.format, p.width, p.height, p.recipe.version]))).toEqual([['image/png', '1:1', 1080, 1080, 1]]);
    await page.screenshot({ path: info.outputPath('pause-picture.png') });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(menuButton).toBeVisible();

    // its author and its licence are on the page of the credits
    const entries = page.locator('#game-menu').getByRole('menuitem');
    await menuButton.click();
    await entries.filter({ hasText: text('credits.title') }).click();
    await expect(page.locator('.credits-top svg'), 'the sign of the host').toBeVisible();
    expect((await page.locator('.credits-top svg').boundingBox())!.height).toBeLessThanOrEqual(120);
    await expect(page.locator('.credits-works', { hasText: text('credits.works.objects') }).locator('li').last()).toContainText('New wooden fountain');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Comma');
    // the host has the settings without export and import (`features.settingsFile`)
    await expect(page.locator('.settings-foot').getByRole('button')).toHaveText([text('settings.foot.resetAll')]);
    await page.keyboard.press('Escape');

    // the host's action is the last entry of the menu: it opens the card, with the mouse and the keyboard (`menu.actions`)
    const card = page.locator('dialog', { hasText: 'example host' });
    await menuButton.click();
    await expect(entries).toHaveText(['Profile', text('game.settingsButton.label'), text('credits.title'), text('game.split.title'), text('game.pause.title'), 'How to play']);
    await page.screenshot({ path: info.outputPath('menu.png') });
    await entries.last().click();
    await expect(card).toBeVisible();
    await expect(page.locator('#game-menu')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    await menuButton.focus();
    for (const key of ['Enter', 'End', 'Enter']) await page.keyboard.press(key);
    await expect(card).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    await expect(page.locator('#settings')).toBeHidden();

    // the same menu on the map: the host's action works there too, and Escape closes only the card
    await page.keyboard.press('KeyM');
    await page.locator('#map-screen .map-menu-button').click();
    await expect(entries).toHaveText(['Profile', text('game.settingsButton.label'), text('credits.title'), 'How to play']);
    await entries.last().click();
    await expect(card).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    await expect(page.locator('#map-screen')).toBeVisible();
    await page.keyboard.press('KeyM');
    await expect(page.locator('#map-screen')).toBeHidden();

    const race = { ...newRace('Street race', STAMP, new Date('2020-01-02T00:00:00Z')), id: 'street', start: gate(420), checkpoints: [gate(500)], finish: gate(640) };
    await page.evaluate(async (doc) => {
      const { races, startRace } = (window as unknown as { example: Vt }).example.handle.debug;
      await races.addShared(doc);
      await startRace(doc.id);
    }, race);
    await expect.poll(() => vt((v) => v.races.racing), { timeout }).toBe(true);
    await expect.poll(shown, { timeout }).toEqual(['fountain']);
    await expect(mark).toBeHidden();
    await vt((v) => v.races.abort());
    await expect.poll(shown, { timeout }).toEqual(['fountain', 'fountain-preview']);
    await expect(mark).toBeVisible();

    // the host's button of a race: first in the race's row and at the right of the race's name in the editor, until it is used (`place: 'first'`)
    await vt(async (v) => {
      for (const [name, finish] of [['Whole race', true], ['Race without an end', false], ['Third race', true]] as const) {
        await v.races.create(name);
        v.races.editor.setStart({ x: 420, z: 0, yaw: 0 });
        if (finish) v.races.editor.setFinish({ x: 460, z: 0, yaw: 0 });
        await v.races.save();
        v.races.closeEditor();
      }
    });
    await page.keyboard.press('KeyM');
    await page.locator('.map-races-button').click();
    const races = page.locator('.map-races');
    // the host's list of public races: all of them, and with "This area" those that start on the map on screen
    const areaBox = races.getByRole('checkbox', { name: text('races.filter.area') });
    await races.getByRole('tab', { name: 'Public races' }).click();
    await expect(areaBox).not.toBeChecked();
    await expect(races.locator('.race-table tbody tr')).toHaveText([/In the middle/, /In the west/, /In the east/, /Not finished/]);
    await vt((v) => {
      v.nav.map.show(0, 0);
      v.nav.map.zoom(1 / v.nav.map.state.mpp);
    });
    await areaBox.check();
    await expect(races.locator('.race-table tbody tr')).toHaveText([/In the middle/]);
    await races.getByRole('tab', { name: text('races.tab.mine') }).click();
    await areaBox.uncheck();
    const row = (name: string) => races.locator('.race-table tbody tr', { hasText: name });
    const hello = (name: string) => row(name).getByRole('button', { name: 'Hello' });
    await expect(row('Whole race').locator('.race-actions button').first()).toHaveText('Hello');
    await expect(row('Whole race').locator('.race-actions button').nth(1)).toHaveClass(/race-start-button/);
    await expect(hello('Whole race').locator('svg')).toBeVisible();
    const glow = (name: string) => hello(name).evaluate((b) => getComputedStyle(b, '::after').animationName);
    expect(await glow('Whole race')).toBe('race-glow');
    await expect(hello('Race without an end')).toBeDisabled();
    expect(await glow('Race without an end')).toBe('none');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await glow('Whole race'), 'less motion: the border stays, nothing moves').toBe('none');
    expect(await hello('Whole race').evaluate((b) => getComputedStyle(b).borderTopColor)).toBe('rgb(255, 210, 26)');
    await page.emulateMedia({ reducedMotion: null });
    await page.screenshot({ path: info.outputPath('row-button.png') });
    await page.setViewportSize({ width: 360, height: 740 });
    const fits = await races.evaluate((panel) => [...panel.querySelectorAll('.race-table button')].every((b) => b.getBoundingClientRect().right <= panel.getBoundingClientRect().right));
    expect(fits, 'the buttons stay inside the panel of a phone').toBe(true);
    await page.screenshot({ path: info.outputPath('row-button-phone.png') });
    await page.setViewportSize({ width: 1280, height: 720 });
    await hello('Whole race').click();
    await expect(hello('Whole race')).toHaveCount(0);
    await row('Whole race').locator('.race-title').click();
    await expect(races.locator('.race-picked').getByRole('button', { name: 'A button from the example host' }), 'in the box as before').toBeVisible();
    // in the editor: only while the race is saved as it is
    await row('Third race').locator('.race-title').click();
    await races.locator('.race-picked').getByRole('button', { name: text('races.button.editTip') }).click();
    const inEditor = races.locator('.race-edit').getByRole('button', { name: 'Hello' });
    await expect(inEditor).toBeVisible();
    await vt((v) => v.races.editor.setDefaultWidth(20));
    await expect(inEditor).toHaveCount(0);
    await races.getByRole('button', { name: text('races.button.save'), exact: true }).click();
    await expect(inEditor).toBeVisible();
    // a long name is cut, the button keeps its size at the right of the line; also on a phone
    const size = async () => (await inEditor.boundingBox())!;
    const before = await size();
    await vt((v) => v.races.rename(v.races.editor.race.id, 'A race with a very long name that no panel of the map can show'));
    await races.getByRole('button', { name: text('races.button.save'), exact: true }).click(); // a new name is a change like the others
    await expect(inEditor).toBeVisible();
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 740 });
      await expect(races.locator('.race-name-head')).toBeVisible();
      const now = await size();
      expect([Math.round(now.width), Math.round(now.height)], `the button at ${width} px`).toEqual([Math.round(before.width), Math.round(before.height)]);
      const line = (await races.locator('.race-name-row').boundingBox())!;
      expect(Math.abs(line.x + line.width - now.x - now.width), 'at the right end of the line').toBeLessThan(2);
      expect(await races.locator('.race-name-head').evaluate((h) => h.scrollWidth > h.clientWidth), 'the name is cut').toBe(true);
      await page.screenshot({ path: info.outputPath(`editor-button-${width}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await inEditor.click();
    await expect(inEditor).toHaveCount(0);
    await vt((v) => v.races.closeEditor());
    await page.keyboard.press('KeyM');

    // the model of the fountain stays in the browser: only the preview is asked for again
    models.length = 0;
    await page.reload();
    await open();
    expect(models.length).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});

test('a plugin shows a new version in the place of the old one, hears how each race ends, and moves the player', async ({ page }) => {
  const { server, url, vt, shown, open, timeout } = await exampleHost(page);
  const example = <R,>(fn: (e: any) => R | Promise<R>): Promise<R> => page.evaluate(`(${fn.toString()})(window.example)`) as Promise<R>;
  /** The new fountain is drawn, and the old one is solid. */
  const now = (): Promise<[boolean, boolean]> =>
    vt((v) => {
      const s = v.worldStreamer;
      const drawn = s.landmarks.extrasShown(0, 0, true).map((o: { id: string }) => o.id);
      return [drawn.includes('fountain-new'), v.teleportQueries.blocked(-3, -12)] as [boolean, boolean];
    });
  try {
    // the buildings of a place 750 m away, behind the player, do not come before the test asks for them
    let release = (): void => undefined;
    const asked = new Promise<void>((r) => (release = r));
    await page.route('**/map/buildings/3_2.glb', async (route) => {
      await asked;
      await route.continue().catch(() => undefined);
    });
    await page.goto(url);
    await open();
    const section = async () => {
      await page.keyboard.press('Comma');
      await page.locator('#settings').getByRole('tab', { name: 'Example host' }).click();
      return page.locator('#settings');
    };
    expect(await now()).toEqual([false, true]);
    await (await section()).getByRole('button', { name: 'Show the new fountain' }).click();
    await page.keyboard.press('Escape');
    await expect.poll(now, { timeout }).toEqual([true, false]);
    expect(await shown(), 'the old one is gone').toEqual(['fountain-preview']);

    // every way to end a race, each heard once
    const reasons = () => example((e) => e.aborted.map((a: { reason: string }) => a.reason));
    const doc = (id: string) => ({ ...newRace(id, STAMP, new Date('2020-01-02T00:00:00Z')), id, start: gate(420), checkpoints: [gate(500)], finish: gate(640) });
    await page.evaluate(async (docs) => {
      for (const d of docs) await (window as unknown as { example: Vt }).example.handle.debug.races.addShared(d);
    }, [doc('street'), doc('second')]);
    const start = async (id = 'street') => {
      await page.evaluate((i) => (window as unknown as { example: Vt }).example.handle.debug.startRace(i), id);
      await expect.poll(() => page.evaluate((i) => (window as unknown as { example: Vt }).example.handle.debug.races.run?.race.id === i, id), { timeout }).toBe(true);
    };
    await start();
    await expect.poll(now, { timeout }).toEqual([false, true]);
    expect(await reasons()).toEqual([]);
    await vt((v) => v.races.restart());
    await expect.poll(() => vt((v) => v.races.racing), { timeout }).toBe(true);
    expect(await reasons()).toEqual(['restart']);
    await start('second');
    expect(await reasons()).toEqual(['restart', 'other-run']);
    await vt((v) => v.races.abort());
    await start();
    await page.keyboard.press('KeyV');
    await expect.poll(reasons, { timeout }).toEqual(['restart', 'other-run', 'given-up', 'left-vehicle']);
    await start();
    await example((e) => e.context.races.removeShared('street'));
    expect((await reasons()).slice(4)).toEqual(['race-changed']);

    // a finish is no such end, also when the player leaves its summary
    await start('second');
    await vt((v) => {
      const a = v.races.active;
      a.run.state = 'finished';
      v.races.finish(a, 12);
      v.races.abort('');
    });
    await expect.poll(() => example((e) => e.finishes.length), { timeout }).toBe(1);
    expect((await reasons()).length).toBe(5);

    // a refused teleport leaves the race alone; one that goes ends it. Its place is not loaded yet
    await start('second');
    const go = (east: number, north: number) => page.evaluate(([x, y]) => {
      const { context, handle } = (window as unknown as { example: Vt }).example;
      const { e0, n0 } = handle.debug.worldStreamer.manifest.origin;
      return context.teleport({ e: e0 + x!, n: n0 + y!, label: 'The old mill', heading: 90 });
    }, [east, north]);
    expect(await go(50_000, 0)).toBe(false);
    await expect(page.locator('#message')).toContainText(text('map.noMap', { place: 'The old mill' }));
    expect(await vt((v) => v.races.racing)).toBe(true);
    expect(await example((e) => e.context.playing())).toBe('race');
    const loaded = () => vt((v) => v.worldStreamer.readyAt(700, 250));
    expect(await loaded(), 'its buildings are missing').toBe(false);
    setTimeout(release, 1500);
    await page.keyboard.press('Comma');
    expect(await go(700, -250)).toBe(true);
    await expect(page.locator('#settings')).toBeHidden();
    expect((await reasons()).slice(5)).toEqual(['teleport']);
    const at = await example((e) => {
      const { e0, n0 } = e.handle.debug.worldStreamer.manifest.origin;
      const p = e.context.position();
      return [p.e - e0, p.n - n0];
    });
    expect(Math.abs(at[0]! - 700), 'at that place, a street away at most').toBeLessThan(30);
    expect(await loaded()).toBe(true);

    // to one object, out of the car and flying: on foot beside it, looking at it
    await page.keyboard.press('KeyV');
    await expect.poll(() => vt((v) => v.driving.active)).toBe(false);
    await vt((v) => void (v.walker.fly = true));
    const beside = await example(async (e) => {
      const { e0, n0 } = e.handle.debug.worldStreamer.manifest.origin;
      const there = await e.context.teleport({ e: e0 + 700, n: n0 - 250, heading: 90, object: { size: { width: 2, length: 1, height: 1 } } });
      const p = e.context.position();
      const [east, north] = [e0 + 700 - p.e, n0 - 250 - p.n];
      const turn = ((Math.atan2(east, north) + e.handle.debug.camera.parent.rotation.y) * 180) / Math.PI;
      return { there, fly: e.handle.debug.walker.fly, away: Math.hypot(east, north), off: Math.abs((((turn % 360) + 540) % 360) - 180) };
    });
    expect([beside.there, beside.fly]).toEqual([true, false]);
    expect(beside.away).toBeGreaterThan(1.5);
    expect(beside.away).toBeLessThan(10);
    expect(beside.off, 'it looks at the object').toBeLessThan(2);

    // back to the fountain; the old one again
    await (await section()).getByRole('button', { name: 'Go to the fountain' }).click();
    await expect.poll(now, { timeout }).toEqual([true, false]);
    await (await section()).getByRole('button', { name: 'Show the old fountain' }).click();
    await expect.poll(now, { timeout }).toEqual([false, true]);
  } finally {
    await server.close();
  }
});

test('a preview of a building takes the place of the building object under it, and not in a race', async ({ page }) => {
  // the first fountain of the example host as a building
  const asBuilding: Plugin = {
    name: 'fountain-as-building',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('custom-host/main.ts')) return undefined;
      const changed = code.replace("id: 'fountain', place", "id: 'fountain', kind: 'structure', place");
      if (changed === code) throw new Error('the fountain of the example host is written in another way');
      return changed;
    },
  };
  const { server, url, vt, open, timeout } = await exampleHost(page, [asBuilding]);
  /** What is drawn of the two, and whether the old one is solid. */
  const now = () =>
    vt((v) => {
      const drawn = v.worldStreamer.landmarks.extrasShown(0, 0, true).map((o: { id: string }) => o.id);
      return [...['fountain', 'own-new'].filter((id) => drawn.includes(id)), v.teleportQueries.blocked(-3, -12) ? 'solid' : 'open'];
    });
  const until = (what: string, state: string[]) => expect.poll(now, { message: what, timeout }).toEqual(state);
  /** The preview, so many metres east of the old one; undefined: none. */
  const show = (east?: number) =>
    page.evaluate((east) => {
      const { context, handle } = (window as unknown as { example: Vt }).example;
      const old = (window as unknown as { old: Vt }).old ??= handle.shownExtraObjects().find((o: { id: string }) => o.id === 'fountain');
      const [e, n] = old.place.at;
      context.objects.show(east === undefined ? [] : [{ ...old, id: 'own-new', collision: 'none', hidesBuildings: true, place: { ...old.place, at: [e + east, n] } }]);
    }, east);
  try {
    await page.goto(url);
    await open();
    await until('only the old one', ['fountain', 'solid']);
    const kept = await vt((v) => v.worldStreamer.landmarks.root.children.flatMap((root: Vt) => root.children.map((m: Vt) => m.material.customProgramCacheKey().includes('vt-garage-room-ramps'))));
    expect(kept.length > 0 && kept.every(Boolean), 'no part of a model is drawn in the rooms and ramps of a garage below it').toBe(true);
    await show(0);
    await until('the preview in its place', ['own-new', 'open']);
    await show(20);
    await until('the preview beside it', ['fountain', 'own-new', 'solid']);
    await show(0);
    await until('the preview in its place again', ['own-new', 'open']);

    const race = { ...newRace('Street race', STAMP, new Date('2020-01-02T00:00:00Z')), id: 'street', start: gate(420), checkpoints: [gate(500)], finish: gate(640) };
    await page.evaluate(async (doc) => {
      const { races, startRace } = (window as unknown as { example: Vt }).example.handle.debug;
      await races.addShared(doc);
      await startRace(doc.id);
    }, race);
    await expect.poll(() => vt((v) => v.races.racing), { timeout }).toBe(true);
    expect(await now(), 'from the start of the race').toEqual(['fountain', 'solid']);
    await vt((v) => v.races.abort());
    await until('after the race', ['own-new', 'open']);
    await show();
    await until('the preview is closed', ['fountain', 'solid']);
  } finally {
    await server.close();
  }
});

test('an own object hides the plain house that it stands on, also while it is moved and at the edge of two tiles, and not in a race', async ({ page }, info) => {
  const { server, url, vt, open, timeout } = await exampleHost(page);
  /** A red block, with its hash. */
  const block = (width: number, length: number, height: number) => {
    const node = new MakeNode('block', new Vector3());
    const g = new BoxGeometry(width, height, length).translate(0, height / 2, 0);
    g.deleteAttribute('uv');
    node.surface('stone', g);
    const glb = Buffer.from(writeGlb([node], { stone: { colour: 0xcc2222 } }, 'test'));
    return { glb, size: { width, length, height }, sha256: createHash('sha256').update(glb).digest('hex') };
  };
  // the houses of the street (make-map.ts) are 12 m wide and 10 m long, every 40 m; two tiles meet at x = 500
  const models = { small: block(5, 4, 4), long: block(52, 8, 3) };
  type Name = keyof typeof models;
  await page.route('**/own-*.glb', (route) => route.fulfill({ body: models[/own-(\w+)\.glb/.exec(route.request().url())![1] as Name].glb, contentType: 'model/gltf-binary' }));
  const object = (name: Name, x: number, y: number, more: object = {}) => {
    const { size, sha256 } = models[name];
    return { id: 'own-house', kind: 'landmark', name: 'My house', author: 'A test', licence: 'CC0-1.0', sources: [], collision: 'none', size, sha256, model: `own-${name}.glb`, place: { map: 'lv95', at: [FIXTURE_CENTRE.e + x, FIXTURE_CENTRE.n + y], heading: 0 }, hidesBuildings: true, ...more };
  };
  const show = (list: object[]) => page.evaluate((l) => (window as unknown as { example: Vt }).example.context.objects.show(l), list);
  const under = (): Promise<{ id: string; at: number[]; size: number[]; height: number; share: number }[] | undefined> => page.evaluate(() => (window as unknown as { example: Vt }).example.context.objects.buildingsUnder('own-house'));
  /** Whether the own object is drawn, and which of the houses on the north side at x = 430, 470 and 510 are. */
  const drawn = () =>
    vt((v) => {
      const s = v.worldStreamer;
      const houses = [436, 476, 516].map((x) => {
        const b = s.buildingAt(x, -37);
        const it = b && s.items.get(`buildings:${b.tile}`);
        if (!it) return undefined;
        const [first, count] = it.extras.buildings[b.index].walls;
        const index = it.walls.geometry.index;
        return Array.from({ length: count }, (_, k) => first + k).some((k) => index.getX(k * 3) !== index.getX(k * 3 + 1));
      });
      return [s.landmarks.ownRoot('own-house')?.visible ?? false, ...houses];
    });
  const until = (what: string, state: (boolean | undefined)[]) => expect.poll(drawn, { message: what, timeout }).toEqual(state);
  try {
    await page.goto(url);
    await open();
    await vt((v) => {
      v.walker.fly = true;
      v.walker.position.set(476, v.worldStreamer.terrainHeightAt(476, -5) + 12, -5);
      v.setView(0, -0.3);
    });
    await until('the plain houses', [false, true, true, true]);
    await show([object('small', 476, 37, { hidesBuildings: false })]);
    await until('inside the plain house', [true, true, true, true]);
    await page.screenshot({ path: info.outputPath('hidden-inside.png') });
    await show([object('small', 476, 37)]);
    await until('only its own house goes', [true, true, false, true]);
    await page.screenshot({ path: info.outputPath('own-house.png') });
    const list = (await under())!;
    expect(list).toHaveLength(1);
    const [house] = list;
    expect([house!.at[0]! - FIXTURE_CENTRE.e, house!.at[1]! - FIXTURE_CENTRE.n, ...house!.size, house!.height].map(Math.round)).toEqual([476, 37, 12, 10, 8]);
    expect(Math.abs(house!.share - 20 / 120)).toBeLessThan(0.02);

    // with the tool that moves it: the house is back while it is still open
    await page.evaluate(() => {
      const w = window as unknown as { example: Vt };
      w.example.moved = w.example.context.objects.move('own-house', async () => undefined);
    });
    await expect(page.locator('#object-place')).toBeVisible();
    await page.keyboard.down('ArrowRight');
    await until('it was moved away', [true, true, true, true]);
    await page.keyboard.up('ArrowRight');
    await expect(page.locator('#object-place')).toBeVisible();
    expect(await under()).toEqual([]);
    await page.keyboard.press('Escape');
    await page.locator('.confirm-dialog').getByRole('button', { name: text('game.confirm.yes') }).click();
    await until('back at its first place', [true, true, false, true]);

    // two houses in two tiles
    await show([object('long', 496, 37)]);
    await until('both houses', [true, true, false, false]);
    expect((await under())!.map((b) => Math.round(b.at[0]! - FIXTURE_CENTRE.e)).sort()).toEqual([476, 516]);
    await page.screenshot({ path: info.outputPath('two-tiles.png') });

    const race = { ...newRace('Street race', STAMP, new Date('2020-01-02T00:00:00Z')), id: 'street', start: gate(420), checkpoints: [gate(500)], finish: gate(640) };
    await page.evaluate(async (doc) => {
      const { races, startRace } = (window as unknown as { example: Vt }).example.handle.debug;
      await races.addShared(doc);
      await startRace(doc.id);
    }, race);
    await expect.poll(() => vt((v) => v.races.racing), { timeout }).toBe(true);
    await until('all plain in a race', [false, true, true, true]);
    expect(await under()).toBeUndefined();
    await vt((v) => v.races.abort());
    await until('after the race', [true, true, false, false]);
    await show([]);
    await until('it is gone', [false, true, true, true]);
  } finally {
    await server.close();
  }
});
