import { LAST_PLACE_KEY } from '../src/storage-keys.ts';
import { expect, gate, test, type Game } from './game.ts';

const LAST = { lastplace: '1' };

/** Where the player is and how they move. */
const now = (game: Game) =>
  game.vt((vt) => {
    const d = vt.driving?.active ? vt.driving : undefined;
    const p = d ?? vt.walker.position;
    return { x: p.x, y: p.y, z: p.z, yaw: d ? d.yaw : vt.camera.parent.rotation.y, mode: d ? d.kind : vt.walker.fly ? 'fly' : 'walk', speed: d ? d.speedKmh : 0 };
  });

const saved = (game: Game) => game.page.evaluate((key) => localStorage.getItem(key), LAST_PLACE_KEY);

/** Reloads the page with an address that names no place, and compares where the player is with `before`. */
async function comesBack(game: Game, reach = 0.3): Promise<void> {
  const before = await now(game);
  await game.open(undefined, LAST);
  const after = await now(game);
  expect(after.mode).toBe(before.mode);
  expect(Math.hypot(after.x - before.x, after.z - before.z), 'at the same place').toBeLessThan(reach);
  expect(Math.abs(after.y - before.y), 'at the same height').toBeLessThan(0.3);
  expect(Math.cos(after.yaw - before.yaw), 'in the same direction').toBeGreaterThan(0.999);
  expect(Math.abs(after.speed), 'at rest').toBeLessThan(1);
}

test.describe('the last place', () => {
  for (const [where, vehicle, from, until] of [
    ['on the street', 'bike', { x: 420, y: 20, heading: 90 }, (vt) => vt.driving.x > 460],
    ['on the street', 'kart', { x: 420, y: 20, heading: 90 }, (vt) => vt.driving.x > 440],
    ['on the bridge', 'car', { x: -20, y: -600, heading: 90 }, (vt) => vt.driving.x > 35],
    ['below the bridge', 'car', { x: 50, y: -660, heading: 0 }, (vt) => -vt.driving.z > -608],
    ['in the tunnel', 'car', { x: -260, y: 600, heading: 90 }, (vt) => vt.driving.x > -60],
  ] as [string, string, { x: number; y: number; heading: number }, (vt: any) => boolean][])
    test(`the ${vehicle} is ${where} again after a reload`, async ({ game }) => {
      await game.open(from, LAST);
      for (const _ of Array(['car', 'bike', 'kart'].indexOf(vehicle))) await game.press('F3');
      await game.drive(from);
      await game.driveUntil('it drives there', 40, until);
      await game.page.keyboard.down('Space');
      await game.until('it stands', (vt) => Math.abs(vt.driving.speedKmh) < 0.5);
      await game.page.keyboard.up('Space');
      expect((await now(game)).mode).toBe(vehicle);
      await comesBack(game);
    });

  for (const [where, at] of [['in the tunnel', { x: 0, y: 600 }], ['in a meadow', { x: 300, y: 200 }]] as const)
    test(`somebody on foot is ${where} again`, async ({ game }) => {
      await game.open({ ...at, heading: 90 }, LAST);
      // onto the road of the tunnel, not the ground over it
      if (where === 'in the tunnel')
        await game.vt((vt, p) => {
          const { network } = vt.worldStreamer;
          const road = network.nearest(p.x, -p.y, 10);
          vt.walker.teleport(p.x, network.heightOn(road.segment, road.t) + 0.1, -p.y);
        }, at);
      await game.until('on the ground', (vt) => vt.walker.onGround);
      await game.page.keyboard.down('KeyW');
      await game.until('some steps on', `(vt) => vt.walker.position.x > ${at.x + 2}`);
      await game.page.keyboard.up('KeyW');
      if (where === 'in the tunnel') expect(await game.vt((vt) => vt.village.terrainHeightAt(vt.walker.position.x, vt.walker.position.z) - vt.walker.position.y), 'under the hill').toBeGreaterThan(5);
      await comesBack(game);
    });

  test('a flight goes on at the same height, and ?at= wins over the last place', async ({ game }) => {
    await game.open({ x: 300, y: 200, up: 80, heading: 45 }, LAST);
    await game.hold('KeyW', 'flies on', (vt) => vt.walker.position.x > 320);
    await comesBack(game);
    await game.open({ x: -100, y: 100, up: 30 }, LAST);
    expect((await now(game)).x).toBeCloseTo(-100, 0);
  });

  test('in a fall and in a race nothing is saved', async ({ game }) => {
    game.addRace({ id: 'one' });
    const hide = () => game.page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent('pagehide')));
    await game.open({ x: 400, y: 22, heading: 90 }, LAST);
    await game.until('on the ground', (vt) => vt.walker.onGround);
    await game.page.keyboard.down('KeyW');
    await game.until('it is saved', `() => localStorage.getItem('${LAST_PLACE_KEY}')`);
    await game.page.keyboard.up('KeyW');
    await hide();
    const good = await saved(game);
    await game.vt((vt) => {
      vt.walker.position.y += 40;
      vt.walker.onGround = false;
      window.dispatchEvent(new PageTransitionEvent('pagehide'));
    });
    expect(await saved(game), 'in a fall').toBe(good);
    await game.until('on the ground again', (vt) => vt.walker.onGround);
    await game.vt((vt) => vt.startRace('one'));
    await game.until('the race runs', (vt) => vt.races.racing);
    const before = await saved(game);
    await game.driveUntil('the car drives', 40, (vt) => vt.driving.x > 450);
    await hide();
    expect(await saved(game), 'in a race').toBe(before);
  });

  test('without a usable place: the normal start', async ({ game }) => {
    await game.open(undefined, LAST);
    const normal = await now(game);
    for (const text of ['{damaged', '{"v":1,"e":2500000,"n":1100000,"y":400,"heading":0,"pitch":0,"mode":"car"}']) {
      await game.page.evaluate(([key, value]) => localStorage.setItem(key!, value!), [LAST_PLACE_KEY, text]);
      await game.open(undefined, LAST);
      const p = await now(game);
      expect([p.x, p.z, p.mode]).toEqual([normal.x, normal.z, normal.mode]);
    }
  });
});
