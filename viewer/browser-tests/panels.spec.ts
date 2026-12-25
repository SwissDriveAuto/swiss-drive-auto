/** Panels, languages and the size of the window. */
import { LOCALES } from '../src/i18n.ts';
import { LANGUAGE_KEY } from '../src/storage-keys.ts';
import { expect, test, text, type Game } from './game.ts';

/** Each panel of the game: how it opens. The next one opens over or after the one before. */
const PANELS: { name: string; box: string; open(game: Game): Promise<unknown> }[] = [
  { name: 'the settings', box: '.settings-panel', open: (game) => game.press('Comma') },
  { name: 'the credits', box: '.settings-panel', open: async (game) => { await game.press('Escape'); await game.page.locator('#settings-button').click(); await game.page.locator('#game-menu button').nth(1).click(); } },
  { name: 'the map', box: '#map-screen .map-side', open: async (game) => { await game.press('Escape'); await game.openMap(530, -60, 0.8); } },
  { name: 'the tool for objects', box: '.object-editor', open: async (game) => { await game.page.locator('.map-menu button[aria-haspopup=menu]').click(); await game.page.getByRole('menuitem').first().click(); } },
  { name: 'the list of races', box: '.map-races', open: (game) => game.page.locator('.map-races-button').click() },
  { name: 'one race', box: '.race-picked', open: (game) => game.page.locator('.race-table .race-title').click() },
  { name: 'the race editor', box: '.map-races', open: (game) => game.page.locator('.race-picked .race-actions button:nth-last-child(2)').click() },
];

/** What is wrong with the box `box`: controls without a name, text that is cut or goes over an edge, a box outside of the window. */
const faults = (game: Game, box: string) =>
  game.page.evaluate((selector) => {
    const out: string[] = [];
    const root = document.querySelector<HTMLElement>(selector)!;
    const name = (e: Element) => `<${e.tagName.toLowerCase()} class="${e.className}"> ${(e.textContent ?? '').trim().slice(0, 40)}`;
    const shown = (e: Element) => e.getClientRects().length > 0;
    const r = root.getBoundingClientRect();
    if (r.left < -1 || r.right > innerWidth + 1) out.push(`goes over the window: ${Math.round(r.left)} to ${Math.round(r.right)} of ${innerWidth}`);
    for (const b of root.querySelectorAll('button, select, input')) {
      if (!shown(b)) continue;
      const label = b.getAttribute('aria-label') || b.getAttribute('title') || (b as HTMLInputElement).labels?.[0]?.textContent || (b as HTMLInputElement).placeholder || (b.tagName === 'BUTTON' ? b.textContent : '');
      if (!label?.trim()) out.push(`no name: ${name(b)}`);
      if (b.querySelector('svg') && !b.textContent?.trim() && !(b.getAttribute('title') && b.getAttribute('aria-label'))) out.push(`an icon without a tooltip or an aria-label: ${name(b)}`);
      if (b.tagName === 'BUTTON' && b.scrollWidth > b.clientWidth + 1) out.push(`the text is wider than its button: ${name(b)}`);
    }
    if (root.scrollWidth > root.clientWidth + 1) out.push(`${root.scrollWidth} px wide content in ${root.clientWidth} px`);
    return out;
  }, box);

async function checkPanels(game: Game): Promise<void> {
  game.addRace({ id: 'street', name: 'Street race' });
  await game.open({ x: 420, y: 20 });
  for (const p of PANELS) {
    await p.open(game);
    await expect(game.page.locator(p.box), p.name).toBeVisible();
    const tabs = game.page.locator(`${p.box} [role=tab]:visible`);
    for (let i = 0; i < Math.max(1, await tabs.count()); i++) {
      if (await tabs.count()) await tabs.nth(i).click();
      expect.soft(await faults(game, p.box), `${p.name}, page ${i + 1}`).toEqual([]);
    }
  }
}

