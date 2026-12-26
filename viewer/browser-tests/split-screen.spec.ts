/** Two people at one screen: the dialog where they join, both views and what is left afterwards (game-split.ts, game-frame.ts). */
import { expect, gate, test, text, type Game, type Vt } from './game.ts';

interface FakePad {
  axes: number[];
  buttons: { pressed: boolean; touched: boolean; value: number }[];
}
type PadWindow = Window & { fakePads: (FakePad | null)[] };

const BUTTON = { a: 0, x: 2, rt: 7, start: 9, up: 12, down: 13, right: 15 } as const;

/** Gamepads that only this test has: `plug` puts one into a slot. */
async function pads(game: Game): Promise<void> {
  await game.page.addInitScript(() => {
    const w = window as unknown as PadWindow;
    w.fakePads = [null, null, null, null];
    navigator.getGamepads = () => w.fakePads as unknown as Gamepad[];
  });
}
const plug = (game: Game, slot: number): Promise<void> =>
  game.page.evaluate((index) => {
    (window as unknown as PadWindow).fakePads[index] = { id: `Pad ${index + 1}`, index, connected: true, mapping: 'standard', timestamp: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) } as unknown as FakePad;
  }, slot);
const unplug = (game: Game, slot: number): Promise<void> => game.page.evaluate((i) => void ((window as unknown as PadWindow).fakePads[i] = null), slot);
const hold = (game: Game, slot: number, button: number, value: number): Promise<void> =>
  game.page.evaluate(([i, b, v]) => void ((window as unknown as PadWindow).fakePads[i!]!.buttons[b!] = { pressed: v! > 0, touched: v! > 0, value: v! }), [slot, button, value]);
const stick = (game: Game, slot: number, x: number): Promise<void> => game.page.evaluate(([i, v]) => void ((window as unknown as PadWindow).fakePads[i!]!.axes[0] = v!), [slot, x]);
/** Two frames with the button and two without it. */
async function tap(game: Game, slot: number, button: number): Promise<void> {
  const frames = () => game.page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await hold(game, slot, button, 1);
  await frames();
  await hold(game, slot, button, 0);
  await frames();
}

const dialog = (game: Game) => game.page.locator('.split-dialog');
const part = (game: Game, person: number) => game.page.locator('.split-part').nth(person - 1);
const openDialog = async (game: Game): Promise<void> => {
  await game.page.locator('#settings-button').click();
  await game.page.getByRole('menuitem', { name: text('game.split.title') }).click();
  await expect(dialog(game)).toBeVisible();
};
/** Both can drive: the loading screen is gone too (what is pressed before that waits for a new press). */
const bothDrive = (game: Game) => game.until('both sit in their vehicle', (vt) => vt.seats.length === 2 && vt.seats.every((s: Vt) => s.driving.active && !s.dataHold) && !document.querySelector('.input-held'));
const places = (game: Game) => game.vt((vt) => vt.seats.map((s: Vt) => [s.driving.vehicle.position.x, s.driving.vehicle.position.z]) as [number, number][]);
const apart = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
/** Starts without the dialog: each on a half of the keyboard. */
const splitKeys = async (game: Game): Promise<void> => {
  await game.vt((vt) => vt.split.start([{ source: { kind: 'keys', half: 'left' }, vehicle: 'car' }, { source: { kind: 'keys', half: 'right' }, vehicle: 'car' }]));
  await bothDrive(game);
};

test('two people join with their gamepads, and each drives only their own vehicle', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 2);
  await openDialog(game);
  const start = dialog(game).getByRole('button', { name: text('game.split.start'), exact: true });
  await expect(start, 'nobody joined').toBeDisabled();
  await tap(game, 2, BUTTON.a);
  await expect(dialog(game).locator('.split-place').first(), 'who presses first is the first player').toContainText('Pad 3');
  await expect(start, 'one is alone').toBeDisabled();
  await tap(game, 0, BUTTON.a);
  await expect(dialog(game).locator('.split-place').nth(1)).toContainText('Pad 1');
  await tap(game, 0, BUTTON.start);
  await bothDrive(game);
  await expect(dialog(game)).toBeHidden();

  // beside the first one: on the road, not in the other vehicle
  const [one, two] = await places(game);
  expect(apart(one!, two!)).toBeGreaterThan(1.9);
  expect(apart(one!, two!)).toBeLessThan(20);
  expect(await game.vt((vt) => vt.seats[1].driving.world.roads.nearest(vt.seats[1].driving.vehicle.position.x, vt.seats[1].driving.vehicle.position.z, 15)?.distance)).toBeLessThan(6);

  // the pad in slot 2 is that of the first person
  await stick(game, 2, 0.4);
  await hold(game, 2, BUTTON.rt, 1);
  await game.until('the first one drives away', (vt) => vt.seats[0].driving.vehicle.speed > 7);
  await expect(part(game, 1)).toContainText(/[2-9]\d/);
  const after = await places(game);
  expect(apart(after[1]!, two!), 'the second vehicle stands').toBeLessThan(0.3);
  await hold(game, 2, BUTTON.rt, 0);
  await stick(game, 2, 0);
  await hold(game, 0, BUTTON.rt, 1);
  await game.until('the second one drives too', (vt) => vt.seats[1].driving.vehicle.speed > 7);
  await hold(game, 0, BUTTON.rt, 0);
});

