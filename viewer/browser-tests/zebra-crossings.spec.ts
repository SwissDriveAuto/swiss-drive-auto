import { expect, test, text, type Game } from './game.ts';

const panel = (game: Game) => game.page.locator('.road-editor');
const act = (game: Game, name: 'crossing.add' | 'crossing.remove' | 'crossing.hide' | 'crossing.show' | 'road.undo' | 'road.redo') => panel(game).getByRole('button', { name: text(`edit.${name}`), exact: true });
type Saved = { kind: string; at: { line: [number, number, number][] } };
/** The kinds of the changes in the user folder, and how far east of the map's centre each crossing is, m. */
const saved = (game: Game) => (game.saved<{ changes: Saved[] }>('roads')[0]?.changes ?? []).map(({ kind, at }) => [kind, Math.round((at.line[0]![0] + at.line.at(-1)![0]) / 2 - 2601000)]);

async function openTool(game: Game, x: number, y: number): Promise<void> {
  await game.openMap(x, y, 0.4);
  await game.page.getByRole('button', { name: text('map.button.edit') }).click();
  await game.page.getByRole('menuitem', { name: text('edit.road.open') }).click();
  await expect(panel(game)).toContainText(text('edit.crossing.hint'));
}

test('zebra crossings: add one from the box of a road, drag it, undo, redo; it is there after loading again; remove it', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await openTool(game, 460, 20);
  await game.clickMap(460, 20);
  await act(game, 'crossing.add').click();
  await expect(panel(game)).toContainText(text('edit.crossing.player'));
  await expect.poll(() => saved(game)).toEqual([['crossing', 460]]);
  const [from, to] = [await game.mapPoint(460, 20), await game.mapPoint(500, 24)];
  await game.page.mouse.move(from.x, from.y);
  await game.page.mouse.down();
  await game.page.mouse.move(to.x, to.y, { steps: 5 });
  await game.page.mouse.up();
  await expect.poll(() => saved(game), { message: 'the crossing moved along the road' }).toEqual([['crossing', 500]]);
  await act(game, 'road.undo').click();
  await expect.poll(() => saved(game)).toEqual([['crossing', 460]]);
  await act(game, 'road.redo').click();
  await expect.poll(() => saved(game)).toEqual([['crossing', 500]]);
  await game.reload();
  await openTool(game, 460, 20);
  await game.clickMap(500, 20);
  await expect(panel(game)).toContainText(text('edit.crossing.player'));
  await act(game, 'crossing.remove').click();
  await expect.poll(() => saved(game)).toEqual([]);
});

test('zebra crossings: hide one that the game guessed; it stays hidden after loading again; show it', async ({ game }) => {
  /** Where the game paints crossings near (-593, -5), m east of the centre. */
  const painted = () => game.vt<number[]>((vt) => {
    const world = vt.worldStreamer;
    // the street of the test map has no pavements, and without them no crossing is guessed: give it some
    world.streetGround = () => ({ paved: 1, clear: 5 });
    return world.crossingsAt(-593, 5, 20).map((c: { x: number }) => Math.round(c.x));
  });
  await game.open({ x: -560, y: -5 });
  await expect.poll(painted).toEqual([-593]);
  await openTool(game, -540, -5);
  await game.clickMap(-593, -5);
  await expect(panel(game)).toContainText(text('edit.crossing.guessed'));
  await act(game, 'crossing.hide').click();
  await expect.poll(painted).toEqual([]);
  await game.reload();
  // (the reload gives the street its land cover back, without pavements)
  await expect.poll(() => saved(game)).toEqual([['no-crossing', -593]]);
  await openTool(game, -540, -5);
  await expect.poll(painted).toEqual([]);
  await game.clickMap(-593, -5);
  await expect(panel(game)).toContainText(text('edit.crossing.hidden'));
  await act(game, 'crossing.show').click();
  await expect.poll(painted).toEqual([-593]);
});
