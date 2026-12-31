import { expect, test, type Game } from './game.ts';

/** Mean brightness and spread (0 to 255) of the 3D picture. */
const picture = (game: Game) =>
  game.vt(async (vt) => {
    // drawn and read in the same task: the browser clears the picture after it
    await new Promise(requestAnimationFrame);
    vt.renderer.render(vt.scene, vt.camera);
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 36;
    const c = canvas.getContext('2d')!;
    c.drawImage(vt.renderer.domElement, 0, 0, 64, 36);
    const d = c.getImageData(0, 0, 64, 36).data;
    const v: number[] = [];
    for (let i = 0; i < d.length; i += 4) v.push((d[i]! + d[i + 1]! + d[i + 2]!) / 3);
    const mean = v.reduce((a, b) => a + b) / v.length;
    return { mean, spread: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) };
  });
const settings = (game: Game, options: Record<string, unknown>) =>
  game.page.addInitScript((o) => localStorage.setItem('yourmap.settings.v1', JSON.stringify({ version: 1, options: o })), options);

test.describe('pictures', () => {
  for (const quality of ['lowest', 'low', 'medium', 'high'])
    test(`${quality}: not black or empty by day, by night, with snow and while it snows`, { tag: quality === 'lowest' ? '@core' : [] }, async ({ game }) => {
      await game.open({ x: 300, y: -40, up: 12, heading: 60 }, { quality });
      const page = await game.settings('World');
      const day = await picture(game);
      expect(day.mean, 'brightness of the day').toBeGreaterThan(60);
      expect(day.mean, 'brightness of the day').toBeLessThan(230);
      expect(day.spread, 'the day shows something').toBeGreaterThan(8);
      for (const option of ['xmasEdition', 'snowing', 'night']) {
        await page.locator(`#opt-${option}`).check();
        const now = await picture(game);
        expect(now.spread, `${option} shows something`).toBeGreaterThan(3);
        expect(now.mean, `${option} is not black`).toBeGreaterThan(3);
        if (option === 'night') expect(now.mean, 'the night is darker than the day').toBeLessThan(day.mean * 0.7);
      }
    });

  test('switches change the picture at once: trees, distant houses, minimap, compass, coordinates, frame rate, resolution', async ({ game }) => {
    await game.open({ x: 100, y: 100, up: 60 });
    const page = await game.settings('Graphics');
    const cards = () => game.vt((vt) => vt.world.trees + vt.world.cards);
    await expect.poll(cards, { message: 'trees stand' }).toBeGreaterThan(0);
    await page.locator('#opt-trees').uncheck();
    await expect.poll(cards, { message: 'trees off' }).toBe(0);
    await game.settings('World');
    for (const [option, box, off] of [['minimap', '#minimap', true], ['compass', '#compass', true], ['showStats', '#stats-box', true], ['showCoords', '#location-coords', false]] as const) {
      const shown = game.page.locator(box);
      await expect(shown, `${option} before`).toBeVisible({ visible: off });
      await page.locator(`#opt-${option}`).setChecked(!off);
      await expect(shown, `${option} after`).toBeVisible({ visible: !off });
    }
    const width = () => game.vt((vt) => vt.renderer.domElement.width);
    const full = await width();
    await game.settings('Graphics');
    await page.locator('#opt-resolution').fill('0.5');
    await expect.poll(width, { message: 'half of the resolution' }).toBe(full / 2);
  });

  test('the curtain at the end of the map shows near it, and not as stripes at the horizon', async ({ game }) => {
    /** Pixels that the curtain changes in the view to the east; the map ends at x = 1000. */
    const curtain = async (x: number) => {
      await game.open({ x, y: 0, up: 50, heading: 90 }, { quality: 'low' });
      await game.until('the world is loaded', (vt) => vt.world.loading === 0);
      return game.vt(async (vt) => {
        await new Promise(requestAnimationFrame);
        const edge = vt.scene.getObjectByName('world-edge');
        const canvas = document.createElement('canvas');
        canvas.width = 320;
        canvas.height = 180;
        const c = canvas.getContext('2d', { willReadFrequently: true })!;
        // the first pictures after the start still settle, also without a curtain: compare the last two
        const [, , shown, hidden] = [true, true, true, false].map((visible) => {
          edge.visible = visible;
          vt.renderer.render(vt.scene, vt.camera);
          c.drawImage(vt.renderer.domElement, 0, 0, 320, 180);
          return c.getImageData(0, 0, 320, 180).data;
        });
        edge.visible = true;
        // two pictures of the same moment differ by a step or two of a colour
        return shown!.filter((v, i) => Math.abs(v - hidden![i]!) > 4).length;
      });
    };
    expect(await curtain(800), '200 m before the end').toBeGreaterThan(1000);
    expect(await curtain(-700), '1.7 km before the end').toBe(0);
  });

  // about twice the numbers of December 2026. Trees with real leaves stand in 3D only close by, and beyond as pictures of themselves; painted ones in 3D far around
  for (const [trees, photoLeaves, calls, triangles] of [
    ['with real leaves', true, 110, 40_000],
    ['with painted leaves', false, 220, 960_000],
  ] as const)
    test(`the number of draw calls and triangles stays below a limit, trees ${trees}`, async ({ game }) => {
      await settings(game, { quality: 3, photoLeaves });
      await game.open({ x: 300, y: -40, up: 30, heading: 60 }, { quality: 'high' });
      await game.until('the world is loaded', (vt, photo) => vt.world.loading === 0 && vt.world.trees + vt.world.cards > 0 && vt.worldStreamer.cards.likeNear === photo, photoLeaves);
      // (the trees change in the frames after that)
      await expect.poll(() => game.vt((vt) => vt.stats().triangles), 'triangles').toBeLessThan(triangles);
      expect(await game.vt((vt) => vt.stats().calls), 'draw calls').toBeLessThan(calls);
    });
});
