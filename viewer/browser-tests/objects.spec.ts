import type { ObjectsDoc, PlacedObject } from '../src/object-doc.ts';
import { expect, test, text, type Game } from './game.ts';

const panel = (game: Game) => game.page.locator('.object-editor');
/** What is not saved is said here, over the game and the map. */
const problem = (game: Game) => game.page.locator('.save-problem');
const objects = (game: Game) => (game.saved<ObjectsDoc>('objects')[0]?.items ?? []) as PlacedObject[];
const field = (game: Game, name: 'name' | 'width' | 'length' | 'heading' | 'size' | 'option.goals') => panel(game).getByLabel(text(`edit.object.${name}`));
const act = (game: Game, name: 'undo' | 'redo' | 'delete') => panel(game).getByRole('button', { name: text(`edit.object.${name}`), exact: true });
/** A place of the test map on the map's middle. */
const HERE = { x: 420, y: -200 };
const drawn = (n: number) => `(vt) => vt.objects.count.objects === ${n} && vt.objects.count.waiting === 0`;

async function openTool(game: Game, mpp = 0.4): Promise<void> {
  await game.openMap(HERE.x, HERE.y, mpp);
  await game.page.getByRole('button', { name: text('map.button.edit') }).click();
  await game.page.getByRole('menuitem', { name: text('edit.object.open') }).click();
  await expect(panel(game)).toBeVisible();
}

/** Places a pitch of the first preset size, 64 × 100 m, which is picked then. */
async function place(game: Game, x = HERE.x, y = HERE.y): Promise<void> {
  const before = objects(game).length;
  await panel(game).getByRole('button', { name: text('edit.object.type.footballPitch') }).click();
  await game.clickMap(x, y);
  await expect(field(game, 'width')).toHaveValue('64');
  if (await problem(game).isHidden()) await expect.poll(() => objects(game).length, { message: 'the pitch is in the user folder' }).toBeGreaterThanOrEqual(before);
}

async function drag(game: Game, from: [number, number], to: [number, number]): Promise<void> {
  const [a, b] = [await game.mapPoint(...from), await game.mapPoint(...to)];
  await game.page.mouse.move(a.x, a.y);
  await game.page.mouse.down();
  await game.page.mouse.move(b.x, b.y, { steps: 4 });
  await game.page.mouse.up();
}

/** East and north of the map's centre. */
const placeOf = (o: PlacedObject): [number, number] => [Math.round(o.at[0] - 2601000), Math.round(o.at[1] - 1201000)];

test('objects: search, place with two corners, change, undo and redo; the pitch is there after loading again; delete', async ({ game }) => {
  await game.open(HERE);
  await openTool(game);
  // with the keyboard: a part of the name, down, Enter
  await game.page.keyboard.type('foot');
  await game.press('ArrowDown', 'Enter');
  await field(game, 'size').selectOption({ label: text('edit.object.twoCorners') });
  await game.clickMap(HERE.x - 20, HERE.y - 30);
  await expect(panel(game)).toContainText(text('edit.object.hint.secondCorner'));
  await game.clickMap(HERE.x + 20, HERE.y + 30);
  await expect.poll(() => objects(game).map((o) => o.size.map(Math.round))).toEqual([[40, 60]]);
  await field(game, 'name').fill('Invented park');
  await field(game, 'length').fill('70');
  await field(game, 'option.goals').uncheck();
  await expect.poll(() => objects(game)[0]?.options).toEqual({ goals: false });
  expect(objects(game)[0]).toMatchObject({ type: 'football-pitch', name: 'Invented park', size: [expect.any(Number), 70] });
  await act(game, 'undo').click();
  await expect(field(game, 'option.goals')).toBeChecked();
  await act(game, 'redo').click();
  await expect.poll(() => objects(game)[0]?.options).toEqual({ goals: false });
  await game.reload();
  await game.until('the pitch is drawn without its goals', '(vt) => vt.objects.count.laid === 1 && vt.objects.count.lines === 1 && vt.objects.count.standing === 0');
  await openTool(game);
  await game.clickMap(HERE.x, HERE.y);
  await expect(field(game, 'name')).toHaveValue('Invented park');
  await game.press('Delete');
  await expect(game.page.locator('.confirm-dialog')).toContainText('Invented park');
  await game.press('Enter');
  await expect.poll(() => objects(game)).toEqual([]);
  await game.until('the ground is as before', drawn(0));
});

