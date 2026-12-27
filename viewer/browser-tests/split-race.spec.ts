/** Two people at one screen in the same race (split-race.ts): the start, both runs, the result and the best times. */
import type { PlayerResults, RaceDoc } from '../src/race-model.ts';
import { SplitTimes } from '../src/split-times.ts';
import { SPLIT_PEOPLE_KEY, SPLIT_TIMES_KEY } from '../src/storage-keys.ts';
import { DEFAULT_RAMP } from '../src/ramp.ts';
import { BUTTON, pads, plug, pressStart, tap, unplug } from './fake-pads.ts';
import { expect, gate, test, text, type Game, type Vt } from './game.ts';

const part = (game: Game, person: number) => game.page.locator('.split-part').nth(person - 1);
const result = (game: Game) => game.page.locator('.split-result');
const question = (game: Game) => game.page.locator('.confirm-dialog');
/** The times that the browser keeps, by the id of the name. */
const saved = async (game: Game): Promise<Record<string, PlayerResults>> => {
  const data = await game.page.evaluate((key) => localStorage.getItem(key), SPLIT_TIMES_KEY);
  const { results } = JSON.parse(data ?? '{"results":[]}') as { results: [string, { players: Record<string, PlayerResults> }][] };
  return Object.fromEntries(results.map(([who, doc]) => [who, doc.players[who]!]));
};
/** What the user folder has of races and players: a race for two changes nothing there. */
const inUserFolder = (game: Game) => ['results', 'ghosts', 'players'].map((c) => game.saved(c));
const phase = (game: Game) => game.vt((vt) => vt.splitRace.rules?.phase as string | undefined);
const places = (game: Game) => game.vt((vt) => vt.seats.map((s: Vt) => [s.driving.vehicle.position.x, s.driving.vehicle.position.z]) as [number, number][]);

/** Ann was on the left side last, and Ben on the right one. */
const ANN_AND_BEN = { version: 1, names: [{ id: 'n1', name: 'Ann' }, { id: 'n2', name: 'Ben' }], sides: [{ who: 'n1' }, { who: 'n2' }] };

/** The browser knows Ann and Ben, unless it already has names. */
const knowsNames = (game: Game) =>
  game.page.addInitScript(([key, people]) => {
    if (!localStorage.getItem(key!)) localStorage.setItem(key!, people!);
  }, [SPLIT_PEOPLE_KEY, JSON.stringify(ANN_AND_BEN)]);

/** Two people with a gamepad each stand at the start of the race on the street; `named`: as Ann and Ben. */
async function twoAtStart(game: Game, { named = true, vehicle = 'car', race = {} as Partial<RaceDoc> } = {}): Promise<void> {
  await pads(game);
  if (named) await knowsNames(game);
  game.addRace({ id: 'street', name: 'Street race', ...race });
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  const people = [0, 1].map((index) => ({ source: { kind: 'pad', index, id: `Pad ${index + 1}` }, vehicle: index ? vehicle : 'car' }));
  await game.vt((vt, who) => vt.split.start(who), people);
  await game.until('both sit in their vehicle', (vt) => vt.seats.length === 2 && vt.seats.every((s: Vt) => s.driving.active && !s.dataHold));
}

/** Each gamepad drives along the street by itself, up to `kmh`; 0 lets it go. */
const drive = (game: Game, ...kmh: number[]): Promise<void> =>
  game.vt((vt, speeds) => {
    const w = window as unknown as { pilots?: ReturnType<typeof setInterval>; fakePads: { axes: number[]; buttons: { pressed: boolean; value: number }[] }[] };
    clearInterval(w.pilots);
    const lanes = vt.seats.map((s: Vt) => s.driving.vehicle.position.z) as number[];
    const set = (pad: (typeof w.fakePads)[number], button: number, value: number) => Object.assign(pad.buttons[button]!, { pressed: value > 0, value });
    w.pilots = setInterval(() => {
      vt.seats.forEach((s: Vt, i: number) => {
        const v = s.driving.vehicle;
        const pad = w.fakePads[i];
        if (!pad) return;
        // to a point 20 m ahead (east) in the own lane; positive: it lies to the left
        const turn = Math.atan2(-20, v.position.z - lanes[i]!) - v.yaw;
        pad.axes[0] = speeds[i] ? Math.max(-1, Math.min(1, -4 * Math.atan2(Math.sin(turn), Math.cos(turn)))) : 0;
        set(pad, 7, speeds[i] && v.speed * 3.6 < speeds[i]! ? 1 : 0);
      });
    }, 15);
  }, kmh);