test('two people on one keyboard: the keys light up as they arrive, and each half drives its own vehicle', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await openDialog(game);
  await game.page.keyboard.down('KeyW');
  await game.page.keyboard.down('ArrowUp');
  await game.page.keyboard.down('ArrowLeft');
  await expect(dialog(game).locator('kbd.down')).toHaveText(['W', '↑', '←']);
  for (const key of ['KeyW', 'ArrowUp', 'ArrowLeft']) await game.page.keyboard.up(key);
  await expect(dialog(game).locator('kbd.down')).toHaveCount(0);
  await expect(dialog(game).locator('kbd.arrived')).toHaveCount(3);
  // the vehicle of the second person
  await dialog(game).locator('.split-place').nth(1).getByRole('button', { name: text('game.split.vehicle') }).click();
  await game.press('Enter');
  await bothDrive(game);
  expect(await game.vt((vt) => vt.seats.map((s: Vt) => s.driving.kind))).toEqual(['car', 'bike']);
  const before = await places(game);
  await game.hold('ArrowUp', 'the arrows drive the second vehicle', (vt) => vt.seats[1].driving.vehicle.speed > 6);
  expect(apart((await places(game))[0]!, before[0]!)).toBeLessThan(0.3);
  await game.hold('KeyW', 'W drives the first vehicle', (vt) => vt.seats[0].driving.vehicle.speed > 6);

  // what one person alone can do does nothing, and the game says so
  await game.press('F2');
  await expect(game.page.locator('#message')).toHaveText(text('game.split.onlyDrive'));
  expect(await game.vt((vt) => vt.seats[0].driving.active)).toBe(true);
});

test('the dialog closes with Escape and ×, and a person can leave it', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await openDialog(game);
  await game.press('KeyW');
  const first = dialog(game).locator('.split-place').first();
  await expect(first).toContainText(text('game.split.left'));
  await first.getByRole('button', { name: text('game.split.leave', { number: 1 }) }).click();
  await expect(first).toContainText(text('game.split.empty'));
  await game.press('Escape');
  await expect(dialog(game)).toBeHidden();
  await openDialog(game);
  await dialog(game).getByRole('button', { name: text('game.split.close') }).click();
  await expect(dialog(game)).toBeHidden();
  expect(await game.vt((vt) => vt.seats.length)).toBe(1);
});

