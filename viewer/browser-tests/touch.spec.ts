/** Playing with the fingers only (touch-controls.ts, map-screen.ts): real touch events, several fingers at once. */
import type { CDPSession, Locator } from '@playwright/test';
import { expect, test, text, type Game } from './game.ts';

test.use({ viewport: { width: 400, height: 844 }, hasTouch: true, isMobile: true });

/** The fingers on the screen, by number. */
class Fingers {
  private readonly down = new Map<number, { x: number; y: number }>();
  private readonly cdp: CDPSession;
  constructor(cdp: CDPSession) {
    this.cdp = cdp;
  }
  private send(type: 'touchStart' | 'touchMove' | 'touchEnd', fingers = [...this.down]): Promise<unknown> {
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: fingers.map(([id, p]) => ({ id, ...p })) });
  }
  async put(id: number, on: Locator | { x: number; y: number }): Promise<void> {
    this.down.set(id, 'x' in on ? on : await middle(on));
    await this.send('touchStart');
  }
  async move(id: number, dx: number, dy: number): Promise<void> {
    const p = this.down.get(id)!;
    this.down.set(id, { x: p.x + dx, y: p.y + dy });
    await this.send('touchMove');
  }
  async lift(...ids: number[]): Promise<void> {
    for (const id of ids) {
      await this.send('touchEnd', [[id, this.down.get(id)!]]);
      this.down.delete(id);
    }
  }
  async tap(on: Locator | { x: number; y: number }, id = 9): Promise<void> {
    await this.put(id, on);
    await this.lift(id);
  }
}

const middle = async (on: Locator) => {
  await expect(on).toBeVisible();
  const b = (await on.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const fingers = async (game: Game) => new Fingers(await game.page.context().newCDPSession(game.page));
const controls = (game: Game) => game.page.locator('#touch-controls');
const button = (game: Game, action: string) => controls(game).locator(`[data-action=${action}]`);
const control = (game: Game, name: string) => controls(game).locator(`[data-control=${name}]`);
const picture = { x: 200, y: 400 };
const intent = (game: Game) => game.vt((vt) => vt.touch.intent) as Promise<{ steer: number; throttle: number; handbrake: boolean; move: { x: number; y: number } }>;
const frames = (game: Game, n = 3) =>
  game.vt(async (_vt, n) => {
    for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
  }, n);

/** Boxes on the screen that lie over each other or over its edge, and targets under 44 px. */
const clashes = (game: Game) =>
  game.page.evaluate(() => {
    const seen = (e: Element) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? [{ name: e.id || (e as HTMLElement).dataset.action || (e as HTMLElement).dataset.control || e.className, r }] : [];
    };
    const targets = [...document.querySelectorAll('#touch-controls :is(button, .touch-stick), #settings-button')].flatMap(seen);
    const boxes = [...targets, ...['#race-prompt', '#race-finished', '#drive-dash', '#minimap', '#compass', '#message', '#location', '#nav'].flatMap((s) => [...document.querySelectorAll(s)]).flatMap(seen)];
    const out = targets.filter((t) => t.r.width < 44 || t.r.height < 44).map((t) => `${t.name}: ${t.r.width} × ${t.r.height}`);
    boxes.forEach((a, i) => {
      if (a.r.left < 0 || a.r.top < 0 || a.r.right > innerWidth || a.r.bottom > innerHeight) out.push(`${a.name} is over the edge`);
      for (const b of boxes.slice(i + 1)) if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1) out.push(`${a.name} and ${b.name}`);
    });
    return out;
  });
const upright = { width: 400, height: 844 };
const small = { width: 360, height: 640 };
const sideways = { width: 740, height: 360 };
/** Nothing lies over anything else, upright and sideways. */
const inOrder = async (game: Game, what: string) => {
  for (const size of [small, sideways, { width: 844, height: 390 }, upright]) {
    await game.page.setViewportSize(size);
    await frames(game);
    expect.soft(await clashes(game), `${what}, ${size.width} × ${size.height}`).toEqual([]);
  }
};

