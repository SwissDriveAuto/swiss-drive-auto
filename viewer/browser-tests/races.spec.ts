/** Races, beyond making and driving a simple one (race-edit.spec.ts, race-drive.spec.ts): the rules are unit tests, here is what the player gets. */
import type { PlayerResults, RaceDoc } from '../src/race-model.ts';
import { uniqueName } from '../src/race-naming.ts';
import { expect, gate, test, text, type Game } from './game.ts';

const list = (game: Game) => game.page.locator('.map-races');
const rows = (game: Game) => list(game).locator('.race-table tbody tr');
const button = (game: Game, name: string) => list(game).getByRole('button', { name, exact: true });
const edited = (game: Game) => game.vt((vt) => vt.races.editor.race) as Promise<RaceDoc>;
const prompt = (game: Game) => game.page.locator('#race-prompt');
const run = (game: Game) => game.page.locator('#drive-run');
const results = (game: Game) => game.saved<{ players: Record<string, PlayerResults> }>('results')[0]?.players['player-1'];
/** A short race: nothing but a finish 40 m after the start. */
const SHORT = { checkpoints: [], finish: gate(460) };

async function openRaces(game: Game, x = 530, y = 0, mpp = 1): Promise<void> {
  await game.openMap(x, y, mpp);
  await game.page.locator('.map-races-button').click();
  await expect(list(game)).toBeVisible();
}

async function edit(game: Game): Promise<void> {
  await list(game).locator('.race-table').getByRole('button', { name: text('races.button.editTip') }).first().click();
  await game.until('the editor is open', (vt) => vt.races.editor);
}

/** Types a number into a field of the editor, as a player does. */
async function type(game: Game, field: string, value: number): Promise<void> {
  const input = list(game).locator('.race-field', { hasText: field }).locator('input').last();
  await input.fill(String(value));
  await input.press('Enter');
}

/** Drags on the map from one place to another, with Shift held or not. */
async function drag(game: Game, from: [number, number], to: [number, number], shift = false): Promise<void> {
  const [a, b] = [await game.mapPoint(...from), await game.mapPoint(...to)];
  if (shift) await game.page.keyboard.down('Shift');
  await game.page.mouse.move(a.x, a.y);
  await game.page.mouse.down();
  await game.page.mouse.move(b.x, b.y, { steps: 4 });
  await game.page.mouse.up();
  if (shift) await game.page.keyboard.up('Shift');
}

/** At the start of the race on the street, in the vehicle, on the line. */
async function atStart(game: Game, race: Partial<RaceDoc> = {}): Promise<void> {
  game.addRace({ id: 'street', name: 'Street race', ...race });
  await game.open({ x: 420, y: 15 });
  await expect(prompt(game)).toContainText('Street race');
  await game.press('Enter');
  await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
}

