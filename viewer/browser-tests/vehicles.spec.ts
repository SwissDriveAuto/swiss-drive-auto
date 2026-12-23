/** Cars and motorbikes from model files: those of the game, and those in the user folder, good and broken. */
import { expect, test, text } from './game.ts';

/** The materials of a vehicle that the game shows, by name, with their colours. */
const materials = (root: string) => `(vt) => { const out = {}; vt.scene.getObjectByName('${root}').traverse((o) => { if (o.isMesh && o.material.name) out[o.material.name] = o.material.color.getHex(); }); return out; }`;

test.describe('vehicles from files', () => {
  test('a car from a file is chosen, painted and driven, and a new visit has it again', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    const page = await game.settings(text('settings.tab.driving'));
    await page.locator('#opt-carModel').selectOption({ label: 'Marmotta' });
    const paint = page.locator('#opt-carPaint');
    await expect(paint, 'the colour of this model').toHaveValue('#e0a01e');
    await game.press('Escape');
    await game.drive();
    await game.until('the car from the file is there', `(vt) => 'rim' in (${materials('car')})(vt)`);
    const { x } = await game.vt<{ x: number }>((vt) => ({ x: vt.driving.x }));
    await game.hold('KeyW', 'it drives', `(vt) => vt.driving.x > ${x} + 10` as never);
    await game.settings(text('settings.tab.driving'));
    await paint.fill('#2050a0');
    expect((await game.vt<Record<string, number>>(materials('car'))).paint).toBe(0x2050a0);
    expect(await game.savedOptions()).toEqual({ carModel: 'marmotta', carPaint: 0x2050a0 });
    await game.reload();
    await game.vt((vt) => (vt.walker.fly = false));
    await game.drive();
    await game.until('the car from the file is there again', `(vt) => (${materials('car')})(vt).paint === ${0x2050a0}`);
  });

  test('a motorbike from a file has a rider and leans in a curve', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    const page = await game.settings(text('settings.tab.driving'));
    await page.locator('#opt-bikeModel').selectOption({ label: 'Lucertola' });
    await page.locator('#opt-vehicle').selectOption('1');
    await game.press('Escape');
    await game.drive();
    await game.until('the motorbike from the file is there', `(vt) => 'leather' in (${materials('bike')})(vt)`);
    await game.page.keyboard.down('KeyW');
    await game.until('it is fast', (vt) => vt.driving.speedKmh > 25);
    await game.hold('KeyD', 'it leans', (vt) => Math.abs(vt.scene.getObjectByName('bike').children[0].rotation.z) > 0.1 || Math.abs(vt.scene.getObjectByName('bike').rotation.z) > 0.1);
    await game.page.keyboard.up('KeyW');
  });

  test('a broken file gives the built-in car, one note, and the choice stays', async ({ game }) => {
    game.addVehicle('broken-car', { kind: 'vehicle', vehicle: 'car', name: 'Broken car' }, 'not a model');
    await game.open({ x: 420, y: 20 });
    const page = await game.settings(text('settings.tab.driving'));
    await page.locator('#opt-carModel').selectOption('broken-car');
    const missing = page.locator('#opt-carModel option:checked');
    await expect(missing).toHaveText(text('settings.option.vehicleMissing', { name: 'broken-car' }));
    await game.press('Escape');
    await game.drive();
    await game.note(text('game.vehicle.failed', { name: 'Broken car' }));
    expect(Object.keys(await game.vt<Record<string, number>>(materials('car'))), 'the built-in car').toContain('paint');
    expect(await game.savedOptions()).toEqual({ carModel: 'broken-car' });
  });
});
