/** Two people at one screen: the dialog where they join, both views and what is left afterwards (game-split.ts, game-frame.ts). */
import { BUTTON, hold, pads, plug, pressStart, stick, tap, unplug } from './fake-pads.ts';
import { expect, gate, test, text, type Game, type Vt } from './game.ts';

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
  await expect(dialog(game).locator('.split-half').first(), 'two gamepads need no keys').toBeHidden();
  await expect(start).toBeInViewport({ ratio: 1 });
  // A and Menu from anywhere else start nothing, and nobody starts while the other one chooses
  await tap(game, 0, BUTTON.a);
  await tap(game, 0, BUTTON.start);
  await tap(game, 2, BUTTON.down);
  await expect(start).toBeDisabled();
  await expect(dialog(game)).toContainText(text('game.split.stillChoosing', { name: text('game.split.player', { number: 1 }) }));
  await pressStart(game, 0);
  await tap(game, 2, BUTTON.a);
  await expect(start).toBeEnabled();
  await expect(start, 'the golden mark').toHaveClass(/chosen/);
  await tap(game, 0, BUTTON.a);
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
  await expect(dialog(game).getByRole('button', { name: text('game.split.start'), exact: true }), 'also in a low window').toBeInViewport({ ratio: 1 });
  // the vehicle of the second person
  await dialog(game).locator('.split-place').nth(1).getByRole('button', { name: text('game.split.vehicle') }).click();
  await game.press('Enter');
  await expect(dialog(game), 'Enter that is not on the button does nothing').toBeVisible();
  await dialog(game).getByRole('button', { name: text('game.split.start'), exact: true }).focus();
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
  await expect(game.page.locator('#message'), 'no note stays over the picture of one of them').toBeHidden();
  expect(await game.vt((vt) => vt.seats[0].driving.active)).toBe(true);
});

test('the dialog closes with Escape and ×, and a person can leave it', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await openDialog(game);
  await game.press('KeyW');
  const first = dialog(game).locator('.split-place').first();
  await expect(first).toContainText(text('game.split.left'));
  await first.getByRole('button', { name: text('game.split.leave', { name: text('game.split.player', { number: 1 }) }) }).click();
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
      // (without the tiles of the map: trees can arrive at any time)
      const count = (o: Vt): void => {
        objects++;
        if (o.name !== 'world') o.children.forEach(count);
      };
      count(vt.scene);
      return { objects, geometries, textures, listeners: (window as unknown as { listeners: number }).listeners, aspect: vt.camera.aspect, fov: vt.camera.fov, scissor: vt.renderer.getScissorTest(), view, seats: vt.seats.length, split: document.querySelector('.split-screen') !== null, parts: document.querySelectorAll('.split-part').length };
    });
  // (the first time loads what stays loaded: the other vehicles' models)
  const round = async () => {
    await splitKeys(game);
    await game.vt((vt) => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => (vt.split.end(), done())))));
  };
  let [last, since] = ['', 0];
  await expect.poll(async () => {
    const now = JSON.stringify(await game.vt((vt) => vt.renderer.info.memory));
    if (now !== last) [last, since] = [now, Date.now()];
    return Date.now() - since;
  }, { message: 'the map has loaded', timeout: 20_000 }).toBeGreaterThan(1500);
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
  // the view of who drives turns back slowly, over more time when the frames are slow: until it stands still
  await game.page.evaluate(`(async () => {
    const { desktop, driving } = window.vt.seats[1];
    desktop.yaw = 0;
    let last = driving.cam.clone();
    for (let still = 0; still < 10; last = driving.cam.clone()) {
      await new Promise(requestAnimationFrame);
      still = driving.cam.distanceTo(last) < 1e-5 ? still + 1 : 0;
    }
  })()`);
  const other = await difference(game, '(vt) => (vt.seats[0].desktop.yaw += 1.5)');
  expect(other.left).toBeGreaterThan(5);
  expect(other.right).toBeLessThan(still.right + 0.5);
});

