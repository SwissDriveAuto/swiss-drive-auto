/** The menu of the game in the top line of the map: the same entries, opened over the map, which stays as it was. */
import { LANGUAGE_KEY } from '../src/storage-keys.ts';
import type { RaceDoc } from '../src/race-model.ts';
import { expect, gate, test, text, type Game } from './game.ts';

const button = (game: Game) => game.page.locator('#map-screen .map-menu-button');
const entries = (game: Game) => game.page.locator('#game-menu').getByRole('menuitem');
const panel = (game: Game) => game.page.locator('.settings-panel');
const view = (game: Game) => game.vt((vt) => vt.nav.map.state) as Promise<unknown>;

test('the entries open over the map with the mouse and the keyboard; Escape closes page, menu, map; the map is as before', async ({ game }) => {
  const { page } = game;
  game.addRace({ id: 'street', name: 'Street race' });
  await game.open({ x: 420, y: 20 });
  await expect(page.locator('#settings-button')).toBeVisible();
  await game.openMap(530, -60, 0.8);
  await expect(page.locator('#settings-button'), 'one menu button at a time').toBeHidden();
  await expect(page.locator('.map-top-line > *').nth(2), 'between "Edit map" and "Races"').toHaveClass('map-menu-button');
  await page.locator('.map-races-button').click();
  await page.locator('.race-table .race-title').click();
  await expect(page.locator('.race-picked')).toBeVisible();
  const before = await view(game);

  for (const name of [text('game.settingsButton.label'), text('credits.title')]) {
    await button(game).click();
    await expect(entries(game)).toHaveText([text('game.settingsButton.label'), text('credits.title')]);
    await entries(game).filter({ hasText: name }).click();
    await expect(panel(game).getByRole('heading', { name, exact: true })).toBeVisible();
    // keys of the map: they stay on the page
    await game.press('KeyD', 'Escape');
    await expect(panel(game)).toBeHidden();
    await expect(page.locator('.race-picked'), 'the race is still open').toBeVisible();
    expect(await view(game)).toEqual(before);
  }

  // under the button, and on the screen
  await button(game).click();
  const [at, box] = [(await button(game).boundingBox())!, (await page.locator('#game-menu').boundingBox())!];
  expect(box.y).toBeGreaterThanOrEqual(at.y + at.height);
  expect(Math.abs(box.x - at.x)).toBeLessThan(2);
  // a press on the map closes the menu and does nothing else
  await game.clickMap(560, -200);
  await expect(page.locator('#game-menu')).toBeHidden();
  expect(await game.vt((vt) => vt.nav.state.destination ?? null)).toBeNull();
  await expect(page.locator('.race-picked')).toBeVisible();

  await button(game).focus();
  await game.press('Enter', 'ArrowDown', 'Enter');
  await expect(panel(game).getByRole('heading', { name: text('credits.title'), exact: true })).toBeVisible();
  await game.press('Escape');
  await expect(button(game), 'the focus is back').toBeFocused();
  await game.press('Enter');
  await expect(entries(game).first()).toBeFocused();
  await game.press('Escape');
  await expect(page.locator('#game-menu')).toBeHidden();
  await expect(page.locator('#map-screen')).toBeVisible();
  await game.press('KeyM');
  await expect(page.locator('#map-screen')).toBeHidden();
  await expect(page.locator('#settings-button')).toBeVisible();
});

test('a new key for the teleport is on the open map at once', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await game.openMap();
  const keys = game.page.locator('.map-keys');
  const line = await keys.textContent();
  await button(game).click();
  await entries(game).first().click();
  const settings = await game.settings(text('settings.tab.keys'));
  const change = game.page.locator('[data-key="k:map-teleport:keys:0"]');
  // the group of the key may be folded
  await settings.locator('details', { has: change }).evaluate((d) => ((d as HTMLDetailsElement).open = true));
  await change.click();
  await game.press('KeyJ', 'Escape');
  await expect(panel(game)).toBeHidden();
  await expect(keys).not.toHaveText(line!);
  await expect(keys).toContainText('J');
});

test('the menu keeps the changes of a race that is being edited', async ({ game }) => {
  game.addRace({ id: 'street', name: 'Street race', checkpoints: [gate(500)] });
  await game.open({ x: 420, y: 20 });
  await game.openMap(530, -60, 0.8);
  await game.page.locator('.map-races-button').click();
  await game.page.locator('.race-table .race-title').click();
  await game.page.locator('.map-races').getByRole('button', { name: text('races.button.editTip'), exact: true }).click();
  await game.until('the editor is open', (vt) => vt.races.editor);
  await game.press('Digit1');
  await game.clickMap(560, 20);
  const race = () => game.vt((vt) => vt.races.editor?.race) as Promise<RaceDoc>;
  const before = await race();
  expect(before.checkpoints.length).toBe(2);
  await button(game).click();
  await entries(game).first().click();
  await expect(panel(game)).toBeVisible();
  await game.press('Control+z', 'Delete', 'Escape');
  await expect(panel(game)).toBeHidden();
  expect(await race()).toEqual(before);
  await game.press('Control+z');
  expect((await race()).checkpoints.length, 'the editor goes on').toBe(1);
});

test.describe('a phone', () => {
  test.use({ viewport: { width: 400, height: 844 }, hasTouch: true, isMobile: true });
  test('the buttons stand on one line in the longest languages, and a finger opens a page', async ({ game }) => {
    test.slow();
    await game.open({ x: 420, y: 20 });
    for (const locale of ['de', 'fr', 'lt', 'rm', 'ru', 'tr', 'en']) {
      await game.page.evaluate(([key, l]) => localStorage.setItem(key!, l!), [LANGUAGE_KEY, locale]);
      await game.reload();
      await game.openMap();
      const line = await game.page.locator('.map-top-line button').evaluateAll((all) =>
        all.filter((b) => b.getClientRects().length).map((b) => b.getBoundingClientRect()).map((r) => ({ top: Math.round(r.top), right: r.right, cut: r.width < 24 })));
      expect.soft(line.length, locale).toBe(3);
      expect.soft(new Set(line.map((b) => b.top)).size, locale).toBe(1);
      expect.soft(Math.max(...line.map((b) => b.right)), locale).toBeLessThanOrEqual(400);
    }
    await button(game).tap();
    const box = (await game.page.locator('#game-menu').boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(400);
    await entries(game).filter({ hasText: text('credits.title') }).tap();
    await expect(panel(game)).toBeVisible();
    await panel(game).locator('.panel-close').tap();
    await expect(panel(game)).toBeHidden();
    await expect(game.page.locator('#map-screen')).toBeVisible();
  });
});
