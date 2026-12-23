import { expect, test, text, type Game } from './game.ts';

const panel = (game: Game) => game.page.locator('.road-editor');
const act = (game: Game, name: 'apply' | 'undo' | 'redo' | 'edit' | 'reset' | 'resetChange' | 'via') => panel(game).getByRole('button', { name: text(`edit.road.${name}`), exact: true });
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

const hint = (game: Game) => panel(game).locator('small').first();
const notes = (game: Game) => panel(game).locator('small').last();
/** The length of the previewed stretch, m, once the hint shows one. */
async function length(game: Game): Promise<number> {
  await expect(hint(game)).toContainText(text('edit.road.hint.preview', { length: 0 }).split('0')[0]!);
  return Number(/(\d+) m/.exec((await hint(game).textContent())!)![1]);
}

test('road styles: a via point takes the other way, × discards, an unreachable end and a narrow road say so', async ({ game }) => {
  await game.open({ x: 0, y: -600 });
  await openStyles(game);
  await game.openMap(50, 0, 2);
  // from the East Road to the West Road: by the bridge in the south, or by the tunnel in the north
  await game.clickMap(700, -300);
  await game.clickMap(-600, -300);
  const south = await length(game);
  await act(game, 'via').click();
  await expect(hint(game)).toHaveText(text('edit.road.hint.via'));
  await game.clickMap(450, 600);
  await expect.poll(() => length(game), { message: 'the way through the via point is longer' }).toBeGreaterThan(south + 500);
  await panel(game).getByRole('button', { name: text('edit.road.discard') }).click();
  await expect(hint(game)).toHaveText(text('edit.road.hint.start'));
  await expect(act(game, 'apply'), 'nothing to apply').toBeHidden();
  // the road below the bridge is linked to no other: it becomes the new start
  await game.clickMap(700, -300);
  await game.clickMap(50, -450);
  await expect(panel(game)).toContainText(text('edit.road.newStart'));
  await expect(hint(game)).toHaveText(text('edit.road.hint.end'));
  await game.clickMap(50, -350);
  await panel(game).getByLabel(text('edit.road.field.layout')).selectOption({ label: text('edit.road.layout.motorway2') });
  await expect(notes(game)).toContainText(text('edit.road.narrow'));
  expect(changes(game), 'nothing was saved').toBe(0);
});

test('road styles: a style whose road is gone is counted, and can be removed', async ({ game }) => {
  // a stretch in the meadow, where no road is
  const line = [[2601200, 1201200, 500], [2601260, 1201200, 500]];
  game.put('roads', { format: 'yourmap-roads', version: 2, id: 'lv95', revision: 'r-old', copied: [], changes: [{ id: 'c-old', kind: 'style', layout: 1, surface: 4, paint: 0, parts: [{ line, cls: 'road6', flags: 0, phase: 0 }] }] } as never);
  await game.open({ x: 200, y: 180 });
  await game.openMap(200, 180, 1);
  await game.page.getByRole('button', { name: text('map.button.edit') }).click();
  await game.page.getByRole('menuitem', { name: text('edit.road.openStale', { count: 1 }) }).click();
  await expect(notes(game)).toContainText(text('edit.road.stale', { count: 1 }));
  await panel(game).getByRole('button', { name: text('edit.road.removeStale') }).click();
  await expect.poll(() => changes(game)).toBe(0);
  await expect(panel(game).getByRole('button', { name: text('edit.road.removeStale') })).toBeHidden();
});