test('side by side on a wide window, one above the other on a high one; the pause stops both', async ({ game }) => {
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
  await game.press('KeyJ');
  await expect(game.page.locator('.game-paused')).toHaveCount(1);
  const at = (await places(game))[1]!;
  await game.page.waitForTimeout(500);
  expect(apart((await places(game))[1]!, at)).toBe(0);
  await game.press('KeyJ');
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
  await expect(hint).toContainText(text('game.split.padLost', { name: text('game.split.player', { number: 2 }) }));
  await plug(game, 1);
  await tap(game, 1, BUTTON.a);
  await expect(hint, 'a button on it goes on').toBeHidden();
  await unplug(game, 0);
  await expect(hint).toContainText(text('game.split.padLost', { name: text('game.split.player', { number: 1 }) }));
  // A of the other one presses the golden button: a question, with No first
  await expect(hint.locator('button.chosen')).toHaveText(text('game.split.end'));
  const question = game.page.locator('.confirm-dialog');
  await tap(game, 1, BUTTON.a);
  await expect(question.locator('.confirm-box'), 'it can be seen in the pause').toBeVisible();
  await expect(question.locator('button.chosen')).toHaveText(text('game.confirm.no'));
  await game.page.waitForTimeout(400);
  await tap(game, 1, BUTTON.b);
  await expect(question).toBeHidden();
  await expect(hint, 'the pause stays').toBeVisible();
  await tap(game, 1, BUTTON.a);
  await expect(question).toBeVisible();
  await game.page.waitForTimeout(400);
  await tap(game, 1, BUTTON.left);
  await tap(game, 1, BUTTON.a);
  await expect(hint).toBeHidden();
  expect(await game.vt((vt) => [vt.seats.length, vt.driving.active])).toEqual([1, true]);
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
    const boxes = [...document.querySelectorAll<HTMLElement>('.split-dash, .split-map, .split-place-name, .split-others, .split-race, #settings-button, #stats-box, #message, .split-race-start')]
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
    await expect(game.page.locator('.split-race-start').first()).toBeVisible();
    await expect(game.page.locator('#race-prompt')).toBeHidden();
    // (at once: the note about the end goes after a while)
    await expect(game.page.locator('#message')).toBeVisible();
    expect((await covered(game)).filter((pair) => pair.includes('message'))).toEqual([]);
    await expect.poll(() => covered(game), { message: 'side by side' }).toEqual([]);
    await expect(game.page.locator('.split-others:visible')).toHaveCount(0);
    // the displays of a race stand in the place of that line
    await game.press('Enter');
    await expect(game.page.locator('.split-race')).toHaveCount(2);
    await expect.poll(() => covered(game), { message: 'before the start of a race' }).toEqual([]);
    await game.until('the race is on', (vt) => vt.splitRace.rules?.phase === 'racing');
    await expect(game.page.locator('.split-race-place').first()).toBeVisible();
    await expect.poll(() => covered(game), { message: 'in a race' }).toEqual([]);
    await game.vt((vt) => vt.races.abort(''));
    await expect(game.page.locator('.split-race')).toHaveCount(0);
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

/** What the maps of the halves show. */
const halfMaps = (game: Game) => game.vt((vt) => vt.splitMaps.state) as Promise<{ open: boolean; view: { cx: number; cz: number; mpp: number; width: number; height: number }; destination?: { x: number; z: number } }[]>;

test('each half of the keyboard flies and drives again, while the other one drives on', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await splitKeys(game);
  const before = await places(game);
  await game.press('Digit0');
  await game.until('the second one is in the air', (vt) => !vt.seats[1].driving.active && vt.seats[1].walker.fly);
  await expect(part(game, 2).locator('.split-height')).toHaveText(/\d+ m/);
  await expect(part(game, 1).locator('.split-height')).toBeHidden();
  await game.hold('KeyW', 'the first one drives', (vt) => vt.seats[0].driving.vehicle.speed > 6);
  await game.hold('Semicolon', 'the second one rises', (vt) => vt.seats[1].walker.position.y > vt.seats[1].driving.vehicle.position.y + 20);
  await game.hold('ArrowUp', 'and flies away', (vt) => Math.hypot(vt.seats[1].walker.position.x - vt.seats[1].driving.vehicle.position.x, vt.seats[1].walker.position.z - vt.seats[1].driving.vehicle.position.z) > 40);
  expect(apart((await places(game))[1]!, before[1]!), 'the empty vehicle stands').toBeLessThan(0.3);
  await game.press('KeyM');
  await expect(game.page.locator('.half-map:visible')).toHaveCount(1);
  await game.press('KeyM');
  await expect(game.page.locator('.half-map:visible')).toHaveCount(0);
  await game.press('Digit0');
  await game.until('the second one is on a road', (vt) => vt.seats[1].driving.active && !vt.seats[1].walker.fly);
  await expect(part(game, 2).locator('.split-height')).toBeHidden();
  await game.press('Digit1');
  await game.until('the first one flies', (vt) => !vt.seats[0].driving.active && vt.seats[1].driving.active);
  await game.vt((vt) => vt.split.end());
  expect(await game.vt((vt) => vt.seats.length === 1 && vt.seats[0].walker.fly), 'one player flies on').toBe(true);
});

test('a race for two brings who flies back into their vehicle; in the air Y does nothing', async ({ game }) => {
  await pads(game);
  game.addRace({ id: 'street', name: 'Street race', start: gate(420) });
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await game.vt((vt) => vt.split.start([0, 1].map((index) => ({ source: { kind: 'pad', index, id: `Pad ${index + 1}` }, vehicle: 'car' }))));
  await bothDrive(game);
  await tap(game, 1, BUTTON.rightStick);
  await game.until('the second one flies', (vt) => !vt.seats[1].driving.active);
  await expect(game.page.locator('.split-race-start:visible')).toHaveCount(1);
  await tap(game, 1, BUTTON.y);
  expect(await game.vt((vt) => [vt.races.racing, vt.splitRace.result.isOpen, vt.seats[1].driving.active])).toEqual([false, false, false]);
  await tap(game, 0, BUTTON.y);
  await game.until('both are at the line', (vt) => vt.races.racing && vt.seats.every((s: Vt) => s.driving.active));
  await tap(game, 1, BUTTON.rightStick);
  expect(await game.vt((vt) => vt.seats[1].driving.active), 'nobody flies in a race').toBe(true);
});

test('the right stick of each gamepad changes between the vehicle and the air', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await game.vt((vt) => vt.split.start([0, 1].map((index) => ({ source: { kind: 'pad', index, id: `Pad ${index + 1}` }, vehicle: 'car' }))));
  await bothDrive(game);
  await tap(game, 1, BUTTON.rightStick);
  await game.until('the second one flies', (vt) => !vt.seats[1].driving.active && vt.seats[0].driving.active);
  await hold(game, 1, BUTTON.rt, 1);
  await game.until('RT goes up', (vt) => vt.seats[1].walker.position.y > vt.seats[1].driving.vehicle.position.y + 10);
  await hold(game, 1, BUTTON.rt, 0);
  await tap(game, 1, BUTTON.up);
  await expect(game.page.locator('.half-map:visible')).toHaveCount(1);
  await tap(game, 1, BUTTON.up);
  await expect(game.page.locator('.half-map:visible')).toHaveCount(0);
  await tap(game, 1, BUTTON.rightStick);
  await game.until('and drives again', (vt) => vt.seats[1].driving.active);
});

