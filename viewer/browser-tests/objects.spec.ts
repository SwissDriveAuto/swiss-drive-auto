import { MAP_TILE_FORMAT, type MapTileFile } from '../../tools/map/world/nav-format.ts';
import type { ObjectsDoc, PlacedArea, PlacedLine, PlacedObject } from '../src/object-doc.ts';
import { expect, test, text, type Game } from './game.ts';

const panel = (game: Game) => game.page.locator('.object-editor');
/** What is not saved is said here, over the game and the map. */
const problem = (game: Game) => game.page.locator('.save-problem');
const objects = (game: Game) => (game.saved<ObjectsDoc>('objects')[0]?.items ?? []) as PlacedObject[];
const lines = (game: Game) => objects(game).filter((o) => (o.kind as string) === 'line') as unknown as PlacedLine[];
const field = (game: Game, name: 'name' | 'width' | 'length' | 'heading' | 'size' | 'option.goals' | 'placement' | 'height' | 'every' | 'scatter' | 'seed' | 'visible') => panel(game).getByLabel(text(`edit.object.${name}`));
const act = (game: Game, name: 'undo' | 'redo' | 'delete' | 'deletePoint' | 'duplicate' | 'colour.white' | 'makeGroup' | 'saveGroup' | 'turnLeft' | 'turnRight' | 'turnAround') => panel(game).getByRole('button', { name: text(`edit.object.${name}`), exact: true });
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
  await panel(game).getByRole('button', { name: text('edit.object.type.footballPitch'), exact: true }).click();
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
  // 54 m are 7 pixels: no corners to pull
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
  answer();
  await expect.poll(() => objects(game)[0]?.name).toBe('Invented park');
  // the page reads the answer and draws the panel again
  await game.page.waitForTimeout(500);
  await expect(field(game, 'length')).toHaveValue('70');
  await game.press('Tab');
  await expect.poll(() => objects(game)[0]?.size[1]).toBe(70);
});

