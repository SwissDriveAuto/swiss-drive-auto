/** A phone: what a first start shows, and panels that fit its screen and that fingers can use (style.css, map.css). */
import { expect, test, text, type Game } from './game.ts';
import { SETTINGS_KEY } from '../src/storage-keys.ts';

const finger = { hasTouch: true, isMobile: true };
const quality = (game: Game) => game.vt((vt) => vt.quality) as Promise<string>;
/** Opens the game as a visitor does: without `?quality=`. */
const visit = (game: Game) => game.open(undefined, { quality: '' });

test.describe('a phone', () => {
  test.use({ viewport: { width: 400, height: 844 }, ...finger });

  test('first start: the lowest quality, not saved; a chosen quality and ?quality= win', async ({ game }) => {
    await visit(game);
    expect(await quality(game)).toBe('lowest');
    const settings = await game.settings(text('settings.tab.graphics'));
    await expect(settings.locator('#opt-quality'), 'the page shows the quality in use').toHaveValue('0');
    await settings.locator('#opt-trees').click();
    expect(await game.savedOptions(), 'another change does not save the quality').toEqual({ trees: false });
    // "high" is the default of other devices: on a phone it is a choice, and kept
    await settings.locator('#opt-quality').selectOption('3');
    await game.reload();
    expect(await quality(game)).toBe('high');
    await game.open(undefined, { quality: 'medium' });
    expect(await quality(game)).toBe('medium');
    await game.page.evaluate((key) => localStorage.removeItem(key), SETTINGS_KEY);
    await game.open(undefined, { quality: 'low' });
    expect(await quality(game)).toBe('low');
  });
});

for (const [name, use] of [
  ['a small window of a desktop', { viewport: { width: 400, height: 700 } }],
  ['a tablet', { viewport: { width: 800, height: 1280 }, ...finger }],
] as const)
  test.describe(name, () => {
    test.use(use);
    test('first start: the default quality', async ({ game }) => {
      await visit(game);
      expect(await quality(game)).toBe('high');
    });
  });

/**
 * What a phone cannot do with the box `selector`: scroll sideways to see all of it, read a field without zooming
 * (16 px), hit a target (24 px; 44 px for the main commands), or reach its ×.
 */
const faults = (game: Game, selector: string) =>
  game.page.evaluate((selector) => {
    const out: string[] = [];
    const root = document.querySelector<HTMLElement>(selector)!;
    const name = (e: Element) => `<${e.tagName.toLowerCase()} id="${e.id}" class="${e.getAttribute('class') ?? ''}"> ${(e.textContent ?? '').trim().slice(0, 30)}`;
    if (document.documentElement.scrollWidth > innerWidth) out.push(`the page is ${document.documentElement.scrollWidth} px wide`);
    for (const e of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
      const r = e.getBoundingClientRect();
      if (r.width <= 1 || e.closest('svg') || getComputedStyle(e).visibility === 'hidden') continue;
      const style = getComputedStyle(e);
      if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(`over the side (${Math.round(r.left)} to ${Math.round(r.right)}): ${name(e)}`);
      // the race's name in the editor is cut with "…" on purpose: a tap on it opens the field with the whole name
      if (e.scrollWidth > e.clientWidth + 1 && (style.overflowX !== 'visible' || e.matches('pre, .panel')) && !e.matches('input, select, textarea, canvas, .race-name-head')) out.push(`cut or scrolls sideways: ${name(e)}`);
      if (e.matches('input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file]), select, textarea') && parseFloat(style.fontSize) < 16) out.push(`text of ${style.fontSize}: ${name(e)}`);
      if (!e.matches('button, input:not([type=file]), select, textarea, summary, a[href], label:has(> input), .race-link, .map-results li')) continue;
      // a link inside a sentence is as high as its line; a box to tick has its label as target too
      if (e.matches('a') && style.display === 'inline') continue;
      const hit = e.matches('[type=checkbox], [type=radio]') ? (e.closest('label') ?? e).getBoundingClientRect() : r;
      if (hit.width < 23.5 || hit.height < 23.5) out.push(`target ${Math.round(hit.width)} × ${Math.round(hit.height)}: ${name(e)}`);
      if (e.matches(':is(.map-buttons, .settings-actions, .confirm-buttons, .map-top-line, .map-menu-list, .players-add) button, .race-prompt-action, #settings-button') && r.height < 43.5) out.push(`a main button ${Math.round(r.height)} px high: ${name(e)}`);
      if (e.matches('.map-buttons button, #settings-button') && r.width < 43.5) out.push(`a main button ${Math.round(r.width)} px wide: ${name(e)}`);
      if (e.matches('.panel-close')) {
        const on = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (on && on !== e) out.push(`its × lies under ${name(on)}`);
      }
    }
    return out;
  }, selector);