test('each half of the keyboard has a map of its own, which goes out far enough for both', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await splitKeys(game);
  await game.vt((vt) => vt.seats[1].driving.placeClear(-900, 700, 0));
  await game.press('KeyM');
  await game.until('both are on the map', (vt) => {
    const { open, view: v } = vt.splitMaps.state[1];
    return open && v.width > 1 && vt.seats.every((s: Vt) => Math.abs(s.driving.vehicle.position.x - v.cx) / v.mpp < v.width / 2 && Math.abs(s.driving.vehicle.position.z - v.cz) / v.mpp < v.height / 2);
  });
  await expect(game.page.locator('.half-map:visible')).toHaveCount(1);
  // the first one drives on, the second one stands
  await game.page.keyboard.down('KeyW');
  await game.until('the first one drives', (vt) => vt.seats[0].driving.vehicle.speed > 4);
  expect(await game.vt((vt) => vt.seats[1].driving.vehicle.speed)).toBeCloseTo(0, 5);
  await game.page.keyboard.up('KeyW');
  await game.press('KeyC');
  await expect(game.page.locator('.half-map:visible')).toHaveCount(2);
  await game.press('Escape');
  await game.press('Escape');
  await expect(game.page.locator('.half-map:visible')).toHaveCount(0);
});

test('each gamepad opens its own map with D-pad up, moves only that one, and has its own destination', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await game.vt((vt) => vt.split.start([0, 1].map((index) => ({ source: { kind: 'pad', index, id: `Pad ${index + 1}` }, vehicle: 'car' }))));
  await bothDrive(game);
  for (const slot of [1, 0]) {
    await hold(game, slot, BUTTON.up, 1);
    await game.until('the map is open', (vt, i) => vt.splitMaps.state[i].open, slot);
    await game.page.waitForTimeout(300);
    expect((await halfMaps(game))[slot]!.open, 'the held button does not close it').toBe(true);
    await hold(game, slot, BUTTON.up, 0);
  }
  const before = await halfMaps(game);
  await stick(game, 1, 1);
  await game.until('the map of the second one moves', (vt, x) => vt.splitMaps.state[1].view.cx > x + 20, before[1]!.view.cx);
  await stick(game, 1, 0);
  expect((await halfMaps(game))[0]!.view.cx).toBeCloseTo(before[0]!.view.cx, 3);
  await tap(game, 1, BUTTON.a);
  await game.until('the second one has a destination', (vt) => !!vt.splitMaps.state[1].destination);
  expect((await halfMaps(game))[0]!.destination).toBeUndefined();
  // no text and no box leaves its half, and the × is not under the button of the menu
  for (const size of [{ width: 1280, height: 720 }, { width: 900, height: 1000 }]) {
    await game.page.setViewportSize(size);
    await expect.poll(() => game.page.evaluate(() => {
      const menu = document.getElementById('settings-button')!.getBoundingClientRect();
      return [...document.querySelectorAll('.half-map')].every((map) => {
        const m = map.getBoundingClientRect();
        const x = map.querySelector('.panel-close')!.getBoundingClientRect();
        return [...map.children].every((e) => { const r = e.getBoundingClientRect(); return r.left >= m.left && r.right <= m.right + 1 && r.top >= m.top && r.bottom <= m.bottom + 1; }) && (x.right <= menu.left || x.left >= menu.right || x.top >= menu.bottom || x.bottom <= menu.top);
      });
    })).toBe(true);
  }
  await tap(game, 0, BUTTON.up);
  await tap(game, 1, BUTTON.up);
  await expect(game.page.locator('.half-map:visible')).toHaveCount(0);
  expect(await game.vt((vt) => vt.seats.length)).toBe(2);
});

