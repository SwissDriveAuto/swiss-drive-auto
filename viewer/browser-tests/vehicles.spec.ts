/** Cars and motorbikes from model files: those of the game, and those in the user folder, good and broken. */
import { expect, test, text } from './game.ts';

/** The materials of a vehicle that the game shows, by name, with their colours. */
const materials = (root: string) => `(vt) => { const out = {}; vt.scene.getObjectByName('${root}').traverse((o) => { if (o.isMesh && o.material.name) out[o.material.name] = o.material.color.getHex(); }); return out; }`;

test.describe('vehicles from files', () => {
  test('a car from a file is chosen, painted and driven, and a new visit has it again', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    const page = await game.settings(text('settings.tab.driving'));
    await page.locator('#opt-carModel').selectOption({ label: 'Marmotta' });
    const swatch = page.locator('#opt-carPaint');
    const paint = page.locator('#opt-carPaint-picker');
    await expect(swatch, 'the colour of this model').toHaveText('#e0a01e');
    await game.press('Escape');
    await game.drive();
    await game.until('the car from the file is there', `(vt) => 'rim' in (${materials('car')})(vt)`);
    const { x } = await game.vt<{ x: number }>((vt) => ({ x: vt.driving.x }));
    await game.hold('KeyW', 'it drives', `(vt) => vt.driving.x > ${x} + 10` as never);
    await game.settings(text('settings.tab.driving'));
    await swatch.click();
    await paint.fill('#2050a0');
    expect((await game.vt<Record<string, number>>(materials('car'))).paint).toBe(0x2050a0);
    expect(await game.savedOptions()).toEqual({ carModel: 'marmotta', carPaint: 0x2050a0 });
    await game.reload();
    await game.vt((vt) => (vt.walker.fly = false));
    await game.drive();
    await game.until('the car from the file is there again', `(vt) => (${materials('car')})(vt).paint === ${0x2050a0}`);
  });

  test('a colour is chosen from the grid, by the keyboard, as a code and as a name, and the default colour comes back', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    await game.drive();
    const page = await game.settings(text('settings.tab.driving'));
    const choice = page.locator('.colour-panel');
    const swatch = page.locator('#opt-carPaint');
    const code = choice.locator('.colour-code');
    const marked = choice.locator('input[type=radio]:checked');
    const standard = page.locator('[data-key="opt-carPaint:d"]');
    const paint = async () => [(await game.vt<Record<string, number>>(materials('car'))).paint, (await game.savedOptions()).carPaint];
    await expect(standard).toBeDisabled();
    await swatch.click();
    await expect(marked).toHaveCount(0);

    await choice.getByRole('radio', { name: 'royalblue' }).click();
    expect(await paint()).toEqual([0x4169e1, 0x4169e1]);
    await expect(standard).toBeEnabled();
    await expect(swatch).toHaveText('royalblue');
    await expect(code).toHaveValue('#4169e1');
    await game.page.keyboard.press('ArrowRight');
    expect(await paint()).toEqual([0x0000cd, 0x0000cd]);
    await expect(marked).toBeFocused();

    await code.fill('c33');
    await code.press('Enter');
    expect(await paint()).toEqual([0xcc3333, 0xcc3333]);
    await expect(marked).toHaveCount(0);
    await code.fill('Dark Red');
    await code.press('Enter');
    expect(await paint()).toEqual([0x8b0000, 0x8b0000]);
    await expect(marked).toHaveValue('darkred');

    await code.fill('nonsense');
    await code.press('Enter');
    await expect(choice.getByRole('alert')).toHaveText(text('settings.colour.wrong', { code: '#c0392b', name: 'darkred' }));
    expect(await paint(), 'nothing changed').toEqual([0x8b0000, 0x8b0000]);

    await code.fill('olive');
    await code.press('Enter');
    await expect(choice.getByRole('alert')).toBeHidden();
    await expect(marked, 'one of the other colours: all are shown').toHaveValue('olive');
    await game.reload();
    await game.vt((vt) => (vt.walker.fly = false));
    await game.drive();
    await game.settings(text('settings.tab.driving'));
    await expect(swatch).toHaveText('olive');
    await standard.click();
    expect(await paint(), 'the default colour, without opening').toEqual([0xc4161c, undefined]);
    await expect(swatch).toHaveText('#c4161c');
    await expect(swatch).toBeFocused();
    await expect(choice).toHaveCount(0);
  });

  test('a colour takes one line, and its choice opens and closes with the keyboard', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    const page = await game.settings(text('settings.tab.driving'));
    const car = page.locator('#opt-carPaint');
    const bike = page.locator('#opt-bikePaint');
    const panels = page.locator('.colour-panel');
    const row = async (id: string) => (await page.locator('tr', { has: game.page.locator(id) }).boundingBox())!;
    expect((await row('#opt-carPaint')).height, 'as high as the line above').toBeLessThanOrEqual((await row('#opt-carModel')).height + 4);
    await expect(car).toHaveAccessibleName(/: #c4161c$/);
    await expect(car).toHaveAttribute('aria-expanded', 'false');

    const { y } = await row('#opt-carPaint');
    await car.press('Enter');
    await expect(car).toHaveAttribute('aria-expanded', 'true');
    expect((await row('#opt-carPaint')).y, 'nothing above it moves').toBeCloseTo(y, 0);
    await expect(car).toBeFocused();
    await bike.press('Enter');
    await expect(panels, 'only one is open').toHaveCount(1);
    await expect(car).toHaveAttribute('aria-expanded', 'false');
    await expect(bike).toHaveAttribute('aria-expanded', 'true');

    await panels.getByRole('radio', { name: 'gold' }).click();
    await expect(panels, 'a player can try several').toHaveCount(1);
    await expect(bike).toHaveText('gold');
    await game.press('Escape');
    await expect(panels).toHaveCount(0);
    await expect(bike).toBeFocused();
    await expect(page, 'the settings stay open').toBeVisible();
    await bike.press('Enter');
    await bike.press('Enter');
    await expect(panels, 'the second press closes it').toHaveCount(0);
    await game.press('Escape');
    await expect(page).toBeHidden();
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