test('a race together: a countdown for both, the gap at a checkpoint, who has won, one result, and "Again" from any gamepad', { tag: '@core' }, async ({ game }) => {
  test.slow();
  await twoAtStart(game);
  await game.vt((vt) => {
    const w = window as unknown as { told: string[]; states: boolean[][] };
    w.told = [];
    w.states = [];
    for (const e of ['raceReady', 'raceStarted', 'raceFinished', 'raceAborted']) vt.plugins.events.on(e, () => w.told.push(e));
    vt.plugins.events.on('splitScreenChanged', (e: { on: boolean; racing: boolean }) => w.states.push([e.on, e.racing]));
    const ask = vt.plugins.beforeRun.bind(vt.plugins);
    vt.plugins.beforeRun = (e: { together?: boolean }) => (w.told.push(e.together ? 'beforeRun together' : 'beforeRun'), ask(e));
  });
  const told = () => game.page.evaluate(() => (window as unknown as { told: string[] }).told);
  await expect(game.page.locator('#race-prompt')).toBeHidden();
  for (const person of [1, 2]) await expect(part(game, person).locator('.split-race-start')).toHaveText(text('races.together.startLine', { name: 'Street race', keys: 'Y' }));
  // only who is at a start has the line, and only their button starts the race
  await game.vt((vt) => vt.seats[0].driving.placeClear(700, -20, -Math.PI / 2));
  await expect(part(game, 1).locator('.split-race-start')).toBeHidden();
  await expect(part(game, 2).locator('.split-race-start')).toBeVisible();
  await tap(game, 0, BUTTON.y);
  await expect(result(game), 'away from every start the button has the list of the races').toContainText(text('races.together.choose'));
  expect(await game.vt((vt) => vt.races.racing)).toBe(false);
  await game.press('Escape');

  // both press the throttle all the time: nobody moves before "go"
  await drive(game, 90, 45);
  await tap(game, 1, BUTTON.y);
  await expect(part(game, 1).locator('.split-race-big')).toHaveText('3');
  await expect(part(game, 2).locator('.split-race-big')).toHaveText(/[32]/);
  const line = await places(game);
  expect(Math.hypot(line[0]![0] - line[1]![0], line[0]![1] - line[1]![1]), 'side by side').toBeGreaterThan(1.9);
  expect(line.every(([x]) => x < 421), 'nobody is over the line').toBe(true);
  await game.until('the last second before the start', (vt) => vt.splitRace.rules.number === 1);
  expect(await places(game), 'both stand still').toEqual(line);
  await expect(part(game, 1).locator('.split-race-big')).toHaveText(text('races.run.go'));
  await game.until('the race is on', (vt) => vt.splitRace.rules.phase === 'racing');

  // the first checkpoint: the first one has it, the other one not yet
  await game.until('only the first one is through the first checkpoint', (vt) => vt.races.running[0].run.next === 1 && vt.races.running[1].run.next === 0);
  await expect(part(game, 1).locator('.split-race-facts')).toContainText('2/3');
  await expect(part(game, 2).locator('.split-race-facts')).toContainText('1/3');
  await expect(part(game, 1).locator('.split-race-place')).toHaveText(text('races.together.place1'));
  await expect(part(game, 2).locator('.split-race-place')).toHaveText(text('races.together.place2'));
  await expect(part(game, 1).locator('.split-race-gap'), 'the gap for the one in front').toContainText(/^Checkpoint 1: −\d+\.\d\d s$/);
  await expect(part(game, 2).locator('.split-race-gap'), 'the gap for the one behind').toContainText(/^Checkpoint 1: \+\d+\.\d\d s$/);

  // the first one is at the finish: both halves say so at once, and who has won comes with the result
  await expect(part(game, 1).locator('.split-race-message')).toHaveText(text('races.together.waiting', { name: 'Ben' }), { timeout: 40_000 });
  await expect(part(game, 1).locator('.split-race-big')).toBeHidden();
  await expect(part(game, 2).locator('.split-race-message')).toContainText(text('races.together.wins', { name: 'Ann' }));
  await expect(result(game)).toBeHidden();
  await expect(part(game, 1).locator('.split-race-big')).toHaveText(text('races.together.youWin'), { timeout: 40_000 });
  await expect(result(game)).toBeVisible({ timeout: 10_000 });
  await expect(result(game).locator('.split-result-winner')).toHaveText(text('races.together.wins', { name: 'Ann' }));
  const rows = result(game).locator('.split-result-table tr');
  await expect(rows.first()).toContainText('Ann');
  await expect(rows.nth(1)).toContainText('Ben');
  await expect(rows.nth(1)).toContainText(/\+\d+\.\d\d s/);
  await expect(result(game).locator('.split-result-gates tbody tr')).toHaveCount(2);

  // each has a best time under their own name, in the class of their vehicle, and it is what the box says
  await expect.poll(async () => Object.keys(await saved(game)).sort()).toEqual(['n1', 'n2']);
  const times = await saved(game);
  const [ann, ben] = ['n1', 'n2'].map((id) => times[id]!.best!);
  expect(inUserFolder(game)).toEqual([[], [], []]);
  expect(ann!.time).toBeLessThan(ben!.time);
  await expect(result(game).locator('.split-result-best')).toHaveCount(2);
  expect(await told(), 'a host is asked before it, and hears no event of the race').toEqual(['beforeRun together']);
  await expect(game.page.locator('#race-finished')).toBeHidden();

  // one press of the second person: both are on the line again
  await drive(game, 0, 0);
  await game.page.waitForTimeout(900);
  // the mark is there without the focus: after a click beside the buttons
  const marked = result(game).locator('button.chosen');
  await expect(marked).toHaveText(text('races.together.again'));
  await result(game).locator('.split-result-winner').click();
  await expect(marked).toHaveText(text('races.together.again'));
  await expect(marked).toHaveCSS('border-top-color', 'rgb(255, 210, 63)');
  await tap(game, 0, BUTTON.right);
  await expect(marked).toHaveText(text('races.together.another'));
  await tap(game, 1, BUTTON.left);
  await expect(marked).toHaveText(text('races.together.again'));
  await tap(game, 1, BUTTON.a);
  await expect(result(game)).toBeHidden();
  await game.until('the countdown is on again', (vt) => vt.splitRace.rules?.phase === 'countdown');
  expect((await places(game)).every(([x]) => x < 421)).toBe(true);
  await game.until('go', (vt) => vt.splitRace.rules?.phase === 'racing');

  // the split screen ends only after a question; a race alone is told to a host as before
  await game.page.locator('#settings-button').click();
  await game.page.getByRole('menuitem', { name: text('game.split.end') }).click();
  await expect(question(game)).toContainText(text('races.together.askLeave'));
  await game.press('ArrowLeft', 'Enter');
  await game.until('one player again', (vt) => vt.seats.length === 1 && !vt.races.racing);
  expect(await told(), '"Again" does not ask').toEqual(['beforeRun together']);
  expect(await game.page.evaluate(() => (window as unknown as { states: boolean[][] }).states), 'the race, its end, "Again", one player').toEqual([[true, true], [true, false], [true, true], [false, false]]);
  await game.vt((vt) => vt.placeCar(420, -20, -Math.PI / 2));
  await expect(game.page.locator('#race-prompt')).toContainText('Street race');
  await game.press('Enter');
  await game.until('the race alone is ready', (vt) => vt.races.racing);
  await expect.poll(told).toEqual(['beforeRun together', 'beforeRun', 'raceReady']);
});