test('a teleport takes one along; the other one drives on, and says yes, no or nothing', async ({ game }) => {
  test.setTimeout(150_000);
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await game.vt((vt) => vt.split.start([0, 1].map((index) => ({ source: { kind: 'pad', index, id: `Pad ${index + 1}` }, vehicle: 'car' }))));
  await bothDrive(game);
  const question = game.page.locator('.split-question:visible');
  /** The first one chooses the place at the cross of their map, `by` metres to the side, and teleports. */
  const teleport = async (by: number): Promise<void> => {
    // (the question to the other one can come while their own loading screen is still there: no button works then)
    await game.until('nobody is on the way', (vt) => vt.splitMaps.state.every((s: Vt) => !s.busy));
    await tap(game, 0, BUTTON.up);
    await game.until('the map is open', (vt) => vt.splitMaps.state[0].open);
    const from = (await halfMaps(game))[0]!.view.cx;
    await stick(game, 0, Math.sign(by));
    await game.until('the map is there', (vt, [x, d]) => Math.abs(vt.splitMaps.state[0].view.cx - x) > d, [from, Math.abs(by)] as const);
    await stick(game, 0, 0);
    await tap(game, 0, BUTTON.a);
    await game.until('a destination', (vt) => !!vt.splitMaps.state[0].destination);
    await tap(game, 0, BUTTON.rb);
    await game.until('on the way, or there', (vt) => !vt.splitMaps.state[0].open);
  };
  const second = (await places(game))[1]!;
  await teleport(-150);
  await expect(question).toHaveCount(1, { timeout: 30_000 });
  await expect(question).toContainText(text('game.split.comeToo'));
  expect(await game.vt((vt) => vt.splitMaps.state.map((s: Vt) => s.asked))).toEqual([false, true]);
  expect(apart((await places(game))[1]!, second), 'the second one is where they were').toBeLessThan(2);
  // the box is in the part of the second one, over nothing else
  for (const size of [{ width: 1280, height: 720 }, { width: 900, height: 1000 }]) {
    await game.page.setViewportSize(size);
    await expect.poll(() => game.page.evaluate(() => {
      const [p, q] = [document.querySelectorAll('.split-guide')[1]!, document.querySelector('.split-question:not([hidden])')!].map((e) => e.getBoundingClientRect());
      return q!.left >= p!.left && q!.right <= p!.right && q!.top >= p!.top && q!.bottom <= p!.bottom;
    }), { timeout: 2000 }).toBe(true);
  }
  await tap(game, 1, BUTTON.right);
  await game.until('beside each other', (vt) => {
    const [a, b] = vt.seats.map((s: Vt) => s.driving.vehicle.position);
    return !vt.splitMaps.state[1].busy && Math.hypot(a.x - b.x, a.z - b.z) < 15;
  });
  await expect(question).toHaveCount(0);
  await teleport(150);
  await expect(question).toHaveCount(1, { timeout: 30_000 });
  await tap(game, 1, BUTTON.left);
  await expect(question).toHaveCount(0);
  const stays = (await places(game))[1]!;
  await teleport(-150);
  await expect(question).toHaveCount(1, { timeout: 30_000 });
  await expect(question).toHaveCount(0, { timeout: 15_000 });
  expect(apart((await places(game))[1]!, stays)).toBeLessThan(2);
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
  const hint = text('game.split.hintButton').replace('{button}', 'Menu / Options').replace('{split}', text('game.split.title'));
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

/** Waits until the game has drawn some frames. */
const frames = (game: Game): Promise<void> => game.vt(async () => {
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
});

/** Holds a key for some frames, as a person does: the game looks once in each frame which of these keys are down. It is let go before a held key repeats (450 ms). */
async function holdForFrames(game: Game, key: string): Promise<void> {
  await game.page.keyboard.down(key);
  await frames(game);
  await game.page.keyboard.up(key);
}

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
  await expect(places.nth(1).locator('.split-choice-row.chosen')).toHaveCount(1);
  await tap(game, 1, BUTTON.right);
  await expect(places.nth(1)).toContainText(text('settings.option.vehicle.choice.motorbike'));
  await expect(places.first()).toContainText(text('settings.option.vehicle.choice.car'));
  await tap(game, 1, BUTTON.a);
  await expect(dialog(game), 'A is done, and does not start').toBeVisible();
  await pressStart(game, 1);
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
  await pressStart(game, 0);
  await bothDrive(game);
  expect(await vehicles(game)).toEqual(after);
});

