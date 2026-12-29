/** The trains, with a gamepad and with the keys, on foot and in the air: aim at one, start it, stop it, fly away, come back and get off, with the help on the screen only (game-vehicles.ts, train-aim.ts, train-labels.ts). */
import { SETTINGS_KEY } from '../src/storage-keys.ts';
import { BUTTON, pads, plug, stick, tap } from './fake-pads.ts';
import { expect, test, text, type Game } from './game.ts';

/** The test map with a straight track 150 m north of its centre, from west to east, and a station at each side. */
async function layTrack(game: Game): Promise<void> {
  await game.page.route('**/manifest.json*', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), rails: { files: ['rails/rails.json'], paths: 1, length: 1800, tunnel: 0, stations: 2 } } });
  });
  const point = (x: number) => [(x + 900) * 100, Math.round((530 + 0.01 * x + 0.02 * 150) * 100), 0];
  await game.page.route('**/rails/rails.json*', (route) =>
    route.fulfill({
      json: {
        format: 'yourmap-rails', version: 1, x0: -900, z0: -150,
        paths: [{ points: [...point(-900), ...point(0), ...point(900)], kind: 'main', spans: [], switches: [] }],
        stations: [{ name: 'West Halt', stops: [{ path: 0, at: 400, platform: [340, 460] }] }, { name: 'East Halt', stops: [{ path: 0, at: 1400, platform: [1340, 1460] }] }],
      },
    }),
  );
}

const line = (game: Game) => game.page.locator('#drive-keys');
const label = (game: Game, person = 1) => game.page.locator('.train-part').nth(person - 1).locator('.train-label');
const waits = (game: Game) => game.until('a train waits', (vt) => vt.trains?.list.length > 0 && vt.trains.list[0].cars[0].x !== 0);
/** South of the middle of the train, `off` m from it and `up` m over the ground (0: on foot); looks at it (`east`: rad to that side), or with `away` to the south. */
const standBy = (game: Game, { off = 6, up = 0, east = 0.3, away = false, person = 1 } = {}) =>
  game.vt((vt, [off, up, east, away, person]) => {
    const { walker, desktop } = vt.seats[(person as number) - 1];
    const cars = vt.trains.list[0].cars;
    const c = cars[Math.floor(cars.length / 2)];
    walker.fly = (up as number) > 0;
    walker.position.set(c.x, c.y + (up as number) + 0.2, c.z + (off as number));
    walker.velocityY = 0;
    desktop.yaw = away ? Math.PI : -(east as number);
    desktop.pitch = -Math.atan2(up as number, off as number);
  }, [off, up, east, away, person] as const);
/** The middle of an element is on the half of the picture of this person (they are side by side). */
const onHalf = async (game: Game, el: ReturnType<typeof label>, person: number): Promise<void> => {
  const box = (await el.boundingBox())!;
  const half = game.page.viewportSize()!.width / 2;
  expect(box.x, 'inside their part').toBeGreaterThanOrEqual(half * (person - 1));
  expect(box.x + box.width).toBeLessThanOrEqual(half * person);
};
/** The train waits at one of the two stations: how to look along it to the other one, and the name of that. */
const otherStation = (game: Game) => game.vt((vt) => (vt.trains.list[0].cars[0].x < 0 ? { east: 0.3, place: 'East Halt' } : { east: -0.3, place: 'West Halt' }));
const speed = (game: Game) => game.vt((vt) => Math.abs(vt.trains.list[0].v) as number);

