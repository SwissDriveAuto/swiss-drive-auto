/** "Try an object" (src/try-object.ts): a file dropped on the game stands there, and is there again after a reload. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, text, type Game } from './game.ts';

const MODEL = path.resolve(import.meta.dirname, '../../examples/objects/wooden-fountain/model.glb');

/** Drops a file on a point of the window, as from a folder of the computer. */
async function drop(game: Game, name: string, bytes: Uint8Array, at: { x: number; y: number }): Promise<void> {
  await game.page.evaluate(
    ({ name, bytes, at }) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name));
      const under = document.elementFromPoint(at.x, at.y)!;
      for (const type of ['dragover', 'drop']) {
        const e = new DragEvent(type, { dataTransfer, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true });
        // (else the browser would open the file in place of the game)
        if (under.dispatchEvent(e)) throw new Error(`nobody takes the ${type}`);
      }
    },
    { name, bytes: Buffer.from(bytes).toString('base64'), at },
  );
}

/** Where the objects of the player's own stand that are drawn: metres east and north of the middle of the map. */
const standing = (game: Game): Promise<[number, number][]> =>
  game.vt((vt) => {
    const { origin } = vt.worldStreamer.manifest;
    return vt.worldStreamer.landmarks.extrasShown(0, 0, true).map((o: { place: { at: [number, number] } }) => [o.place.at[0] - origin.e0, o.place.at[1] - origin.n0]);
  });

test('a dropped model stands where it was dropped, is moved, is there after a reload, hidden in a race, and removed', async ({ game }, info) => {
  const race = game.addRace({ id: 'street' });
  await game.open({ x: 400, y: 60, up: 6 });
  await game.vt((vt) => vt.setView(0, -0.4));
  await game.until('there is ground', (vt) => vt.worldStreamer.terrainHeightAt(400, -60) !== undefined);
  const { width, height } = game.page.viewportSize()!;
  await drop(game, 'my-fountain.glb', readFileSync(MODEL), { x: width / 2, y: height / 2 });

  const mark = game.page.locator('#preview-mark');
  await expect(mark).toHaveText(text('game.preview', { name: 'my fountain' }), { timeout: 30_000 });
  const panel = game.page.locator('#object-place');
  await expect(panel).toBeVisible();
  const [[x, y] = [0, 0]] = await standing(game);
  expect(Math.abs(x - 400), 'straight ahead').toBeLessThan(0.5);
  expect(y, 'ahead').toBeGreaterThan(64);
  expect(y, 'near').toBeLessThan(100);
  await game.page.screenshot({ path: info.outputPath('try-object.png') });

  // Escape leaves it where it was dropped; the page in the settings opens the tool again
  await game.press('Escape');
  await expect(panel).toBeHidden();
  let page = await game.settings(text('edit.own.title'));
  await page.getByRole('button', { name: text('edit.own.move', { name: 'my fountain' }) }).click();
  await expect(panel).toBeVisible();
  await expect(page).toBeHidden();
  const from = await game.vt((vt) => vt.objectPlacer.place.anchor.lv95_e);
  await game.page.keyboard.down('ArrowRight');
  await game.until('it moves', (vt, e) => vt.objectPlacer.place.anchor.lv95_e > e + 0.4, from);
  await game.page.keyboard.up('ArrowRight');
  await game.press('Enter');
  await expect(panel).toBeHidden();
  await game.note(text('edit.own.saved'));
  const moved = await standing(game);
  expect(moved[0]![0]).toBeGreaterThan(x + 0.3);

  await game.reload();
  await expect(mark).toBeVisible({ timeout: 30_000 });
  expect(await standing(game)).toEqual(moved);

  await game.vt((vt, id) => vt.startRace(id), race.id);
  await game.until('the race runs', (vt) => vt.races.racing);
  await expect(mark).toBeHidden();
  expect(await standing(game)).toEqual([]);
  await game.vt((vt) => vt.races.abort());
  await expect(mark).toBeVisible();

  page = await game.settings(text('edit.own.title'));
  await page.getByRole('button', { name: text('edit.own.remove', { name: 'my fountain' }) }).click();
  await page.getByRole('button', { name: text('world.savedMaps.confirmRemove') }).click();
  await expect(page.locator('.own-objects li')).toHaveCount(0);
  await expect(mark).toBeHidden();
  await game.reload();
  await game.until('the map is there', (vt) => vt.worldStreamer.landmarks?.known);
  expect(await standing(game)).toEqual([]);
});

test('files that cannot be shown say why, and the game goes on; the page takes a file, too', async ({ game }) => {
  await game.open({ x: 400, y: 60 });
  const at = { x: 300, y: 300 };
  await drop(game, 'notes.txt', Buffer.from('hello'), at);
  await game.note(text('edit.own.bad', { file: 'notes.txt', problem: text('edit.own.problem.type') }));
  await drop(game, 'broken.glb', readFileSync(MODEL).subarray(0, 300), at);
  await game.note(text('edit.own.bad', { file: 'broken.glb', problem: text('edit.own.problem.glb') }));
  const page = await game.settings(text('edit.own.title'));
  await expect(page.locator('.own-objects .warn')).toHaveText([text('edit.own.bad', { file: 'broken.glb', problem: text('edit.own.problem.glb') })]);

  await page.locator('.own-objects input[type=file]').setInputFiles(MODEL);
  await expect(game.page.locator('#object-place')).toBeVisible({ timeout: 30_000 });
  await expect(page).toBeHidden();
  await expect.poll(async () => (await standing(game)).length).toBe(1);
  await game.press('Escape');
  await game.hold('KeyW', 'the player still walks', (vt) => vt.walker.position.z < -60.5);
});