test('with "Show race starts" off no part has the line of a start, and Y opens the list of the races, which starts one', async ({ game }) => {
  await twoAtStart(game, { named: false });
  const lines = game.page.locator('.split-race-start');
  await expect(lines.first()).toContainText('Street race');
  const page = await game.settings(text('settings.tab.driving'));
  await page.locator('#opt-showRaceStarts').click();
  await game.press('Escape');
  for (const person of [0, 1]) await expect(lines.nth(person)).toBeHidden();
  await expect.poll(() => game.vt((vt) => [vt.races.scene.startMarkers.length, vt.races.startsNear().length])).toEqual([0, 0]);
  await tap(game, 1, BUTTON.y);
  await expect(result(game)).toContainText('Street race');
  await game.page.waitForTimeout(900);
  await tap(game, 1, BUTTON.a);
  await game.until('both are on the line', (vt) => vt.races.together?.length === 2);
  await expect(result(game)).toBeHidden();
});

test('a ramp behind the finish: who has won and the result come only after the last landing', async ({ game }) => {
  test.slow();
  await twoAtStart(game, { race: { checkpoints: [], finish: gate(480), ramps: [{ ...DEFAULT_RAMP, ...gate(500), width: 9 }] } });
  await game.press('Enter');
  await game.until('go', (vt) => vt.splitRace.rules?.phase === 'racing');
  /** What each picture shows: who is in the air, who has jumped, and the large words. */
  await game.vt((vt) => {
    const w = window as unknown as { seen: { air: boolean[]; big: string[]; over: boolean; box: boolean }[] };
    w.seen = [];
    const look = () => {
      if (!vt.splitRace.rules) return;
      const box = vt.splitRace.result.isOpen as boolean;
      const big = [...document.querySelectorAll<HTMLElement>('.split-race-big')].map((e) => (e.hidden ? '' : e.textContent!));
      w.seen.push({ air: vt.seats.map((s: Vt) => !s.driving.vehicle.grounded), big, over: vt.splitRace.rules.phase === 'over', box });
      if (!box) requestAnimationFrame(look);
    };
    look();
  });
  await drive(game, 80, 0);
  await expect(part(game, 1).locator('.split-race-message')).toHaveText(text('races.together.waiting', { name: 'Ben' }), { timeout: 40_000 });
  await game.until('the first one jumps', (vt) => vt.seats[0].driving.vehicle.airTime > 0.3);
  await game.until('and has landed', (vt) => vt.seats[0].driving.vehicle.grounded);
  await drive(game, 0, 80);
  await expect(result(game)).toBeVisible({ timeout: 40_000 });
  await expect(result(game).locator('.split-result-winner')).toHaveText(text('races.together.wins', { name: 'Ann' }));
  const seen = await game.page.evaluate(() => (window as unknown as { seen: { air: boolean[]; big: string[]; over: boolean; box: boolean }[] }).seen);
  const youWin = text('races.together.youWin');
  const [over, won] = [seen.findIndex((s) => s.over), seen.findIndex((s) => s.big.includes(youWin))];
  expect(won, 'the race is over before anybody reads who has won').toBeGreaterThan(over);
  expect(seen.slice(over, won).some((s) => s.air[1]), 'the second one jumps behind the line').toBe(true);
  expect(seen.slice(won).every((s) => !s.air.includes(true)), 'nobody is in the air any more').toBe(true);
  expect(seen.slice(won, -1).every((s) => s.big[0] === youWin), 'it does not flicker').toBe(true);
});