test.describe('races', () => {
  test('Shift + click places freely and the drag turns; typed numbers and names', async ({ game }) => {
    game.addRace({ id: 'typed', name: 'Typed' });
    game.addRace({ id: 'other', name: 'Other' });
    await game.open({ x: 420, y: 20 });
    await openRaces(game);
    await list(game).locator('.race-table tr', { hasText: 'Typed' }).getByRole('button', { name: text('races.button.editTip') }).click();
    await game.until('the editor is open', (vt) => vt.races.editor);
    await game.press('Digit1');
    // near, so that no gate of the race is under the mouse
    await game.openMap(530, 0, 0.5);
    // 40 m off the street, dragged towards the north
    await drag(game, [530, -20], [530, 30], true);
    const own = async () => (await edited(game)).checkpoints.find((c) => Math.round(c.x) === 530)!;
    await expect.poll(async () => (await edited(game)).checkpoints.length).toBe(3);
    const added = await own();
    expect([added.x, added.z].map(Math.round), 'not snapped to a road').toEqual([530, 20]);
    expect(added.yaw, 'the drag sets the heading: north').toBeCloseTo(0, 1);
    await type(game, text('races.field.heading'), 180);
    await expect.poll(async () => Math.abs((await own()).yaw)).toBeCloseTo(Math.PI, 2);
    await type(game, text('races.field.width'), 22);
    await expect.poll(async () => (await own()).width).toBe(22);
    await type(game, text('races.field.number'), 1);
    await expect.poll(async () => (await edited(game)).checkpoints.map((c) => Math.round(c.x)), { message: 'the third is the first now' }).toEqual([530, 500, 560]);
    await list(game).locator('.race-edit select').first().selectOption('circuit');
    await type(game, text('races.field.laps'), 4);
    await expect.poll(async () => (await edited(game)).laps).toBe(4);
    const head = list(game).locator('.race-name-head');
    const name = list(game).locator('.race-name');
    await head.click();
    await name.fill('Never');
    await game.press('Escape');
    await expect(head, 'Escape keeps the old name').toContainText('Typed');
    await head.click();
    await name.fill('Other');
    await button(game, '✓').or(list(game).getByRole('button', { name: text('races.edit.renameSave') })).first().click();
    await expect(head, 'a taken name gets a number').toContainText(uniqueName('Other', ['Other']));
  });

  test('the list: pages, filters by time and kind, a click on a start flag, and flags near or everywhere', async ({ game }) => {
    for (let i = 1; i <= 22; i++) {
      const n = String(i).padStart(2, '0');
      game.addRace({ id: `race-${n}`, name: `Race ${n}`, ...(i === 1 ? { start: gate(350) } : {}), ...(i === 22 ? { kind: 'circuit', laps: 3, finish: undefined } : {}) });
    }
    await game.open({ x: -590, y: 200 });
    const flags = () => game.vt((vt) => vt.races.scene.startMarkers.filter((m: any) => m.root.visible).length);
    await expect.poll(flags, { message: 'no start is near: no flag in the world' }).toBe(0);
    await (await game.settings(text('settings.tab.driving'))).locator('#opt-raceStarts').selectOption('1');
    await game.press('Escape');
    await expect.poll(flags, { message: 'flags everywhere' }).toBe(22);
    await openRaces(game);
    await expect(rows(game)).toHaveCount(20);
    await expect(rows(game).first()).toContainText('Race 01');
    await expect(list(game).locator('.race-pager')).toContainText(text('races.pager.where', { from: 1, to: 20, total: 22, page: 1, pages: 2 }));
    await button(game, text('races.pager.next')).click();
    await expect(rows(game)).toHaveText([/Race 21/, /Race 22/]);
    const [time, kind] = [list(game).locator('.race-filter').nth(0), list(game).locator('.race-filter').nth(1)];
    await kind.selectOption('3');
    await expect(rows(game), 'a filter goes back to the first page').toHaveText([/Race 22/]);
    await kind.selectOption('');
    await time.selectOption('2-4');
    await expect(rows(game)).toHaveCount(0);
    await expect(list(game)).toContainText(text('races.list.noFilterMatch'));
    await time.selectOption('lt2');
    await expect(rows(game)).toHaveCount(20);
    await time.selectOption('');
    // near enough, and beside the panel
    await game.openMap(-50, 0, 1);
    await game.clickMap(350, 20);
    const picked = list(game).locator('.race-picked');
    await expect(picked.locator('.race-title').first()).toContainText('Race 01');
    await game.press('Escape');
    await expect(picked, 'Escape closes the box first').toBeHidden();
    await expect(rows(game).first()).toBeVisible();
  });

  test('a race that cannot start says why at its start, and the remedy is one click away', async ({ game }) => {
    game.addRace({ id: 'street', name: 'Street race', checkpoints: [], finish: undefined });
    await game.open({ x: 420, y: 15 });
    const noGates = text('races.problem.noGates');
    await expect(prompt(game)).toContainText(text('races.prompt.notDrivable', { problem: noGates }));
    await prompt(game).getByRole('button', { name: text('races.prompt.editOnMap') }).click();
    await game.until('the editor is open', (vt) => vt.races.editor);
    await game.openMap(440, 20, 0.5);
    await game.press('Digit3');
    await game.clickMap(460, 20);
    await game.press('KeyM');
    await expect(prompt(game), 'the editor is still open').toContainText(text('races.prompt.editorDirty'));
    await game.openMap(440, 20, 0.5);
    await game.press('Escape');
    await game.press('KeyM');
    await expect(prompt(game), 'closed without saving').toContainText(text('races.prompt.unsaved'));
    await prompt(game).getByRole('button', { name: text('races.prompt.saveStart') }).click();
    await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
    expect(game.saved<RaceDoc>('races')[0]!.finish?.x, 'saved with its finish').toBeCloseTo(460, 0);
  });

  test('a missed checkpoint is named, and "End race" on the map asks and ends', async ({ game }) => {
    await atStart(game);
    await game.hold('KeyW', 'the clock runs', (vt) => vt.races.run.elapsed > 0 && vt.driving.x > 425);
    // past the first checkpoint beside it, then through the second
    for (const [x, z] of [[425, -100], [530, -100], [530, -20]])
      await game.vt(async (vt, p) => {
        vt.placeCar(p[0], p[1], -Math.PI / 2);
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      }, [x!, z!]);
    await game.hold('KeyW', 'the second checkpoint is passed', (vt) => vt.driving.x > 565);
    await expect(run(game)).toContainText(text('races.run.missed', { n: 1 }));
    await game.press('KeyM');
    await expect(list(game).locator('.race-running')).toContainText(text('races.run.racing', { name: 'Street race' }));
    await button(game, text('races.run.end')).click();
    const dialog = game.page.locator('.confirm-dialog');
    await expect(dialog).toContainText(text('races.run.endRaceAsk', { name: 'Street race' }));
    await game.press('Enter');
    await game.note(text('races.run.ended'));
    expect(await game.vt((vt) => vt.races.racing)).toBe(false);
    expect(game.saved('results')).toEqual([]);
  });

  test('trees switched off during a run: the time counts without trees, and the list marks it', async ({ game }) => {
    await atStart(game, SHORT);
    await game.hold('KeyW', 'the clock runs', (vt) => vt.races.run.elapsed > 0);
    await (await game.settings(text('settings.tab.world'))).locator('#opt-trees').uncheck();
    await game.press('Escape');
    await expect(run(game)).toContainText(text('races.run.treesOff'));
    await game.hold('KeyW', 'the car reaches the finish', (vt) => vt.races.run?.summary);
    await expect.poll(() => results(game)?.classes, { message: 'a time without trees' }).toBeTruthy();
    expect(results(game)!.best, 'none with trees').toBeUndefined();
    await game.press('Backspace', 'Enter');
    await openRaces(game);
    await expect(rows(game).getByRole('img', { name: text('races.marker.carNoTrees') }).first()).toBeVisible();
  });

  test('"Test from here" drives from the chosen checkpoint or ramp without counting, and a ramp boosts', async ({ game }) => {
    game.addRace({ id: 'street', name: 'Street race', ramps: [{ x: 600, z: -20, yaw: -Math.PI / 2, length: 6, width: 8, angle: 0, boost: { mode: 'percent', value: 50 } }] });
    await game.open({ x: 420, y: 15 });
    await openRaces(game);
    await edit(game);
    await game.vt((vt) => vt.races.editor.select({ kind: 'checkpoint', index: 1 }));
    await button(game, text('races.button.testFromHere')).click();
    await expect(game.page.locator('#map-screen')).toBeHidden();
    await game.until('a test drive before the second checkpoint', (vt) => vt.races.racing && vt.driving.x > 500 && vt.driving.x < 560);
    expect(await game.vt((vt) => vt.races.run.counts)).toBe(false);
    await game.hold('KeyW', 'the car is over the pad', (vt) => vt.races.lastBoost);
    await expect(run(game)).toContainText(text('races.run.boost', { boost: '+50 %', speed: 0 }).split(':')[0]!);
    await game.driveUntil('the car reaches the finish', 80, (vt) => vt.races.run?.summary);
    await expect(run(game)).toContainText(text('races.finish.test', { time: '' }).split('  ').at(-1)!.trim().slice(-20));
    expect(game.saved('results'), 'not counted').toEqual([]);
  });

  test('gates on a bridge and in a tunnel are passed on the road, not on what is above or below', async ({ game }) => {
    for (const [id, y, from, middle, to] of [['bridge', -600, -100, 50, 130], ['tunnel', 600, -280, -180, -130]] as const) {
      game.addRace({ id, name: id, start: gate(from, y), checkpoints: [gate(middle, y)], finish: gate(to, y) });
    }
    for (const [id, y, from] of [['bridge', -600, -100], ['tunnel', 600, -280]] as const) {
      await game.open({ x: from, y: y - 5 });
      await expect(prompt(game)).toContainText(id);
      await game.press('Enter');
      await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
      await game.driveUntil(`the finish of the ${id} race`, 80, (vt) => vt.races.run?.summary);
      await expect.poll(() => game.saved<{ id: string }>('results').map((r) => r.id)).toContain(id);
    }
  });

  test('a time of another build of the map is marked, and a changed course starts the times again', async ({ game }) => {
    // the test map names no build: it gets one here
    await game.page.route('**/map/manifest.json', async (route) => {
      const response = await route.fetch();
      const raceBuild = [{ id: '2601-1201', area: { minE: 2600000, minN: 1200000, maxE: 2602000, maxN: 1202000 }, groups: { roads: 'bbbb' } }];
      await route.fulfill({ response, json: { ...(await response.json()), raceBuild } });
    });
    game.addRace({ id: 'street', name: 'Street race' });
    game.addResults('street', ['player-1', 30, { '2601-1201': { roads: 'aaaa' } }]);
    await game.open({ x: 420, y: 15 });
    await openRaces(game);
    await expect(rows(game).getByRole('img', { name: text('races.time.otherBuildTip') })).toBeVisible();
    await edit(game);
    // the finish, 50 m further
    await drag(game, [640, 20], [690, 20]);
    await game.press('Control+s');
    await game.note(text('races.note.savedTimesReset', { name: 'Street race' }));
    expect(game.saved('results')).toEqual([]);
    expect(game.saved('trash/results'), 'kept in the trash').toHaveLength(1);
  });
});