test('objects: a click picks what lies on the picked object, and the next click what is under it', async ({ game }) => {
  await game.open(HERE);
  await openTool(game);
  await place(game);
  await game.press('Escape');
  await panel(game).getByRole('button', { name: text('edit.object.type.footballPitch'), exact: true }).click();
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

test('objects: draw a fence and a row of benches, load again, and change them', async ({ game }) => {
  await game.open(HERE);
  await openTool(game, 0.1);
  const { x, y } = HERE;
  /** East and north of the middle, m. */
  const shape = (l: PlacedLine | undefined) => l?.points.map(([e, n]) => [Math.round(e - 2601000 - x), Math.round(n - 1201000 - y)]);
  await panel(game).getByRole('button', { name: text('edit.object.type.woodenFence'), exact: true }).click();
  await expect(panel(game)).toContainText(text('edit.object.hint.lineStart'));
  for (const [dx, dy] of [[0, 0], [20, 0], [25, 5]] as const) await game.clickMap(x + dx, y + dy);
  // the last point is taken back, and drawn at another place
  await game.press('Control+KeyZ');
  await game.clickMap(x + 20, y + 15);
  expect(objects(game)).toEqual([]);
  await game.clickMap(x + 20, y + 15);
  await expect.poll(() => lines(game).map(shape)).toEqual([[[0, 0], [20, 0], [20, 15]]]);
  await act(game, 'colour.white').click();
  await game.press('Escape');
  await panel(game).getByRole('button', { name: text('edit.object.type.bench'), exact: true }).click();
  await field(game, 'placement').selectOption({ label: text('edit.object.placement.row') });
  await game.clickMap(x, y - 10);
  await game.clickMap(x + 20, y - 10);
  await game.press('Enter');
  await expect.poll(() => lines(game).length).toBe(2);
  await field(game, 'every').fill('5');
  await game.press('Tab');
  await expect.poll(() => lines(game)[1]).toMatchObject({ type: 'bench', every: 5, along: true });

  await game.reload();
  await game.until('the fence and five benches are drawn', '(vt) => vt.objects.count.objects === 2 && vt.objects.count.strips === 1 && vt.objects.count.standing === 5 && vt.objects.count.waiting === 0');
  await openTool(game, 0.1);
  await game.clickMap(x + 5, y);
  await expect(act(game, 'colour.white')).toHaveAttribute('aria-pressed', 'true');
  await field(game, 'height').fill('1,5');
  // the whole, then a new point from the handle between the first two, then the last one goes
  await drag(game, [x + 5, y], [x + 5, y + 3]);
  await expect.poll(() => shape(lines(game)[0])).toEqual([[0, 3], [20, 3], [20, 18]]);
  await drag(game, [x + 10, y + 3], [x + 10, y + 8]);
  await expect.poll(() => shape(lines(game)[0])).toEqual([[0, 3], [10, 8], [20, 3], [20, 18]]);
  await game.clickMap(x + 20, y + 18);
  await act(game, 'deletePoint').click();
  await expect.poll(() => shape(lines(game)[0])).toEqual([[0, 3], [10, 8], [20, 3]]);
  expect(lines(game)[0]).toMatchObject({ height: 1.5, options: { colour: 'white' } });
  await act(game, 'duplicate').click();
  await expect.poll(() => lines(game).length).toBe(3);
  await game.press('Delete', 'Enter');
  await expect.poll(() => lines(game).length).toBe(2);
  await game.until('the changed fence is drawn', '(vt) => vt.objects.count.objects === 2 && vt.objects.count.waiting === 0');
  await game.press('Escape', 'Escape', 'Escape');
  await expect(game.page.locator('#map-screen')).toBeHidden();
  // nothing of it is an obstacle: a walk through the fence and over a bench
  const through = await game.vt(async (vt, v) => {
    vt.teleportTo(v.x + 5, -(v.y + 12), 'test');
    return vt.walk([[v.x + 5, -(v.y + 12)], [v.x + 5, -(v.y - 14)]], 4, 20);
  }, { x, y });
  expect(through, 'the way is free').toBe(true);
});

test('objects: fill an area with benches, load again, and find the same disorder', async ({ game }) => {
  await game.open(HERE);
  await openTool(game, 0.1);
  const { x, y } = HERE;
  const area = () => objects(game)[0] as unknown as PlacedArea | undefined;
  await panel(game).getByRole('button', { name: text('edit.object.type.bench'), exact: true }).click();
  await field(game, 'placement').selectOption({ label: text('edit.object.placement.area') });
  await expect(panel(game)).toContainText(text('edit.object.hint.areaStart'));
  for (const [dx, dy] of [[0, 10], [30, 10], [30, -10], [0, -10], [0, 10]] as const) await game.clickMap(x + dx, y + dy);
  await expect.poll(() => area()).toMatchObject({ kind: 'area', type: 'bench', every: 10 });
  await field(game, 'every').fill('5');
  await game.press('Tab');
  await field(game, 'scatter').fill('60');
  await game.press('Tab');
  await field(game, 'seed').fill('12');
  await game.press('Tab');
  await expect.poll(() => area()).toMatchObject({ every: 5, scatter: 0.6, seed: 12 });
  const drawn24 = '(vt) => vt.objects.count.standing === 24 && vt.objects.count.waiting === 0';
  await game.until('24 benches are drawn', drawn24);
  const places = () => game.vt((vt) => vt.objects.root.children.filter((c: { name: string }) => c.name === 'placed-parts').map((c: { count: number; instanceMatrix: { array: Float32Array } }) => [...c.instanceMatrix.array.slice(0, c.count * 16)].map((v) => Math.round(v * 100))));
  const before = await places();
  await game.reload();
  await game.until('24 benches are drawn again', drawn24);
  expect(await places()).toEqual(before);
});

test('objects: make a group, keep it, place it again after a reload, and hide one', async ({ game }) => {
  await game.open(HERE);
  await openTool(game, 0.1);
  const { x, y } = HERE;
  for (const dx of [0, 6]) {
    await panel(game).getByRole('button', { name: text('edit.object.type.bench'), exact: true }).click();
    await game.clickMap(x + dx, y);
    await game.press('Escape');
  }
  await game.clickMap(x, y);
  await panel(game).getByLabel(text('edit.object.several')).check();
  await game.clickMap(x + 6, y);
  await act(game, 'makeGroup').click();
  await panel(game).getByLabel(text('edit.object.several')).uncheck();
  await field(game, 'name').fill('Invented corner');
  await game.press('Tab');
  await drag(game, [x + 6, y], [x + 6, y + 4]);
  const places = () => objects(game).filter((o) => o.kind === 'object').map((o) => [Math.round(o.at[0] - 2601000 - x), Math.round(o.at[1] - 1201000 - y)]);
  await expect.poll(places).toEqual([[0, 4], [6, 4]]);
  await act(game, 'saveGroup').click();
  await expect.poll(() => objects(game).map((o) => o.kind as string)).toEqual(['object', 'object', 'group', 'saved-group']);

  await game.reload();
  await game.until('two benches are drawn', '(vt) => vt.objects.count.standing === 2 && vt.objects.count.waiting === 0');
  await openTool(game, 0.1);
  await panel(game).getByRole('button', { name: 'Invented corner', exact: true }).click();
  await game.clickMap(x + 3, y - 10);
  await expect.poll(places).toEqual([[0, 4], [6, 4], [0, -10], [6, -10]]);
  await game.until('four benches are drawn', '(vt) => vt.objects.count.standing === 4 && vt.objects.count.waiting === 0');
  await field(game, 'visible').uncheck();
  await game.until('the second group is gone', '(vt) => vt.objects.count.standing === 2 && vt.objects.count.waiting === 0');
});

test('objects: a ready group of the catalogue is placed twice, each time as a group with things of its own', async ({ game }) => {
  await game.open(HERE);
  await openTool(game, 0.05);
  const { x, y } = HERE;
  const choose = () => panel(game).getByRole('button', { name: text('edit.object.ready.patio'), exact: true }).click();
  await choose();
  await game.clickMap(x, y);
  const count = (kind: string) => objects(game).filter((o) => (o.kind as string) === kind).length;
  await expect.poll(() => count('group')).toBe(1);
  const one = count('object');
  expect(one).toBeGreaterThan(10);
  // the first one is selected now; a click beside it shows the catalogue again
  await game.clickMap(x + 14, y);
  await choose();
  await game.clickMap(x + 14, y);
  await expect.poll(() => [count('group'), count('object')]).toEqual([2, 2 * one]);
  expect(new Set(objects(game).map((o) => o.id)).size).toBe(2 * one + 2);
  expect(objects(game).some((o) => (o as { name?: string }).name === text('edit.object.ready.patio'))).toBe(true);
  // (the terrace lies on the ground, all else stands)
  await game.until('both are drawn', `(vt) => vt.objects.count.waiting === 0 && vt.objects.count.standing >= ${2 * (one - 1)}`);
  await game.reload();
  await game.until('both are drawn again', `(vt) => vt.objects.count.waiting === 0 && vt.objects.count.standing >= ${2 * (one - 1)}`);
});

test('objects: a street lamp that is placed shines at night where it stands', async ({ game }) => {
  await game.open(HERE);
  const { x, y } = HERE;
  const settings = await game.settings('World');
  await settings.locator('#opt-night').check();
  await game.press('Escape');
  /** Whether a glow is over the head of the lamp, m east and north of its post. */
  const glow = (dx: number, dy: number) => `(vt) => {
    const { mesh } = vt.worldStreamer.lights[0];
    const at = mesh.geometry.getAttribute('at');
    return mesh.visible && Array.from({ length: mesh.geometry.instanceCount }, (_, i) => Math.hypot(at.getX(i) + mesh.position.x - ${x + dx}, at.getZ(i) + mesh.position.z + ${y + dy})).some((d) => d < 0.5);
  }`;
  await openTool(game, 0.1);
  await panel(game).getByRole('button', { name: text('edit.object.type.streetLamp'), exact: true }).click();
  await game.clickMap(x, y);
  await expect.poll(() => objects(game)[0]?.type).toBe('street-lamp');
  await game.until('its light is to the east of its post', glow(2.15, 0));
  await field(game, 'heading').fill('90');
  await game.press('Tab');
  await game.until('the light turns with it', glow(0, -2.15));
  await act(game, 'undo').click();
  await game.until('and back', glow(2.15, 0));
  await act(game, 'undo').click();
  await game.until('no light is left there', `(vt) => !(${glow(2.15, 0)})(vt)`);
});

test('objects: a planted tree grows without a trunk to drive into, and a shrub is not placed on a road', async ({ game }) => {
  await game.open(HERE);
  const { x, y } = HERE;
  /** Whether a planted tree of the forest is drawn there. */
  const tree = `(vt) => [...vt.worldStreamer.trees.cells.cells.values()].some(({ planted: { broadleaf: t } }) => { for (let i = 0; i < t.length; i += 7) if (Math.hypot(t[i] - ${x}, t[i + 2] + ${y}) < 0.1) return true; return false; })`;
  const trunks = `(vt) => vt.worldStreamer.trunksNear(${x}, ${-y}, 0.5).length === 0`;
  await openTool(game, 0.1);
  await panel(game).getByRole('button', { name: text('edit.object.type.tree'), exact: true }).click();
  await game.clickMap(x, y);
  await expect.poll(() => objects(game)[0]?.type).toBe('tree');
  await game.until('the tree is there', tree);
  await game.until('without a trunk', trunks);
  await act(game, 'undo').click();
  await game.until('the tree is gone', `(vt) => !(${tree})(vt)`);
  // the street
  await game.openMap(500, 20, 0.1);
  await panel(game).getByRole('button', { name: text('edit.object.type.shrub'), exact: true }).click();
  await game.clickMap(500, 20);
  await expect(panel(game).getByRole('alert')).toHaveText(text('edit.object.limit.road'));
  expect(objects(game)).toHaveLength(0);
  await game.clickMap(500, 40);
  await expect.poll(() => objects(game).map((o) => o.type)).toEqual(['shrub']);
});

test('objects: while a row of trees waits for the roads its fields are off and keep the focus, and then each arrow key counts', async ({ game }) => {
  await game.open(HERE);
  await openTool(game, 0.1);
  const { x, y } = HERE;
  await panel(game).getByRole('button', { name: text('edit.object.type.tree'), exact: true }).click();
  await field(game, 'placement').selectOption({ label: text('edit.object.placement.row') });
  await game.clickMap(x, y);
  await game.clickMap(x + 30, y);
  await game.press('Enter');
  await expect.poll(() => lines(game)[0]?.every).toBe(10);
  await game.reload();
  await game.until('the row is drawn', '(vt) => vt.objects.count.objects === 1 && vt.objects.count.waiting === 0');
  let release = (): void => {};
  const held = new Promise<void>((done) => (release = done));
  await game.page.route(/\/roads\/lines\//, async (route) => {
    await held;
    await route.continue();
  });
  await openTool(game, 0.1);
  await game.clickMap(x + 5, y);
  const every = field(game, 'every');
  await every.focus();
  await field(game, 'name').fill('Invented row');
  await every.focus();
  // Ctrl+Z in the field that is off takes back what waits, and no text
  await game.press('ArrowUp');
  await expect(every).toHaveAttribute('readonly', '');
  await game.press('Control+KeyZ');
  await expect(every).not.toHaveAttribute('readonly', '');
  await expect(field(game, 'name')).toHaveValue('Invented row');
  await game.press('ArrowUp', 'ArrowUp');
  await expect(panel(game).getByRole('alert')).toHaveText(text('races.together.loading'));
  await expect(every).toBeFocused();
  await expect(every).toHaveAttribute('readonly', '');
  await expect(every).toHaveValue('10');
  await expect(act(game, 'delete')).toHaveAttribute('aria-disabled', 'true');
  release();
  await expect(every).toHaveValue('10.1');
  await expect(every).toBeFocused();
  await expect(panel(game).getByRole('alert')).toBeHidden();
  await game.press('ArrowUp');
  await expect.poll(() => lines(game)[0]?.every).toBe(10.2);
});

/** The place `far` m from (x, y) in a direction, degrees from north. */
const away = (x: number, y: number, deg: number, far: number): [number, number] => [x + far * Math.sin((deg * Math.PI) / 180), y + far * Math.cos((deg * Math.PI) / 180)];

/** Draws a house on the map, 24 × 12 m with its long walls 35° from north: the houses of the test map are not in its map tiles. */
async function slantedHouse(game: Game, x: number, y: number): Promise<void> {
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([u, v]) => away(...away(x, y, 35, u! * 12), 125, v! * 6));
  await game.page.route(/\/map\/\d+\/-?\d+_-?\d+\.json/, async (route) => {
    const response = await route.fetch();
    const tile = (await response.json()) as MapTileFile;
    const inside = x > tile.x0 && x < tile.x0 + 1000 && -y > tile.z0 && -y < tile.z0 + 1000;
    // (only the finest tiles have buildings)
    if (tile.format !== MAP_TILE_FORMAT || tile.q > 0.1 || !inside) return route.fulfill({ response });
    const at = corners.map(([cx, cy]) => [Math.round((cx - tile.x0) / tile.q), Math.round((-cy - tile.z0) / tile.q)] as const);
    const ring = at.flatMap(([px, pz], i) => [px - (at[i - 1]?.[0] ?? 0), pz - (at[i - 1]?.[1] ?? 0)]);
    return route.fulfill({ response, json: { ...tile, areas: { ...tile.areas, building: [...(tile.areas.building ?? []), [ring]] } } });
  });
}