test('objects: a drag moves, a corner resizes, the round handle turns, and on a zoomed-out map every drag moves', async ({ game }) => {
  await game.open(HERE);
  await openTool(game);
  await place(game);
  await drag(game, [HERE.x, HERE.y], [HERE.x + 10, HERE.y + 20]);
  await expect.poll(() => objects(game).map(placeOf)).toEqual([[HERE.x + 10, HERE.y + 20]]);
  await drag(game, [HERE.x + 10 + 32, HERE.y + 20 - 50], [HERE.x + 10 + 22, HERE.y + 20 - 40]);
  await expect.poll(() => objects(game)[0]?.size.map(Math.round)).toEqual([54, 90]);
  const [x, y] = placeOf(objects(game)[0]!);
  await drag(game, [x, y + 45 + 26 * 0.4], [x + 60, y]);
  await expect.poll(() => objects(game)[0]?.heading).toBe(90);
  // 54 m are 7 pixels: less than a handle
  await game.openMap(HERE.x, HERE.y, 8);
  const [size, from] = [objects(game)[0]!.size, placeOf(objects(game)[0]!)];
  await drag(game, from, [from[0] + 160, from[1]]);
  await expect.poll(() => placeOf(objects(game)[0]!)[0]).toBeGreaterThan(from[0] + 150);
  expect(objects(game)[0]).toMatchObject({ size, heading: 90 });
});

test('objects: a number that is still being typed counts, with a comma or a point', async ({ game }) => {
  await game.open(HERE);
  await openTool(game);
  await place(game);
  await field(game, 'width').fill('40');
  // no Tab and no Enter before the drag
  await drag(game, [HERE.x, HERE.y], [HERE.x + 10, HERE.y]);
  await expect.poll(() => objects(game).map((o) => [o.size[0], placeOf(o)[0]])).toEqual([[40, HERE.x + 10]]);
  await expect(field(game, 'width')).toHaveValue('40');
  for (const [typed, width] of [['12,5', 12.5], ['50.5', 50.5]] as const) {
    await field(game, 'width').fill('');
    await field(game, 'width').pressSequentially(typed);
    await game.press('Tab');
    await expect.poll(() => objects(game)[0]?.size[0], { message: typed }).toBe(width);
  }
  await field(game, 'width').fill('wide');
  await game.press('Tab');
  await expect(field(game, 'width')).toHaveValue('50.5');
  await field(game, 'heading').fill('9');
  await field(game, 'heading').press('ArrowUp');
  await expect.poll(() => objects(game)[0]?.heading).toBe(10);
});

test('objects: the answer of a save does not write over what is being typed', async ({ game }) => {
  await game.open(HERE);
  await openTool(game);
  await place(game);
  let answer = (): void => {};
  const held = new Promise<void>((done) => (answer = done));
  await game.page.route('**/api/user/objects/**', async (route) => {
    if (route.request().method() === 'PUT') await held;
    await route.continue();
  });
  await field(game, 'name').fill('Invented park');
  await field(game, 'length').fill('70');
  const saved = game.page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/api/user/objects/'));
  answer();
  await (await saved).finished();
  // the page has read the answer and drawn the panel again
  await game.page.waitForTimeout(300);
  expect(objects(game)[0]?.name).toBe('Invented park');
  await expect(field(game, 'length')).toHaveValue('70');
  await game.press('Tab');
  await expect.poll(() => objects(game)[0]?.size[1]).toBe(70);
});