const fits = async (game: Game, selector: string, what: string) => {
  await expect(game.page.locator(selector), what).toBeVisible();
  expect.soft(await faults(game, selector), what).toEqual([]);
};

for (const viewport of [{ width: 400, height: 844 }, { width: 360, height: 640 }])
  test.describe(`${viewport.width} × ${viewport.height}, touch`, () => {
    test.use({ viewport, ...finger });

    test('panels fit: no sideways scrolling, fields of 16 px, targets for a finger', async ({ game }) => {
      const page = game.page;
      const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
      const editMap = async (item: string) => {
        await click(text('map.button.edit'));
        await fits(game, '.map-menu-list', 'the menu "Edit map"');
        await page.getByRole('menuitem', { name: item }).click();
      };
      game.addRace({ id: 'street', name: 'A street race with a rather long name, to see how it wraps' });
      await game.open({ x: 420, y: 20 });
      await fits(game, '.yourmap-game', 'the screen at a race start');

      await page.locator('.race-prompt-driver').click();
      await fits(game, '.players-dialog', 'the players');
      await page.locator('.players-dialog input').fill('Alexandra');
      await page.locator('.players-dialog input').press('Enter');
      await page.locator('.players-dialog input').last().fill('Alexandre');
      await page.locator('.players-dialog input').last().press('Enter');
      await fits(game, '.confirm-dialog', 'a question');
      await game.press('Escape', 'Escape');
      await page.locator('#race-prompt .race-prompt-title button').click();
      await fits(game, '.board-dialog:not(.players-dialog, .split-dialog, .split-result)', '"All times"');
      await game.press('Escape');

      await game.press('Comma');
      const tabs = page.locator('.settings-tabs [role=tab]');
      for (let i = 0; i < (await tabs.count()); i++) {
        await tabs.nth(i).click();
        // every fold of the page open
        await page.locator('.settings-body details').evaluateAll((all) => all.forEach((d) => ((d as HTMLDetailsElement).open = true)));
        await fits(game, '.settings-panel', `the settings, tab ${i + 1}`);
      }
      await game.press('Escape');

      await game.openMap(530, 100, 1);
      await fits(game, '#map-screen', 'the map');
      await page.locator('#map-screen .credit-line button').click();
      await fits(game, '.settings-panel', 'the credits');
      await game.press('Escape');
      await editMap(text('edit.road.open'));
      await game.clickMap(520, 20);
      await game.clickMap(600, 20);
      await expect(page.locator('.road-swatches')).toBeVisible();
      await fits(game, '#map-screen', 'the road styles');
      await page.locator('.road-editor .panel-close').first().click();
      await editMap(text('edit.object.open'));
      await fits(game, '#map-screen', 'the objects');
      await page.locator('.object-editor').getByRole('button', { name: text('edit.object.type.bench'), exact: true }).click();
      await page.locator('.object-editor select').selectOption({ label: text('edit.object.placement.row') });
      await fits(game, '#map-screen', 'the objects, with a choice');
      // on the map under the panel, the last point twice
      const { height } = page.viewportSize()!;
      for (const [x, up] of [[40, 40], [80, 120], [80, 120]] as const) await page.mouse.click(x, height - up);
      await expect(page.locator('.object-colours')).toBeVisible();
      await fits(game, '#map-screen', 'a row of objects');
      await page.locator('.object-editor .panel-close').click();

      await page.locator('.map-races-button').click();
      await fits(game, '#map-screen', 'the races');
      await page.locator('.race-table .race-title').click();
      await fits(game, '#map-screen', 'one race');
      await page.locator('.race-picked').getByRole('button', { name: text('races.button.editTip') }).click();
      await fits(game, '#map-screen', 'the race editor');
      await click(text('races.button.edit3d'));
      await fits(game, '#race-design', 'the race designer in 3D');

      await page.goto(new URL('blocks.html', page.url()).href);
      await expect(page.locator('#chips button').first()).toBeVisible();
      await fits(game, 'body', 'the map blocks');
    });
  });