test('after many times with two people nothing is left', async ({ game }) => {
  await game.page.addInitScript(() => {
    // how many listeners the page has on its window and document
    const w = window as unknown as { listeners: number };
    w.listeners = 0;
    for (const target of [window, document] as EventTarget[]) {
      const [add, remove] = [target.addEventListener, target.removeEventListener];
      const all = new Map<string, Set<unknown>>();
      target.addEventListener = function (type: string, f: never, o?: AddEventListenerOptions | boolean) {
        const set = all.get(type) ?? new Set();
        all.set(type, set);
        if (f && !set.has(f)) {
          set.add(f);
          w.listeners++;
          const gone = () => set.delete(f) && w.listeners--;
          if (typeof o === 'object') o.signal?.addEventListener('abort', gone);
        }
        return add.call(this, type, f, o);
      };
      target.removeEventListener = function (type: string, f: never, o?: EventListenerOptions | boolean) {
        if (all.get(type)?.delete(f)) w.listeners--;
        return remove.call(this, type, f, o);
      };
    }
  });
  await game.open({ x: 420, y: 15 });
  await game.drive();
  const state = () =>
    game.vt(async (vt) => {
      await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      const view = vt.renderer.getViewport({ copy: (v: { x: number; y: number; z: number; w: number }) => [v.x, v.y, v.z, v.w] }) as number[];
      const { geometries, textures } = vt.renderer.info.memory;
      let objects = 0;
      vt.scene.traverse(() => objects++);
      return { objects, geometries, textures, listeners: (window as unknown as { listeners: number }).listeners, aspect: vt.camera.aspect, fov: vt.camera.fov, scissor: vt.renderer.getScissorTest(), view, seats: vt.seats.length, split: document.querySelector('.split-screen') !== null, parts: document.querySelectorAll('.split-part').length };
    });
  // (the first time loads what stays loaded: the other vehicles' models)
  const round = async () => {
    await splitKeys(game);
    await game.vt((vt) => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => (vt.split.end(), done())))));
  };
  const alone = await state();
  await round();
  const once = await state();
  for (let i = 0; i < 6; i++) await round();
  const often = await state();
  expect(often).toEqual(once);
  const { geometries: _g, textures: _t, ...same } = alone;
  expect(often).toMatchObject(same);
  await expect(game.page.locator('#minimap')).toBeVisible();
  await game.hold('ArrowUp', 'the arrows are the first person’s again', (vt) => vt.driving.speedKmh > 15);
});

/** The mean difference of two pictures of a part of the screen, 0 to 255, and the largest one. */
const difference = (game: Game, move: string): Promise<{ left: number; right: number }> =>
  game.page.evaluate(
    `(async () => {
      const vt = window.vt, gl = vt.renderer.getContext(), [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
      const picture = () => new Promise((done) => {
        // right after the frame was drawn, before the browser takes the picture away
        const draw = vt.renderer.render, scene = vt.scene; let n = 0;
        vt.renderer.render = function (s, c) { draw.call(this, s, c); if (s !== scene || ++n % 2) return; vt.renderer.render = draw; const p = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p); done(p); };
      });
      const a = await picture();
      (${move})(vt);
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
      const b = await picture();
      const sum = [0, 0], count = [0, 0];
      for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { if (Math.abs(x - w / 2) < 4) continue; const i = (y * w + x) * 4, k = x < w / 2 ? 0 : 1; sum[k] += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); count[k] += 3; }
      return { left: sum[0] / count[0], right: sum[1] / count[1] };
    })()`,
  );

test('the picture of one person does not change when the other one looks around', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await splitKeys(game);
  await game.page.waitForTimeout(1500);
  const still = await difference(game, '() => undefined');
  const turned = await difference(game, '(vt) => (vt.seats[1].desktop.yaw += 1.5)');
  expect(turned.right, 'the right part shows another direction').toBeGreaterThan(5);
  expect(turned.left, 'the left part stays as it is').toBeLessThan(still.left + 0.5);
  // (the view of who drives turns back slowly)
  await game.vt((vt) => (vt.seats[1].desktop.yaw = 0));
  await game.page.waitForTimeout(1500);
  const other = await difference(game, '(vt) => (vt.seats[0].desktop.yaw += 1.5)');
  expect(other.left).toBeGreaterThan(5);
  expect(other.right).toBeLessThan(still.right + 0.5);
});

test('side by side on a wide window, one above the other on a high one; the map stops both', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await splitKeys(game);
  const boxes = async () => Promise.all([1, 2].map(async (n) => (await part(game, n).boundingBox())!));
  const size = game.page.viewportSize()!;
  let [a, b] = await boxes();
  expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width - 1);
  await game.page.setViewportSize({ width: 800, height: 900 });
  await game.until('the parts are one above the other', () => document.querySelectorAll('.split-part')[1]!.getBoundingClientRect().top > 400);
  [a, b] = await boxes();
  expect([a!.width, b!.width]).toEqual([800, 800]);
  expect(await game.vt((vt) => vt.seats.map((s: Vt) => s.camera.aspect))).toEqual([800 / 450, 800 / 450]);
  await game.page.setViewportSize(size);
  await game.page.keyboard.down('ArrowUp');
  await game.until('the second one drives', (vt) => vt.seats[1].driving.vehicle.speed > 6);
  await game.press('KeyM');
  await game.until('the map is open', (vt) => vt.nav.mapOpen);
  const at = (await places(game))[1]!;
  await game.page.waitForTimeout(500);
  expect(apart((await places(game))[1]!, at)).toBe(0);
  await game.press('KeyM');
  await game.page.keyboard.up('ArrowUp');
});

