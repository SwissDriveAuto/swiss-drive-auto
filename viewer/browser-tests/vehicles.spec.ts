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

  test('a colour is chosen from the grid, by the keyboard, as a code and as a name, and the default colour comes back', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    await game.drive();
    const page = await game.settings(text('settings.tab.driving'));
    const choice = page.locator('.colour-choice').first();
    const code = choice.locator('.colour-code');
    const marked = choice.locator('input[type=radio]:checked');
    const standard = choice.getByRole('button', { name: text('settings.colour.default') });
    const paint = async () => [(await game.vt<Record<string, number>>(materials('car'))).paint, (await game.savedOptions()).carPaint];
    await expect(standard).toHaveAttribute('aria-pressed', 'true');
    await expect(marked).toHaveCount(0);

    await choice.getByRole('radio', { name: 'royalblue' }).click();
    expect(await paint()).toEqual([0x4169e1, 0x4169e1]);
    await expect(standard).toHaveAttribute('aria-pressed', 'false');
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
    await expect(code).toHaveValue('#808000');
    await standard.click();
    expect(await paint()).toEqual([0xc4161c, undefined]);
    await expect(code).toHaveValue('#c4161c');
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
