import type { PlayerResults, RaceDoc } from '../src/race-model.ts';
import { expect, gate, test, text, type Game } from './game.ts';

const run = (game: Game) => game.page.locator('#drive-run');
const dialog = (game: Game) => game.page.locator('.confirm-dialog');
const teleportButton = (game: Game) => game.page.locator('#map-screen .map-teleport');
const results = (game: Game) => game.saved<{ players: Record<string, PlayerResults> }>('results')[0]?.players['player-1'];

/** At the start of the race on the street, in the vehicle, on the line. */
async function atStart(game: Game, race: Partial<RaceDoc> = {}): Promise<void> {
  game.addRace({ id: 'street', name: 'Street race', ...race });
  await game.open({ x: 420, y: 15 });
  await expect(game.page.locator('#race-prompt')).toContainText('Street race');
  await game.press('Enter');
  await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
}

test.describe('driving a race', () => {
  test('Enter at the start gets in; the gates, the finish, the best time and the ghost are saved', { tag: '@core' }, async ({ game }) => {
    await atStart(game);
    expect(await game.vt((vt) => vt.races.run.elapsed), 'the clock waits').toBeFalsy();
    await game.driveUntil('the car reaches the finish', 120, (vt) => vt.races.run?.summary);
    await expect(run(game)).toContainText(text('races.finish.first'));
    await expect.poll(() => results(game)?.best?.splits.length, { message: 'the best time, with two checkpoints and the finish, in the user folder' }).toBe(3);
    await expect.poll(() => game.saved('ghosts').length, { message: 'the ghost in the user folder' }).toBe(1);
    // the second run has the ghost
    await game.press('KeyN');
    await game.until('N starts again, now with a ghost', (vt) => vt.races.run && !vt.races.run.summary && vt.races.run.ghost);
    await game.press('KeyM');
    await expect(game.page.locator('#map-screen')).toBeVisible();
  });

  test('the wrong way gives its message, and Backspace asks before it ends the race', async ({ game }) => {
    await atStart(game);
    await game.hold('KeyW', 'the car drives', (vt) => vt.driving.x > 440);
    await game.vt((vt) => vt.placeCar(480, 20, Math.PI / 2));
    await game.hold('KeyW', 'back towards the start', (vt) => vt.driving.x < 470);
    await expect(run(game)).toContainText(text('races.run.wrongWay'));
    await game.press('Backspace');
    await expect(dialog(game)).toBeVisible();
    await game.press('Escape');
    await expect(dialog(game), 'Escape is no').toBeHidden();
    expect(await game.vt((vt) => vt.races.racing)).toBe(true);
    // No has the mark at first: a quick Enter does not end the race
    await game.press('Backspace');
    const marked = dialog(game).locator('button.chosen');
    await expect(marked).toHaveText(text('game.confirm.no'));
    await expect(marked).toHaveCSS('border-top-color', 'rgb(255, 210, 63)');
    await game.press('Enter');
    await expect(dialog(game)).toBeHidden();
    expect(await game.vt((vt) => vt.races.racing)).toBe(true);
    await game.press('Backspace');
    await game.press('ArrowLeft', 'Enter');
    await game.note(text('races.run.aborted'));
    expect(await game.vt((vt) => vt.races.racing)).toBe(false);
    expect(game.saved('results'), 'no result').toEqual([]);
  });

  test('the vehicles take off as in every race before from the line to the finish, and by their flight before and after', async ({ game }) => {
    game.addRace({ id: 'street', name: 'Street race' });
    await game.open({ x: 420, y: 15 });
    await game.press('KeyV');
    await game.until('in the car', (vt) => vt.driving?.active);
    const rules = () => game.vt((vt) => vt.driving.raceRules);
    expect(await rules(), 'a free drive').toBe(false);
    await game.press('Enter');
    await game.until('the race is ready on the line', (vt) => vt.races.racing);
    expect(await rules(), 'on the line').toBe(true);
    await game.press('KeyN');
    await game.until('N puts the car on the line again', (vt) => vt.races.run?.elapsed === undefined);
    expect(await rules(), 'after a new start').toBe(true);
    await game.driveUntil('the car reaches the finish', 120, (vt) => {
      if (vt.races.run && !vt.races.run.summary && !vt.driving.raceRules) throw new Error('the rule changed during the race');
      return vt.races.run?.summary;
    });
    expect(await rules(), 'after the finish').toBe(false);
    await game.press('KeyN');
    await game.until('a second run', (vt) => vt.races.run && !vt.races.run.summary);
    expect(await rules()).toBe(true);
    await game.vt((vt) => vt.races.abort(''));
    expect(await rules(), 'after the end of the run').toBe(false);
  });

  test('the trees beside the roads are lower in a free drive only: full size on the line, the same trunks throughout', async ({ game }) => {
    const low = () => game.vt((vt) => vt.worldStreamer.trees.uniforms.vtTreeLow.value);
    const trunks = () => game.vt((vt) => vt.trunksNear(340, -293, 40).map((q: { x: number; z: number; r: number }) => [q.x, q.z, q.r]).sort());
    // on the road through the forest
    game.addRace({ id: 'forest', name: 'Forest race', start: gate(320, 293), checkpoints: [gate(370, 293)], finish: gate(420, 293) });
    await game.open({ x: 320, y: 288 });
    await expect.poll(low, { message: 'the free drive before' }).toBe(1);
    const before = await trunks();
    expect(before.length).toBeGreaterThan(20);
    await expect(game.page.locator('#race-prompt')).toContainText('Forest race');
    await game.press('Enter');
    await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
    await expect.poll(low, { message: 'on the line' }).toBe(0);
    expect(await trunks()).toEqual(before);
    await game.vt((vt) => vt.races.abort(''));
    await expect.poll(low, { message: 'after the race' }).toBe(1);
    expect(await trunks()).toEqual(before);
  });

  test('a circuit counts all laps', async ({ game }) => {
    const gate = (x: number, z: number, yaw: number) => ({ x, z, yaw });
    // a straight "circuit": the laps are driven by putting the car back
    await atStart(game, { kind: 'circuit', laps: 2, start: gate(420, -20, -Math.PI / 2), checkpoints: [gate(450, -20, -Math.PI / 2)], finish: undefined });
    for (const lap of [1, 2]) {
      await game.hold('KeyW', `the checkpoint of lap ${lap}`, (vt) => vt.driving.x > 455);
      await game.vt((vt) => vt.placeCar(410, -20, -Math.PI / 2));
      await game.hold('KeyW', `the line at the end of lap ${lap}`, (vt) => vt.driving.x > 424);
      if (lap === 1) expect(await game.vt((vt) => !!vt.races.run.summary), 'one lap is not the race').toBe(false);
    }
    await expect.poll(() => results(game)?.best, { message: 'the time of both laps is saved' }).toBeTruthy();
  });

  test('the motorbike has its own best time, and in races the top speed is 300', async ({ game }) => {
    await game.page.addInitScript(() => localStorage.getItem('yourmap.settings.v1') ?? localStorage.setItem('yourmap.settings.v1', JSON.stringify({ version: 1, options: { bikeTopSpeed: 50, vehicle: 1 } })));
    await atStart(game);
    expect(await game.vt((vt) => [vt.driving.kind, vt.driving.topSpeedScale.bike]), 'the race has its own top speed').toEqual(['bike', 3]);
    await game.driveUntil('the bike reaches the finish', 120, (vt) => vt.races.run?.summary);
    await expect.poll(() => results(game)?.bike?.best, { message: 'the best time of the motorbike' }).toBeTruthy();
    expect(results(game)!.best, 'none for the car').toBeUndefined();
  });

  test('a race that starts as soon as the game is loaded, as from a link: the saved settings count from the first moment, and the rules of the race in it', async ({ game }) => {
    const saved = { vehicle: 1, bikeTopSpeed: 50, trees: false, treeCollisions: false, realisticRaces: true };
    await game.page.addInitScript((options) => localStorage.setItem('yourmap.settings.v1', JSON.stringify({ version: 1, options })), saved);
    game.addRace({ id: 'street', name: 'Street race' });
    await game.open({ x: -590, y: 200 });
    const now = () => game.vt((vt) => ({ vehicle: vt.driving.kind, speed: vt.driving.topSpeedScale.bike, rules: vt.driving.raceRules, trunks: vt.driving.treeCollisions }));
    // (what a host does with a link to a race, `races.start` of a plugin)
    await game.vt((vt) => vt.startRace('street'));
    await game.until('the race is ready on the line', (vt) => vt.races.racing && Math.abs(vt.driving.x - 420) < 5);
    expect(await now()).toEqual({ vehicle: 'bike', speed: 3, rules: true, trunks: true });
    expect(await game.vt((vt) => { const { vehicle, trees, realistic } = vt.races.run; return { vehicle, trees, realistic }; }), 'the class of the run').toEqual({ vehicle: 'bike', trees: false, realistic: true });
    await game.vt((vt) => vt.races.abort(''));
    expect(await now(), 'the settings of the player again').toEqual({ vehicle: 'bike', speed: 0.5, rules: false, trunks: false });
  });

  test('the go-kart has its own best time and a ghost that is a go-kart, and F3 starts the race again with the next vehicle', async ({ game }) => {
    await game.page.addInitScript(() => localStorage.setItem('yourmap.settings.v1', JSON.stringify({ version: 1, options: { vehicle: 2 } })));
    game.addRace({ id: 'street', name: 'Street race' });
    game.addResults('street', ['player-1', 500]);
    await game.open({ x: 420, y: 15 });
    const prompt = game.page.locator('#race-prompt');
    await expect(prompt).toContainText(text('races.prompt.noBestKart'));
    await expect(prompt, 'the whole way is a road').not.toContainText('gravel');
    await game.press('Enter');
    await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
    const now = () => game.vt((vt) => [vt.races.run?.vehicle, vt.driving.kind, vt.driving.raceRules]);
    expect(await now()).toEqual(['kart', 'kart', true]);
    await game.driveUntil('the go-kart reaches the finish', 120, (vt) => vt.races.run?.summary);
    await expect(run(game)).toContainText(text('races.finish.firstClass', { class: text('races.class.kart') }));
    await expect.poll(() => results(game)?.classes?.kart?.best?.splits.length, { message: 'the best time of the go-kart' }).toBe(3);
    expect([results(game)!.best?.time, results(game)!.bike], 'the others stay').toEqual([500, undefined]);
    await expect.poll(() => game.saved<{ vehicle?: string }>('ghosts').map((g) => g.vehicle), { message: 'its ghost' }).toEqual(['kart']);
    await game.press('KeyN');
    await game.until('N starts again with the ghost', (vt) => vt.races.run && !vt.races.run.summary && vt.races.run.ghost);
    await game.hold('KeyW', 'the ghost is a go-kart', (vt) => ['ghost-kart', 'ghost-car', 'ghost-bike'].map((n) => vt.scene.getObjectByName(n).visible).join() === 'true,false,false');
    await game.press('F3');
    await game.until('the race starts again with the car', (vt) => vt.races.run?.vehicle === 'car' && vt.races.run.elapsed === undefined);
    expect(await now()).toEqual(['car', 'car', true]);
    await game.vt((vt) => vt.races.abort(''));
    expect(await now(), 'after the run').toEqual([undefined, 'car', false]);
    // the table of all times has both
    await game.page.locator('#race-prompt').getByRole('button', { name: text('races.board.openTip') }).click();
    await expect(game.page.locator('.board-dialog:not(.players-dialog, .split-dialog, .split-result)')).toContainText('🏎️');
  });

  test('a ramp that another race always shows is gone while a race counts, and is back after it', async ({ game }) => {
    game.addRace({ id: 'street', name: 'Street race' });
    game.addRace({ id: 'pads', name: 'Pads', start: gate(-400), checkpoints: [], finish: gate(-300), showRamps: true, ramps: [{ x: 470, z: -20, yaw: -Math.PI / 2, length: 6, width: 8, angle: 0, boost: { mode: 'target', value: 300 } }] });
    await game.open({ x: 420, y: 15 });
    const shown = () => game.vt((vt) => vt.races.scene.shownRamps.length);
    await expect.poll(shown, { message: 'in free driving' }).toBe(1);
    await expect(game.page.locator('#race-prompt')).toContainText('Street race');
    await game.press('Enter');
    await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
    expect(await shown()).toBe(0);
    await game.hold('KeyW', 'past the place of the ramp', (vt) => vt.driving.x > 490);
    expect(await game.vt((vt) => vt.races.lastBoost), 'no boost').toBeUndefined();
    await game.vt((vt) => vt.races.abort(''));
    await expect.poll(shown, { message: 'after the race' }).toBe(1);
  });

  test('a race over grass: the driver of the go-kart is told before the start, and comes to the finish', async ({ game }) => {
    await game.page.addInitScript(() => localStorage.setItem('yourmap.settings.v1', JSON.stringify({ version: 1, options: { vehicle: 2 } })));
    game.addRace({ id: 'meadow', name: 'Meadow race', start: gate(200, -150), checkpoints: [gate(240, -150)], finish: gate(280, -150) });
    await game.open({ x: 200, y: -155 });
    const loose = text('races.run.kartLoose', { percent: 100 });
    await expect(game.page.locator('#race-prompt')).toContainText(loose);
    await game.press('Enter');
    await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
    await game.note(loose);
    expect(await game.vt((vt) => vt.driving.surface)).toBe('off');
    await game.hold('KeyW', 'the finish', (vt) => vt.races.run?.summary);
    await expect.poll(() => results(game)?.classes?.kart?.best?.time, { message: 'the time is saved' }).toBeGreaterThan(8);
    await game.press('F3');
    await game.until('the race starts again with the car', (vt) => vt.races.run?.vehicle === 'car');
    await game.vt((vt) => vt.races.abort(''));
    await expect(game.page.locator('#race-prompt')).toContainText('Meadow race');
    await expect(game.page.locator('#race-prompt'), 'the car is not slow there').not.toContainText('gravel');
  });

  test('"Start" in the list drives there; a point chosen on the map changes nothing in the race, a teleport ends it without a time', async ({ game }) => {
    game.addRace({ id: 'street', name: 'Street race' });
    await game.open({ x: -590, y: 200 });
    await game.openMap(0, 0);
    await game.page.locator('.map-races-button').click();
    await game.page.locator('.map-races .race-start-button').click();
    await game.until('the race is ready on the line', (vt) => vt.races.racing && Math.abs(vt.driving.x - 420) < 5);
    // a first run, so that the next one has a ghost
    await game.driveUntil('the car reaches the finish', 120, (vt) => vt.races.run?.summary);
    await expect.poll(() => game.saved('ghosts').length, { message: 'the ghost in the user folder' }).toBe(1);
    const best = results(game)!.best;
    await game.press('KeyN');
    await game.until('a new start with the ghost', (vt) => vt.races.run && !vt.races.run.summary && vt.races.run.ghost);
    await game.hold('KeyW', 'the clock runs', (vt) => vt.races.run.elapsed > 0);
    // a click chooses a point: the list that was open is not in the way
    await game.openMap(300, 0);
    await expect(game.page.locator('.map-races .race-table')).toBeHidden();
    await game.clickMap(300, 100);
    await expect(teleportButton(game)).toBeEnabled();
    await expect(teleportButton(game)).toHaveAttribute('title', new RegExp(text('map.button.teleport.endsRace')));
    await game.press('KeyM');
    await game.hold('KeyW', 'the race goes on', (vt) => vt.races.racing && vt.driving.x > 440);
    // the teleport goes there and ends the race
    await game.openMap(300, 0);
    await teleportButton(game).click();
    await expect(game.page.locator('#map-screen')).toBeHidden();
    await game.note(text('races.run.ended'));
    expect(await game.vt((vt) => vt.races.racing)).toBe(false);
    await game.until('the car is there', (vt) => Math.hypot(vt.driving.x - 300, vt.driving.z + 100) < 90);
    expect(results(game)!.best, 'no other time').toEqual(best);
    expect(game.saved('ghosts').length).toBe(1);
  });

  test('a run goes on and counts after a look at the map with a chosen point', async ({ game }) => {
    await atStart(game);
    await game.hold('KeyW', 'the clock runs', (vt) => vt.races.run.elapsed > 0);
    await game.openMap(300, 0);
    await game.clickMap(300, 100);
    await expect(teleportButton(game)).toBeEnabled();
    await game.press('KeyM');
    await game.driveUntil('the car reaches the finish', 120, (vt) => vt.races.run?.summary);
    await expect.poll(() => results(game)?.best, { message: 'the time is saved' }).toBeTruthy();
  });

  test('in a test drive T teleports to a chosen point, and the race is still edited', async ({ game }) => {
    game.addRace({ id: 'street', name: 'Street race' });
    await game.open({ x: 420, y: 15 });
    await game.openMap(420, 0);
    await game.vt((vt) => vt.races.edit('street'));
    const course = () => game.vt((vt) => JSON.stringify(vt.races.editor?.race));
    const before = await course();
    await game.vt((vt) => vt.races.editor.select({ kind: 'checkpoint', index: 1 }));
    await game.page.getByRole('button', { name: text('races.button.testFromHere') }).click();
    await game.until('the test drive', (vt) => vt.races.racing && !vt.races.run.counts);
    await game.openMap(300, 0);
    // a click on the map belongs to the editor, which stays
    await expect(game.page.locator('.race-edit')).toBeVisible();
    await game.vt((vt) => vt.nav.setDestination(300, -100, 'there'));
    await game.press('KeyT');
    await game.note(text('races.run.ended'));
    await game.until('the car is there', (vt) => !vt.races.racing && Math.hypot(vt.driving.x - 300, vt.driving.z + 100) < 90);
    expect(await course(), 'still edited, and the same').toBe(before);
    expect(game.saved('results'), 'not counted').toEqual([]);
  });

  test('during a race a place found by the search is teleported to, also in a narrow window', async ({ game }) => {
    await atStart(game);
    for (const width of [800, 400]) {
      await game.page.setViewportSize({ width, height: 800 });
      await game.openMap(300, 0);
      await expect(game.page.locator('.race-running')).toBeVisible();
      await expect(teleportButton(game), 'beside the box of the race').toBeVisible();
      const [box, button] = await Promise.all(['.map-races', '.map-side'].map((s) => game.page.locator(`#map-screen ${s}`).boundingBox()));
      expect(box!.x + box!.width, `${width} px: they do not lie on each other`).toBeLessThanOrEqual(button!.x);
      expect(box!.height, 'the map stays free').toBeLessThan(200);
      await game.press('KeyM');
    }
    await game.openMap(300, 0);
    await game.page.locator('#map-screen .map-search').fill('ostwei');
    await game.page.locator('#map-screen .map-results li').first().click();
    await teleportButton(game).click();
    await game.note(text('races.run.ended'));
    expect(await game.vt((vt) => vt.races.racing)).toBe(false);
  });
});