test('a player with a gamepad starts a train, stops it, goes on and gets off, by the help on the screen', async ({ game }) => {
  await pads(game);
  await layTrack(game);
  await game.open({ x: 480, y: 140 });
  await waits(game);
  const { east, place } = await otherStation(game);
  await standBy(game, { away: true });
  await expect(line(game)).toHaveText(text('game.train.near'));
  await expect(label(game)).toBeHidden();
  await standBy(game, { east });
  await expect(label(game)).toContainText(text('game.train.label.to', { keys: 'V', place }));
  await expect(line(game), 'the label says it').toBeHidden();
  await standBy(game, { east: -east });
  await expect(label(game), 'the other way').toHaveText(new RegExp(`^V Ride (?!.*${place}.*Look)`));
  await standBy(game, { east });
  await plug(game, 0);
  await tap(game, 0, BUTTON.b);
  await tap(game, 0, BUTTON.b);
  await expect(label(game), 'the button, once the gamepad is in use').toContainText(text('game.train.label.to', { keys: 'Y', place }));
  await game.press('KeyI');
  await expect(label(game), 'and the key again').toHaveText(/^V /);
  await standBy(game, { east });
  await tap(game, 0, BUTTON.y);
  await expect(line(game)).toHaveText(`${text('game.train.to', { place })} A ${text('game.train.do.stop')} Y ${text('game.train.do.leave')} X ${text('game.train.do.fly')} ${text('bindings.pad.rightStick')} ${text('game.train.do.look')}`);
  await expect(game.page.locator('#drive-dash'), 'the speed').toBeVisible();
  await expect(game.page.locator('#drive-kmh')).not.toHaveText('0');
  await expect(label(game)).toBeHidden();
  await expect(game.page.locator('#message'), 'the note says nothing twice').toBeHidden();
  await game.until('the train goes', (vt) => vt.trains.list[0].v !== 0);
  await tap(game, 0, BUTTON.a);
  await expect(line(game), 'it stands').toContainText(`A ${text('game.train.do.goOn')}`);
  // a box over the game takes the line away
  await game.press('Comma');
  await expect(line(game)).toBeHidden();
  await game.press('Escape');
  await expect(line(game)).toBeVisible();
  await tap(game, 0, BUTTON.y);
  expect(await game.vt((vt) => [!!vt.seats[0].ride, vt.walker.fly])).toEqual([false, false]);
  await expect(game.page.locator('#drive-dash')).toBeHidden();
  await game.vt((vt) => (vt.walker.position.z += 200));
  await expect(line(game), 'away from the train').toBeHidden();
  await expect(label(game)).toBeHidden();
});

test('in the air: start a train, fly away while it goes, get back to it and stop it', async ({ game }) => {
  await pads(game);
  await layTrack(game);
  await game.open({ x: 480, y: 140 });
  await waits(game);
  await plug(game, 0);
  await tap(game, 0, BUTTON.b);
  await tap(game, 0, BUTTON.b);
  const { east, place } = await otherStation(game);
  await standBy(game, { off: 20, up: 15, east });
  await expect(label(game)).toContainText(text('game.train.label.to', { keys: 'Y', place }));
  await tap(game, 0, BUTTON.y);
  await game.until('the train goes', (vt) => Math.abs(vt.trains.list[0].v) > 3);
  await tap(game, 0, BUTTON.x);
  expect(await game.vt((vt) => [!!vt.seats[0].ride, vt.walker.fly])).toEqual([false, true]);
  expect(await speed(game), 'it goes on').toBeGreaterThan(3);
  await standBy(game, { off: 60, up: 25, east: 0 });
  await expect(label(game)).toHaveText(text('game.train.label.getOn', { keys: 'Y' }));
  await tap(game, 0, BUTTON.y);
  expect(await game.vt((vt) => !!vt.seats[0].ride)).toBe(true);
  expect(await speed(game)).toBeGreaterThan(3);
  await tap(game, 0, BUTTON.a);
  await expect(line(game)).toContainText(`A ${text('game.train.do.goOn')}`);
});

