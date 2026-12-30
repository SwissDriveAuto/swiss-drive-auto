/** The little hill that a player puts in front of the vehicle to jump from (game-hills.ts). */
import { BUTTON, pads, plug, tap } from './fake-pads.ts';
import { expect, test, text, type Game, type Vt } from './game.ts';

const hills = (game: Game) => game.vt((vt) => vt.hills.map((h: Vt) => ({ x: h.x, y: h.y, z: h.z }))) as Promise<{ x: number; y: number; z: number }[]>;
/** Writes down the height of each jump and how far it went. */
const watch = (game: Game) =>
  game.vt((vt) => {
    const w = window as any;
    w.flights = [];
    let now: any;
    const look = () => {
      const d = vt.driving;
      if (d?.active && !d.grounded) {
        if (!now) w.flights.push((now = { x: d.x, z: d.z, height: 0, length: 0 }));
        now.height = Math.max(now.height, d.y - d.ground);
        now.length = Math.hypot(d.x - now.x, d.z - now.z);
      } else now = undefined;
      requestAnimationFrame(look);
    };
    look();
  });
const flights = (game: Game) => game.page.evaluate(() => (window as any).flights.filter((f: any) => f.height > 0.4)) as Promise<{ height: number; length: number }[]>;

test('a hill: it stands ahead, throws the vehicle up from a crawl, and the same key takes it away', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await game.drive();
  // from the strongest one round to the second
  await game.press('KeyI');
  await game.note(/Hill 1: Weak/);
  await game.press('KeyI');
  await game.note(/Hill 2: Medium/);
  await game.press('KeyG');
  await game.until('the hill is there and drawn', (vt) => vt.hills.length === 1 && vt.scene.getObjectByName('jump-hill'));
  const [hill] = await hills(game);
  const at = await game.vt((vt) => ({ x: vt.driving.x, z: vt.driving.z }));
  expect(hill!.x - at.x, 'ahead, to the east').toBeCloseTo(20, 0);
  expect(Math.abs(hill!.z - at.z)).toBeLessThan(0.5);
  await game.press('KeyG');
  await game.until('gone, and its picture too', (vt) => vt.hills.length === 0 && !vt.scene.getObjectByName('jump-hill'));

  await game.press('KeyG');
  await watch(game);
  // from a crawl, right in front of it
  await game.vt((vt) => vt.placeCar(vt.hills[0].x - 6, vt.hills[0].z, -Math.PI / 2));
  await game.hold('KeyW', 'the car is behind the hill', (vt) => vt.driving.x > vt.hills[0].x + 14 && vt.driving.grounded);
  const [jump] = await flights(game);
  expect(jump!.height).toBeGreaterThan(4);
  expect(jump!.height).toBeLessThan(8);
  expect(jump!.length).toBeGreaterThan(30);
  await game.note(/\+\d\d km\/h/);

  // the hill that stands gets the new strength too
  await game.press('KeyI');
  await game.note(/Hill 3: Strong/);
  await game.until('stronger', (vt) => vt.hills[0].strength.jumpHeight === 8);

  // it is behind now: the next one takes its place
  await game.press('KeyG');
  await game.until('another place', `(vt) => vt.hills.length === 1 && vt.hills[0].x > ${hill!.x + 20}`);
});