test('land, start a race from the list, drive it to the finish and get out', async ({ game }) => {
  game.addRace({ id: 'street', name: 'Street race', checkpoints: [], finish: { x: 500, z: -20, yaw: -Math.PI / 2 } });
  await game.open({ x: 420, y: 20, up: 20 });
  const touch = await fingers(game);
  await expect(controls(game), 'not before the first touch').toBeHidden();
  await game.note(text('game.touch.hint.fly').slice(0, 30));
  await touch.tap(picture);
  await inOrder(game, 'flying at a race start');
  await touch.tap(button(game, 'fly'));
  await game.until('the walker is on the ground', (vt) => !vt.walker.fly && vt.walker.onGround);
  await expect(game.page.locator('#race-prompt kbd, #race-prompt .padcap'), 'no keys on the start panel').toHaveCount(0);

  // walk with one finger, look around with another
  const before = await game.vt((vt) => ({ x: vt.walker.position.x, z: vt.walker.position.z, yaw: vt.camera.parent.rotation.y }));
  await touch.put(1, control(game, 'stick'));
  await touch.move(1, 0, -60);
  await touch.put(2, picture);
  await touch.move(2, 80, 0);
  await expect.poll(() => game.vt((vt, b) => Math.hypot(vt.walker.position.x - b.x, vt.walker.position.z - b.z), before)).toBeGreaterThan(0.5);
  expect(await game.vt((vt) => vt.camera.parent.rotation.y), 'a drag to the right looks to the right').toBeLessThan(before.yaw - 0.2);
  await touch.lift(1, 2);

  // the race, from the list on the map
  await touch.tap(button(game, 'map'));
  await expect(controls(game), 'the map covers the controls').toBeHidden();
  await touch.tap(game.page.locator('.map-races-button'));
  // (the first list is drawn once more when the places of the races are known)
  await expect(game.page.locator('.map-races .race-region')).toBeVisible();
  await touch.tap(game.page.locator('.map-races .race-start-button'));
  await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
  await game.note('↻');
  await inOrder(game, 'on the line');
  // steer (a little, by the road), full throttle and a look around at the same time
  await touch.put(1, control(game, 'stick'));
  await touch.put(2, control(game, 'throttle'));
  await touch.put(3, picture);
  await touch.move(3, 30, 0);
  await touch.move(1, 40, 0);
  await frames(game);
  expect(await intent(game)).toMatchObject({ throttle: 1 });
  expect((await intent(game)).steer).toBeGreaterThan(0.2);
  await touch.move(1, -40, 0);
  await touch.lift(3);
  await touch.move(2, 0, -120);
  await frames(game);
  expect((await intent(game)).throttle, 'the pedal stays down when the finger slides off').toBe(1);
  await game.until('the car reaches the finish', (vt) => vt.races.run?.summary);
  await touch.lift(1, 2);
  await expect.poll(() => game.saved<{ players: Record<string, { best?: { time: number } }> }>('results')[0]?.players['player-1']?.best?.time, { message: 'the time counts' }).toBeGreaterThan(1);
  await expect(game.page.locator('#race-finished')).toBeVisible();
  await inOrder(game, 'after the finish');
  await touch.tap(button(game, 'drive'));
  await game.until('out of the car', (vt) => !vt.driving.active);
});

