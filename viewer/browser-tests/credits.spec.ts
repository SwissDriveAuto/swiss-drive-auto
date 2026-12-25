/** The short line of credits on the map, and the page "Credits" that it and the menu open. */
import { expect, test, text } from './game.ts';

test('the line: the sources of this map, in one line to the left of the scale; the scale does not move', async ({ game }) => {
  const { page } = game;
  await page.setViewportSize({ width: 1280, height: 720 });
  await game.open({ x: 420, y: 20 });
  await expect(page.locator('#attribution'), 'with a map the line is there alone').toBeHidden();
  await game.openMap();
  const line = page.locator('#map-screen .map-attribution');
  await expect(line).toHaveText(`© swisstopo · ${text('credits.title')}`);
  await expect(line.getByRole('button'), 'a word, not a button of the map').toHaveCSS('border-top-width', '0px');
  await expect(line.getByRole('link', { name: 'swisstopo' })).toHaveAttribute('href', /swisstopo\.admin\.ch.*terms/);
  // the longest line that a map can have
  await line.locator('.credit-line').evaluate((e) => e.prepend('© OpenStreetMap contributors · '));
  const wide = (await line.boundingBox())!;
  const scale = (await page.locator('#map-screen .map-scale').boundingBox())!;
  expect(wide.height, 'one line').toBeLessThan(26);
  expect(wide.x + wide.width, 'left of the scale').toBeLessThanOrEqual(scale.x);
  expect(Math.abs(wide.y + wide.height / 2 - scale.y - scale.height / 2), 'on one line with it').toBeLessThan(6);
  await page.setViewportSize({ width: 400, height: 844 });
  const narrow = (await line.boundingBox())!;
  const corner = (await page.locator('#map-screen .map-scale').boundingBox())!;
  // 18 px a line, 24 px the one with the button (a target for a finger)
  expect(narrow.height, 'at most two lines').toBeLessThan(50);
  expect(narrow.y + narrow.height, 'above the scale').toBeLessThanOrEqual(corner.y);
  expect([400 - corner.x - corner.width, 844 - corner.y - corner.height].map(Math.round), 'the scale stays in its corner').toEqual([1280 - scale.x - scale.width, 720 - scale.y - scale.height].map(Math.round));
});

test('the page opens over the map and from the menu; Escape and × close only the page', async ({ game }) => {
  const { page } = game;
  await game.open({ x: 420, y: 20 });
  await game.openMap();
  const panel = page.locator('.settings-panel');
  const map = page.locator('#map-screen');
  const button = map.locator('.credit-line button');
  await button.click();
  await expect(panel.getByRole('heading', { name: text('credits.title'), exact: true })).toBeVisible();
  await expect(panel.locator('blockquote').first()).toHaveText('© swisstopo');
  await expect(panel.locator('.credits-works li').first()).toBeAttached();
  // the page is on top: a click hits it, and its keys are not the map's
  await panel.locator('h3').first().click();
  await game.press('End', 'Escape');
  await expect(panel).toBeHidden();
  await expect(map, 'the map is still open').toBeVisible();
  // the keyboard gets back to where it was
  await button.focus();
  await game.press('Enter');
  await expect(panel).toBeVisible();
  await game.press('Escape');
  await expect(button).toBeFocused();
  await game.press('Escape');
  await expect(map).toBeHidden();
  await page.locator('#settings-button').click();
  await page.getByRole('menuitem', { name: text('credits.title') }).click();
  await expect(panel.locator('blockquote').first()).toBeVisible();
  await panel.locator('.panel-close').click();
  await expect(panel).toBeHidden();
});

test('without a map there are no sources, and the works are still named', async ({ game }) => {
  await game.openHouse();
  await game.page.locator('#settings-button').click();
  await game.page.getByRole('menuitem', { name: text('credits.title') }).click();
  await expect(game.page.locator('.credits-source')).toHaveCount(0);
  await expect(game.page.locator('.credits-works').first()).toBeVisible();
});
