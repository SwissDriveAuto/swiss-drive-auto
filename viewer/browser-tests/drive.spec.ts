import { expect, test, text } from './game.ts';

test.describe('driving', () => {
  test('V finds the nearest road, on its right side, and gets out beside the car', { tag: '@core' }, async ({ game }) => {
    await game.open({ x: 450, y: 60, heading: 90 });
    await game.press('KeyV');
    await game.until('the car is there', (vt) => vt.driving?.active);
    const car = await game.vt((vt) => ({ north: -vt.driving.z, yaw: vt.driving.yaw, grounded: vt.driving.grounded }));
    expect(Math.abs(car.north - 20), 'on the street').toBeLessThan(4);
    // to the east: the right side is south of the middle
    const east = -Math.sin(car.yaw);
    expect(Math.abs(east), 'along the street').toBeGreaterThan(0.95);
    expect((car.north - 20) * east, 'on the right side').toBeLessThan(0);
    await game.press('KeyV');
    await game.until('out of the car', (vt) => !vt.driving.active);
    const away = await game.vt((vt) => Math.hypot(vt.walker.position.x - vt.driving.x, vt.walker.position.z - vt.driving.z));
    expect(away).toBeGreaterThan(0.8);
    expect(away).toBeLessThan(6);
  });

  for (const [where, from, to] of [
    ['over the bridge', { x: -160, y: -600, heading: 90 }, 260],
    ['through the tunnel', { x: -260, y: 600, heading: 90 }, 260],
  ] as const)
    test(`the car drives ${where} without a jump or a stop`, async ({ game }) => {
      await game.open(from);
      await game.drive(from);
      const jump = await game.driveUntil(`the car drives ${where} to the other end`, 110, `(vt) => vt.driving.x > ${to}`);
      expect(jump, 'the largest jump of the height, m').toBeLessThan(0.2);
    });

  test('the road below the bridge stays below it', async ({ game }) => {
    await game.open({ x: 50, y: -680 });
    await game.drive({ x: 50, y: -680, heading: 0 });
    const jump = await game.driveUntil('the car drives below the bridge', 60, (vt) => -vt.driving.z > -540);
    expect(jump, 'the largest jump of the height, m').toBeLessThan(0.2);
    expect(await game.vt((vt) => vt.driving.y - vt.village.terrainHeightAt(vt.driving.x, vt.driving.z)), 'on the ground, not on the bridge').toBeLessThan(1);
  });

  test('the rider of the red motorbike wears the Santa hat only in the Xmas Edition, at once', async ({ game }) => {
    await game.page.addInitScript(() => localStorage.setItem('yourmap.settings.v1', JSON.stringify({ version: 1, options: { vehicle: 1, bikeModel: 'naked' } })));
    await game.open({ x: 420, y: 20 });
    await game.drive();
    const hat = () => game.vt((vt) => vt.scene.getObjectByName('bike').getObjectByName('santa-hat').visible);
    expect(await hat(), 'without the setting').toBe(false);
    const page = await game.settings('World');
    await page.locator('#opt-xmasEdition').check();
    expect(await hat(), 'with the setting').toBe(true);
    await page.locator('#opt-xmasEdition').uncheck();
    expect(await hat(), 'without it again').toBe(false);
  });

  test('U puts the car back on the road', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    await game.drive({ x: 420, y: 60, heading: 0 });
    await game.press('KeyU');
    await game.note(text('game.drive.reset'));
    await game.until('the car stands on the street', (vt) => Math.abs(-vt.driving.z - 20) < 5);
  });

  test('a wall beside the road holds the car, which slides along it, and somebody on foot', async ({ game }) => {
    // the wall is 6 m west of the middle of the road, from y = -520 to -440
    await game.open({ x: 698, y: -510 });
    await game.drive({ x: 698, y: -510, heading: -20 });
    await game.page.keyboard.down('KeyW');
    await game.until('the car touches the wall', (vt) => vt.driving.hit);
    const at = await game.vt((vt) => -vt.driving.z);
    await game.until('the car slides along the wall', `(vt) => -vt.driving.z > ${at} + 15`);
    await game.page.keyboard.up('KeyW');
    expect(await game.vt((vt) => vt.driving.x), 'on the side of the road').toBeGreaterThan(694.5);

    await game.open({ x: 696, y: -480, heading: 270 });
    await game.until('the walker is on the ground', (vt) => vt.walker.onGround);
    await game.page.keyboard.down('KeyW');
    await game.until('the walker is at the wall', (vt) => vt.walker.position.x < 694.6);
    await game.vt(async () => {
      for (let i = 0; i < 60; i++) await new Promise(requestAnimationFrame);
    });
    await game.page.keyboard.up('KeyW');
    expect(await game.vt((vt) => vt.walker.position.x), 'not through the wall').toBeGreaterThan(694.2);
  });

  test('a guardrail beside the road holds the car as a wall does, and not with the setting off', async ({ game }) => {
    // (the test map has no additions of OpenStreetMap: its wall comes as a barrier)
    let barriers = 0;
    await game.page.route('**/walls/*.glb*', async (route) => {
      const glb = await (await route.fetch()).body();
      const end = 20 + glb.readUInt32LE(12);
      const json = glb.subarray(20, end).toString().trimEnd();
      const other = json.replaceAll('"walls":"wall"', '"walls":"barrier"');
      if (other !== json) barriers++;
      const text = Buffer.from(other.padEnd(Math.ceil(other.length / 4) * 4));
      const head = Buffer.from(glb.subarray(0, 20));
      head.writeUInt32LE(20 + text.length + glb.length - end, 8);
      head.writeUInt32LE(text.length, 12);
      await route.fulfill({ body: Buffer.concat([head, text, glb.subarray(end)]), contentType: 'model/gltf-binary' });
    });
    await game.open({ x: 698, y: -510 });
    await game.drive({ x: 698, y: -510, heading: -20 });
    await game.page.keyboard.down('KeyW');
    await game.until('the car touches the guardrail', (vt) => vt.driving.hit);
    await game.page.keyboard.up('KeyW');
    expect(barriers).toBeGreaterThan(0);
    expect(await game.vt((vt) => vt.driving.x), 'on the side of the road').toBeGreaterThan(694.5);

    const settings = await game.settings('World');
    await settings.locator('#opt-guardrails').uncheck();
    await game.page.keyboard.press('Escape');
    await game.drive({ x: 698, y: -510, heading: -20 });
    await game.page.keyboard.down('KeyW');
    await game.until('the car is through', (vt) => vt.driving.x < 692);
    await game.page.keyboard.up('KeyW');
  });

  test('a house stops the car', async ({ game }) => {
    await game.open({ x: 16, y: -10 });
    // straight north to the house at (10, 10) to (22, 20)
    await game.drive({ x: 16, y: -15, heading: 0 });
    await game.page.keyboard.down('KeyW');
    await game.until('the car hits the house', (vt) => vt.driving.hit || -vt.driving.z > 7);
    await game.vt(async () => {
      for (let i = 0; i < 60; i++) await new Promise(requestAnimationFrame);
    });
    await game.page.keyboard.up('KeyW');
    expect(await game.vt((vt) => -vt.driving.z), 'the wall is at 10').toBeLessThan(10);
  });

  test('the top speed of the settings counts in a free drive', async ({ game }) => {
    await game.open({ x: -600, y: -500 });
    const page = await game.settings(text('settings.tab.driving'));
    await page.locator('#opt-carTopSpeed').fill('50');
    await game.press('Escape');
    await game.drive({ x: -600, y: -560, heading: 0 });
    const fastest = await game.vt(async (vt) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
      let max = 0;
      while (-vt.driving.z < -420) {
        max = Math.max(max, vt.driving.speedKmh);
        await new Promise(requestAnimationFrame);
      }
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      return max;
    });
    expect(fastest).toBeGreaterThan(40);
    expect(fastest).toBeLessThan(56);
  });

  test('the motorbike: Q lifts the front wheel, and F3 is remembered', async ({ game }) => {
    await game.open({ x: -600, y: -500 });
    await game.press('F3');
    await game.drive({ x: -600, y: -550, heading: 0 });
    expect(await game.vt((vt) => vt.driving.kind)).toBe('bike');
    await game.page.keyboard.down('KeyW');
    await game.until('the bike is fast', (vt) => vt.driving.speedKmh > 50);
    await game.hold('KeyQ', 'the front wheel lifts', (vt) => vt.driving.wheelie || vt.driving.pitch > 0.15);
    await game.page.keyboard.up('KeyW');
    await game.reload();
    expect(await game.option('vehicle'), 'still the motorbike').toBe(1);
  });
});