test('objects: a bench stands parallel to a slanted street, turns by 45° and back, and keeps its direction when it is moved', async ({ game }) => {
  await game.open(HERE);
  // the street from (-100, -5) to (100, 20) is 4 m wide and runs 82.9° from north
  const [x, y] = away(40, 12.5, 172.9, 3.2);
  await openTool(game, 0.15);
  await game.openMap(x, y, 0.15);
  await panel(game).getByRole('button', { name: text('edit.object.type.bench'), exact: true }).click();
  await game.clickMap(x, y);
  // it looks at the street
  await expect.poll(() => objects(game).map((o) => o.heading)).toEqual([352.9]);
  await expect(panel(game).getByLabel(text('edit.object.align.street'))).toBeChecked();
  await act(game, 'turnRight').click();
  await expect.poll(() => objects(game)[0]?.heading).toBe(37.9);
  await act(game, 'turnAround').click();
  await expect.poll(() => objects(game)[0]?.heading).toBe(217.9);
  for (let i = 0; i < 8; i++) await act(game, 'turnLeft').click();
  await expect(field(game, 'heading')).toHaveValue('217.9');
  // the handle stands beside it, although it is small on the screen
  await drag(game, away(x, y, 217.9, 0.3 + 26 * 0.15), away(x, y, 275, 6));
  await expect.poll(() => objects(game)[0]?.heading).toBe(262.9);
  await field(game, 'heading').fill('20');
  await drag(game, [x, y], [x + 6, y - 20]);
  await expect.poll(() => placeOf(objects(game)[0]!)).toEqual([Math.round(x + 6), Math.round(y - 20)]);
  expect(objects(game)[0]!.heading).toBe(20);
  await expect(panel(game)).toContainText(text('edit.object.align.north'));
});

