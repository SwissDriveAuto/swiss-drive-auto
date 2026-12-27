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

  test('without a map: the sample house, and the map, driving and editing keys say what is missing', async ({ game }) => {
    await game.openHouse();
    expect(await game.vt((vt) => vt.floors.length)).toBeGreaterThan(1);
    await game.press('KeyM');
    await game.note(text('game.map.none'));
    await game.press('KeyV');
    await game.note('MAP_DIR');
  });
});
