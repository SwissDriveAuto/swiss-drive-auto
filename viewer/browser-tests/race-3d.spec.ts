import { SPECS } from '../src/bindings.ts';
import { expect, test, text, type Game } from './game.ts';

const race = (game: Game) => game.vt((vt) => JSON.stringify(vt.races.editor.race));

async function edit3d(game: Game): Promise<void> {
  game.addRace({ id: 'street', name: 'Street race' });
  await game.open({ x: 450, y: 20, heading: 90 });
  await game.vt((vt) => vt.races.edit('street'));
  await game.press('F2');
  await game.until('F2 opens the 3D editor', (vt) => vt.designer.on);
}

test('3D editor: each key of its table changes the race', async ({ game }) => {
  await edit3d(game);
  await game.vt((vt) => vt.races.editor.select({ kind: 'checkpoint', index: 0 }));
  /** Keys that change something else than the race. */
  const others = new Set(['design-prev', 'design-next', 'design-nearest', 'design-delete', 'design-remove-map', 'design-save', 'design-test', 'design-default-width', 'design-add', 'design-add-ramp']);
  for (const a of SPECS.filter((s) => s.group === 'design' && !others.has(s.id)))
    for (const code of a.keys!) {
      const before = await race(game);
      await game.press(code);
      await expect.poll(() => race(game), { message: `${code} (${a.id}) changes the race` }).not.toBe(before);
    }
  const selection = () => game.vt((vt) => vt.races.editor.selection);
  await game.press('Backslash');
  await game.until('\\ takes the width of the race', (vt) => vt.races.editor.race.checkpoints[0].width === undefined);
  await game.press('BracketRight');
  await expect.poll(selection).toEqual({ kind: 'checkpoint', index: 1 });
  await game.press('BracketLeft', 'BracketLeft');
  await expect.poll(selection).toEqual({ kind: 'start' });
  await game.press('Insert');
  await game.until('Insert adds a checkpoint here', (vt) => vt.races.editor.race.checkpoints.length === 3);
  await game.press('Home');
  await game.until('Home adds a ramp', (vt) => vt.races.editor.race.ramps.length === 1);
  await game.press('Slash');
  await expect.poll(selection, { message: '/ selects the nearest' }).toBeTruthy();
  await game.vt((vt) => vt.races.editor.select({ kind: 'ramp', index: 0 }));
  await game.press('Delete');
  expect(await game.vt((vt) => vt.races.editor.race.ramps.length), 'Delete asks first').toBe(1);
  await game.press('Delete');
  await game.until('Delete again deletes', (vt) => vt.races.editor.race.ramps.length === 0);
  await game.press('End');
  await game.note(text('races.note.saved', { name: 'Street race' }));
  await game.press('F9');
  await game.until('F9 starts a test drive', (vt) => vt.races.racing && !vt.races.run.counts);
  expect(await game.vt((vt) => vt.driving.raceRules), 'the vehicle takes off as in a race').toBe(true);
});

test('3D editor: a tree removed in the races is gone in races only, and undo brings it back', async ({ game }) => {
  await edit3d(game);
  const trunks = await atTree(game);
  const remove = async () => {
    await game.press('Delete');
    await expect(game.page.locator('#message'), 'Delete asks first').toContainText('?');
    await game.press('Delete');
    await expect.poll(trunks, { message: 'the tree is gone while a race is edited' }).toBe(0);
  };
  await remove();
  await game.page.getByRole('button', { name: text('edit.removal.undo') }).click();
  await expect.poll(trunks, { message: 'undo brings the tree back' }).toBe(1);
  await remove();
  await expect.poll(() => game.saved('removals').length, { message: 'saved in the user folder' }).toBe(1);
  await game.press('F2');
  await game.vt((vt) => vt.races.closeEditor());
  await expect.poll(trunks, { message: 'the tree stands on walks' }).toBe(1);
});

/** The single tree at (30, -40), from 8 m west of it, looking at it. */
async function atTree(game: Game): Promise<() => Promise<number>> {
  const trunks = () => game.vt((vt) => vt.trunksNear(30, 40, 3).length);
  await game.vt((vt) => vt.teleport(22, vt.village.terrainHeightAt(22, 40), 40));
  await expect.poll(trunks).toBe(1);
  // a key picks the tree with the camera: wait until a picture was drawn with the new view
  await game.vt(async (vt) => {
    vt.setView(-Math.PI / 2);
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
  });
  return trunks;
}

test('3D editor: a click selects the gate under the mouse, and the sky selects nothing', async ({ game }) => {
  await edit3d(game);
  // the top of the arch of the first checkpoint, 7 m above the road
  const top = await game.vt((vt) => {
    const v = vt.camera.position.clone().set(500, vt.village.terrainHeightAt(500, -20) + 7, -20).project(vt.camera);
    const box = vt.renderer.domElement.getBoundingClientRect();
    return { x: box.x + ((v.x + 1) / 2) * box.width, y: box.y + ((1 - v.y) / 2) * box.height };
  });
  await game.page.mouse.click(top.x, top.y);
  await game.note(text('races.sel.checkpoint', { n: 1 }));
  expect(await game.vt((vt) => vt.races.editor.selection)).toEqual({ kind: 'checkpoint', index: 0 });
  await game.page.mouse.click(640, 30);
  await game.note(text('races.design.nothingThere'));
});

test('3D editor: a tree removed everywhere is gone on walks too, and the "Removed objects" page brings it back', async ({ game }) => {
  await edit3d(game);
  const trunks = await atTree(game);
  await game.press('Delete');
  await game.page.getByRole('button', { name: text('edit.removal.everywhere'), exact: true }).click();
  await expect.poll(trunks).toBe(0);
  await game.press('F2');
  await game.vt((vt) => vt.races.closeEditor());
  await expect.poll(trunks, { message: 'gone on walks too' }).toBe(0);
  const page = await game.settings(text('settings.tab.removed'));
  const items = page.locator('.removal-list li');
  await expect(items).toHaveCount(1);
  await page.getByRole('combobox', { name: text('edit.removal.filter.allKinds') }).selectOption('building');
  await expect(items, 'no building was removed').toHaveCount(0);
  await page.getByRole('combobox', { name: text('edit.removal.filter.allKinds') }).selectOption('tree');
  await items.getByRole('button', { name: text('edit.removal.restore') }).click();
  await expect.poll(trunks, { message: 'Restore' }).toBe(1);
  await items.getByRole('button', { name: text('edit.removal.removeAgain') }).click();
  await expect.poll(trunks, { message: 'Remove again' }).toBe(0);
});

test('3D editor: "Undo removal" goes away after a minute', async ({ game }) => {
  await game.page.clock.install();
  await edit3d(game);
  const trunks = await atTree(game);
  await game.press('Delete', 'Delete');
  await expect.poll(trunks).toBe(0);
  const undo = game.page.getByRole('button', { name: text('edit.removal.undo') });
  await expect(undo).toBeVisible();
  await game.page.clock.fastForward('01:01');
  await expect(undo).toBeHidden();
  expect(await trunks(), 'the tree stays removed').toBe(0);
});
