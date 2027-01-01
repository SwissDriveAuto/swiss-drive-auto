/** Vehicles on the roofs of the buildings (roofs.ts): the rules themselves are in roofs.test.ts. */
import { expect, gate, test, type Game, type Vt } from './game.ts';

/** The middle of the flat roof of a house north of the street: 12 m to the east, 10 m to the north. */
const ROOF = { x: 476, y: 37 };

/** The first vehicle comes down on the roof, `east` m from its middle, on the way to the east. */
const land = async (game: Game, speed: number, east = -4) => {
  await game.until('the house is there', (vt) => vt.worldStreamer.drivableAt(476, -37).ok);
  await game.vt((vt, a) => vt.placeCar(a.x, -a.y, -Math.PI / 2, { y: vt.village.terrainHeightAt(a.x, -a.y) + 9.5, speed: a.speed }), { x: ROOF.x + east, y: ROOF.y, speed });
  await game.until('it stands on the roof', (vt) => vt.driving.onRoof && vt.driving.grounded);
};
const over = (game: Game) => game.vt((vt) => vt.driving.y - vt.village.terrainHeightAt(vt.driving.x, vt.driving.z)) as Promise<number>;
/** The lowest and the nearest that the camera is to the vehicle from now on. */
const watchCamera = (game: Game) =>
  game.vt((vt) => {
    const w = window as any;
    w.view = { low: Infinity, near: Infinity };
    const at = vt.camera.position.clone();
    const look = () => {
      vt.camera.getWorldPosition(at);
      const p = vt.driving.drawn.position;
      w.view.low = Math.min(w.view.low, at.y - p.y);
      w.view.near = Math.min(w.view.near, at.distanceTo(p));
      requestAnimationFrame(look);
    };
    look();
  });

for (const vehicle of [0, 1, 2])
  test(`${['the car', 'the motorbike', 'the go-kart'][vehicle]} lands on a roof, drives over the edge and stands on the street, seen from above`, async ({ game }) => {
    await game.page.addInitScript((v) => localStorage.setItem('yourmap.settings.v1', JSON.stringify({ version: 1, options: { vehicle: v } })), vehicle);
    await game.open({ x: 420, y: 20 });
    await game.drive();
    // near the edge, and without throttle behind it: the next house is 28 m further, too near for a motorbike at full throttle
    await land(game, 1, 2);
    expect(await over(game)).toBeGreaterThan(5);
    await watchCamera(game);
    await game.hold('KeyW', 'it is over the edge', (vt) => !vt.driving.onRoof);
    await game.until('it came down behind the edge', (vt) => vt.driving.grounded && !vt.driving.onRoof);
    expect(await over(game)).toBeLessThan(0.5);
    const at = await game.vt((vt) => ({ x: vt.driving.x, crash: vt.driving.crash }));
    expect(at.x, 'outside the house').toBeGreaterThan(482);
    expect(at.crash).toBeUndefined();
    const view = await game.page.evaluate(() => (window as any).view);
    expect(view.low, 'the camera is never below the vehicle').toBeGreaterThan(0.8);
    expect(view.near).toBeGreaterThan(1.8);
  });

test('who gets out on a roof stands on it, and the reset key brings the vehicle back to the street', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await game.drive();
  await land(game, 0, 0);
  await game.press('KeyV');
  await game.until('on foot, on the roof', (vt) => !vt.driving.active && vt.walker.onGround);
  expect(await game.vt((vt) => vt.walker.position.y - vt.driving.y)).toBeCloseTo(0, 1);
  // in again: the car stands there
  await game.press('KeyV');
  await game.until('in the car, on the roof', (vt) => vt.driving.active && vt.driving.onRoof && vt.driving.grounded);
  await game.press('KeyU');
  await game.until('on the street', (vt) => !vt.driving.onRoof && Math.abs(-vt.driving.z - 20) < 5);
});