test('the split screen ends while the first person chooses a vehicle: the box goes, and their gamepad drives', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await game.vt((vt) => vt.split.start([0, 1].map((index) => ({ source: { kind: 'pad', index, id: `Pad ${index + 1}` }, vehicle: 'car' }))));
  await bothDrive(game);
  await tap(game, 0, BUTTON.down);
  await expect(chooser(game)).toBeVisible();
  await game.vt((vt) => vt.split.end());
  await expect(chooser(game)).toHaveCount(0);
  await hold(game, 0, BUTTON.rt, 1);
  await game.until('the one player drives', (vt) => vt.seats.length === 1 && vt.seats[0].driving.vehicle.speed > 5);
  await hold(game, 0, BUTTON.rt, 0);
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
  // (a key that is down in the first frame of a box does nothing there)
  await expect(chooser(game).locator('.split-choice-row.chosen')).toHaveCount(2);
  await frames(game);
  // one step each: the wrong way, or a second step, is another vehicle
  const kinds = async () => (await vehicles(game)).map((v) => v.kind);
  await holdForFrames(game, 'KeyD');
  await expect.poll(kinds, 'the first one has the motorbike, the second one still the car').toEqual(['bike', 'car']);
  await holdForFrames(game, 'ArrowLeft');
  await expect.poll(kinds, 'the second one has the go-kart, the first one still the motorbike').toEqual(['bike', 'kart']);
  await game.press('Escape'); // (the box that was opened first)
  await expect(chooser(game)).toHaveCount(1);
  await game.press('KeyV');
  await expect(chooser(game)).toHaveCount(0);
});

