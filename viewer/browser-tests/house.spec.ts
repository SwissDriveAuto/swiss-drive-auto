import { expect, test } from './game.ts';

test('house: the number and page keys change the level, G walks the stairs, R hides the roof', async ({ game }) => {
  await game.openHouse();
  const height = () => game.vt((vt) => vt.walker.position.y);
  await game.press('Digit1');
  const ground = await height();
  await game.press('Digit2');
  await expect.poll(height, { message: '2 goes to the upper floor' }).toBeGreaterThan(ground + 2);
  await game.press('PageDown');
  await expect.poll(height, { message: 'Page down goes to the ground floor' }).toBeLessThan(ground + 0.5);
  await game.press('PageUp');
  await expect.poll(height, { message: 'Page up goes to the upper floor' }).toBeGreaterThan(ground + 2);
  await game.press('Digit1');
  await expect.poll(height).toBeLessThan(ground + 0.5);
  await game.press('KeyG');
  await expect.poll(height, { message: 'G walks up the stairs' }).toBeGreaterThan(ground + 2);
  const roof = () => game.vt((vt) => {
    let shown = 0;
    vt.scene.traverseVisible(() => shown++);
    return shown;
  });
  const before = await roof();
  await game.press('KeyR');
  await expect.poll(roof, { message: 'R hides the roof' }).toBeLessThan(before);
  await game.press('KeyR');
  await expect.poll(roof, { message: 'R shows the roof again' }).toBe(before);
});