test('without the help on the screen the label is there, and short notes name the buttons', async ({ game }) => {
  await pads(game);
  await layTrack(game);
  await game.page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ version: 1, options: { helpLevel: 0 } })), SETTINGS_KEY);
  await game.open({ x: 480, y: 140 });
  await waits(game);
  await plug(game, 0);
  await tap(game, 0, BUTTON.b);
  await tap(game, 0, BUTTON.b);
  await standBy(game);
  await expect(label(game)).toHaveText(/^Y /);
  await tap(game, 0, BUTTON.y);
  await expect(game.page.locator('#message')).toHaveText(text('game.train.riding', { stop: 'A', leave: 'Y', fly: 'X' }));
  await expect(line(game)).toBeHidden();
});

test('two at one screen: each has their own label and line, one goes with the train and the other one flies', async ({ game }) => {
  await layTrack(game);
  await game.open({ x: 480, y: 140 });
  await waits(game);
  await game.vt((vt) => vt.split.start([{ source: { kind: 'keys', half: 'left' }, vehicle: 'car' }, { source: { kind: 'keys', half: 'right' }, vehicle: 'car' }]));
  await game.until('both sit in their vehicle', (vt) => vt.seats.length === 2 && vt.seats.every((s: { driving: { active: boolean }; dataHold: unknown }) => s.driving.active && !s.dataHold) && !document.querySelector('.input-held'));
  await game.press('Digit1');
  await game.press('Digit0');
  await game.until('both fly', (vt) => vt.seats.every((s: { driving: { active: boolean }; walker: { fly: boolean } }) => !s.driving.active && s.walker.fly));
  await waits(game);
  await standBy(game, { off: 25, up: 15, person: 1 });
  await standBy(game, { off: 25, up: 15, person: 2, away: true });
  await expect(label(game, 1)).toHaveText(/^1 /);
  await onHalf(game, label(game, 1), 1);
  await expect(label(game, 2)).toBeHidden();
  await game.press('Digit1');
  await expect(game.page.locator('.train-line').first()).toHaveText(new RegExp(`Space ${text('game.train.do.stop')} 1 ${text('game.train.do.fly')}`));
  expect(await game.vt((vt) => vt.seats.map((s: { ride: unknown }) => !!s.ride))).toEqual([true, false]);
  await game.until('the train goes', (vt) => Math.abs(vt.trains.list[0].v) > 3);
  await standBy(game, { off: 40, up: 20, east: 0, person: 2 });
  await expect(label(game, 2)).toHaveText(text('game.train.label.getOn', { keys: '0' }));
  await onHalf(game, label(game, 2), 2);
  await onHalf(game, game.page.locator('.train-line').first(), 1);
  await game.press('Space');
  await expect(game.page.locator('.train-line').first()).toContainText(text('game.train.do.goOn'));
  await game.press('Digit1');
  expect(await game.vt((vt) => [!!vt.seats[0].ride, vt.seats[0].walker.fly])).toEqual([false, true]);
});

test('on the split screen X flies away from a train, as for one player', async ({ game }) => {
  await pads(game);
  await layTrack(game);
  await game.open({ x: 480, y: 140 });
  await waits(game);
  await plug(game, 0);
  await plug(game, 1);
  await game.vt((vt) => vt.split.start([0, 1].map((index) => ({ source: { kind: 'pad', index, id: `Pad ${index + 1}` }, vehicle: 'car' }))));
  await game.until('both sit in their vehicle', (vt) => vt.seats.length === 2 && vt.seats.every((s: { driving: { active: boolean }; dataHold: unknown }) => s.driving.active && !s.dataHold) && !document.querySelector('.input-held'));
  await tap(game, 0, BUTTON.rightStick);
  await waits(game);
  await standBy(game, { off: 25, up: 15 });
  await expect(label(game)).toHaveText(/^Y /);
  await tap(game, 0, BUTTON.y);
  await expect(game.page.locator('.train-line').first()).toContainText(`X ${text('game.train.do.fly')}`);
  await tap(game, 0, BUTTON.x);
  expect(await game.vt((vt) => [!!vt.seats[0].ride, vt.seats[0].walker.fly])).toEqual([false, true]);
});

