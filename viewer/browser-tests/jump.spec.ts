import { expect, test, text, type Game } from './game.ts';

/** Every file of the map (or only these) that the page asks for from now on arrives this much later (`undefined`: never). */
const slow = (game: Game, ms: number | undefined, files: string | RegExp = '**/map/**') =>
  game.page.route(files, async (route) => {
    if (ms === undefined) return route.abort('internetdisconnected');
    await new Promise((r) => setTimeout(r, ms));
    await route.continue().catch(() => undefined);
  });

/** Writes down when the screen comes and goes, and what the game does at that moment. */
const watch = (game: Game) =>
  game.vt((vt) => {
    const el = document.getElementById('splash')!;
    const w = window as any;
    w.jumps = [];
    let up = false;
    /** What is drawn near the player: the ground at its finest level, and the roads on it. */
    const drawn = () => {
      const s = vt.worldStreamer;
      const { x, z } = vt.driving?.active ? vt.driving : vt.walker.position;
      const { shown, built } = s.levelAt(x, z);
      const near = s.roadTiles.filter((t: any) => x > t.box.minX - 100 && x < t.box.maxX + 100 && z > t.box.minZ - 100 && z < t.box.maxZ + 100);
      return { finest: shown === built, roads: near.length, seen: near.filter((t: any) => s.items.get(`roads:${t.id}`)?.object?.visible).length };
    };
    const look = () => {
      const now = !el.hidden && !el.classList.contains('splash-out');
      if (now !== up) w.jumps.push({ up: now, at: performance.now(), text: el.querySelector('.splash-status')!.textContent, held: document.querySelector('.input-held') !== null, drawn: drawn() });
      up = now;
      if (vt.races?.racing) w.raceAt ??= { at: performance.now(), hidden: el.hidden };
      requestAnimationFrame(look);
    };
    look();
  });
const jumps = (game: Game) => game.page.evaluate(() => (window as any).jumps) as Promise<{ up: boolean; at: number; text: string; held: boolean; drawn: { finest: boolean; roads: number; seen: number } }[]>;
const gone = (game: Game, count = 1, timeout = 30_000) => game.until('the screen is gone', `(vt) => window.jumps.filter((j) => !j.up).length >= ${count} && document.getElementById('splash').hidden`, undefined, timeout);

const FAR = { x: 640, y: -560 };

test.describe('a jump', () => {
  test('to a place that is not loaded shows the screen until the world is there', async ({ game }) => {
    await game.open({ x: -900, y: 900 });
    await watch(game);
    await slow(game, 500);
    await game.vt((vt, p) => vt.teleportTo(p.x, -p.y, 'Far away'), FAR);
    await expect(game.page.locator('#splash')).toBeVisible();
    await expect(game.page.locator('.splash-status')).toHaveText(text('map.teleport.loadingTo', { place: 'Far away' }));
    // no key does anything meanwhile
    await game.press('KeyM', 'Comma', 'KeyV');
    await gone(game);
    expect(await game.vt((vt) => [vt.nav.mapOpen, !!vt.driving?.active])).toEqual([false, false]);
    const [up, down] = await jumps(game);
    expect(up!.held, 'the input is held').toBe(true);
    expect(down!.held, 'and released when the screen goes').toBe(false);
    expect(down!.at - up!.at, 'no flicker').toBeGreaterThan(780);
    expect(await game.vt((vt, p) => vt.village.terrainHeightAt(p.x, -p.y) !== undefined && Math.hypot(vt.walker.position.x - p.x, vt.walker.position.z + p.y) < 60, FAR)).toBe(true);
    await game.press('KeyM');
    await game.until('the keys work again', (vt) => vt.nav.mapOpen);
  });

  for (const how of ['on foot', 'in the car', 'flying'] as const)
    test(`${how}: when the screen goes, the roads are drawn on the finest ground`, async ({ game }) => {
      await game.open({ x: -900, y: 900, up: how === 'flying' ? 40 : 0 });
      if (how === 'in the car') await game.drive({ x: -600, y: 500, heading: 0 });
      await watch(game);
      // the fine ground comes long after the roads: until then no road is drawn, and the coarse ground is seen
      await slow(game, 3500, /\/map\/terrain\/[4-9]\//);
      await game.vt((vt) => vt.teleportTo(600, -20, 'Far away'));
      await gone(game);
      const [up, down] = await jumps(game);
      expect(up!.drawn.finest && up!.drawn.seen === up!.drawn.roads, 'the place was not finished when the screen came').toBe(false);
      expect(down!.drawn.finest, 'the finest ground is drawn').toBe(true);
      expect(down!.drawn.roads).toBeGreaterThan(0);
      expect(down!.drawn.seen, 'every road near the player is drawn').toBe(down!.drawn.roads);
      expect(down!.at - up!.at).toBeLessThan(14_700);
    });

  test('to a place nearby shows nothing', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    await watch(game);
    await game.vt((vt) => vt.teleportTo(600, -20, 'near'));
    await game.until('the walker is there', (vt) => Math.abs(vt.walker.position.x - 600) < 5);
    await game.page.waitForTimeout(1000);
    expect(await jumps(game)).toEqual([]);
  });

  test('of 80 m keeps the last picture while a few files load, without a screen', async ({ game }) => {
    await game.open({ x: 0, y: -60 });
    await watch(game);
    await slow(game, 300);
    await game.vt((vt) => vt.teleportTo(16, -15, 'near'));
    await game.until('the jump is over', (vt) => Math.hypot(vt.walker.position.x - 16, vt.walker.position.z + 15) < 40 && !document.querySelector('.input-held'));
    expect(await jumps(game)).toEqual([]);
  });

  test('of a flyer, and another one during the screen', async ({ game }) => {
    await game.open({ x: -900, y: 900, up: 60 });
    await watch(game);
    await slow(game, 700);
    await game.vt((vt, p) => vt.teleportTo(p.x, -p.y, 'first'), FAR);
    await expect(game.page.locator('.splash-status')).toContainText('first');
    await game.vt((vt) => vt.teleportTo(-560, 640, 'second'));
    await expect(game.page.locator('.splash-status')).toContainText('second');
    await gone(game);
    expect(await game.vt((vt) => [vt.walker.fly, Math.round(vt.walker.position.x), document.querySelector('.input-held') !== null])).toEqual([true, -560, false]);
  });

  test('to the start of a race: it begins when the screen is gone', async ({ game }) => {
    game.addRace({ id: 'street', name: 'Street race' });
    await game.open({ x: -900, y: 900 });
    await game.openMap(0, 0);
    await game.page.locator('.map-races-button').click();
    await watch(game);
    await slow(game, 500);
    await game.page.locator('.map-races .race-start-button').click();
    await game.until('the race is ready on the line', (vt) => vt.races.racing && Math.abs(vt.driving.x - 420) < 5);
    expect((await jumps(game)).map((j) => j.up)).toEqual([true, false]);
    expect(await game.page.evaluate(() => (window as any).raceAt.hidden)).toBe(true);
  });

  test('without a connection: the screen goes, and the player can move', async ({ game }) => {
    game.allowErrors(/ERR_INTERNET_DISCONNECTED|Failed to (load|fetch)|\[world\]/);
    await game.open({ x: -900, y: 900 });
    await watch(game);
    await slow(game, undefined);
    await game.vt((vt, p) => vt.teleportTo(p.x, -p.y, 'far'), FAR);
    await game.until('the walker is there', (vt) => vt.walker.position.x > 500 && !document.querySelector('.input-held'));
    await expect(game.page.locator('#splash')).toBeHidden();
  });
});
