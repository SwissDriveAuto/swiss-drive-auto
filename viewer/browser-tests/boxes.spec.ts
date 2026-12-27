/** The boxes on the screen while one plays: the help, the position, the frame rate; none covers another one. */
import { LANGUAGE_KEY } from '../src/storage-keys.ts';
import { expect, test, text, type Game } from './game.ts';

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