test('who has the whole keyboard beside a gamepad opens the choice of their vehicle with F4, and closes it again', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await game.vt((vt) => vt.split.start([{ source: { kind: 'keys', half: 'all' }, vehicle: 'car' }, { source: { kind: 'pad', index: 0, id: 'Pad 1' }, vehicle: 'car' }]));
  await bothDrive(game);
  await game.press('F4');
  await expect(game.page.getByRole('dialog', { name: text('game.split.yourVehicle', { name: text('game.split.player', { number: 1 }) }) })).toBeVisible();
  await expect(chooser(game)).toHaveCount(1);
  await game.press('F4');
  await expect(chooser(game)).toHaveCount(0);
});

test('while that note is there, the button it names opens the split screen, and nobody needs the mouse', async ({ game }) => {
  await pads(game);
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await tap(game, 0, BUTTON.a);
  await tap(game, 1, BUTTON.a);
  await expect(game.page.locator('#message')).toContainText(text('game.split.title'));
  await tap(game, 1, BUTTON.start);
  await game.until('the dialog is open', (vt) => vt.split.dialog.isOpen);
  await tap(game, 0, BUTTON.a);
  // (two gamepads pressed within 100 ms count as one that shows up twice)
  await expect(dialog(game).locator('.split-place').first()).toContainText('Pad 1');
  await tap(game, 1, BUTTON.a);
  await expect(dialog(game).locator('.split-place').nth(1)).toContainText('Pad 2');
  await pressStart(game, 0);
  await game.until('two people drive', (vt) => vt.split.on && vt.seats.length === 2);
});

test('each of two people puts a hill in front of their own vehicle, and either can take one away', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await splitKeys(game);
  // side by side
  await game.vt((vt) => {
    const [one, two] = vt.seats.map((s: Vt) => s.driving.vehicle);
    two.place(one.position.x + Math.cos(one.yaw) * 3, one.position.z - Math.sin(one.yaw) * 3, one.yaw, one.position.y);
  });
  await game.page.waitForTimeout(1500);
  await game.press('KeyG', 'KeyK');
  await game.until('each has one', (vt) => vt.hills.length === 2);
  const near = await game.vt((vt) => vt.seats.map((s: Vt) => vt.hills.map((h: Vt) => Math.hypot(h.x - s.driving.vehicle.position.x, h.z - s.driving.vehicle.position.z)).filter((d: number) => d < 55).length));
  expect(near).toEqual([2, 2]);
  await game.press('KeyK');
  await game.until('one went', (vt) => vt.hills.length === 1);
  // straight behind the hill of the first one
  await game.vt((vt) => {
    const [h, v] = [vt.hills[0], vt.seats[1].driving.vehicle];
    v.place(h.x + Math.sin(v.yaw) * 15, h.z + Math.cos(v.yaw) * 15, v.yaw, h.y);
  });
  await game.page.waitForTimeout(1500);
  await game.press('KeyK');
  await game.until('also that of the other one', (vt) => vt.hills.length === 0);
  await game.press('KeyG');
  await game.until('a hill of the first person', (vt) => vt.hills.length === 1);
  await game.vt((vt) => vt.split.end());
  await game.until('it stays with the one who stays', (vt) => vt.seats.length === 1 && vt.hills.length === 1);
});