test('panels: each has a title row with a × that has a tooltip, and Escape closes the top one first', { tag: '@core' }, async ({ game }) => {
  game.addRace({ id: 'street', name: 'Street race' });
  await game.open({ x: 420, y: 20 });
  for (const p of PANELS) {
    await p.open(game);
    const close = game.page.locator(`${p.box} .panel-close`).first();
    await expect(close, `the × of ${p.name}`).toBeVisible();
    await expect(close, `the × of ${p.name}`).toHaveAttribute('title', /.+/);
    await expect(close, `the × of ${p.name}`).toHaveAttribute('aria-label', /.+/);
  }
  const editing = game.page.locator('.race-edit');
  await game.press('Escape');
  await expect(editing, 'first the editor').toBeHidden();
  const picked = game.page.locator('.race-picked');
  if (await picked.isVisible()) {
    await game.press('Escape');
    await expect(picked, 'then the race').toBeHidden();
  }
  await game.press('Escape');
  await expect(game.page.locator('.map-races'), 'then the list').toBeHidden();
  await expect(game.page.locator('#map-screen')).toBeVisible();
  await game.press('Escape');
  await expect(game.page.locator('#map-screen'), 'the map last').toBeHidden();
});

for (const locale of LOCALES)
  test(`languages: ${locale}: no raw key, and each text fits into its panel`, async ({ game }) => {
    await game.page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [LANGUAGE_KEY, locale]);
    await checkPanels(game);
    expect(await game.page.evaluate(() => document.documentElement.lang)).toBe(locale);
    const shown = await game.page.evaluate(() => document.body.textContent ?? '');
    expect(shown.match(/\b(game|map|races|settings|bindings|edit|world|credits)\.[a-z][\w]*\.[\w.]+/g), 'keys without a text').toBeNull();
  });

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 800 } });
  test('panels: they fit into 390 × 800, and the page does not scroll sideways', async ({ game }) => {
    await checkPanels(game);
    expect(await game.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

test.describe('the language of the browser', () => {
  test.use({ locale: 'de-CH' });
  test('languages: the browser decides first; a choice in the settings is kept', async ({ game }) => {
    await game.open();
    expect(await game.page.evaluate(() => document.documentElement.lang)).toBe('de');
    await game.press('Comma');
    const language = game.page.locator('#opt-language');
    const tabs = game.page.locator('.settings-tabs [role=tab]');
    for (let i = 0; i < (await tabs.count()) && !(await language.isVisible()); i++) await tabs.nth(i).click();
    await language.selectOption('en');
    await expect(game.page.locator('html'), 'the page loads again in English').toHaveAttribute('lang', 'en');
    await game.ready();
    await game.reload();
    await expect(game.page.locator('#settings-button')).toHaveAttribute('aria-label', text('game.menu.label'));
  });
});

/** The boxes of the screen that are shown and lie over each other, as `a + b`. */
const covered = (game: Game) =>
  game.page.evaluate(() => {
    const boxes = ['stats-box', 'location', 'message', 'help', 'help-pad', 'drive-keys', 'drive-dash', 'race-prompt', 'minimap', 'compass', 'settings-button', 'attribution']
      .map((id) => document.getElementById(id)!)
      .filter((e) => e && e.getClientRects().length > 0)
      .map((e) => ({ id: e.id, r: e.getBoundingClientRect() }));
    return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1).map((b) => `${a.id} + ${b.id}`));
  });

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }])
  test.describe(`${viewport.width} × ${viewport.height}`, () => {
    test.use({ viewport });
    test('boxes: none covers another one, on foot and in the car; the full help scrolls to its end', async ({ game }) => {
      await game.open({ x: 420, y: 20 });
      expect(await covered(game), 'on foot').toEqual([]);
      await game.press('KeyV');
      await game.until('V gets into the car', (vt) => vt.driving?.active);
      await expect(game.page.locator('#drive-keys')).toBeVisible();
      await expect.poll(() => covered(game), { message: 'in the car' }).toEqual([]);
      const help = game.page.locator('#help');
      await expect(help, 'closed at the start').toBeHidden();
      // from the driving keys: none, then the full help
      await game.press('KeyH');
      await game.press('KeyH');
      await expect(help).toBeVisible();
      await expect.poll(() => covered(game), { message: 'with the full help' }).toEqual([]);
      await help.hover();
      await game.page.mouse.wheel(0, 5000);
      await expect.poll(() => help.evaluate((e) => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight)), { message: 'the wheel reaches the end of the help' }).toBeLessThanOrEqual(1);
    });
  });