test('a gamepad that goes stops both, and the split screen can end there', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await game.vt((vt) => vt.split.start([{ source: { kind: 'pad', index: 0, id: 'Pad 1' }, vehicle: 'car' }, { source: { kind: 'pad', index: 1, id: 'Pad 2' }, vehicle: 'car' }]));
  await bothDrive(game);
  await unplug(game, 1);
  const hint = game.page.locator('#pause-hint');
  await expect(hint).toContainText(text('game.split.padLost', { number: 2 }));
  await plug(game, 1);
  await tap(game, 1, BUTTON.a);
  await expect(hint, 'a button on it goes on').toBeHidden();
  await unplug(game, 0);
  await expect(hint).toContainText(text('game.split.padLost', { number: 1 }));
  await hint.getByRole('button', { name: text('game.split.end') }).click();
  await expect(hint).toBeHidden();
  expect(await game.vt((vt) => [vt.seats.length, vt.driving.active])).toEqual([1, true]);
});

test('at the start of a race it says that there are no races on the split screen', async ({ game }) => {
  game.addRace({ id: 'street', name: 'Street race', start: gate(420) });
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await splitKeys(game);
  const prompt = game.page.locator('#race-prompt');
  await expect(prompt).toContainText(text('races.prompt.split'));
  await expect(prompt.getByRole('button')).toHaveCount(0);
  await game.press('Enter');
  expect(await game.vt((vt) => vt.races.racing)).toBe(false);
  await game.vt((vt) => vt.split.end());
  await expect(prompt.locator('.race-prompt-action')).toBeVisible();
});

test('a device with a finger only has no split screen', async ({ game }) => {
  await game.page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) => (q.includes('pointer: coarse') ? ({ ...real(q), matches: true, addEventListener: () => undefined, removeEventListener: () => undefined } as MediaQueryList) : real(q));
  });
  await game.open({ x: 420, y: 15 });
  await game.page.locator('#settings-button').click();
  await expect(game.page.getByRole('menuitem', { name: text('credits.title') })).toBeVisible();
  await expect(game.page.getByRole('menuitem', { name: text('game.split.title') })).toHaveCount(0);
});

