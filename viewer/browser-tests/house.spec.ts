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

test('house: the furniture of the drawing stands in its place, stops the player, and lets them over the carpet', async ({ game }) => {
  await game.openHouse();
  const place = (name: string) => game.vt((vt, n) => {
    const house = vt.scene.getObjectByName('house');
    const piece = vt.scene.getObjectByName(n);
    const p = house.worldToLocal(piece.getWorldPosition(piece.position.clone()));
    return [p.x, p.y, p.z].map((v: number) => Math.round(v * 100) / 100);
  }, name);
  // the middle of a piece: x and y of the drawing in metres, and half its height above its floor
  expect(await place('Table')).toEqual([1.7, 0.38, 4.3]);
  expect(await place('Red_chair')).toEqual([2.15, 0.45, 5.05]);
  expect(await place('Bed')).toEqual([2.5, 3.28, 1.25]);

  /** Walks in the living room from one point of the plan to another; how far it came. */
  const walk = (points: [number, number][]) => game.vt(async (vt, at) => {
    const house = vt.scene.getObjectByName('house');
    const world = at.map(([x, z]) => house.localToWorld(vt.walker.position.clone().set(x, 0.05, z)));
    vt.walker.position.copy(world[0]);
    await vt.walk(world.slice(1).map((p: { x: number; z: number }) => [p.x, p.z]), 1.5, 4);
    const end = house.worldToLocal(vt.walker.position.clone());
    return [end.x, end.y, end.z] as number[];
  }, points);
  await game.press('Digit1');
  const carpet = await walk([[4, 2], [2, 2]]);
  expect(carpet[0], 'over the carpet').toBeLessThan(2.2);
  expect(Math.abs(carpet[1]!), 'on the floor').toBeLessThan(0.05);
  await expect(game.page.locator('#location'), 'the name of the room').toContainText('Living room');
  const table = await walk([[3.6, 4.3], [0.6, 4.3]]);
  expect(table[0], 'the table (its side is at 2.5 m) stops the player').toBeGreaterThan(2.6);
});