/** The left stick to the side for a moment: it does nothing on a train. */
async function push(game: Game): Promise<void> {
  await stick(game, 0, 0.6);
  await game.page.waitForTimeout(100);
  await stick(game, 0, 0);
}

/** Starts the waiting train with the button of the gamepad, and waits until it goes. */
async function ride(game: Game): Promise<void> {
  await pads(game);
  await layTrack(game);
  await game.open({ x: 480, y: 140 });
  await waits(game);
  await plug(game, 0);
  await push(game);
  await standBy(game, await otherStation(game));
  await tap(game, 0, BUTTON.y);
  await game.until('the train goes', (vt) => Math.abs(vt.trains.list[0].v) > 1);
}

for (const width of [1280, 400]) {
  test.describe(`${width} px wide`, () => {
    test.use({ viewport: { width, height: width === 400 ? 800 : 720 } });
    test('who only watches a ride: the line of keys fades out and is back with a touch, and the speed can be switched off', async ({ game }, info) => {
      const picture = (name: string) => game.page.screenshot({ path: info.outputPath(`train-${name}-${width}.png`) });
      const speedBox = game.page.locator('#drive-dash');
      await ride(game);
      await expect(line(game)).toBeVisible();
      // (the panel lets a little of the picture through)
      const full = await line(game).evaluate((e) => getComputedStyle(e).opacity);
      expect(Number(full)).toBeGreaterThan(0.5);
      await expect(speedBox).toBeVisible();
      await picture('line-speed');
      await expect(line(game), 'nobody touches anything').toHaveCSS('opacity', '0', { timeout: 12000 });
      await expect(line(game), 'a screen reader still has it').toContainText(text('game.train.do.stop'));
      await expect(line(game), 'a click goes to the picture').toHaveCSS('pointer-events', 'none');
      await picture('faded-speed');
      await push(game);
      await expect(line(game), 'the gamepad').toHaveCSS('opacity', full, { timeout: 1000 });
      await expect(line(game)).toHaveCSS('opacity', '0', { timeout: 12000 });
      await game.page.mouse.move(width / 2, 500);
      await expect(line(game), 'the mouse').toHaveCSS('opacity', full, { timeout: 1000 });

      const page = await game.settings('World');
      const box = page.locator('#opt-trainSpeed');
      await box.scrollIntoViewIfNeeded();
      await expect(box).toBeChecked();
      await box.uncheck();
      await picture('setting');
      await game.press('Escape');
      await expect(page).toBeHidden();
      await expect(line(game)).toHaveCSS('opacity', full);
      await expect(speedBox).toBeHidden();
      await picture('line-no-speed');
      await expect(line(game)).toHaveCSS('opacity', '0', { timeout: 12000 });
      await picture('faded-no-speed');
      expect(await game.page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).options.trainSpeed, SETTINGS_KEY), 'remembered').toBe(false);
    });
  });
}

test.describe('with a finger', () => {
  test.use({ viewport: { width: 400, height: 844 }, hasTouch: true, isMobile: true });
  test('the label starts a train, and a button stops it and lets it go on', async ({ game }) => {
    await layTrack(game);
    await game.open({ x: 480, y: 140 });
    await waits(game);
    await game.page.touchscreen.tap(200, 500);
    await standBy(game);
    await label(game).tap();
    await game.until('the train goes', (vt) => Math.abs(vt.trains.list[0].v) > 1);
    const button = game.page.locator('#touch-controls [data-action=jump]');
    await button.tap();
    await game.until('the train stands', (vt) => !vt.trains.list[0].moving);
    await expect(button).toHaveAttribute('title', /^Go on$/i);
    await game.page.locator('#touch-controls [data-action=drive]').tap();
    expect(await game.vt((vt) => !!vt.seats[0].ride)).toBe(false);
  });
});