test('nothing stays held, a key hides the controls, a touch brings them back', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  const touch = await fingers(game);
  await touch.tap(picture);
  await touch.tap(button(game, 'drive'));
  await game.until('the car is there', (vt) => vt.driving?.active);
  await inOrder(game, 'driving');
  const hold = async () => {
    await touch.put(1, control(game, 'stick'));
    await touch.move(1, 50, 0);
    await touch.put(2, control(game, 'throttle'));
    await frames(game);
    expect(await intent(game)).toMatchObject({ steer: expect.any(Number), throttle: 1 });
    expect((await intent(game)).steer).toBeGreaterThan(0.4);
  };
  const free = async (what: string) => {
    await frames(game);
    expect.soft(await intent(game), what).toMatchObject({ steer: 0, throttle: 0 });
    await expect.soft(controls(game).locator('.down'), what).toHaveCount(0);
    // the fingers are still there, and do nothing
    await touch.move(1, -5, 0);
    await frames(game);
    expect.soft(await intent(game), `${what}, and a finger moves on`).toMatchObject({ steer: 0, throttle: 0 });
    await touch.lift(1, 2);
  };
  const event = (target: 'window' | 'document', type: string) => game.page.evaluate(([target, type]) => void (target === 'window' ? window : document).dispatchEvent(new Event(type!)), [target, type]);
  await hold();
  await touch.tap(button(game, 'drive-reset'));
  await game.note(text('game.drive.reset'));
  expect((await intent(game)).throttle, 'a third finger taps a button while two drive').toBe(1);
  await touch.lift(2, 1);
  await frames(game);
  expect(await intent(game)).toMatchObject({ steer: 0, throttle: 0 });
  for (const [target, type] of [['window', 'blur'], ['window', 'pagehide'], ['document', 'visibilitychange']] as const) {
    await hold();
    await event(target, type);
    await free(type);
  }
  for (const type of ['pointercancel', 'lostpointercapture']) {
    await hold();
    await controls(game).evaluate((root, type) => {
      for (const e of root.querySelectorAll('.down')) for (let id = 0; id < 100; id++) e.dispatchEvent(new PointerEvent(type, { pointerId: id, bubbles: true }));
    }, type);
    await free(type);
  }
  await hold();
  await game.page.setViewportSize(sideways);
  await free('the phone is turned');
  await game.page.setViewportSize(upright);

  await hold();
  await game.vt((vt) => vt.action('settings'));
  await free('the settings open');
  await expect(controls(game)).toBeHidden();
  await game.vt((vt) => vt.action('settings'));

  await hold();
  await game.vt((vt) => vt.action('vehicle'));
  await free('another vehicle');
  expect(await game.vt((vt) => vt.driving.kind)).toBe('bike');

  await hold();
  await game.press('KeyB');
  await free('a key');
  await expect(controls(game), 'a key hides the controls').toBeHidden();
  await touch.tap(picture);
  await expect(controls(game), 'a touch brings them back').toBeVisible();
  // a button of a gamepad hides them too
  await game.page.evaluate(() => {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: i === 3, value: Number(i === 3), touched: false }));
    navigator.getGamepads = () => [{ connected: true, id: 'pad', index: 0, mapping: 'standard', axes: [0, 0, 0, 0], buttons, timestamp: 0 } as unknown as Gamepad, null, null, null];
  });
  await expect(controls(game), 'a button of the gamepad hides them').toBeHidden();
});

test('the map: one finger moves it, two zoom, a tap sets the destination', async ({ game }) => {
  await game.open({ x: 0, y: -60 });
  const touch = await fingers(game);
  await touch.tap(picture);
  await touch.tap(button(game, 'map'));
  await game.openMap(0, 0, 2);
  const view = async () => {
    // the browser tells of the moves with the next picture
    await frames(game);
    return game.vt((vt) => vt.nav.map.state) as Promise<{ cx: number; cz: number; mpp: number }>;
  };
  const destination = () => game.vt((vt) => vt.nav.state.destination ?? null) as Promise<{ x: number; z: number } | null>;
  const at = { x: 200, y: 600 };
  await touch.put(1, at);
  await touch.move(1, 30, 0);
  await touch.move(1, 20, 25);
  await touch.lift(1);
  expect(await view()).toMatchObject({ cx: -100, cz: -50 });
  // 100 px apart, then 200: twice as near, and the middle stays where it was
  await touch.put(1, { x: 150, y: 600 });
  await touch.put(2, { x: 250, y: 600 });
  await touch.move(1, -50, 0);
  await touch.move(2, 50, 0);
  const near = await view();
  expect(near.mpp).toBeCloseTo(1, 1);
  expect(near.cz + (600 - 422) * near.mpp, 'the place under the fingers').toBeCloseTo(-50 + (600 - 422) * 2, 0);
  await touch.lift(1);
  await touch.move(2, 0, 30);
  await touch.lift(2);
  expect((await view()).cz, 'the finger that stays moves the map').toBeCloseTo(near.cz - 30 * near.mpp, 1);
  expect(await destination(), 'neither sets a destination').toBeNull();
  await touch.put(1, at);
  await touch.move(1, 3, 3);
  await touch.lift(1);
  await expect.poll(destination, { message: 'a tap does' }).not.toBeNull();
  // the list of races sideways, and the ×
  await game.page.setViewportSize(sideways);
  await touch.tap(game.page.getByRole('button', { name: text('map.button.close.title') }));
  await expect(game.page.locator('#map-screen')).toBeHidden();
  await expect(controls(game)).toBeVisible();
});

test.describe('a desktop', () => {
  test.use({ viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false });
  test('never shows the controls', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    await game.page.mouse.click(600, 300);
    await game.drive();
    await expect(controls(game)).toBeHidden();
    expect(await game.vt((vt) => vt.touch)).toMatchObject({ shown: false, inUse: false });
  });
});