test('a guest saves nothing; a gate, a reset and giving up count for one person only', async ({ game }) => {
  test.slow();
  await twoAtStart(game, { named: false, vehicle: 'bike' });
  await game.press('Enter');
  await game.until('go', (vt) => vt.splitRace.rules?.phase === 'racing');
  await drive(game, 0, 60);
  await game.until('the second one is through a gate', (vt) => vt.races.running[1].run.next === 1);
  const before = await places(game);
  expect(before[0]![0], 'the first one stands at the start').toBeLessThan(421);
  expect(await game.vt((vt) => vt.races.running[0].run.next)).toBe(0);
  await tap(game, 0, BUTTON.x);
  expect(await game.vt((vt) => vt.races.running[1].run.next)).toBe(1);
  // nobody can change the vehicle in the middle of a race
  await tap(game, 0, BUTTON.lb);
  expect(await game.vt((vt) => vt.seats.map((s: Vt) => s.driving.kind))).toEqual(['car', 'bike']);
  await expect(part(game, 2).locator('.split-race-message')).toHaveText(text('races.together.waiting', { name: text('game.split.player', { number: 1 }) }), { timeout: 40_000 });
  await drive(game, 0, 0);
  await expect(part(game, 1).locator('.split-race-message')).toContainText(text('races.together.wins', { name: text('game.split.player', { number: 2 }) }));
  await game.press('Backspace');
  await expect(question(game)).toContainText(text('races.together.askGiveUp'));
  await game.press('ArrowLeft', 'Enter');
  await expect(result(game)).toBeVisible();
  await expect(result(game)).toContainText(text('races.together.noFinish'));
  await expect(result(game).locator('.split-result-best')).toHaveCount(0);
  await game.page.waitForTimeout(900);
  // the other button: the list of the races, with the nearest one first
  await tap(game, 0, BUTTON.right);
  await tap(game, 0, BUTTON.a);
  await expect(result(game)).toContainText(text('races.together.choose'));
  await expect(result(game).locator('.split-races button').first()).toHaveClass(/chosen/);
  await game.page.waitForTimeout(900);
  await game.press('Enter');
  await game.until('the chosen race starts', (vt) => vt.splitRace.rules);
  expect(await saved(game), 'no time without a name, none without a finish').toEqual({});
});