test('from the air: the vehicle starts on the roof close below, and in the street from high up', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await game.until('the house is there', (vt) => vt.worldStreamer.drivableAt(476, -37).ok);
  const fly = (up: number) =>
    game.vt((vt, a) => {
      vt.walker.fly = true;
      vt.walker.teleport(a.x, vt.village.terrainHeightAt(a.x, -a.y) + a.up, -a.y);
    }, { ...ROOF, up });
  await fly(60);
  await game.press('KeyV');
  await game.until('in the street', (vt) => vt.driving?.active && !vt.driving.onRoof && Math.abs(-vt.driving.z - 20) < 5);
  await game.press('KeyV');
  await game.until('out', (vt) => !vt.driving.active);
  await fly(20);
  await game.press('KeyV');
  await game.until('on the roof', (vt) => vt.driving.active && vt.driving.onRoof && vt.driving.grounded);
  const at = await game.vt((vt) => [vt.driving.x, -vt.driving.z]);
  expect(Math.hypot(at[0]! - ROOF.x, at[1]! - ROOF.y), 'right below').toBeLessThan(1);
});

test('the little hill on a roof: it stands up there, throws the car up, and the same key takes it away; without room a note says so', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await game.drive();
  await land(game, 0, 0);
  // (from the middle there are 6 m to the edge)
  await game.press('KeyG');
  await game.note(/No room for a hill/);
  expect(await game.vt((vt) => vt.hills.length)).toBe(0);
  await land(game, 0, -5);
  await game.press('KeyG');
  await game.until('the hill is there and drawn', (vt) => vt.hills.length === 1 && vt.scene.getObjectByName('jump-hill'));
  const at = await game.vt((vt) => ({ up: vt.hills[0].y - vt.driving.y, ahead: vt.hills[0].x - vt.driving.x, east: vt.hills[0].x }));
  expect(at.up).toBeCloseTo(0, 1);
  expect(at.ahead).toBeGreaterThan(5.9);
  expect(at.east, 'all of it on the roof').toBeLessThan(482 - 3.2);
  await game.press('KeyG');
  await game.until('gone', (vt) => vt.hills.length === 0);
  await game.press('KeyG');
  await game.until('there again', (vt) => vt.hills.length === 1);
  await game.hold('KeyW', 'high over the roof', (vt) => !vt.driving.grounded && vt.driving.y > vt.hills[0].y + 3);
});

test('a roof is the same at the lowest and the highest quality', async ({ game }) => {
  const tracks: number[][] = [];
  for (const quality of ['lowest', 'high']) {
    await game.open({ x: 420, y: 20 }, { quality });
    await game.drive();
    await land(game, 0, -2);
    tracks.push(await game.vt((vt) => [vt.driving.x, vt.driving.y, vt.driving.z]));
  }
  tracks[0]!.forEach((n, i) => expect(n).toBeCloseTo(tracks[1]![i]!, 3));
});

test('a race over a roof: a gate up there counts, one that is left out does not', async ({ game }) => {
  game.addRace({ id: 'roof', name: 'Roof race', start: gate(420), checkpoints: [gate(ROOF.x, ROOF.y), gate(560)], finish: gate(640) });
  await game.open({ x: 420, y: 15 });
  await expect(game.page.locator('#race-prompt')).toContainText('Roof race');
  await game.press('Enter');
  await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
  await game.hold('KeyW', 'the clock runs', (vt) => vt.races.run.elapsed > 0.3);
  const next = () => game.vt((vt) => vt.races.run.run.next as number);
  // the second gate first: nothing counts
  await game.vt((vt) => vt.placeCar(550, -20, -Math.PI / 2));
  await game.hold('KeyW', 'past the second gate', (vt) => vt.driving.x > 566);
  expect(await next(), 'the gate on the roof is still the next one').toBe(0);
  await land(game, 3);
  expect(await game.vt((vt) => vt.driving.raceRules)).toBe(true);
  await game.hold('KeyW', 'over the gate on the roof', (vt) => vt.driving.x > 477.5);
  expect(await next()).toBe(1);
});

test('two people at one screen: both land on roofs', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await game.vt((vt) => vt.split.start([{ source: { kind: 'keys', half: 'left' }, vehicle: 'car' }, { source: { kind: 'keys', half: 'right' }, vehicle: 'bike' }]));
  await game.until('both sit in their vehicle', (vt) => vt.seats.length === 2 && vt.seats.every((s: Vt) => s.driving.active && !s.dataHold) && !document.querySelector('.input-held'));
  await game.vt((vt) =>
    vt.seats.forEach((s: Vt, i: number) => {
      const v = s.driving.vehicle;
      const x = 476 + i * 40;
      v.place(x, -37, 0);
      v.position.y += 9.5;
      v.grounded = false;
    }),
  );
  await game.until('each on their own roof', (vt) => vt.seats.every((s: Vt) => s.driving.vehicle.roof.carried));
});
