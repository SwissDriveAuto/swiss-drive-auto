import { expect, test, text } from './game.ts';

test.describe('start', () => {
  test('the page loads without an error and the start screen goes away', { tag: '@core' }, async ({ game }) => {
    await game.open();
    const manifest = await game.vt((vt) => vt.village.manifest.format);
    expect(manifest).toBe('yourmap-world');
    await expect(game.page.locator('#status')).not.toHaveClass(/error/);
  });

  test('?at= starts at this point, height and heading', async ({ game }) => {
    await game.open({ x: 300, y: -200, up: 50, heading: 90 });
    const p = await game.vt((vt) => ({ x: vt.walker.position.x, z: vt.walker.position.z, up: vt.walker.position.y - vt.village.terrainHeightAt(300, 200), fly: vt.walker.fly }));
    expect(p.x).toBeCloseTo(300, 0);
    expect(p.z).toBeCloseTo(200, 0);
    expect(Math.abs(p.up - 50), `50 m above the ground, not ${p.up}`).toBeLessThan(3);
    expect(p.fly).toBe(true);
  });

  test('a page that loaded in a tab behind another one starts over the ground too, not under the map', async ({ game }) => {
    // such a tab draws nothing, and the waits for the picture run out (here the clock runs 20 times as fast until it is looked at)
    await game.page.addInitScript(() => {
      const w = window as any;
      const [frame, now] = [w.requestAnimationFrame.bind(w), performance.now.bind(performance)];
      const waiting: FrameRequestCallback[] = [];
      let ahead: number | undefined;
      performance.now = () => now() + (ahead ?? now() * 19);
      w.requestAnimationFrame = (f: FrameRequestCallback) => (ahead === undefined ? waiting.push(f) : frame(() => f(performance.now())));
      w.lookAtTab = () => {
        ahead = now() * 19;
        for (const f of waiting) w.requestAnimationFrame(f);
      };
    });
    await game.page.goto(game.address({ x: 300, y: -200, up: 50, heading: 90 }));
    await game.page.waitForFunction(() => 'vt' in window);
    await game.vt((vt) => vt.ready);
    expect(await game.vt((vt) => vt.village.terrainHeightAt(300, 200)), 'no ground yet').toBeUndefined();
    await game.page.evaluate(() => (window as any).lookAtTab());
    await game.until('50 m above the ground', (vt) => Math.abs(vt.walker.position.y - vt.village.terrainHeightAt(300, 200) - 50) < 1 && Math.hypot(vt.walker.position.x - 300, vt.walker.position.z - 200) < 1);
  });

  test('without a map: the sample house, and the map, driving and editing keys say what is missing', async ({ game }) => {
    await game.openHouse();
    expect(await game.vt((vt) => vt.floors.length)).toBeGreaterThan(1);
    await game.press('KeyM');
    await game.note(text('game.map.none'));
    await game.press('KeyV');
    await game.note('MAP_DIR');
  });
});
