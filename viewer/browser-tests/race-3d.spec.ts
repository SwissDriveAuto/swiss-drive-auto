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
});

test('3D editor: a tree removed in the races is gone in races only, and undo brings it back', async ({ game }) => {
  await edit3d(game);
  // the single tree at (30, -40)
  const trunks = () => game.vt((vt) => vt.trunksNear(30, 40, 3).length);
  await game.vt((vt) => vt.teleport(22, vt.village.terrainHeightAt(22, 40), 40));
  await expect.poll(trunks).toBe(1);
  await game.vt((vt) => vt.setView(-Math.PI / 2));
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