test('the first start: no box with keys, one note about the help key, once; H opens the help on foot at once', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  const note = game.page.locator('#message');
  await expect(note).toHaveText(text('game.hint.help').replace('{key}', 'H'));
  await expect(game.page.locator('#help')).toBeHidden();
  await expect(note, 'it goes away by itself').not.toHaveText(text('game.hint.help').replace('{key}', 'H'), { timeout: 30_000 });
  await game.press('KeyH');
  await expect(game.page.locator('#help')).toBeVisible();
  await game.reload();
  await expect(game.page.locator('#help'), 'the choice is kept').toBeVisible();
  await game.press('KeyH');
  await game.reload();
  await expect(note, 'told once').not.toHaveText(text('game.hint.help').replace('{key}', 'H'));
});

/** Lines of the position boxes that are cut or wrapped, and copy icons that are not on their line. */
const positionFaults = (game: Game) =>
  game.page.evaluate(() => {
    const out: string[] = [];
    for (const id of ['stats-box', 'location']) {
      const box = document.getElementById(id)!;
      if (!box.getClientRects().length) continue;
      const r = box.getBoundingClientRect();
      if (box.scrollWidth > box.clientWidth) out.push(`${id}: ${box.scrollWidth} px of text in ${box.clientWidth} px`);
      if (r.right > innerWidth) out.push(`${id}: out of the window`);
      const icon = box.querySelector<HTMLElement>('.position-copy')!;
      const i = icon.getBoundingClientRect();
      if (i.width && (i.right > r.right || i.left < r.left + 100)) out.push(`${id}: the icon is not after the coordinates`);
    }
    return out;
  });

test.describe('the position', () => {
  const icon = (game: Game, box: string) => game.page.locator(`${box} .position-copy`);
  const show = async (game: Game, stats: boolean, coords: boolean) => {
    const page = await game.settings(text('settings.tab.world'));
    await page.locator('#opt-showStats').setChecked(stats);
    await page.locator('#opt-showCoords').setChecked(coords);
    await game.press('Escape');
  };

  test('an icon after the coordinates copies it, from both boxes, with the mouse and the keyboard', async ({ game, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const clipboard = () => game.page.evaluate(() => navigator.clipboard.readText());
    await game.open({ x: 420, y: 20 });
    const like = /^E 26014\d\d N 12010\d\d · \d+ m · heading \d+° · http.*\?at=26014\d\d,12010\d\d,5,\d+$/;
    await icon(game, '#stats-box').click();
    await expect.poll(clipboard).toMatch(like);
    const copied = await clipboard();
    await expect(icon(game, '#stats-box')).toHaveAttribute('aria-label', text('map.copy.done'));
    await expect(icon(game, '#stats-box')).toHaveAttribute('aria-label', text('game.stats.copy.title'));
    await expect(icon(game, '#stats-box'), 'the next key is for the game').not.toBeFocused();

    await show(game, true, true);
    await expect(icon(game, '#location'), 'one icon is enough').toBeHidden();
    await show(game, false, true);
    await game.page.evaluate(() => navigator.clipboard.writeText(''));
    await icon(game, '#location').focus();
    await game.page.keyboard.press('Enter');
    await expect.poll(clipboard, { message: 'the same text from the other box' }).toBe(copied);
  });

  for (const [width, height] of [[1920, 1080], [1000, 700], [400, 860]] as const)
    test(`no line wraps or is cut at ${width} px, in the languages with the longest words`, async ({ game }) => {
      test.slow();
      await game.page.setViewportSize({ width, height });
      await game.open({ x: 420, y: 20 });
      await show(game, true, true);
      for (const locale of ['de', 'lt', 'rm', 'ru']) {
        await game.page.evaluate(([key, l]) => localStorage.setItem(key!, l!), [LANGUAGE_KEY, locale]);
        await game.reload();
        await expect(icon(game, '#stats-box')).toBeVisible();
        expect.soft(await positionFaults(game), locale).toEqual([]);
        expect.soft(await covered(game), locale).toEqual([]);
      }
    });
});

/** How many lines of text the groups of the frame-rate box stand on. */
const statsLines = (game: Game) =>
  game.page.evaluate(() => {
    const tops = [...document.querySelectorAll('#stats .stats-row > span')].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().top);
    return tops.sort((a, b) => a - b).filter((top, i) => i === 0 || top - tops[i - 1]! > 8).length;
  });