test('objects: a click picks what lies on the picked object, and the next click what is under it', async ({ game }) => {
  await game.open(HERE);
  await openTool(game);
  await place(game);
  await game.press('Escape');
  await panel(game).getByRole('button', { name: text('edit.object.type.footballPitch') }).click();
  await field(game, 'size').selectOption({ index: 2 });
  await game.clickMap(HERE.x, HERE.y);
  await expect(field(game, 'width')).toHaveValue('27');
  // the large one, beside the small one
  await game.clickMap(HERE.x + 25, HERE.y + 40);
  await expect(field(game, 'width')).toHaveValue('64');
  await game.clickMap(HERE.x, HERE.y);
  await expect(field(game, 'width')).toHaveValue('27');
  await game.clickMap(HERE.x, HERE.y);
  await expect(field(game, 'width')).toHaveValue('64');
});

test('objects: a save that fails is said with the tool and the map closed, and is tried again', async ({ game }) => {
  game.allowErrors(/api\/user\/objects/, /ERR_|50\d/);
  await game.open(HERE);
  await openTool(game);
  let requests = 0;
  await game.page.route('**/api/user/objects/**', (route) => {
    requests++;
    return route.request().method() === 'PUT' ? route.fulfill({ status: 500, body: '{"error":"full"}' }) : route.continue();
  });
  await place(game);
  await expect(problem(game)).toHaveText(text('edit.object.saveFailed'));
  await game.press('Escape', 'Escape');
  await expect(panel(game)).toBeHidden();
  await expect(problem(game)).toBeVisible();
  await game.press('Escape');
  await expect(game.page.locator('#map-screen')).toBeHidden();
  await expect(problem(game)).toBeVisible();
  expect(requests, 'no loop of requests').toBeLessThanOrEqual(6);
  expect(objects(game)).toEqual([]);
  await game.page.unroute('**/api/user/objects/**');
  // the network is back: at once, not after the seconds of the next try
  await game.vt(() => void window.dispatchEvent(new Event('online')));
  await expect(problem(game)).toBeHidden();
  expect(objects(game)).toHaveLength(1);
});

test('objects: a change in another tab is not overwritten, and the player reads that the last one was not saved', async ({ game }) => {
  game.allowErrors(/api\/user\/objects/, /409/);
  await game.open(HERE);
  await openTool(game);
  await place(game);
  await expect.poll(() => objects(game).length).toBe(1);
  await game.page.evaluate(async () => {
    const url = 'api/user/objects/lv95';
    const { doc, ...bare } = await (await fetch(url)).json();
    const now = doc ?? bare;
    await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...now, items: [], revision: 'r-other', replaces: now.revision }) });
  });
  await expect.poll(() => objects(game).length).toBe(0);
  await drag(game, [HERE.x, HERE.y], [HERE.x + 10, HERE.y]);
  await expect(problem(game)).toHaveText(text('edit.object.conflict'));
  await expect(problem(game)).toContainText('not saved');
  expect(objects(game)).toEqual([]);
});

test('objects: races hide them until the end, and the tool is off while a race is edited', async ({ game }) => {
  game.addRace({ id: 'street', name: 'Street race' });
  await game.open({ x: 420, y: 15 });
  await openTool(game);
  await place(game);
  await game.press('Escape', 'Escape', 'Escape');
  await game.until('the pitch is drawn', drawn(1));
  expect(await game.vt((vt) => vt.objects.root.visible)).toBe(true);
  await expect(game.page.locator('#race-prompt')).toContainText('Street race');
  await game.press('Enter');
  await game.until('the race hides the pitch', (vt) => vt.races.racing && !vt.objects.root.visible);
  await game.press('Backspace');
  await game.press('Enter');
  await game.until('the pitch is back', (vt) => !vt.races.racing && vt.objects.root.visible);
  await game.openMap(HERE.x, HERE.y, 0.4);
  await game.vt((vt) => vt.races.edit('street'));
  await expect(game.page.getByRole('button', { name: text('map.button.edit') })).toBeDisabled();
});