test.describe('Start while the world is still loading', () => {
  const people = [{ source: { kind: 'pad', index: 0, id: 'Pad 1' }, vehicle: 'car' }, { source: { kind: 'pad', index: 1, id: 'Pad 2' }, vehicle: 'car' }];
  /** In every frame from now on: the screen, and how fast and where each vehicle is. */
  const watch = (game: Game) =>
    game.vt((vt) => {
      const w = window as unknown as { seen: unknown[] };
      w.seen = [];
      const look = () => {
        const splash = document.getElementById('splash')!;
        w.seen.push({ covered: !splash.hidden && !splash.classList.contains('splash-out'), held: document.querySelector('.input-held') !== null, seats: vt.seats.length, speeds: vt.seats.map((s: Vt) => (s.driving?.active ? s.driving.vehicle.speed : 0)), waits: vt.seats.map((s: Vt) => s.dataHold) });
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
  const seen = (game: Game) => game.page.evaluate(() => (window as unknown as { seen: unknown[] }).seen) as Promise<{ covered: boolean; held: boolean; seats: number; speeds: number[]; waits: boolean[] }[]>;

  test('a screen covers the game at once, nobody can drive, and then both drive at the same moment', async ({ game }) => {
    await pads(game);
    await game.open({ x: -900, y: 900 });
    await plug(game, 0);
    await plug(game, 1);
    await game.page.route('**/map/**', async (route) => {
      await new Promise((r) => setTimeout(r, /lines/.test(route.request().url()) ? 2500 : 300));
      await route.continue().catch(() => undefined);
    });
    // both press the gas before it starts, and keep it
    await hold(game, 0, BUTTON.rt, 1);
    await hold(game, 1, BUTTON.rt, 1);
    await watch(game);
    await game.vt((vt, who) => {
      vt.teleport(420, vt.walker.position.y, -15);
      void vt.split.start(who);
    }, people);
    await expect(game.page.locator('.splash-status')).toHaveText(text('game.split.loading'));
    await game.until('the screen is gone', () => document.getElementById('splash')!.hidden && !document.querySelector('.input-held'), undefined, 40_000);
    const frames = await seen(game);
    const up = frames.findIndex((f) => f.covered);
    expect(up, 'the screen is there at once').toBeGreaterThanOrEqual(0);
    expect(up, 'the screen is there at once').toBeLessThan(6);
    const covered = frames.filter((f) => f.covered);
    expect(covered.length).toBeGreaterThan(10);
    expect(covered.every((f) => f.held), 'the input is held').toBe(true);
    expect(covered.flatMap((f) => f.speeds).every((s) => Math.abs(s) < 0.1), 'no vehicle moves').toBe(true);
    const free = frames.slice(up).find((f) => !f.covered)!;
    expect(free.seats, 'both pictures come together').toBe(2);
    expect(free.waits, 'the ground is there for both').toEqual([false, false]);
    // (a trigger that was down all the time waits for a new press, as after every screen)
    for (const slot of [0, 1]) await hold(game, slot, BUTTON.rt, 0);
    await game.page.waitForTimeout(200);
    for (const slot of [0, 1]) await hold(game, slot, BUTTON.rt, 1);
    await game.until('both drive', (vt) => vt.seats.every((s: Vt) => s.driving.vehicle.speed > 4));
  });

  test('without a connection it says why, and one player goes on where they were', async ({ game }) => {
    game.allowErrors(/ERR_INTERNET_DISCONNECTED|Failed to (load|fetch)|\[world\]/);
    await game.open({ x: -900, y: 900, up: 60 });
    await game.page.route('**/map/**', (route) => route.abort('internetdisconnected'));
    await game.vt((vt, who) => {
      vt.teleport(420, vt.walker.position.y, -15);
      void vt.split.start(who);
    }, [{ source: { kind: 'keys', half: 'left' }, vehicle: 'car' }, { source: { kind: 'keys', half: 'right' }, vehicle: 'car' }]);
    await expect(game.page.locator('.splash-status')).toHaveText(text('game.split.loading'));
    await expect(game.page.locator('#splash')).toBeHidden({ timeout: 40_000 });
    await expect(game.page.locator('#message')).not.toBeEmpty();
    expect(await game.vt((vt) => [vt.seats.length, vt.walker.fly, !!vt.driving?.active, document.querySelector('.input-held') !== null])).toEqual([1, true, false, false]);
  });
});

/** The boxes of both parts and of the game that are shown and lie over each other, as `a + b`. */
const covered = (game: Game) =>
  game.page.evaluate(() => {
    const boxes = [...document.querySelectorAll<HTMLElement>('.split-dash, .split-map, .split-place-name, .split-others, .split-race, #settings-button, #stats-box, #message, #race-prompt')]
      .filter((e) => e.getClientRects().length > 0)
      .map((e, i) => ({ id: `${e.id || e.className} ${i}`, r: e.getBoundingClientRect() }));
    return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((b) => Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1).map((b) => `${a.id} + ${b.id}`));
  });

for (const [width, height] of [[1280, 720], [1920, 1080], [900, 1000]] as const)
  test(`each one has a minimap or an arrow with the distance, and a place, and no box covers another one: ${width} × ${height}`, async ({ game }) => {
    game.addRace({ id: 'street', name: 'Street race', start: gate(420) });
    await game.page.setViewportSize({ width, height });
    // the test map has no street names: its road lines (kind, name, …) get one here
    await game.page.route('**/map/nav/address/*.json', async (route) => {
      const response = await route.fetch();
      const tile = await response.json();
      await route.fulfill({ response, json: { ...tile, names: ['Example Street'], roads: tile.roads.map((v: number, i: number) => (i % 5 === 1 ? 0 : v)) } });
    });
    await game.open({ x: 420, y: 15 });
    await game.drive();
    await splitKeys(game);
    await expect(game.page.locator('.split-map')).toHaveCount(2);
    await expect(game.page.locator('.split-place-name').first()).toBeVisible();
    await expect(game.page.locator('#race-prompt')).toBeVisible();
    await expect.poll(() => covered(game), { message: 'side by side' }).toEqual([]);
    await expect(game.page.locator('.split-others:visible')).toHaveCount(0);
    // off in the settings, off for both: the arrow to the other one stands where the minimap was (the key of the settings belongs to the right half of the keyboard here)
    await game.page.locator('#settings-button').click();
    await game.page.getByRole('menuitem', { name: text('game.settingsButton.label') }).click();
    const page = await game.settings(text('settings.tab.world'));
    await page.locator('#opt-showAddress').setChecked(false);
    await page.locator('#opt-minimap').setChecked(false);
    await game.press('Escape');
    await expect(game.page.locator('.split-place-name:visible, .split-map:visible')).toHaveCount(0);
    await expect(game.page.locator('.split-others:visible')).toHaveCount(2);
    // the second one is far away, first behind and then before the first one
    const other = game.page.locator('.split-guide').first().locator('.split-other').nth(1);
    for (const x of [300, 560]) {
      await game.vt((vt, to) => vt.seats[1].driving.placeClear(to, -20, -Math.PI / 2), x);
      await expect(other).toContainText(/\d+ m/);
      await expect(other.locator('.split-other-pointer')).toBeVisible();
      await expect.poll(() => covered(game), { message: `the other one at ${x}` }).toEqual([]);
    }
    await game.vt((vt) => vt.split.end());
    await expect(game.page.locator('.split-guide')).toHaveCount(0);
  });

test('the map shows both, and goes out far enough for them', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await splitKeys(game);
  await game.vt((vt) => vt.seats[1].driving.placeClear(-900, 700, 0));
  await game.press('KeyM');
  await game.until('both are on the map', (vt) => {
    const v = vt.nav.map.state;
    return v.width > 1 && vt.seats.every((s: Vt) => Math.abs(s.driving.vehicle.position.x - v.cx) / v.mpp < v.width / 2 && Math.abs(s.driving.vehicle.position.z - v.cz) / v.mpp < v.height / 2);
  });
});

test('on the split screen both gamepads open the map with D-pad up, and it stays open while the stick moves', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await game.vt((vt) => vt.split.start([0, 1].map((index) => ({ source: { kind: 'pad', index, id: `Pad ${index + 1}` }, vehicle: 'car' }))));
  await bothDrive(game);
  for (const slot of [1, 0]) {
    await hold(game, slot, BUTTON.up, 1);
    await game.until('the map is open', (vt) => vt.nav.mapOpen);
    await stick(game, slot, 1);
    await game.page.waitForTimeout(300);
    expect(await game.vt((vt) => vt.nav.mapOpen), 'the held button does not close it').toBe(true);
    await stick(game, slot, 0);
    await hold(game, slot, BUTTON.up, 0);
    await tap(game, slot, BUTTON.up);
    await game.until('the map is closed', (vt) => !vt.nav.mapOpen);
  }
  expect(await game.vt((vt) => vt.seats.length)).toBe(2);
});