/**
 * Puts very large numbers into the box's groups (7 digits of triangles, below sea level, 120 files on their way), and
 * stops the drawing first, so that the game does not write its own over them.
 */
const largeNumbers = async (game: Game) => {
  await game.page.evaluate(() => {
    window.requestAnimationFrame = () => 0;
  });
  // the frame that was asked for before
  await game.page.waitForTimeout(300);
  await game.page.evaluate(() => {
    const set = (selector: string, texts: string[]) => document.querySelectorAll(selector).forEach((e, i) => texts[i] && (e.textContent = texts[i]!));
    set('.stats-speed > span', ['144 fps  121.3 ms  (cpu 111.4 ms)', '4304 draws  4692.6k tris  gfx high', 'gpu ~1312 MB  loading 120']);
    document.querySelector('.stats-place > span')!.firstChild!.textContent = 'E 2713242 N 1095695   -24 m  heading 325°';
    document.querySelector('.stats-place > span:last-child')!.textContent = 'x -11242 z -10305 y 2323.53  FLY  DRIVE';
    set('.stats-map > span', ['tiles 5/20/16/16/16/16 (56 shown)', 'bld 131+140 far', 'roads 114/136', 'ground 104', 'trees 112.1k + 157.9k far']);
  });
};

for (const [width, height, most] of [[1920, 1080, 3], [1280, 720, 4]] as const)
  test.describe(`the frame-rate box at ${width} × ${height}`, () => {
    test.use({ viewport: { width, height } });
    test(`at most ${most} lines, one width, under no other box, flying and in the car`, async ({ game }) => {
      await game.open({ x: 420, y: 20, up: 40 });
      const box = game.page.locator('#stats-box');
      await expect(game.page.locator('#compass')).toBeVisible();
      await expect.poll(() => statsLines(game), { message: 'flying' }).toBeLessThanOrEqual(most);
      await expect.poll(() => covered(game), { message: 'flying' }).toEqual([]);
      const wide = (await box.boundingBox())!.width;
      await game.open({ x: 420, y: 20 });
      await game.drive();
      await expect(game.page.locator('#drive-keys')).toBeVisible();
      await expect.poll(() => statsLines(game), { message: 'in the car' }).toBeLessThanOrEqual(most);
      await expect.poll(() => covered(game), { message: 'in the car' }).toEqual([]);
      expect((await box.boundingBox())!.width, 'the width does not change').toBeCloseTo(wide, 0);
      await largeNumbers(game);
      expect(await statsLines(game), 'with large numbers').toBeLessThanOrEqual(most);
      expect(await covered(game), 'with large numbers').toEqual([]);
      const right = await box.evaluate((e) => e.getBoundingClientRect().right);
      if (width === 1920) expect(right, 'it ends before the compass').toBeLessThanOrEqual(785);
    });
  });
