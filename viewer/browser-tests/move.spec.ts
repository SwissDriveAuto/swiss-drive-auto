import { expect, test, text } from './game.ts';

test.describe('walking and flying', () => {
  test('Shift runs, and a key does not stay held after the window loses the focus', async ({ game }) => {
    await game.open({ x: 0, y: -60 });
    /** Metres to the north in one second of the game's clock, with these keys held. */
    const pace = async (...keys: string[]) => {
      for (const k of keys) await game.page.keyboard.down(k);
      const metres = await game.vt(async (vt) => {
        const z = vt.walker.position.z;
        const t = performance.now();
        while (performance.now() - t < 1000) await new Promise(requestAnimationFrame);
        return ((z - vt.walker.position.z) * 1000) / (performance.now() - t);
      });
      for (const k of keys) await game.page.keyboard.up(k);
      return metres;
    };
    const walk = await pace('KeyW');
    const run = await pace('KeyW', 'ShiftLeft');
    expect(walk, 'walks').toBeGreaterThan(0.5);
    expect(run, 'runs faster than it walks').toBeGreaterThan(walk * 1.5);
    await game.page.keyboard.down('KeyW');
    await game.page.evaluate(() => window.dispatchEvent(new Event('blur')));
    expect(Math.abs(await pace()), 'stands after the window lost the focus').toBeLessThan(0.1);
    await game.page.keyboard.up('KeyW');
  });

  test('a house stops the walker', async ({ game }) => {
    // the house at (10, 10) to (22, 20), seen from the south
    await game.open({ x: 16, y: 6 });
    await game.until('the house stops walkers', (vt) => vt.collisionParts.length > 0);
    await game.page.keyboard.down('KeyW');
    await game.until('the walker arrives at the wall', (vt) => -vt.walker.position.z > 9);
    await game.vt(async () => {
      for (let i = 0; i < 60; i++) await new Promise(requestAnimationFrame);
    });
    await game.page.keyboard.up('KeyW');
    expect(await game.vt((vt) => -vt.walker.position.z), 'metres to the north; the wall is at 10').toBeLessThan(10);
  });

  test('F lands on the ground', async ({ game }) => {
    await game.open({ x: 0, y: -60, up: 30 });
    await game.press('KeyF');
    await game.note(text('game.fly.off'));
    await game.until('the walker stands on the ground', (vt) => {
      const p = vt.walker.position;
      return vt.walker.onGround && Math.abs(p.y - vt.village.terrainHeightAt(p.x, p.z)) < 0.3;
    });
  });

  test('the edge of the map holds the walker and says so', async ({ game }) => {
    await game.open({ x: 990, y: -60, heading: 90 });
    await game.page.keyboard.down('ShiftLeft');
    await game.page.keyboard.down('KeyW');
    await game.note(text('game.map.edge'));
    await game.page.keyboard.up('KeyW');
    expect(await game.vt((vt) => vt.walker.position.x)).toBeLessThan(1010);
  });

  test('L locks the mouse and lets it go again', async ({ game }) => {
    await game.open({ x: 0, y: -60, up: 30 });
    await game.press('KeyL');
    await expect.poll(() => game.page.evaluate(() => !!document.pointerLockElement), { message: 'the mouse is locked' }).toBe(true);
    await game.press('KeyL');
    await expect.poll(() => game.page.evaluate(() => !!document.pointerLockElement), { message: 'the mouse is free' }).toBe(false);
  });
});
