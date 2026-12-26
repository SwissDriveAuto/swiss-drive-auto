/** Placing the house by hand ("Your house" in the map's "Edit map" menu, src/house-placer.ts): the sample house on the test map. */
import type { HousePlace } from '../src/house-place.ts';
import { expect, test, text, type Game } from './game.ts';
import { housePort } from './places.ts';

/** Where the package puts the house. */
const OWN = { x: 0, y: -100 };

/** The test map with the sample house on it: this worker's server has the map only, the house comes from the other one. */
async function open(game: Game): Promise<void> {
  const from = (file: string) => `http://127.0.0.1:${housePort}/${file}`;
  await game.page.route('**/packages.json', (route) => route.fulfill({ json: { house: true, map: true, interior: false } }));
  await game.page.route('**/house/**', async (route) => {
    const response = await route.fetch({ url: from(new URL(route.request().url()).pathname.slice(1)) });
    if (!route.request().url().endsWith('/manifest.json')) return route.fulfill({ response });
    const manifest = await response.json();
    Object.assign(manifest.anchor, { lv95_e: 2601000 + OWN.x, lv95_n: 1201000 + OWN.y });
    return route.fulfill({ json: manifest });
  });
  await game.open({ ...OWN, y: OWN.y - 25, up: 8 });
}

const panel = (game: Game) => game.page.locator('#house-place');
const place = (game: Game): Promise<HousePlace> => game.vt((vt) => vt.housePlacer.place);
/** Metres east and north, degrees clockwise and metres up from the package's place. */
const offset = async (game: Game) => {
  const p = await place(game);
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return { x: round(p.anchor.lv95_e - 2601000 - OWN.x), y: round(p.anchor.lv95_n - 1201000 - OWN.y), turn: (360 - p.rotation_deg) % 360, up: p.anchor.height_offset };
};
const HOME = { x: 0, y: 0, turn: 0, up: 0 };

async function openTool(game: Game): Promise<void> {
  await game.openMap();
  await game.page.getByRole('button', { name: text('map.button.edit') }).click();
  await game.page.getByRole('menuitem', { name: text('edit.house.open') }).click();
  await expect(panel(game)).toBeVisible();
  await game.vt((vt) => vt.setView(0, -0.3));
}

/** Presses a key long enough for one step, and waits for what it does. */
async function step(game: Game, key: string, want: Partial<typeof HOME>): Promise<void> {
  const before = await offset(game);
  await game.page.keyboard.down(key);
  await expect.poll(() => offset(game), { message: `${key} moves the house`, intervals: [20] }).not.toEqual(before);
  await game.page.keyboard.up(key);
  await expect.poll(() => offset(game), { message: `${key} makes one step` }).toEqual({ ...before, ...want });
}

test('your house: the keys move, turn and raise it, also in fine steps; undo, redo, on the ground, bring it here', async ({ game }) => {
  await open(game);
  await openTool(game);
  expect(await offset(game)).toEqual(HOME);
  await step(game, 'ArrowUp', { y: 0.5 });
  await step(game, 'ArrowDown', { y: 0 });
  await step(game, 'ArrowRight', { x: 0.5 });
  await step(game, 'ArrowLeft', { x: 0 });
  await step(game, 'BracketRight', { turn: 5 });
  await step(game, 'BracketLeft', { turn: 0 });
  await step(game, 'PageUp', { up: 0.1 });
  await step(game, 'PageDown', { up: 0 });
  await game.page.keyboard.down('Shift');
  await step(game, 'PageUp', { up: 0.01 });
  await game.page.keyboard.up('Shift');
  await game.press('Home');
  await expect.poll(() => offset(game), { message: 'Home puts it on the ground' }).toEqual(HOME);
  await game.press('Control+z');
  await expect.poll(() => offset(game), { message: 'undo' }).toEqual({ ...HOME, up: 0.01 });
  await game.press('Control+y');
  await expect.poll(() => offset(game), { message: 'redo' }).toEqual(HOME);
  await game.press('Insert');
  await expect.poll(async () => (await offset(game)).x !== 0 || (await offset(game)).y !== 0, { message: 'Insert brings it here' }).toBe(true);
});

test('your house: the mouse moves, raises and turns it; the walls follow; Escape asks and drops the change', async ({ game }) => {
  await open(game);
  await openTool(game);
  const at = await game.vt((vt) => {
    const p = vt.scene.getObjectByName('house').localToWorld(vt.camera.position.clone().set(4, 3, 3)).project(vt.camera);
    return { x: ((p.x + 1) / 2) * innerWidth, y: ((1 - p.y) / 2) * innerHeight };
  });
  const drag = async (dx: number, dy: number, button: 'left' | 'right') => {
    await game.page.mouse.move(at.x, at.y);
    await game.page.mouse.down({ button });
    await game.page.mouse.move(at.x + dx, at.y + dy, { steps: 5 });
    await game.page.mouse.up({ button });
  };
  await drag(0, -20, 'right');
  const up = (await offset(game)).up;
  expect(up, 'the right button raises').toBeGreaterThan(0.2);
  await game.page.mouse.wheel(0, 100);
  await expect.poll(async () => (await offset(game)).turn, { message: 'the wheel turns' }).not.toBe(0);
  await drag(120, 0, 'left');
  expect((await offset(game)).x, 'the left button moves').toBeGreaterThan(2);
  // the walls: from the room out through the wall is no way, at the new place
  await game.press('Home');
  const inside = () =>
    game.vt(async (vt) => {
      vt.setLevel(0);
      const house = vt.scene.getObjectByName('house');
      const out = house.localToWorld(vt.camera.position.clone().set(-6, 0, 1.5));
      const through = await vt.walk([[out.x, out.z]], 3, 4);
      return !through && house.worldToLocal(vt.walker.position.clone()).x > 0;
    });
  await game.until('the walls stand at the new place', (vt) => vt.spawns.length > 0 && Math.hypot(vt.spawns[0].x - vt.placement.x, vt.spawns[0].z - vt.placement.z) < 12);
  await expect.poll(inside, { message: 'the wall stops the walker' }).toBe(true);
  await game.press('Escape');
  await expect(game.page.locator('.confirm-dialog')).toContainText(text('edit.house.discard'));
  await game.press('ArrowLeft', 'Enter');
  await expect(panel(game)).toBeHidden();
  expect(await offset(game)).toEqual(HOME);
  expect(game.saved('houses')).toEqual([]);
});

test('your house: a saved place is there after loading again, and one button brings the house back to its own', async ({ game }) => {
  await open(game);
  await openTool(game);
  await step(game, 'ArrowRight', { x: 0.5 });
  await step(game, 'BracketRight', { turn: 5 });
  const moved = await offset(game);
  await game.press('End');
  await game.note(text('edit.house.saved'));
  await expect(panel(game)).toBeHidden();
  expect(game.saved('houses')).toHaveLength(1);
  await game.reload();
  expect(await offset(game)).toEqual(moved);
  await openTool(game);
  await panel(game).getByRole('button', { name: text('edit.house.own') }).click();
  expect(await offset(game)).toEqual(HOME);
  await panel(game).getByRole('button', { name: text('edit.house.save'), exact: true }).click();
  await expect(panel(game)).toBeHidden();
  expect(game.saved('houses'), 'nothing is kept for the own place').toEqual([]);
});
