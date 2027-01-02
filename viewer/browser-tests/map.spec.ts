import { LV95 } from '../../tools/lib/crs.ts';
import { expect, test, text, type Game, type Vt } from './game.ts';

const search = (game: Game) => game.page.locator('#map-screen .map-search');
const results = (game: Game) => game.page.locator('#map-screen .map-results li');
const destination = (game: Game) => game.vt((vt) => vt.nav.state.destination && { x: vt.nav.state.destination.x, y: -vt.nav.state.destination.z, label: vt.nav.state.destination.label });

test.describe('map', () => {
  test('M, Esc and × close it, and the world waits while it is open', { tag: '@core' }, async ({ game }) => {
    await game.open({ x: 0, y: -60, up: 20 });
    const screen = game.page.locator('#map-screen');
    for (const close of ['KeyM', 'Escape', '×']) {
      await game.press('KeyM');
      await expect(screen).toBeVisible();
      const z = await game.vt((vt) => vt.walker.position.z);
      await game.page.keyboard.down('KeyW');
      await game.vt(async () => {
        for (let i = 0; i < 20; i++) await new Promise(requestAnimationFrame);
      });
      await game.page.keyboard.up('KeyW');
      expect(await game.vt((vt) => vt.walker.position.z), 'the player waits').toBe(z);
      if (close === '×') await game.page.getByRole('button', { name: text('map.button.close.title') }).click();
      else await game.press(close);
      await expect(screen, `${close} closes the map`).toBeHidden();
    }
  });

  test('drag, wheel, + and −, and C move the map', async ({ game }) => {
    await game.open({ x: 0, y: -60 });
    await game.openMap(0, 0, 2);
    const view = () => game.vt((vt) => vt.nav.map.state);
    const mouse = game.page.mouse;
    await mouse.move(640, 500);
    await mouse.down();
    await mouse.move(740, 550, { steps: 4 });
    await mouse.up();
    const dragged = await view();
    expect([dragged.cx, dragged.cz].map(Math.round), 'dragged 100 pixels to the right and 50 down, 2 m each').toEqual([-200, -100]);
    expect(await destination(game), 'a drag sets no destination').toBeFalsy();
    await mouse.wheel(0, -300);
    await expect.poll(async () => (await view()).mpp, { message: 'the wheel zooms in' }).toBeLessThan(2);
    const near = (await view()).mpp;
    await game.press('Minus');
    await expect.poll(async () => (await view()).mpp, { message: '− zooms out' }).toBeGreaterThan(near);
    const far = (await view()).mpp;
    await game.press('Equal');
    await expect.poll(async () => (await view()).mpp, { message: '+ zooms in' }).toBeLessThan(far);
    await game.press('KeyC');
    await expect.poll(async () => { const v = await view(); return [v.cx, v.cz].map(Math.round); }, { message: 'C goes back to the player' }).toEqual([0, 60]);
  });

  test('the search finds a part of a name, with the keyboard, and a street', async ({ game }) => {
    await game.open();
    await game.openMap();
    await search(game).fill('ostwei');
    await expect(results(game).first()).toContainText('Ostweiler');
    await game.press('ArrowDown');
    await expect(results(game).nth(1), 'the second result is chosen').toHaveClass(/selected/);
    await game.press('ArrowUp', 'Enter');
    await expect.poll(async () => (await destination(game))?.label).toContain('Ostweiler');
    await search(game).fill('zzzz');
    await expect(results(game)).toHaveCount(0);
  });

  test('a pasted position: the point, and the teleport takes its height and heading', async ({ game }) => {
    await game.open();
    await game.openMap();
    for (const paste of [`${game.position({ x: 300, y: -200, up: 40, heading: 90 })}`, `https://localhost/?at=${game.position({ x: 300, y: -200, up: 40, heading: 90 })}`]) {
      await search(game).fill(paste);
      await expect(results(game)).toHaveCount(1);
      await game.press('Enter');
      await expect.poll(async () => { const d = await destination(game); return d && [d.x, d.y].map(Math.round); }).toEqual([300, -200]);
      await game.press('Delete');
      await expect.poll(() => destination(game), { message: 'Delete clears the destination' }).toBeFalsy();
    }
    await search(game).fill(game.position({ x: 300, y: -200, up: 40, heading: 90 }));
    await expect(results(game)).toHaveCount(1);
    await game.press('Enter');
    await expect.poll(() => destination(game)).toBeTruthy();
    await game.press('KeyT');
    await expect(game.page.locator('#map-screen'), 'the teleport closes the map').toBeHidden();
    await game.until('the player is 40 m above the point', (vt) => {
      const p = vt.walker.position;
      return Math.hypot(p.x - 300, p.z - 200) < 2 && Math.abs(p.y - vt.village.terrainHeightAt(p.x, p.z) - 40) < 3;
    });
    const look = await game.vt((vt) => vt.camera.getWorldDirection(vt.camera.position.clone()));
    expect((Math.atan2(look.x, -look.z) * 180) / Math.PI, 'the heading, degrees from north').toBeCloseTo(90, 0);
  });

  test('a paste into the game teleports to coordinates and to a place; a part of a name opens the map', async ({ game, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await game.open({ x: 0, y: -60 });
    const screen = game.page.locator('#map-screen');
    const paste = async (what: string) => {
      await game.until('no jump holds the input', () => !document.querySelector('.input-held'));
      await game.page.evaluate((copied) => navigator.clipboard.writeText(copied), what);
      await game.press('ControlOrMeta+KeyV');
    };
    const { lat, lon } = LV95.toWgs84({ e: 2601000 - 200, n: 1201000 - 250 });
    for (const [what, x, y] of [['2601300, 1200800', 300, -200], [`${lat.toFixed(6)} ${lon.toFixed(6)}`, -200, -250]] as const) {
      await paste(what);
      await game.until(`the player is at ${what}`, (vt, p) => Math.hypot(vt.walker.position.x - p.x, vt.walker.position.z + p.y) < 5, { x, y });
      await expect(screen, 'the map stays closed').toBeHidden();
    }
    await paste('ostweiler');
    await game.until('the player is at a place with this name', (vt) => vt.nav.search('ostweiler').some((p: { name: string; x: number; z: number }) => p.name === 'Ostweiler' && Math.hypot(vt.walker.position.x - p.x, vt.walker.position.z - p.z) < 60));
    await expect(screen).toBeHidden();
    const at = () => game.vt((vt) => [vt.walker.position.x, vt.walker.position.z].map(Math.round));
    await paste('see you at Ostweiler');
    await game.note(text('map.paste.nothing'));
    const before = await at();
    await paste('ostwei');
    await expect(screen).toBeVisible();
    await expect(search(game)).toHaveValue('ostwei');
    await expect(results(game).first()).toContainText('Ostweiler');
    // the field has the focus: the browser pastes into it, and the game does nothing
    await search(game).fill('');
    await paste('2601300, 1200800');
    await expect(search(game)).toHaveValue('2601300, 1200800');
    await expect(screen).toBeVisible();
    expect(await at(), 'the player has not moved').toEqual(before);
  });

  test('a plugin takes a pasted text, in the game and in the search of the map; the rest goes on as before', async ({ game, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await game.open({ x: 0, y: -60 });
    await game.vt((vt) => {
      const w = window as unknown as { pasted: { text: string; current(): boolean }[]; acted: string[] };
      w.pasted = [];
      w.acted = [];
      const take = (p: { text: string; current(): boolean }) => {
        if (!p.text.startsWith('mine:')) return false;
        w.pasted.push(p);
        if (p.text === 'mine:2') setTimeout(() => p.current() && w.acted.push(p.text), 500);
        return true;
      };
      vt.plugins.slots.add('paste', { take });
    });
    const pasted = () => game.page.evaluate(() => (window as unknown as { pasted: { text: string; current(): boolean }[] }).pasted.map((p) => [p.text, p.current()]));
    const paste = async (what: string) => {
      await game.page.evaluate((copied) => navigator.clipboard.writeText(copied), what);
      await game.press('ControlOrMeta+KeyV');
    };
    await paste('mine:1');
    await expect.poll(pasted).toEqual([['mine:1', true]]);
    await game.openMap();
    expect(await pasted(), 'the map was opened').toEqual([['mine:1', false]]);
    await search(game).focus();
    await paste('mine:2');
    await expect.poll(pasted).toEqual([['mine:1', false], ['mine:2', true]]);
    await expect(search(game), 'the plugin has the text').toHaveValue('');
    await expect.poll(() => game.page.evaluate(() => (window as unknown as { acted: string[] }).acted), { message: 'the plugin can act on it half a second later' }).toEqual(['mine:2']);
    await game.vt((vt) => vt.nav.map.say('Not here.'));
    await expect(game.page.locator('#map-screen .map-status'), 'what a plugin says is seen on the map, which covers the notes').toHaveText('Not here.');
    await paste('ostwei');
    await expect(search(game)).toHaveValue('ostwei');
    await expect(results(game).first()).toContainText('Ostweiler');
    expect((await pasted()).at(-1), 'something else was searched').toEqual(['mine:2', false]);
  });

  test('"Copy" gives a text that the search reads back to the same place', async ({ game, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await game.open();
    await game.openMap(300, -300);
    await game.clickMap(300, -300);
    await expect.poll(() => destination(game)).toBeTruthy();
    const point = (await destination(game))!;
    // the player's own position has the first button, the point the second
    await game.page.locator('.map-copy').nth(1).click();
    const clipboard = () => game.page.evaluate(() => navigator.clipboard.readText());
    await expect.poll(clipboard, { message: 'the clipboard has a position' }).toMatch(/\d/);
    const copied = await clipboard();
    await game.page.getByRole('button', { name: text('map.button.clear.title') }).click();
    await expect.poll(() => destination(game), { message: 'the button clears the destination' }).toBeFalsy();
    await search(game).fill(copied);
    await expect(results(game)).toHaveCount(1);
    await game.press('Enter');
    await expect.poll(async () => { const d = await destination(game); return d ? Math.hypot(d.x - point.x, d.y - point.y) : 1e9; }, { message: 'metres between the copied and the found point' }).toBeLessThan(2);
  });

  test('a route by car: a click, the way over the roads, its arrival', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    await game.drive({ x: 420, y: 20, heading: 90 });
    await game.openMap(550, 20, 1);
    await game.clickMap(560, 20);
    await game.until('a route is found', (vt) => vt.nav.state.route);
    const length = await game.vt((vt) => vt.nav.state.route.length);
    expect(length, 'metres to drive').toBeGreaterThan(120);
    expect(length, 'metres to drive').toBeLessThan(170);
    await expect(game.page.locator('#map-screen .map-status')).toContainText('m');
    await game.press('KeyM');
    const box = (await game.page.locator('#nav').boundingBox())!;
    const window = game.page.viewportSize()!;
    expect((box.width * box.height) / (window.width * window.height), 'the part of the picture that the box of the route covers').toBeLessThan(0.15);
    await game.driveUntil('the car arrives and the destination goes away', 60, (vt) => !vt.nav.state.destination || vt.driving.x > 640);
    expect(await destination(game), 'arrived').toBeFalsy();
  });

  test('the line on the road runs in the middle of the carriageway', async ({ game }) => {
    await game.open({ x: 200, y: 280 });
    await game.drive({ x: 200, y: 293.5, heading: 90 });
    await game.openMap(450, 300, 1);
    await game.clickMap(500, 296);
    await game.until('a route is found', (vt) => vt.nav.state.route);
    await game.press('KeyM');
    await game.until('the line is on the road', (vt) => vt.nav.ribbon.visible);
    const middles = await game.vt((vt) => {
      const p = vt.nav.ribbon.geometry.attributes.position.array;
      const out: number[] = [];
      for (let i = 0; i < p.length; i += 6) out.push(-(p[i + 2] + p[i + 5]) / 2);
      return out;
    });
    expect(middles.length).toBeGreaterThan(50);
    for (const y of middles) expect(Math.abs(y - 293.5), 'metres beside the middle').toBeLessThan(0.3);
  });

  test('a teleport onto a house arrives in the air above it, on foot and in the car; beside it the car comes to the road', { tag: '@core' }, async ({ game }) => {
    await game.open({ x: 0, y: -60 });
    /** 30 m over the highest point of the house at (10, 10) to (22, 20), looking down at it. */
    const above = (vt: Vt) => {
      const { x, y, z } = vt.walker.position;
      const top = vt.worldStreamer.objectTopAt(16, -15);
      return !vt.nav.mapOpen && !vt.driving?.active && vt.walker.fly && Math.hypot(x - 16, z + 15) < 1 && top !== undefined && Math.abs(y - top - 30) < 0.5 && vt.camera.rotation.x < -0.5;
    };
    await game.openMap(16, 15, 0.5);
    await game.clickMap(16, 15);
    await game.press('KeyT');
    await game.until('the walker flies above the house', above);
    await game.note(text('map.teleport.backToWalk', { keys: 'F' }));
    await game.press('KeyF');
    await game.until('and lands', (vt) => !vt.walker.fly);
    await game.vt((vt) => vt.teleportTo(0, 60, 'the street'));
    await game.drive();
    await game.openMap(16, 15, 0.5);
    await game.clickMap(16, 15);
    await game.press('KeyT');
    await game.until('out of the car, above the house', above);
    await game.note(text('map.teleport.backToCar', { keys: 'V' }));
    // (waits until the screen of the jump lets the keys through)
    await game.drive();
    await game.openMap(-600, 200, 1);
    await game.clickMap(-560, 200);
    // the teleport key works outside the map too
    await game.press('KeyM', 'KeyT');
    await game.until('the car stands on the road nearby', (vt) => Math.abs(vt.driving.x + 600) < 6 && Math.abs(vt.driving.z + 200) < 30);
  });

  for (const [name, over] of [['a building', -1], ['the low part of a building with a tower', 40]] as const)
    test(`a teleport with the car onto a bridge over ${name} arrives on the bridge`, async ({ game }) => {
      await game.open({ x: 0, y: -60 });
      await game.drive();
      // (no building of the test map is under a bridge: one is said to be there)
      const deck = await game.vt((vt, over) => {
        const y = vt.worldRoads.deckAt(50, 600, 1e5);
        vt.worldStreamer.objectTopAt = () => y + over;
        return y;
      }, over);
      await game.openMap(50, -600, 0.5);
      await game.clickMap(50, -600);
      await game.press('KeyT');
      await game.until('the car stands on the bridge', (vt, y) => !vt.nav.mapOpen && !!vt.driving?.active && Math.abs(vt.driving.x - 50) < 3 && Math.abs(vt.driving.z - 600) < 6 && Math.abs(vt.driving.y - y) < 0.5, deck);
    });

  test('a route on foot: a new one after leaving it and in the car', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    await game.openMap(500, 20, 1);
    await game.clickMap(560, 20);
    await game.until('a route on foot is found', (vt) => vt.nav.state.route?.mode === 'foot');
    const status = game.page.locator('#map-screen .map-status');
    await expect(status).toContainText(text('map.nav.onFoot', { distance: '', duration: '' }).split(':')[0]!);
    await game.press('KeyM');
    // away from the route, beside another road
    await game.vt((vt) => vt.teleport(700, vt.village.terrainHeightAt(700, 200), 200));
    await game.note(text('map.nav.offRoute'));
    await game.press('KeyV');
    await game.note(text('map.nav.newRouteCar'));
  });

  test('a position without a map says so and sets no destination; the credits and the street are named', async ({ game }) => {
    // the test map has no street names for the location line: its road lines (kind, name, …) get one here
    await game.page.route('**/map/nav/address/*.json', async (route) => {
      const response = await route.fetch();
      const tile = await response.json();
      await route.fulfill({ response, json: { ...tile, names: ['Example Street'], roads: tile.roads.map((v: number, i: number) => (i % 5 === 1 ? 0 : v)) } });
    });
    await game.open({ x: 420, y: 20 });
    await expect(game.page.locator('#location-address'), 'the location line').toContainText('Example Street');
    await game.openMap();
    await expect(game.page.locator('#map-screen .map-here'), 'the location line on the map').toContainText('Example Street');
    await expect(game.page.locator('#map-screen .map-attribution')).toContainText('swisstopo');
    await search(game).fill(game.position({ x: 50_000, y: 0 }));
    await expect(results(game)).toContainText(text('map.result.noMap'));
    await game.press('Enter');
    await expect(game.page.locator('#map-screen .map-status')).toContainText(text('map.noMap', { place: '\u0000' }).split('\u0000')[1]!);
    expect(await destination(game)).toBeFalsy();
  });
});