test('a hill: the gamepad has a button for it; none in a tunnel, in front of a house and in a race', async ({ game }) => {
  await pads(game);
  game.addRace({ id: 'street' });
  await game.open({ x: 420, y: 20 });
  await game.drive();
  await plug(game, 0);
  // (the first button only wakes the gamepad)
  await tap(game, 0, BUTTON.left);
  // the picture of the D-pad stands in the line of keys, and in the hint of who gets in
  const right = game.page.locator('#drive-keys .pad-only .dpad-name', { hasText: '→' });
  await expect(right).toHaveCount(1);
  await expect(right.locator('svg')).toBeVisible();
  // (at the start of the race this button starts it)
  await game.drive({ x: 470, y: 20, heading: 90 });
  await tap(game, 0, BUTTON.y);
  await game.until('out', (vt) => !vt.driving?.active);
  await tap(game, 0, BUTTON.y);
  await game.until('in again', (vt) => vt.driving?.active);
  await expect(game.page.locator('#message .dpad-name svg .arm')).toHaveCount(2);
  await game.drive();
  await tap(game, 0, BUTTON.left);
  await game.note(/Hill 1: Weak/);
  await tap(game, 0, BUTTON.right);
  await game.until('a hill', (vt) => vt.hills.length === 1);
  await tap(game, 0, BUTTON.right);
  await game.until('no hill', (vt) => vt.hills.length === 0);

  // (the houses stand on both sides of the street)
  await game.drive({ x: 430, y: 20, heading: 0 });
  await game.press('KeyG');
  await game.note(text('game.hill.blocked'));
  expect(await hills(game)).toEqual([]);

  await game.drive();
  await game.press('KeyG');
  await game.until('a hill again', (vt) => vt.hills.length === 1);
  await game.vt((vt) => vt.startRace('street'));
  await game.until('the race is on, and the hill is gone', (vt) => vt.races.racing && vt.hills.length === 0);
  const strength = () => game.page.evaluate(() => JSON.parse(localStorage.getItem('yourmap.settings.v1')!).options.hillStrength);
  const before = await strength();
  await game.press('KeyG', 'KeyI');
  await tap(game, 0, BUTTON.left);
  await game.page.waitForTimeout(300);
  expect(await strength(), 'nor the one of the strength').toBe(before);
  expect(await hills(game), 'the key does nothing').toEqual([]);

  await game.vt((vt) => vt.races.abort());
  await game.open({ x: -150, y: 600 });
  await game.press('KeyV');
  await game.until('drives in the tunnel', (vt) => vt.driving?.active);
  await game.vt((vt) => {
    const d = vt.seats[0].driving;
    d.placeAt(-100, -600, -Math.PI / 2, d.world.roads.tubeAt(-100, -600, 9999, 1.5, true).deck, 'tunnel');
  });
  await game.until('stands in the tunnel', (vt) => vt.seats[0].driving.vehicle.level === 'tunnel' && vt.driving.grounded);
  await game.press('KeyG');
  await game.note(text('game.hill.tunnel'));
  expect(await hills(game)).toEqual([]);
});

test('the strength of the hill: a list in the settings names the key in use, and it is remembered', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  const row = async () => (await game.settings(text('settings.tab.driving'))).locator('tr', { has: game.page.locator('#opt-hillStrength') });
  const list = game.page.locator('#opt-hillStrength');
  await expect(await row()).toContainText('I / D-pad ←');
  await expect(list).toHaveValue('4');
  await list.selectOption('1');
  await game.open({ x: 420, y: 20 });
  await row();
  await expect(list).toHaveValue('1');
  await game.page.keyboard.press('Escape');
  await game.drive();
  await game.press('KeyG');
  await game.note(/Hill 2: Medium/);
  await game.press('KeyI');
  await game.note(/Hill 3: Strong/);
  await row();
  await expect(list).toHaveValue('2');
  // another key
  await game.page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('yourmap.settings.v1')!);
    s.bindings = { 'hill-strength': { keys: ['KeyK'] } };
    localStorage.setItem('yourmap.settings.v1', JSON.stringify(s));
  });
  await game.open({ x: 420, y: 20 });
  await expect(await row()).toContainText('K / D-pad ←');
});

test('the strength is a short note: it goes by itself, the note before comes back, and it has its own setting', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await game.drive();
  const note = game.page.locator('#message');
  const before = (await note.textContent())!;
  await game.press('KeyI');
  await game.note(/Hill 1: Weak/);
  await expect(note).toHaveText(before, { timeout: 7000 });
  const row = async () => (await game.settings(text('settings.tab.world'))).locator('tr', { has: game.page.locator('#opt-shortNotes') });
  await expect(await row()).toContainText('disappear after a few seconds');
  await game.page.locator('#opt-notes').selectOption('2');
  await game.page.keyboard.press('Escape');
  await expect(note).toBeHidden();
  await game.press('KeyI');
  await game.note(/Hill 2: Medium/);
  await expect(note).toBeHidden({ timeout: 7000 });
  await row();
  await game.page.locator('#opt-shortNotes').uncheck();
  await game.page.keyboard.press('Escape');
  await game.press('KeyI');
  await game.until('the strength is another one', (vt) => vt.settings.options.hillStrength === 2);
  await expect(note).toBeHidden();
});