test('objects: beside a slanted wall a bench stands parallel, the handle stops at 45° from the wall, and Shift turns freely', async ({ game }) => {
  const house = { x: 460, y: -200 };
  await slantedHouse(game, house.x, house.y);
  await game.open(HERE);
  await openTool(game, 0.15);
  await game.openMap(house.x, house.y, 0.15);
  await panel(game).getByRole('button', { name: text('edit.object.type.bench'), exact: true }).click();
  await game.clickMap(...away(house.x, house.y, 125, 7));
  await expect.poll(() => objects(game).length).toBe(1);
  // the walls of the map are drawn to 0.1 m
  const wall = objects(game)[0]!.heading;
  expect(Math.abs(wall - 125), 'it looks away from the wall').toBeLessThan(0.6);
  await expect(panel(game).getByLabel(text('edit.object.align.building'))).toBeChecked();
  await game.press('Delete', 'Enter');
  await expect.poll(() => objects(game)).toEqual([]);

  // something longer than wide stands along the wall
  const [x, y] = away(house.x, house.y, 125, 13);
  await panel(game).getByRole('button', { name: text('edit.object.type.publicPool'), exact: true }).click();
  await field(game, 'size').selectOption({ index: 2 });
  await game.clickMap(x, y);
  await expect.poll(() => objects(game)[0]?.heading).toBe(Math.round((wall - 90) * 10) / 10);
  /** Drags the handle to a direction, and says where it stops. */
  const turn = async (to: number): Promise<number> => {
    const { heading } = objects(game)[0]!;
    await drag(game, away(x, y, heading, 8 + 26 * 0.15), away(x, y, to, 14));
    await expect.poll(() => objects(game)[0]!.heading).not.toBe(heading);
    return objects(game)[0]!.heading;
  };
  const from = (deg: number) => Math.round((wall - 90 + deg) * 10) / 10;
  expect(await turn(70)).toBe(from(45));
  expect(await turn(140)).toBe(from(90));
  expect(await turn(40)).toBe(from(0));
  await game.page.keyboard.down('Shift');
  const free = await turn(58);
  await game.page.keyboard.up('Shift');
  expect(Math.abs(free - 58)).toBeLessThanOrEqual(1);
  await drag(game, [x, y], [x + 5, y - 3]);
  await expect.poll(() => placeOf(objects(game)[0]!)[0]).toBe(Math.round(x + 5));
  expect(objects(game)[0]!.heading).toBe(free);
});
