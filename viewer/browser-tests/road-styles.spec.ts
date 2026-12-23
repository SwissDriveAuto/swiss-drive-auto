import { expect, test, text, type Game } from './game.ts';

const panel = (game: Game) => game.page.locator('.road-editor');
const act = (game: Game, name: 'apply' | 'undo' | 'redo' | 'edit' | 'reset' | 'resetChange') => panel(game).getByRole('button', { name: text(`edit.road.${name}`), exact: true });
/** Road changes in the user folder. */
const changes = (game: Game) => game.saved<{ changes: { surface: number }[] }>('roads')[0]?.changes.length ?? 0;

async function openStyles(game: Game): Promise<void> {
  await game.openMap(530, 0, 0.8);
  await game.page.getByRole('button', { name: text('map.button.edit') }).click();
  await game.page.getByRole('menuitem', { name: text('edit.road.open') }).click();
  await expect(panel(game)).toContainText(text('edit.road.hint.start'));
}

test('road styles: choose a span, apply, undo, redo; the style is there after loading again; reset', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await openStyles(game);
  await game.clickMap(420, 20);
  await expect(panel(game)).toContainText(text('edit.road.hint.end'));
  await game.clickMap(620, 20);
  await panel(game).getByRole('button', { name: text('edit.road.surface.cobbles') }).click();
  await act(game, 'apply').click();
  await expect(panel(game)).toContainText(text('edit.road.saved'));
  await expect.poll(() => changes(game), { message: 'the change is in the user folder' }).toBeGreaterThan(0);
  await act(game, 'undo').click();
  await expect.poll(() => changes(game)).toBe(0);
  await act(game, 'redo').click();
  await expect.poll(() => changes(game)).toBeGreaterThan(0);
  await game.reload();
  expect(changes(game)).toBeGreaterThan(0);
  await openStyles(game);
  await game.clickMap(420, 20);
  await game.clickMap(620, 20);
  await act(game, 'reset').click();
  await expect.poll(() => changes(game), { message: 'Reset to map style' }).toBe(0);
});

test('road styles: one click shows the road, a click on a change edits it whole, also after loading again, and the list resets it', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await openStyles(game);
  await game.clickMap(420, 20);
  const box = panel(game).locator('.road-box');
  // the width is in the file of the road line
  await expect(box).toContainText(text('edit.road.fact.width'));
  await expect(box).toContainText(text('edit.road.ground.paved'));
  await game.clickMap(620, 20);
  await act(game, 'apply').click();
  await expect.poll(() => changes(game)).toBe(1);
  await game.reload();
  await openStyles(game);
  await game.clickMap(520, 20);
  await act(game, 'edit').click();
  await panel(game).getByRole('button', { name: text('edit.road.surface.slabs') }).click();
  await act(game, 'apply').click();
  await expect.poll(() => game.saved<{ changes: { surface: number }[] }>('roads')[0]?.changes.map((c) => c.surface)).toEqual([7]);
  // Escape closes the box first, then the tool
  await game.clickMap(520, 20);
  await expect(box).toBeVisible();
  await game.press('Escape');
  await expect(box).toBeHidden();
  await expect(panel(game)).toBeVisible();
  await act(game, 'resetChange').click();
  await expect.poll(() => changes(game)).toBe(0);
});

test('road styles: a click beside the roads says so, Escape closes the tool, and the menu is off while a race is edited', async ({ game }) => {
  game.addRace({ id: 'street' });
  await game.open({ x: 420, y: 20 });
  await openStyles(game);
  await game.clickMap(500, -90);
  await expect(panel(game)).toContainText(text('edit.road.tooFar'));
  await game.press('Escape');
  await expect(panel(game)).toBeHidden();
  await expect(game.page.locator('#map-screen')).toBeVisible();
  await game.vt((vt) => vt.races.edit('street'));
  await expect(game.page.getByRole('button', { name: text('map.button.edit') })).toBeDisabled();
});
