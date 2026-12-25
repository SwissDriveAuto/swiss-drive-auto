/** The extra objects of the example host (examples/custom-host), a fountain and a preview, and its entries of the menu. It has a server of its own. */
import { expect, test } from '@playwright/test';
import path from 'node:path';
import { build, preview } from 'vite';
import { viewerPackages } from '../package-server.ts';
import { gate, STAMP, text, type Vt } from './game.ts';
import { freePorts, SOFTWARE, TEST_DIR } from './places.ts';
import { newRace } from '../src/race-model.ts';

const root = path.resolve(import.meta.dirname, '../../examples/custom-host');

test('a host shows a fountain and a preview; the preview says so, and is gone during a race', async ({ page }, info) => {
  const outDir = path.join(TEST_DIR, 'example');
  await build({ root, configFile: path.join(root, 'vite.config.ts'), logLevel: 'error', build: { outDir, emptyOutDir: true } });
  const port = await freePorts(1);
  const server = await preview({ configFile: false, root, logLevel: 'warn', plugins: [viewerPackages({ map: path.join(TEST_DIR, 'map') })], build: { outDir }, preview: { host: '127.0.0.1', port, strictPort: true } });
  // no real gamepad of this computer (game.ts)
  await page.addInitScript(() => void (navigator.getGamepads = () => [null, null, null, null]));
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const models: string[] = [];
  page.on('request', (r) => r.url().endsWith('.glb') && r.url().includes('/assets/') && models.push(r.url()));
  const vt = <R,>(fn: (vt: Vt) => R | Promise<R>): Promise<R> => page.evaluate(`(${fn.toString()})(window.example.handle.debug)`) as Promise<R>;
  const shown = (): Promise<string[]> => page.evaluate(() => (window as unknown as { example: Vt }).example.handle.shownExtraObjects().map((o: { id: string }) => o.id).sort());
  const timeout = SOFTWARE ? 80_000 : 20_000;
  const open = async (): Promise<void> => {
    await page.waitForFunction(() => 'example' in window);
    await vt((v) => v.ready);
    await page.getByRole('button', { name: 'Start playing' }).click();
    await expect.poll(shown, { timeout }).toEqual(['fountain', 'fountain-preview']);
  };
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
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
    expect(await page.evaluate(() => (window as unknown as { example: Vt }).example.pictures.map((p: Vt) => [p.blob.type, p.format, p.width, p.height, p.view.version]))).toEqual([['image/png', '1:1', 1080, 1080, 1]]);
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
    await expect(entries).toHaveText(['Profile', text('game.settingsButton.label'), text('credits.title'), text('game.pause.title'), 'How to play']);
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
    await races.getByRole('tab', { name: text('races.tab.mine') }).click();
    await races.getByRole('checkbox', { name: text('races.filter.area') }).uncheck();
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
