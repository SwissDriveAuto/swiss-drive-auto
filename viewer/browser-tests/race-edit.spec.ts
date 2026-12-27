import type { RaceDoc } from '../src/race-model.ts';
import { expect, gate, test, text, type Game } from './game.ts';

const list = (game: Game) => game.page.locator('.map-races');
const button = (game: Game, name: string) => list(game).getByRole('button', { name, exact: true });
const edited = (game: Game) => game.vt((vt) => vt.races.editor?.race) as Promise<RaceDoc>;
const selected = (game: Game) => list(game).locator('.race-selection .race-title');

async function openRaces(game: Game): Promise<void> {
  await game.openMap(530, -60, 0.8);
  await game.page.locator('.map-races-button').click();
  await expect(list(game)).toBeVisible();
}

async function startEditing(game: Game, how: 'new' | 'editTip'): Promise<void> {
  // Edit is in the race's box, which a click on its name opens
  if (how === 'editTip') await list(game).locator('.race-table .race-title').click();
  await button(game, text(`races.button.${how}`)).click();
  await game.until('the editor is open', (vt) => vt.races.editor);
}

test.describe('races on the map', () => {
  test('make a race with clicks, save it, load the page again, and it is in the user folder', { tag: '@core' }, async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    await openRaces(game);
    await startEditing(game, 'new');
    await game.clickMap(420, 20);
    await game.press('Digit1');
    await game.clickMap(500, 20);
    await game.clickMap(560, 20);
    await game.press('Digit3');
    await game.clickMap(640, 20);
    await game.press('Digit4');
    await game.clickMap(600, 20);
    const race = await edited(game);
    expect([race.start?.x, ...race.checkpoints.map((c) => c.x), race.finish?.x, race.ramps[0]?.x].map((x) => Math.round(x!))).toEqual([420, 500, 560, 640, 600]);
    expect(race.start!.yaw, 'the start looks to the first checkpoint').toBeCloseTo(-Math.PI / 2, 1);
    await list(game).locator('.race-name-head').click();
    const hint = list(game).locator('.race-name-hint');
    await expect(hint, 'the automatic name is fine').toBeHidden();
    await list(game).locator('.race-name').fill('Street 😀 race');
    await expect(hint).toHaveText(text('races.name.sign', { sign: '😀' }));
    await list(game).locator('.race-name').fill('Street race');
    await expect(hint).toBeHidden();
    await game.press('Enter');
    await game.press('Control+s');
    await game.note(text('races.note.saved', { name: 'Street race' }));
    const saved = game.saved<RaceDoc>('races').find((r) => r.name === 'Street race');
    expect(saved?.checkpoints.length, 'the file in the user folder').toBe(2);
    await game.reload();
    await openRaces(game);
    await expect(list(game).locator('.race-table')).toContainText('Street race');
  });

  test('on a street with separated carriageways the points stand in the middle of theirs, a saved race stays, and the test drive starts there', async ({ game }) => {
    // an older race, its gates on the line of the data; the carriageway to the east is drawn around y = 293.5, the one to the west around 306.5
    const old = game.addRace({ id: 'old', name: 'Old race', start: gate(200, 297), checkpoints: [gate(300, 297)], finish: gate(500, 297) });
    await game.open({ x: 200, y: 280 });
    await openRaces(game);
    await game.openMap(350, 300, 0.6);
    await startEditing(game, 'editTip');
    const places = async () => {
      const r = await edited(game);
      return [r.start!, ...r.checkpoints, ...r.ramps].map((p) => [p.x, -p.z].map((v) => Math.round(v * 10) / 10));
    };
    await game.press('BracketRight', 'BracketRight', 'Digit1');
    await game.clickMap(400, 296);
    await expect.poll(places).toEqual([[200, 297], [300, 297], [400, 293.5]]);
    await game.press('Digit4');
    await game.clickMap(350, 304);
    await expect.poll(places).toEqual([[200, 297], [300, 297], [400, 293.5], [350, 306.5]]);
    await game.press('Control+z', 'Control+z');
    await expect.poll(places, { message: 'one step for each point' }).toEqual([[200, 297], [300, 297]]);
    expect(game.saved<RaceDoc>('races')[0], 'the file').toEqual(JSON.parse(JSON.stringify(old)));
    await game.press('Control+y');
    await game.vt((vt) => vt.races.editor.select({ kind: 'checkpoint', index: 1 }));
    await button(game, text('races.button.testFromHere')).click();
    await game.until('the car stands before the checkpoint', (vt) => vt.races.racing && vt.driving.x > 350 && vt.driving.x < 390);
    expect(await game.vt((vt) => -vt.driving.z), 'in the middle of the carriageway').toBeCloseTo(293.5, 0);
  });

  test('the editor stays on the map in a test drive: a point can be added at once, the test keeps its course, and all is there after it', async ({ game }) => {
    await game.open({ x: 420, y: 20 });
    await openRaces(game);
    await startEditing(game, 'new');
    await game.clickMap(420, 20);
    await game.press('Digit1');
    await game.clickMap(500, 20);
    await game.press('Digit3');
    await game.clickMap(640, 20);
    await game.press('Digit4');
    await game.clickMap(600, 20);
    // saved, so that the save during the test drive is one of a changed course
    await game.press('Control+s');
    await game.until('saved', (vt) => !vt.races.editor.dirty);
    await button(game, text('races.button.testFromHere')).click();
    await game.until('the test drive', (vt) => vt.races.racing && !vt.races.run.counts);
    const testLine = list(game).locator('.race-testing');
    const running = () => game.vt((vt) => ({ gates: vt.races.run.run.gates.length, ramps: vt.races.run.race.ramps.length, shown: vt.races.scene.shownRamps.length }));
    const xs = async () => (await edited(game)).checkpoints.map((c) => Math.round(c.x));
    const before = await running();
    expect(before.ramps).toBe(1);

    await game.openMap(530, -60, 0.8);
    await expect(list(game).locator('.race-edit')).toBeVisible();
    await expect(testLine).toContainText((await edited(game)).name);
    await expect(testLine, 'in sight, although the panel is still scrolled down to the button').toBeInViewport({ ratio: 1 });
    await expect(list(game).locator('.race-running'), 'not the box of a race that counts').toHaveCount(0);
    await game.press('Digit1');
    await game.vt((vt) => vt.races.editor.select({ kind: 'checkpoint', index: 0 }));
    await game.clickMap(560, 20);
    await expect.poll(xs).toEqual([500, 560]);
    await game.press('Digit4');
    await game.clickMap(530, 20);
    await expect.poll(async () => (await edited(game)).ramps.length).toBe(2);
    expect(await running(), 'the running test keeps its course').toEqual(before);
    // also when the changed course is saved
    await game.press('Control+s');
    await game.until('saved', (vt) => !vt.races.editor.dirty);
    expect(await running()).toEqual(before);
    if (process.env.PICTURE) await game.page.screenshot({ path: process.env.PICTURE });

    // a new test from the editor, without a question, drives the changed course
    await button(game, text('races.button.testFromHere')).click();
    await game.until('a new test with the changed course', (vt) => vt.races.run?.race.checkpoints.length === 2 && vt.races.scene.shownRamps.length === 2);
    await game.openMap(530, -60, 0.8);
    await list(game).locator('.race-name-row').waitFor();
    await game.vt((vt) => vt.races.editor.select({ kind: 'checkpoint', index: 1 }));
    await game.press('Quote');
    await button(game, text('races.run.endTest')).click();
    await expect(testLine).toBeHidden();
    expect(await game.vt((vt) => vt.races.racing)).toBe(false);
    // closed and opened again: the same selection, the change not saved yet, and points can be added
    await game.press('KeyM');
    await game.openMap(530, -60, 0.8);
    await expect(selected(game)).toHaveText(text('races.sel.checkpoint', { n: 2 }));
    expect(await game.vt((vt) => vt.races.editor.dirty), 'the change is not lost').toBe(true);
    await game.press('Digit1');
    await game.clickMap(460, 20);
    await expect.poll(async () => (await xs()).length).toBe(3);
  });

  test('a finished test drive leaves the editor as it was, and so does a race of another course', async ({ game }) => {
    game.addRace({ id: 'edited', name: 'Edited race' });
    game.addRace({ id: 'other', name: 'Other race', start: gate(420, 20), checkpoints: [], finish: gate(520) });
    await game.open({ x: 420, y: 20 });
    await game.vt((vt) => vt.races.edit('edited'));
    await game.vt((vt) => {
      vt.races.editor.select({ kind: 'finish' });
      vt.races.editor.widen(3);
    });
    const state = () => game.vt((vt) => JSON.stringify([vt.races.editor?.race, vt.races.editor?.selection, vt.races.editor?.dirty]));
    const before = await state();
    await game.openMap(530, -60, 0.8);
    await button(game, text('races.button.testFromHere')).click();
    await game.until('the test drive', (vt) => vt.races.racing);
    await game.driveUntil('the car reaches the finish', 80, (vt) => vt.races.run?.summary);
    await game.openMap(530, -60, 0.8);
    await expect(list(game).locator('.race-edit')).toBeVisible();
    await expect(selected(game)).toHaveText(text('races.sel.finish'));
    await button(game, text('races.run.endTest')).click();
    expect(await state()).toBe(before);
    // a race that counts: only its box, and the editor is back after it
    await game.press('KeyM');
    await game.vt(async (vt) => void (await vt.races.start(await vt.races.whole('other'))));
    await game.until('the other race', (vt) => vt.races.run?.counts);
    await game.openMap(530, -60, 0.8);
    await expect(list(game).locator('.race-running')).toBeVisible();
    await expect(list(game).locator('.race-edit')).toHaveCount(0);
    await game.clickMap(560, 40);
    await button(game, text('races.run.end')).click();
    await game.page.locator('.confirm-dialog').waitFor();
    await game.press('Enter');
    await expect(list(game).locator('.race-edit')).toBeVisible();
    expect(await state(), 'nothing is lost').toBe(before);
  });

  test('the keys of the editor: tools, select, width, default, delete, undo and redo, also on a QWERTZ keyboard', async ({ game }) => {
    game.addRace({ id: 'keys' });
    await game.open({ x: 420, y: 20 });
    await openRaces(game);
    await startEditing(game, 'editTip');
    const count = async () => (await edited(game)).checkpoints.length;
    const width = async () => (await edited(game)).checkpoints[1]!.width;
    await game.press('BracketRight', 'BracketRight', 'BracketRight');
    await expect(selected(game)).toHaveText(text('races.sel.checkpoint', { n: 2 }));
    await game.press('Quote');
    await expect.poll(width, { message: "' makes the gate wider" }).toBe(14.5);
    await game.press('Semicolon', 'Semicolon');
    await expect.poll(width, { message: '; makes it narrower' }).toBe(13.5);
    await game.press('Backslash');
    await expect.poll(width, { message: '\\ takes the width of the race' }).toBeUndefined();
    await game.press('BracketLeft');
    await expect(selected(game)).toHaveText(text('races.sel.checkpoint', { n: 1 }));
    await game.press('Delete');
    await expect.poll(count, { message: 'Delete' }).toBe(1);
    await game.press('Control+z');
    await expect.poll(count, { message: 'Ctrl+Z' }).toBe(2);
    await game.press('Control+y');
    await expect.poll(count, { message: 'Ctrl+Y' }).toBe(1);
    // on a QWERTZ keyboard the letter Z is on the key that is Y elsewhere
    await game.page.evaluate(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyY', ctrlKey: true, bubbles: true, cancelable: true })));
    await expect.poll(count, { message: 'Ctrl+Z on a QWERTZ keyboard' }).toBe(2);
    for (const [key, tool] of [['Digit1', 'checkpoint'], ['Digit4', 'ramp'], ['Digit5', 'remove'], ['Digit0', 'select']] as const) {
      await game.press(key);
      await expect(button(game, text(`races.tool.${tool}`)), `${key} takes the tool`).toHaveClass(/active/);
    }
  });

  test('the buttons of the editor: first, next, last, insert, move, circuit with laps', async ({ game }) => {
    game.addRace({ id: 'buttons' });
    await game.open({ x: 420, y: 20 });
    await openRaces(game);
    await startEditing(game, 'editTip');
    const xs = async () => (await edited(game)).checkpoints.map((c) => Math.round(c.x));
    await button(game, text('races.button.lastPoint')).click();
    await expect(selected(game)).toHaveText(text('races.sel.finish'));
    await button(game, text('races.button.firstPoint')).click();
    await expect(selected(game)).toHaveText(text('races.sel.start'));
    await button(game, text('races.button.nextPoint')).click();
    await expect(selected(game)).toHaveText(text('races.sel.checkpoint', { n: 1 }));
    await button(game, text('races.button.insertAfter')).click();
    await expect.poll(xs, { message: 'a checkpoint between the two' }).toEqual([500, 530, 560]);
    await button(game, text('races.button.moveForward')).click();
    await expect.poll(xs, { message: 'one place later' }).toEqual([500, 560, 530]);
    await button(game, text('races.button.moveBack')).click();
    await expect.poll(xs, { message: 'one place earlier' }).toEqual([500, 530, 560]);
    await list(game).locator('.race-edit select').first().selectOption('circuit');
    await expect.poll(async () => (await edited(game)).laps, { message: 'a circuit starts with two laps' }).toBe(2);
    await button(game, text('races.button.undo')).click();
    await expect.poll(async () => (await edited(game)).kind).toBe('sprint');
  });

  test('a draft that was not saved comes back after loading the page again', async ({ game }) => {
    game.addRace({ id: 'draft', name: 'Draft race' });
    await game.open({ x: 420, y: 20 });
    await openRaces(game);
    await startEditing(game, 'editTip');
    await game.press('BracketRight', 'BracketRight', 'Delete');
    await expect.poll(() => game.saved<RaceDoc>('drafts').length, { message: 'the draft is written after 3 s' }).toBe(1);
    expect(game.saved<RaceDoc>('races')[0]!.checkpoints.length, 'the race itself is as before').toBe(2);
    await game.reload();
    await openRaces(game);
    await startEditing(game, 'editTip');
    await game.note('Draft race');
    expect((await edited(game)).checkpoints.length).toBe(1);
    await game.press('Control+s');
    await expect.poll(() => game.saved<RaceDoc>('races')[0]!.checkpoints.length, { message: 'saved now' }).toBe(1);
    // the older draft is not taken up again
    await game.press('Escape');
    await startEditing(game, 'editTip');
    expect(await game.vt((vt) => vt.races.editor.dirty), 'no unsaved changes').toBe(false);
  });

  test('the list: search, filter, copy, and delete asks once more and keeps the file in the trash', async ({ game }) => {
    game.addRace({ id: 'one', name: 'Street sprint' });
    game.addRace({ id: 'two', name: 'Village tour', kind: 'circuit', laps: 3 });
    await game.open({ x: 420, y: 20 });
    await openRaces(game);
    const rows = list(game).locator('.race-table tbody tr');
    await expect(rows).toHaveCount(2);
    await list(game).locator('.race-search').fill('tour');
    await expect(rows).toHaveCount(1);
    await list(game).locator('.race-search').fill('');
    await list(game).locator('.race-filter').nth(1).selectOption('one');
    await expect(rows).toHaveText([/Street sprint/]);
    await list(game).locator('.race-filter').nth(1).selectOption('');
    await rows.filter({ hasText: 'Village tour' }).locator('.race-title').click();
    await list(game).locator('.race-picked').getByRole('button', { name: text('races.button.duplicateTip') }).click();
    await expect.poll(() => game.saved<RaceDoc>('races').map((r) => r.name)).toContain(text('races.list.copyName', { name: 'Village tour' }));
    await rows.filter({ hasText: 'Street sprint' }).locator('.race-title').click();
    const box = list(game).locator('.race-picked');
    await box.getByRole('button', { name: text('races.button.deleteTip') }).click();
    await box.getByRole('button', { name: text('races.button.keepRace') }).click();
    expect(game.saved('races').length, 'kept').toBe(3);
    await box.getByRole('button', { name: text('races.button.deleteTip') }).click();
    await box.getByRole('button', { name: text('races.button.reallyDelete') }).click();
    await expect.poll(() => game.saved('races').length).toBe(2);
    expect(game.saved<RaceDoc>('trash/races').map((r) => r.name)).toEqual(['Street sprint']);
  });
});