test('one player: D-pad up opens the map in the vehicle and closes it again; the settings say where a button works', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await tap(game, 0, BUTTON.a);
  await tap(game, 0, BUTTON.up);
  await game.until('the map is open', (vt) => vt.nav.mapOpen);
  await tap(game, 0, BUTTON.up);
  await game.until('the map is closed, and the vehicle still there', (vt) => !vt.nav.mapOpen && vt.driving.active);
  const page = await game.settings(text('settings.tab.pad'));
  await expect(page).toContainText(text('bindings.action.driveMap.label'));
  await expect(page.getByText(text('settings.pad.where.fly')).first()).toBeAttached();
});

test('a button on a second gamepad: one note says where two can play', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await tap(game, 0, BUTTON.a);
  const note = game.page.locator('#message');
  const hint = text('game.split.hint').replace('{split}', text('game.split.title'));
  await expect(note).not.toHaveText(hint);
  await tap(game, 1, BUTTON.a);
  await expect(note).toHaveText(hint);
  await expect(note).not.toHaveText(hint, { timeout: 30_000 });
  await tap(game, 1, BUTTON.a);
  await expect(note).not.toHaveText(hint);
});

/** The kind and the paint of the vehicle that each person sits in. */
const vehicles = (game: Game) =>
  game.vt((vt) =>
    vt.seats.map((s: Vt) => {
      const d = s.driving;
      let paint = '';
      ({ car: d.model, bike: d.bikeModel, kart: d.kartModel } as Vt)[d.kind].root.traverse((o: Vt) => o.material?.name === 'paint' && (paint = o.material.color.getHexString()));
      return { kind: d.kind, paint, look: d.bikeModel.look };
    }),
  ) as Promise<{ kind: string; paint: string; look: unknown }[]>;
const chooser = (game: Game) => game.page.locator('.split-vehicle');