test('a pause and a lost gamepad stop the race of both', async ({ game }) => {
  await twoAtStart(game);
  await game.press('Enter');
  await game.until('go', (vt) => vt.splitRace.rules?.phase === 'racing');
  await drive(game, 60, 60);
  await game.until('both drive', (vt) => vt.seats.every((s: Vt) => s.driving.vehicle.speed > 5));
  const stopped = async () => {
    const at = await game.vt((vt) => [vt.splitRace.rules.time, ...vt.seats.map((s: Vt) => s.driving.vehicle.position.x)]);
    await game.page.waitForTimeout(500);
    expect(await game.vt((vt) => [vt.splitRace.rules.time, ...vt.seats.map((s: Vt) => s.driving.vehicle.position.x)])).toEqual(at);
  };
  await unplug(game, 1);
  const hint = game.page.locator('#pause-hint');
  await expect(hint).toContainText(text('game.split.padLost', { name: text('game.split.player', { number: 2 }) }));
  await stopped();
  // ending the split screen there asks first, too
  await hint.getByRole('button', { name: text('game.split.end') }).click();
  await expect(question(game)).toContainText(text('races.together.askLeave'));
  await expect(question(game).locator('.confirm-box'), 'the pause does not hide it').toBeVisible();
  await game.press('Escape');
  await expect(question(game)).toBeHidden();
  await plug(game, 1);
  await tap(game, 1, BUTTON.a);
  await expect(hint).toBeHidden();
  const time = await game.vt((vt) => vt.splitRace.rules.time as number);
  await game.until('a button on it goes on', (vt, before) => vt.splitRace.rules.time > before + 0.1, time);
  await tap(game, 0, BUTTON.rb);
  await expect(hint).toBeVisible();
  await stopped();
  await tap(game, 0, BUTTON.b);
  // (a trigger that was down all the time waits for a new press, as after every screen)
  await drive(game, 0, 0);
  await game.page.waitForTimeout(200);
  await drive(game, 60, 60);
  await game.until('it goes on', (vt) => vt.races.running.every((a: Vt) => a.run.next > 0));
  expect(await phase(game)).toMatch(/racing|over/);
});

const openDialog = async (game: Game) => {
  await game.page.locator('#settings-button').click();
  await game.page.getByRole('menuitem', { name: text('game.split.title') }).click();
};
const fields = (game: Game) => game.page.locator('.split-name-field');
const expectNames = async (game: Game, ...names: string[]) => {
  for (const [i, name] of names.entries()) await expect(fields(game).nth(i)).toHaveValue(name);
};

test('two people type their names, change sides, and are there after a reload', async ({ game }) => {
  await game.open({ x: 420, y: 15 });
  await game.drive();
  const settings = await game.vt((vt) => JSON.stringify(vt.settings.options ?? null));
  await openDialog(game);
  await game.press('KeyW');
  await game.press('ArrowUp');
  await expectNames(game, '', '');
  await expect(game.page.locator('.split-more').first()).toBeHidden();
  await fields(game).first().click();
  // F would change the vehicle, X the name
  await game.page.keyboard.type('Fix');
  await game.page.keyboard.press('Enter');
  // a mistake: the same person with another name
  await fields(game).first().fill('Fox');
  await game.page.keyboard.press('Enter');
  await fields(game).nth(1).click();
  await game.page.keyboard.type('Ben');
  // a click that ends the typing arrives too
  await game.page.locator('.split-place').nth(1).getByRole('button', { name: text('game.split.vehicle') }).click();
  await expectNames(game, 'Fox', 'Ben');
  await expect(game.page.locator('.split-place').nth(1)).toContainText(text('settings.option.vehicle.choice.motorbike'));
  await expect(game.page.locator('.split-place').first()).toContainText(text('settings.option.vehicle.choice.car'));
  await game.page.locator('.split-more').first().click();
  await expect(game.page.locator('.split-names').first().locator('.split-name')).toHaveText(['Ben', text('game.split.player', { number: 1 })]);
  await game.page.locator('.split-name').filter({ hasText: 'Ben' }).click();
  await expectNames(game, 'Ben', 'Fox');
  await expect(game.page.locator('.split-place').first()).toContainText(text('settings.option.vehicle.choice.motorbike'));

  await game.reload();
  await game.drive();
  await openDialog(game);
  await game.press('KeyW');
  await game.press('ArrowUp');
  await expectNames(game, 'Ben', 'Fox');
  await game.page.locator('.split-start').click();
  await game.until('both sit in their vehicle', (vt) => vt.seats.length === 2 && vt.seats.every((s: Vt) => s.driving.active));
  expect(await game.vt((vt) => vt.seats.map((s: Vt) => s.driving.kind))).toEqual(['bike', 'car']);
  // one player again: the vehicle of the settings
  await game.vt((vt) => vt.split.end());
  expect(await game.vt((vt) => vt.seats.map((s: Vt) => s.driving.kind))).toEqual(['car']);
  expect(await game.vt((vt) => JSON.stringify(vt.settings.options ?? null))).toBe(settings);
  expect(inUserFolder(game)).toEqual([[], [], []]);
});

