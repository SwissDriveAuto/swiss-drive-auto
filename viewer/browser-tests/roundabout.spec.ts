import { expect, test, text, type Game, type Vt } from './game.ts';

// the roundabout at (400, -300): a mound 1.5 m high and a tree in the middle of its island (make-map.ts)
const trees = (game: Game) => game.vt((vt) => vt.trunksNear(400, 300, 8).length);
/** How far the middle of the island stands over the road at the north and the south of the ring, m. */
const mound = (game: Game) =>
  game.vt((vt) => {
    const at = (z: number): number => vt.village.terrainHeightAt(400, z);
    return at(300) - (at(287) + at(313)) / 2;
  });

const south = { x: 400, y: -390, heading: 0 };

/** Straight north over the island as fast as the car goes, until it is over it or stands; the longest time in the air, s, and how far it came. */
const drive = (game: Game) =>
  game.vt(async (vt: Vt) => {
    const key = (type: string) => window.dispatchEvent(new KeyboardEvent(type, { code: 'KeyW', bubbles: true }));
    key('keydown');
    let air = 0;
    let since: number | undefined;
    let stood = 0;
    let hit = false;
    while (-vt.driving.z < -270 && stood < 30) {
      const now = await new Promise<number>(requestAnimationFrame);
      const near = -vt.driving.z > -330;
      if (near && !vt.driving.grounded) air = Math.max(air, now - (since ??= now));
      else since = undefined;
      // (the hit is there for one step only, which a frame can miss: a car that was thrown back has hit something too)
      hit ||= vt.driving.hit || vt.driving.speedKmh < 0;
      stood = near && vt.driving.speedKmh < 5 ? stood + 1 : 0;
    }
    key('keyup');
    return { air: air / 1000, y: -vt.driving.z, hit };
  });

test.describe('a roundabout', () => {
  test('is clear by default: no tree, and the car drives straight over it on the ground', async ({ game }) => {
    await game.open(south);
    await game.until('the island is level', (vt) => vt.village.terrainHeightAt(400, 300) - vt.village.terrainHeightAt(400, 313) < 0.5);
    expect(Math.abs(await mound(game)), 'the middle, against the road').toBeLessThan(0.15);
    expect(await trees(game)).toBe(0);
    await game.drive(south);
    const run = await drive(game);
    expect(run.y, 'over the island').toBeGreaterThan(-271);
    expect(run.hit).toBe(false);
    expect(run.air, 'in the air, s').toBeLessThan(0.1);
  });

  test('has its mound and its tree with the setting, and the tree stops the car', async ({ game }) => {
    await game.open(south);
    const page = await game.settings(text('settings.tab.world'));
    const setting = page.locator('#opt-roadHumps');
    await setting.click();
    await expect.poll(() => trees(game), { message: 'the tree comes at once' }).toBe(1);
    expect(await mound(game)).toBeGreaterThan(1);
    await setting.click();
    await expect.poll(() => trees(game), { message: 'and goes' }).toBe(0);
    expect(Math.abs(await mound(game))).toBeLessThan(0.15);
    await setting.click();
    await game.press('Escape');
    await expect.poll(() => trees(game)).toBe(1);
    await game.drive(south);
    const run = await drive(game);
    expect(run.hit, 'the car hits the tree').toBe(true);
    expect(run.y, 'and does not come through').toBeLessThan(-299);
  });

  for (const realistic of [false, true])
    test(`${realistic ? 'stands in a realistic race' : 'is clear in an arcade race'}, whatever the setting says`, async ({ game }) => {
      const gate = (y: number) => ({ x: 400, z: -y, yaw: 0 });
      game.addRace({ id: 'round', name: 'Round race', start: gate(-390), checkpoints: [gate(-340)], finish: gate(-200) });
      await game.open({ x: 400, y: -395 });
      await (await game.settings(text(realistic ? 'settings.tab.driving' : 'settings.tab.world'))).locator(realistic ? '#opt-realisticRaces' : '#opt-roadHumps').click();
      await game.press('Escape');
      await expect.poll(() => trees(game), { message: 'the free drive before' }).toBe(realistic ? 0 : 1);
      await expect(game.page.locator('#race-prompt')).toContainText('Round race');
      await game.press('Enter');
      await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
      await expect.poll(() => trees(game), { message: 'in the race' }).toBe(realistic ? 1 : 0);
      if (realistic) expect(await mound(game)).toBeGreaterThan(1);
      else expect(Math.abs(await mound(game))).toBeLessThan(0.15);
    });
});
