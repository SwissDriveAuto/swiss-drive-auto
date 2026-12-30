import { readFileSync } from 'node:fs';
import { settings as german } from '../src/i18n/de/settings.ts';
import { DEFAULT_OPTIONS, OPTION_RANGES, type Options } from '../src/settings.ts';
import { expect, test, text } from './game.ts';

/** What a new player starts with: the engine's defaults, and the car of this app (main.ts). */
const STANDARD: Options = { ...DEFAULT_OPTIONS, carModel: 'ghepardo' };

const TABS = ['settings.tab.graphics', 'settings.tab.driving', 'settings.tab.world', 'settings.tab.keys', 'settings.tab.pad'] as const;

test.describe('settings', () => {
  test('each option is kept for the next visit, and "Reset all" sets it back', { tag: '@core' }, async ({ game }) => {
    // the longest test: each option of every page, one after the other
    test.slow();
    await game.open(undefined, { quality: '' });
    // the options that only other options, keys or packs can change have no control of their own
    const changed: Partial<Record<keyof Options, unknown>> = {};
    // the lightest picture first, so the rest is quick; the sound and the race starts last: off, they block their own options
    const last = ['opt-showRaceStarts', 'opt-sound'];
    for (const tab of TABS) {
      const page = await game.settings(text(tab));
      const ids = await page.locator('.settings-body [id^="opt-"]:not(#opt-language)').evaluateAll((l) => l.map((e) => e.id));
      for (const id of [...ids.filter((i) => !last.includes(i)), ...ids.filter((i) => last.includes(i))]) {
        const key = id.slice(4) as keyof Options;
        const control = page.locator(`#${id}`);
        const range = OPTION_RANGES[key];
        if (range === 'boolean') {
          await control.click();
          changed[key] = !STANDARD[key];
        } else if (range === 'colour') {
          await control.click();
          await page.locator(`#${id}-picker`).fill('#ffe000');
          changed[key] = 0xffe000;
        } else if (range === 'id') {
          const other = await control.evaluate((e, now) => [...(e as HTMLSelectElement).options].map((o) => o.value).find((v) => v !== now)!, String(STANDARD[key]));
          await control.selectOption(other);
          changed[key] = other;
        } else {
          const choices = await control.evaluate((e) => (e instanceof HTMLSelectElement ? [...e.options].map((o) => o.value) : undefined));
          const value = choices ? choices.find((v) => v !== String(STANDARD[key])) : String(STANDARD[key] === range.min ? range.max : range.min);
          if (value === undefined) continue;
          await (choices ? control.selectOption(value) : control.fill(value));
          changed[key] = Number(value);
        }
        expect.soft(await game.option(key), `${key} acts at once`).toBe(changed[key]);
      }
    }
    expect(Object.keys(changed).length, 'options found on the pages').toBeGreaterThan(30);
    expect(await game.savedOptions()).toEqual(changed);
    await game.reload();
    for (const [key, value] of Object.entries(changed)) expect.soft(await game.option(key as keyof Options), `${key} after loading again`).toBe(value);
    const page = await game.settings(text('settings.tab.world'));
    await expect(page.locator('#opt-night')).toBeChecked();
    await page.getByRole('button', { name: text('settings.foot.resetAll') }).click();
    await page.locator('.settings-dialog').getByRole('button', { name: text('settings.cancel') }).click();
    expect(await game.option('night'), 'Cancel keeps the settings').toBe(true);
    await page.getByRole('button', { name: text('settings.foot.resetAll') }).click();
    await page.locator('.settings-dialog').getByRole('button', { name: text('settings.reset.confirm') }).click();
    expect(await game.savedOptions(), 'Reset all').toEqual({});
  });

  test('the engine of the go-kart changes at once, also while it drives with the settings open', async ({ game }) => {
    await game.open({ x: 420, y: 20, heading: 90 });
    for (const _ of ['bike', 'kart']) await game.press('F3');
    await game.drive();
    await game.driveUntil('it is fast', 60, (vt) => vt.driving.speedKmh > 40);
    const page = await game.settings(text('settings.tab.driving'));
    const engine = page.locator('#opt-kartSound');
    await expect(engine.locator('option')).toHaveText([text('game.sound.builtin.kartCalm'), text('game.sound.builtin.kart'), /Two-stroke with gears/, /Rental kart/]);
    await expect(engine, 'the calm one is the default').toHaveValue('0');
    // its recordings load only when the engine is built: the go-kart is heard with the settings open
    const loop = game.page.waitForRequest(/fs-kart-4stroke/);
    await engine.selectOption('3');
    await loop;
    expect(await game.savedOptions()).toMatchObject({ kartSound: 3 });
  });

  test('"default" sets one option back', async ({ game }) => {
    await game.open();
    const page = await game.settings(text('settings.tab.world'));
    await page.locator('#opt-flySpeed').fill('300');
    expect(await game.option('flySpeed')).toBe(300);
    await page.locator('[data-key="opt-flySpeed:d"]').click();
    expect(await game.option('flySpeed')).toBe(DEFAULT_OPTIONS.flySpeed);
  });

  test('a colour shows as that of the model until one is chosen, and goes back to it', async ({ game }) => {
    await game.open();
    const page = await game.settings(text('settings.tab.driving'));
    const bike = page.locator('#opt-bikePaint-picker');
    await page.locator('#opt-bikePaint').click();
    await expect(bike).toHaveValue('#1f5fd8');
    await page.locator('#opt-bikeModel').selectOption('naked');
    await expect(bike, 'the colour of the other motorbike').toHaveValue('#c4141a');
    await bike.fill('#000000');
    expect(await game.option('bikePaint')).toBe(0);
    await page.locator('[data-key="opt-bikePaint:d"]').click();
    await expect(bike).toHaveValue('#c4141a');
    expect(await game.savedOptions()).toEqual({ bikeModel: 'naked' });
  });

  test('an option in the address counts for one visit and is not saved', async ({ game }) => {
    await game.open(undefined, { quality: 'low', mouseLook: '2', invertY: '1' });
    const page = await game.settings(text('settings.tab.keys'));
    await expect(page.locator('#opt-mouseLook')).toHaveValue('2');
    await expect(page.locator('#opt-mouseLook')).toBeDisabled();
    expect(await game.vt((vt) => vt.quality)).toBe('low');
    expect(await game.savedOptions()).toEqual({});
    await game.open(undefined, {});
    expect(await game.option('mouseLook')).toBe(1);
  });

  test('a new key for an action: press, cancel, a refused key, swap, and the help shows it', async ({ game }) => {
    await game.open({ x: 0, y: -60 });
    const page = await game.settings(text('settings.tab.keys'));
    const keys = () => game.vt((vt) => ({ map: vt.settings.bindings.map.keys, help: vt.settings.bindings.help.keys }));
    const change = game.page.locator('[data-key="k:map:keys:0"]');
    // the group of the map key is folded
    await page.locator('details', { has: change }).locator('summary').click();
    await change.click();
    await expect(page.locator('.capture-text')).toBeVisible();
    await game.press('Escape');
    await expect(page.locator('.capture-text')).toBeHidden();
    expect(await keys()).toEqual({ map: ['KeyM'], help: ['KeyH'] });
    await change.click();
    await game.press('Tab');
    await expect(page.locator('.settings-status'), 'why Tab is refused').toContainText('Tab');
    await game.press('F7');
    await expect.poll(keys).toEqual({ map: ['F7'], help: ['KeyH'] });
    // H belongs to the help: swap them
    await change.click();
    await game.press('KeyH');
    await page.getByRole('button', { name: text('settings.conflict.swap', { key: 'F7' }) }).click();
    await expect.poll(keys).toEqual({ map: ['KeyH'], help: ['F7'] });
    await game.press('Escape');
    await game.reload();
    await expect(game.page.locator('#help-keys tr', { hasText: 'Map: places' }).locator('kbd').first()).toHaveText('H');
    await game.press('KeyH');
    await game.until('the new key opens the map', (vt) => vt.nav.mapOpen);
  });

  test('export and import give the same settings; a wrong file changes nothing', async ({ game }) => {
    await game.open();
    const page = await game.settings(text('settings.tab.world'));
    await page.locator('#opt-night').check();
    await page.locator('#opt-flySpeed').fill('500');
    const saved = await game.savedOptions();
    const download = game.page.waitForEvent('download');
    await page.getByRole('button', { name: text('settings.foot.export') }).click();
    const file = readFileSync(await (await download).path());
    await page.getByRole('button', { name: text('settings.foot.resetAll') }).click();
    await page.locator('.settings-dialog').getByRole('button', { name: text('settings.reset.confirm') }).click();
    const load = async (name: string, buffer: Buffer) => {
      const chooser = game.page.waitForEvent('filechooser');
      await page.getByRole('button', { name: text('settings.foot.import') }).click();
      await (await chooser).setFiles({ name, mimeType: 'application/json', buffer });
    };
    await load('wrong.json', Buffer.from('not json'));
    await expect(page.locator('.settings-status')).toHaveText(text('settings.status.notJson', { file: 'wrong.json' }));
    expect(await game.savedOptions()).toEqual({});
    await load('settings.json', file);
    await expect.poll(() => game.savedOptions()).toEqual(saved);
  });

  test('without browser storage the page says that changes are not kept', async ({ game }) => {
    await game.page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('blocked'); } }));
    await game.open();
    const page = await game.settings(text('settings.tab.world'));
    await expect(page.locator('.settings-status')).toHaveText(text('settings.status.noStorage'));
  });
});