test('with gamepads only: one chooses another vehicle and colour while the other one drives, and both are there after a reload', async ({ game }) => {
  test.setTimeout(120_000);
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await openDialog(game);
  await tap(game, 0, BUTTON.a);
  const places = dialog(game).locator('.split-place');
  await expect(places.first()).toContainText('Pad 1');
  await tap(game, 1, BUTTON.a);
  await expect(places.nth(1)).toContainText('Pad 2');
  // before the start: the second one takes the motorbike
  await tap(game, 1, BUTTON.down);
  await expect(places.nth(1).locator('.split-choice-row.selected')).toHaveCount(1);
  await tap(game, 1, BUTTON.right);
  await expect(places.nth(1)).toContainText(text('settings.option.vehicle.choice.motorbike'));
  await expect(places.first()).toContainText(text('settings.option.vehicle.choice.car'));
  await tap(game, 1, BUTTON.a);
  await expect(dialog(game), 'A is done, and does not start').toBeVisible();
  await tap(game, 1, BUTTON.a);
  await bothDrive(game);
  const before = await vehicles(game);
  expect(before.map((v) => v.kind)).toEqual(['car', 'bike']);
  const settings = await game.vt((vt) => JSON.stringify(vt.settings.options ?? null));

  // while they play: the next model and the next colour
  await hold(game, 0, BUTTON.rt, 1);
  await tap(game, 1, BUTTON.down);
  await expect(chooser(game)).toHaveCount(1);
  await tap(game, 1, BUTTON.down);
  await tap(game, 1, BUTTON.right);
  await tap(game, 1, BUTTON.down);
  await tap(game, 1, BUTTON.right);
  await game.until('the first one drives', (vt) => vt.seats[0].driving.vehicle.speed > 6);
  expect(await game.vt((vt) => vt.seats[1].driving.vehicle.speed)).toBe(0);
  await hold(game, 0, BUTTON.rt, 0);
  const after = await vehicles(game);
  expect(after[0]).toEqual(before[0]);
  expect(after[1]!.look).not.toEqual(before[1]!.look);
  expect(after[1]!.paint).not.toBe(before[1]!.paint);
  expect(await game.vt((vt) => JSON.stringify(vt.settings.options ?? null)), 'the settings of one player are as before').toBe(settings);
  // the box is in the part of its player
  for (const size of [{ width: 1280, height: 720 }, { width: 900, height: 1000 }]) {
    await game.page.setViewportSize(size);
    await expect.poll(() => game.page.evaluate(() => {
      const [p, b] = [document.querySelectorAll('.split-guide')[1]!, document.querySelector('.split-vehicle')!].map((e) => e.getBoundingClientRect());
      return b!.left >= p!.left && b!.right <= p!.right && b!.top >= p!.top && b!.bottom <= p!.bottom;
    })).toBe(true);
  }
  await tap(game, 1, BUTTON.a);
  await expect(chooser(game)).toHaveCount(0);
  await hold(game, 1, BUTTON.rt, 1);
  await game.until('the second one drives on', (vt) => vt.seats[1].driving.vehicle.speed > 6);
  await hold(game, 1, BUTTON.rt, 0);

  await game.reload();
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await openDialog(game);
  await tap(game, 0, BUTTON.a);
  await expect(places.first()).toContainText('Pad 1');
  await tap(game, 1, BUTTON.a);
  await expect(places.nth(1)).toContainText('Pad 2');
  await tap(game, 0, BUTTON.start);
  await bothDrive(game);
  expect(await vehicles(game)).toEqual(after);
});

test('each half of the keyboard chooses for its own player', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await splitKeys(game);
  const [one, two] = await vehicles(game);
  expect(one!.paint, 'the same car in two colours').not.toBe(two!.paint);
  await game.press('KeyU');
  await expect(chooser(game)).toHaveCount(1);
  await game.press('KeyV');
  await expect(chooser(game)).toHaveCount(2);
  await game.press('KeyD');
  await game.until('the first one has the motorbike', (vt) => vt.seats[0].driving.kind === 'bike');
  expect(await game.vt((vt) => vt.seats[1].driving.kind)).toBe('car');
  await game.press('ArrowLeft');
  await game.until('the second one has the go-kart', (vt) => vt.seats[1].driving.kind === 'kart');
  await game.press('Escape');
  await expect(chooser(game)).toHaveCount(1);
  await game.press('KeyU');
  await expect(chooser(game)).toHaveCount(0);
});