test('with gamepads only: two people change sides, never the same person', async ({ game }) => {
  await pads(game);
  await knowsNames(game);
  game.addRace({ id: 'street', name: 'Street race', start: gate(420) });
  await game.open({ x: 420, y: 15 });
  await game.drive();
  await plug(game, 0);
  await plug(game, 1);
  await openDialog(game);
  await tap(game, 1, BUTTON.a);
  await expectNames(game, 'Ann');
  await game.page.waitForTimeout(150);
  await tap(game, 0, BUTTON.a);
  await expectNames(game, 'Ann', 'Ben');
  await tap(game, 1, BUTTON.right);
  await expectNames(game, 'Ben', 'Ann');
  await tap(game, 1, BUTTON.right);
  await expectNames(game, 'Ann', 'Ben');
  await pressStart(game, 0);
  await game.until('both sit in their vehicle', (vt) => vt.seats.length === 2 && vt.seats.every((s: Vt) => s.driving.active));
  expect(await game.vt((vt) => vt.split.racers.map((r: Vt) => r.driver ?? null))).toEqual(['n1', 'n2']);
  // the menu has a race for both, also far from every start
  await game.page.locator('#settings-button').click();
  await game.page.getByRole('menuitem', { name: text('races.together.menu') }).click();
  await expect(result(game).locator('.split-races button')).toContainText(['Street race']);
  await game.press('Escape');
  await expect(result(game)).toBeHidden();
});

test('"All times" also has the times of the split screen: with a mark, and one line for a name in both', async ({ game }) => {
  await knowsNames(game);
  let times = '';
  const split = new SplitTimes({ getItem: () => null, setItem: (_, value) => void (times = value), removeItem: () => undefined });
  const cls = { vehicle: 'car', trees: true, realistic: false } as const;
  const stamp = { format: 'yourmap-world', version: 2, origin: { e0: 100000, n0: 200000 }, data: 'invented' };
  for (const [who, time] of [['n1', 40], ['n2', 45]] as const) split.add({ raceId: 'street', who, time, splits: [], cls, stamp });
  await game.page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [SPLIT_TIMES_KEY, times]);
  game.addRace({ id: 'street', name: 'Street race' });
  game.addResults('street', ['player-1', 50], ['player-2', 42]);
  const at = '2020-01-02T00:00:00.000Z';
  game.put('players', { format: 'yourmap-players', version: 1, id: 'local', created: at, updated: at, current: 'player-1', counter: 2, players: [{ id: 'player-1', name: 'ann', colour: '#3b82f6' }, { id: 'player-2', name: 'Sam', colour: '#ef4444' }] } as never);
  const before = JSON.stringify(inUserFolder(game));
  await game.open({ x: 420, y: 15 });
  await expect(game.page.locator('#race-prompt'), 'the box at the start has only the own best time').toContainText('0:50.00');
  await game.page.locator('#race-prompt').getByRole('button', { name: text('races.board.openTip') }).click();
  const rows = game.page.locator('.board-table tbody tr');
  await expect(rows).toHaveText([/ann.*0:40\.00/, /Sam.*0:42\.00/, /Ben.*0:45\.00/]);
  const mark = (row: number) => rows.nth(row).getByRole('img', { name: text('races.board.splitScreen') });
  await expect(mark(0)).toBeVisible();
  await expect(mark(1)).toHaveCount(0);
  await expect(mark(2)).toBeVisible();
  await expect(rows.first(), 'the driver').toHaveClass('mine');
  expect(JSON.stringify(inUserFolder(game)), 'nothing is saved there').toBe(before);
});