test.describe('settings: keys, closing, pages', () => {
  test('a new key waits only so long, can replace and be removed, and keyboard and gamepad are reset each alone', async ({ game }) => {
    await game.page.clock.install();
    await game.open();
    const page = await game.settings(text('settings.tab.keys'));
    const bound = () => game.vt((vt) => ({ map: vt.settings.bindings.map.keys, help: vt.settings.bindings.help.keys, pad: Object.values<any>(vt.settings.bindings).flatMap((b) => b.pad).join() }));
    const before = await bound();
    const change = game.page.locator('[data-key="k:map:keys:0"]');
    const unfold = () => page.locator('details', { has: change }).evaluate((d: HTMLDetailsElement) => (d.open = true));
    await unfold();
    await change.click();
    await game.page.clock.fastForward('01:00');
    await expect(page.locator('.capture-text'), 'the wait for a key ends').toBeHidden();
    expect(await bound()).toEqual(before);
    await change.click();
    await game.press('KeyH');
    await page.getByRole('button', { name: text('settings.conflict.replace') }).click();
    await expect.poll(bound, { message: 'H now opens the map only' }).toMatchObject({ map: ['KeyH'], help: [] });
    await page.locator('[data-key="k:map:keys:0:x"]').click();
    await expect.poll(async () => (await bound()).map, { message: '× removes the key' }).toEqual([]);
    // one change on the gamepad too
    await game.settings(text('settings.tab.pad'));
    await page.locator('[data-key^="p:"][data-key$=":x"]').filter({ visible: true }).first().click();
    await expect.poll(async () => (await bound()).pad).not.toEqual(before.pad);
    const changedPad = (await bound()).pad;
    const reset = async (tab: 'keys' | 'pad') => {
      await game.settings(text(`settings.tab.${tab}`));
      await page.getByRole('button', { name: text(`settings.${tab}.reset`) }).click();
      await page.locator('.settings-dialog').getByRole('button', { name: text('settings.reset.confirm') }).click();
    };
    await reset('keys');
    await expect.poll(bound, { message: 'the keyboard alone' }).toEqual({ map: before.map, help: before.help, pad: changedPad });
    await unfold();
    await change.click();
    await game.press('F7');
    await reset('pad');
    await expect.poll(bound, { message: 'the gamepad alone' }).toEqual({ map: ['F7'], help: before.help, pad: before.pad });
  });

  test('× and a click beside the page close it, and numbers follow the language', async ({ game }) => {
    await game.open({ x: 0, y: -60 });
    const panel = game.page.locator('.settings-panel');
    await game.settings(text('settings.tab.world'));
    await game.page.getByRole('button', { name: text('settings.close.titleMenu'), exact: true }).click();
    await expect(panel).toBeHidden();
    await game.settings(text('settings.tab.world'));
    await game.page.mouse.click(5, 360);
    await expect(panel, 'a click beside it').toBeHidden();
    // a number with decimals: a point in English, a comma in German
    const value = panel.locator('[data-key="opt-moveCurve"] + output');
    await game.settings(text('settings.tab.pad'));
    await expect(value).toHaveText(/^\d\.\d$/);
    await game.settings(text('settings.tab.world'));
    await Promise.all([game.page.waitForEvent('load'), panel.locator('#opt-language').selectOption('de')]);
    await game.ready();
    await game.settings(german['settings.tab.pad']);
    await expect(value).toHaveText(/^\d,\d$/);
  });
});
