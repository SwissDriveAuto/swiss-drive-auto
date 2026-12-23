/** Panels, languages and the size of the window. */
import { LOCALES } from '../src/i18n.ts';
import { LANGUAGE_KEY } from '../src/storage-keys.ts';
import { expect, test, text, type Game } from './game.ts';

/** Each panel of the game: how it opens. The next one opens over or after the one before. */
const PANELS: { name: string; box: string; open(game: Game): Promise<unknown> }[] = [
  { name: 'the settings', box: '.settings-panel', open: (game) => game.press('Comma') },
  { name: 'the map', box: '#map-screen .map-side', open: async (game) => { await game.press('Escape'); await game.openMap(530, -60, 0.8); } },
  { name: 'the tool for objects', box: '.object-editor', open: async (game) => { await game.page.locator('.map-top-line button[aria-haspopup=menu]').click(); await game.page.getByRole('menuitem').first().click(); } },
  { name: 'the list of races', box: '.map-races', open: (game) => game.page.locator('.map-races-button').click() },
  { name: 'one race', box: '.race-picked', open: (game) => game.page.locator('.race-table .race-title').click() },
  { name: 'the race editor', box: '.map-races', open: (game) => game.page.locator('.race-picked .race-actions button').nth(4).click() },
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
    const tabs = game.page.locator(`${p.box} [role=tab]`);
    for (let i = 0; i < Math.max(1, await tabs.count()); i++) {
      if (await tabs.count()) await tabs.nth(i).click();
      expect.soft(await faults(game, p.box), `${p.name}, page ${i + 1}`).toEqual([]);
    }
  }
}

test('panels: each has a title row with a × that has a tooltip, and Escape closes the top one first', async ({ game }) => {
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
    expect(shown.match(/\b(game|map|races|settings|bindings|edit|world)\.[a-z][\w]*\.[\w.]+/g), 'keys without a text').toBeNull();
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
    await expect(game.page.locator('#settings-button')).toHaveAttribute('aria-label', text('game.settingsButton.label'));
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
      await help.hover();
      await game.page.mouse.wheel(0, 5000);
      await expect.poll(() => help.evaluate((e) => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight)), { message: 'the wheel reaches the end of the help' }).toBeLessThanOrEqual(1);
    });
  });
