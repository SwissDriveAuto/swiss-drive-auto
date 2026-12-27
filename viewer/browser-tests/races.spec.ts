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

const areaBox = (game: Game) => list(game).getByRole('checkbox', { name: text('races.filter.area') });

/** The races list with "This area" off: every race, and the map shows those of the page. */
async function openAllRaces(game: Game, x?: number, y?: number, mpp?: number): Promise<void> {
  await openRaces(game, x, y, mpp);
  await areaBox(game).uncheck();
}

/** Opens a race's box with a click on its name; returns it. */
async function openBox(game: Game, name?: string) {
  await (name ? rows(game).filter({ hasText: name }) : rows(game).first()).locator('.race-title').click();
  return list(game).locator('.race-picked');
}

async function edit(game: Game): Promise<void> {
  await (await openBox(game)).getByRole('button', { name: text('races.button.editTip') }).click();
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
    await (await openBox(game, 'Typed')).getByRole('button', { name: text('races.button.editTip') }).click();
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
    const read = new Set<string>();
    game.page.on('request', (r) => {
      const id = /\/api\/user\/races\/([^/?]+)$/.exec(r.url())?.[1];
      if (id) read.add(id);
    });
    await game.open({ x: -590, y: 200 });
    const flags = () => game.vt((vt) => vt.races.scene.startMarkers.filter((m: any) => m.root.visible).length);
    await expect.poll(flags, { message: 'no start is near: no flag in the world' }).toBe(0);
    await (await game.settings(text('settings.tab.driving'))).locator('#opt-raceStarts').selectOption('1');
    await game.press('Escape');
    await expect.poll(flags, { message: 'flags everywhere' }).toBe(22);
    expect([...read], 'no race is read whole for its flag').toEqual([]);
    await openRaces(game);
    await expect(rows(game)).toHaveCount(20);
    await expect.poll(() => read.size, { message: 'only the races of the page are read whole' }).toBe(20);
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

  test.describe('with "Show race starts" off', () => {
    /** The starts in the world and the dots on the minimap. */
    const starts = (game: Game) => game.vt((vt) => [vt.races.scene.markersVisible ? vt.races.scene.startMarkers.filter((m: any) => m.root.visible).length : 0, vt.races.hud().starts.length]);
    const setStarts = async (game: Game, on: boolean) => {
      const page = await game.settings(text('settings.tab.driving'));
      await page.locator('#opt-showRaceStarts').click();
      for (const id of ['#opt-raceStarts', '#opt-raceStartsRange']) await (on ? expect(page.locator(id)).toBeEnabled() : expect(page.locator(id), 'the distance rests').toBeDisabled());
      await game.press('Escape');
    };
    /** In the game with two races, 120 m from start to start; the starts are off. */
    const without = async (game: Game, at: { x: number; y: number }) => {
      game.addRace({ id: 'street', name: 'Street race' });
      game.addRace({ id: 'west', name: 'West race', start: gate(300), checkpoints: [], finish: gate(340) });
      await game.open(at);
      await setStarts(game, false);
      await expect.poll(() => starts(game), { message: 'no start in the world and on the minimap' }).toEqual([0, 0]);
      await expect(prompt(game), 'no box').toBeHidden();
    };
    const go = (game: Game, name: string, tip: string) => rows(game).filter({ hasText: name }).getByRole('button', { name: tip, exact: true }).click();

    test('no start and no box; the races on the map show them; a route to a start shows this one, until its race ends', async ({ game }) => {
      await without(game, { x: 420, y: 15 });
      await setStarts(game, true);
      await expect(prompt(game), 'on again: as before').toContainText('Street race');
      await expect.poll(() => starts(game)).toEqual([1, 1]);
      await setStarts(game, false);
      await expect(prompt(game)).toBeHidden();
      await openAllRaces(game);
      await expect(rows(game)).toHaveCount(2);
      await game.openMap(300, 0, 1);
      await game.clickMap(300, 20);
      await expect(list(game).locator('.race-picked .race-title').first(), 'the flag is on the map').toContainText('West race');
      await game.press('Escape');
      await go(game, 'West race', text('races.button.routeTip'));
      await expect.poll(() => starts(game), { message: 'the start of the route, more than the 50 m of the setting away' }).toEqual([1, 1]);
      await game.press('Delete');
      await expect.poll(() => starts(game), { message: 'the destination is cleared: dropped' }).toEqual([0, 0]);
      // the player is at the start of this one: the route ends at once, the start stays
      await go(game, 'Street race', text('races.button.routeTip'));
      await game.press('KeyM');
      await game.until('arrived', (vt) => !vt.nav.mapOpen && !vt.nav.state.destination);
      await expect(prompt(game)).toContainText('Street race');
      await game.press('Enter');
      await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
      await game.driveUntil('the car reaches the finish', 120, (vt) => vt.races.run?.summary);
      await game.vt((vt) => vt.races.abort(''));
      await game.vt((vt) => vt.placeCar(420, -20, -Math.PI / 2));
      await game.page.waitForTimeout(300);
      expect(await starts(game), 'after the race').toEqual([0, 0]);
      await expect(prompt(game)).toBeHidden();
    });

    test('a teleport to a start shows it until the player goes away; Start puts the vehicle on the line', async ({ game }) => {
      await without(game, { x: -590, y: 200 });
      await openAllRaces(game);
      await go(game, 'West race', text('races.button.teleportTip'));
      await expect(prompt(game)).toContainText('West race');
      await expect.poll(() => starts(game)).toEqual([1, 1]);
      await game.drive({ x: 420, y: 20, heading: 90 });
      await expect(prompt(game), 'at the start of the other race').toBeHidden();
      expect(await starts(game), '120 m away: still chosen').toEqual([1, 1]);
      await game.vt((vt) => vt.placeCar(620, -20, -Math.PI / 2));
      await expect.poll(() => starts(game), { message: 'more than 200 m away: dropped' }).toEqual([0, 0]);
      // (the list is still open there)
      await game.openMap();
      await go(game, 'Street race', text('races.button.startTip', { name: 'Street race' }));
      await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
      await game.vt((vt) => vt.races.abort(''));
      await game.page.waitForTimeout(300);
      expect(await starts(game), 'the race has ended').toEqual([0, 0]);
      await expect(prompt(game)).toBeHidden();
    });
  });

  test('"This area": the list follows the map, a picked race does not change it, and off shows every race', async ({ game }) => {
    // at 1 m per pixel the map shows 1280 x 720 m
    game.addRace({ id: 'west', name: 'West race', start: gate(-600), checkpoints: [], finish: gate(-560) });
    game.addRace({ id: 'east', name: 'East race', start: gate(600), checkpoints: [], finish: gate(800) });
    game.addRace({ id: 'east-2', name: 'East two', start: gate(650), checkpoints: [], finish: gate(690) });
    game.addRace({ id: 'empty', name: 'Without start', start: undefined, checkpoints: [], finish: undefined });
    await game.open({ x: 420, y: 320 });
    const view = () => game.vt((vt) => [vt.nav.map.state.cx, vt.nav.map.state.cz, vt.nav.map.state.mpp]) as Promise<number[]>;
    const show = (x: number, y = 0, mpp = 1) => game.openMap(x, y, mpp);
    /** Longer than the list waits before it follows the map. */
    const wait = () => game.page.waitForTimeout(800);
    await openRaces(game, 700);
    await expect(areaBox(game), 'on by default').toBeChecked();
    await expect(rows(game), 'a race without a start stays').toHaveText([/East race/, /East two/, /Without start/]);
    expect(await view(), 'the map leads').toEqual([700, 0, 1]);
    await expect(game.page.locator('.map-races-button'), 'the button counts all races').toHaveText(text('races.panel.titleCount', { count: 4 }));
    // the player drags the map to the west, and zooms out with the wheel
    await drag(game, [900, -200], [1300, -200]);
    await drag(game, [500, -200], [1000, -200]);
    await drag(game, [0, -200], [500, -200]);
    await expect(rows(game)).toHaveText([/West race/, /Without start/]);
    const middle = await game.mapPoint(-700, -200);
    await game.page.mouse.move(middle.x, middle.y);
    for (let i = 0; i < 4; i++) await game.page.mouse.wheel(0, 200);
    await expect(rows(game)).toHaveCount(4);
    // typing goes on while the list changes
    const search = list(game).locator('.race-search');
    await show(700);
    await expect(rows(game)).toHaveCount(3);
    await search.fill('east');
    await expect(rows(game)).toHaveText([/East race/, /East two/]);
    await show(-600);
    await expect(rows(game)).toHaveCount(0);
    await expect(list(game)).toContainText(text('races.list.noAreaMatch'));
    await expect(search).toBeFocused();
    await search.pressSequentially('xyz');
    await expect(list(game), 'no such race anywhere').toContainText(text('races.list.noMatchPlaces', { query: 'eastxyz' }));
    await search.fill('');
    await expect(rows(game)).toHaveText([/West race/, /Without start/]);
    // a picked race moves the map, not the list, also when its box closes
    await show(700);
    await expect(rows(game)).toHaveCount(3);
    await rows(game).filter({ hasText: 'East two' }).locator('.race-title').click();
    await expect.poll(async () => (await view())[0], { message: 'the map shows the course' }).not.toBe(700);
    const fitted = await view();
    await wait();
    await expect(rows(game)).toHaveText([/East race/, /East two/, /Without start/]);
    await game.press('Escape');
    await expect(list(game).locator('.race-picked')).toBeHidden();
    await wait();
    await expect(rows(game)).toHaveCount(3);
    expect(await view()).toEqual(fitted);
    // the player moves it again
    await show(-600);
    await expect(rows(game)).toHaveText([/West race/, /Without start/]);
    // off: every race, and the map shows them; on: those on screen
    await areaBox(game).focus();
    await game.press('Space');
    await expect(rows(game)).toHaveCount(4);
    await expect(areaBox(game)).toBeFocused();
    expect(await view(), 'the map shows the page').not.toEqual([-600, 0, 1]);
    await show(-600);
    await wait();
    await expect(rows(game), 'the list no longer follows').toHaveCount(4);
    await game.press('Space');
    await expect(rows(game)).toHaveCount(2);
    // the map opens again, at the player
    await game.vt((vt) => vt.nav.toggleMap());
    await game.vt((vt) => vt.nav.toggleMap());
    await expect(rows(game)).toHaveCount(3);
  });

  test('races by place: the search finds towns, says what a race does there, and the canton filter leaves the area', async ({ game }) => {
    const base = game.addRace({ id: 'mine-east', name: 'My race', start: gate(600), checkpoints: [], finish: gate(800) });
    const at = (town: string, canton: string) => ({ town, canton, country: 'CH' });
    const [north, south, lake] = [at('Nordstädt', 'ZH'), at('Südwil (BE)', 'BE'), at('Seedorf', 'BE')];
    const others = [
      { doc: { ...base, id: 's-past', name: 'Past it' }, places: { start: lake, finish: south, gates: [lake, north, south] } },
      { doc: { ...base, id: 's-to', name: 'To it' }, places: { start: south, finish: north, gates: [south, north] } },
      { doc: { ...base, id: 's-from', name: 'From it' }, places: { start: north, finish: lake, gates: [north, lake] } },
      { doc: { ...base, id: 's-lake', name: 'At the lake', start: gate(-600), finish: gate(-560) }, places: { start: lake, gates: [lake] } },
      { doc: { ...base, id: 's-none', name: 'No place' } },
    ];
    await game.open({ x: 420, y: 320 });
    await openRaces(game, 700, 0, 1);
    const canton = list(game).locator('.race-region');
    const roles = list(game).locator('.race-roles button:visible');
    const search = list(game).locator('.race-search');
    await game.vt((vt, all) => {
      vt.raceMap.host.tabs = () => [{ id: 'others', title: 'Public races', content: document.createElement('div'), races: () => ((window as { noRaces?: boolean }).noRaces ? [] : all.map((r: object) => ({ ...r, start() {}, goToStart() {} }))) }];
      vt.raceMap.render();
    }, others);
    await list(game).getByRole('tab', { name: 'Public races' }).click();
    await areaBox(game).check();
    // a town: without accents, the starts first, and the area lets go
    await expect(search).toHaveAttribute('placeholder', text('races.list.searchPlaces'));
    await search.fill('nordstad');
    await expect(roles, 'not yet a town').toHaveCount(0);
    await expect(areaBox(game)).toBeChecked();
    await search.fill('nordstadt');
    await expect(areaBox(game)).not.toBeChecked();
    const [starts, ends, through] = [text('races.place.start'), text('races.place.finish'), text('races.place.through')];
    await expect(rows(game)).toHaveText([new RegExp(`From it.*${starts}`), new RegExp(`To it.*${ends}`), new RegExp(`Past it.*${through}`)]);
    await expect(roles).toHaveText([`${text('races.place.all')} 3`, `${starts} 1`, `${ends} 1`, `${through} 1`]);
    // (Space is also a key of the map)
    const view = () => game.vt((vt) => [vt.nav.map.state.cx, vt.nav.map.state.cz]) as Promise<number[]>;
    await roles.nth(2).focus();
    await game.page.keyboard.press('Space');
    await expect(rows(game)).toHaveText([/To it/]);
    await expect(roles.nth(2)).toHaveAttribute('aria-pressed', 'true');
    await expect(roles.nth(2), 'the focus stays').toBeFocused();
    // two towns, and none
    await search.fill('sudwil seedorf');
    await expect(rows(game)).toHaveText([/Past it/]);
    await expect(roles).toHaveCount(0);
    // the end of the search brings the area back, also from the other list; a town on the way to a name does not count
    await search.fill('');
    await expect(areaBox(game)).toBeChecked();
    const before = await view();
    await search.pressSequentially('Seedorf by night');
    await game.page.waitForTimeout(700);
    await expect(areaBox(game), 'only typed over').toBeChecked();
    expect(await view()).toEqual(before);
    // what the player does before the pause stays, and a search that goes on keeps the area off
    await search.fill('seedorf');
    await rows(game).first().locator('.race-link').click();
    await expect(areaBox(game)).not.toBeChecked();
    await expect(list(game).locator('.race-picked')).toBeVisible();
    await search.fill('seedorf sudwil');
    await game.page.waitForTimeout(700);
    await expect(areaBox(game)).not.toBeChecked();
    await search.fill('');
    await expect(areaBox(game)).toBeChecked();
    // the end of a search takes the map on screen, also after a click on a race, and leaves it where it is
    await expect.poll(() => game.vt((vt) => { const b = vt.raceMap.area.box; return b ? Math.round((b.minX + b.maxX) / 2 - vt.nav.map.state.cx) : undefined; }), 'the area is the map on screen').toBe(0);
    const there = await view();
    await game.page.waitForTimeout(700);
    expect(await view()).toEqual(there);
    // the box wins over the pause
    await search.fill('seedorf');
    await areaBox(game).uncheck();
    await areaBox(game).check();
    await game.page.waitForTimeout(700);
    await expect(areaBox(game)).toBeChecked();
    await search.fill('');
    await list(game).getByRole('tab', { name: text('races.tab.mine') }).click();
    await search.fill('seedorf');
    await game.page.waitForTimeout(700);
    await list(game).getByRole('tab', { name: 'Public races' }).click();
    await expect(areaBox(game), 'the search was there before the list').not.toBeChecked();
    await expect(rows(game)).toHaveCount(3);
    await search.fill('');
    await expect(areaBox(game)).toBeChecked();
    // the canton
    await expect(canton.locator('option')).toHaveText([text('races.filter.canton'), 'Bern (4)', 'Zurich (3)']);
    await canton.selectOption('BE');
    await expect(areaBox(game)).not.toBeChecked();
    await expect(rows(game)).toHaveText([/Past it/, /To it/, /From it/, /At the lake/]);
    await canton.selectOption('ZH');
    await expect(rows(game)).toHaveCount(3);
    // it stays while the host loads its list again
    const reload = (empty: boolean) => game.vt((vt, none) => (((window as { noRaces?: boolean }).noRaces = none), vt.raceMap.render()), empty);
    await reload(true);
    await expect(rows(game)).toHaveCount(0);
    await reload(false);
    await expect(rows(game)).toHaveCount(3);
    await expect(canton).toHaveValue('ZH');
    // races that come after the search: the map goes to them
    await canton.selectOption('');
    await areaBox(game).check();
    await game.openMap(700, 0, 1);
    await list(game).getByRole('tab', { name: text('races.tab.mine') }).click();
    await search.fill('Seedorf');
    await reload(true);
    await list(game).getByRole('tab', { name: 'Public races' }).click();
    await game.page.waitForTimeout(700);
    const waiting = await view();
    await reload(false);
    await expect(areaBox(game)).not.toBeChecked();
    expect(await view(), 'the map shows them').not.toEqual(waiting);
    await search.fill('');
    await areaBox(game).uncheck();
    // a choice before the races are there stays
    await search.fill('');
    await list(game).getByRole('tab', { name: text('races.tab.mine') }).click();
    await search.fill('Seedorf');
    await reload(true);
    await list(game).getByRole('tab', { name: 'Public races' }).click();
    await areaBox(game).check();
    await reload(false);
    await expect(rows(game)).not.toHaveCount(0);
    await expect(areaBox(game)).toBeChecked();
    await search.fill('');
    await areaBox(game).uncheck();
    // it belongs to its list
    await list(game).getByRole('tab', { name: text('races.tab.mine') }).click();
    await expect(canton.locator('option'), 'the one own race').toHaveText([text('races.filter.canton'), 'Bern (1)']);
    await expect(rows(game)).toHaveCount(1);
  });

  test('own races by place: town and canton without publishing, also of a race that is not on screen, and after a gate moved', async ({ game }) => {
    // (the test map is in the canton of Bern; the other race starts far outside of it, in a big town)
    const far = { x: 82_000, z: -47_000, yaw: 0 };
    game.addRace({ id: 'near', name: 'Near race', start: gate(600), checkpoints: [], finish: gate(800) });
    game.addRace({ id: 'far', name: 'Far race', start: far, checkpoints: [], finish: { ...far, z: far.z + 300 } });
    let borders = 0;
    game.page.on('request', (r) => void (/municipalities-data|race-places-at/.test(r.url()) && borders++));
    await game.open({ x: 420, y: 320 });
    await game.openMap(700, 0, 1);
    expect(borders, 'the borders are not loaded before the list shows').toBe(0);
    await openRaces(game, 700, 0, 1);
    const canton = list(game).locator('.race-region');
    const search = list(game).locator('.race-search');
    const all = text('races.filter.canton');
    await expect(canton.locator('option'), 'of all races').toHaveText([all, 'Bern (1)', 'Zurich (1)']);
    expect(borders).toBeGreaterThan(0);
    await expect(areaBox(game)).toBeChecked();
    await expect(rows(game), 'on screen').toHaveText([/Near race/]);
    await canton.selectOption('ZH');
    await expect(areaBox(game), 'a canton leaves the area').not.toBeChecked();
    await expect(rows(game)).toHaveText([/Far race/]);
    await canton.selectOption('');
    await areaBox(game).check();
    await search.fill('zurich');
    await expect(areaBox(game), 'and so does a town').not.toBeChecked();
    await expect(rows(game)).toHaveText([new RegExp(`Far race.*${text('races.place.start')}`)]);
    // the whole race moves beside the other one
    await edit(game);
    await game.vt((vt, [start, finish]) => {
      const e = vt.races.editor;
      e.move(start!.x, start!.z, 0, { kind: 'start' });
      e.move(finish!.x, finish!.z, 0, { kind: 'finish' });
    }, [gate(600, 60), gate(800, 60)]);
    await button(game, text('races.button.save')).click();
    await game.until('saved', (vt) => !vt.races.editor.dirty);
    await list(game).getByRole('button', { name: text('races.button.stopEditingTip') }).click();
    await expect(canton.locator('option')).toHaveText([all, 'Bern (2)']);
    await expect(rows(game), 'the town has no race any more').toHaveCount(0);
    await search.fill('');
    await canton.selectOption('BE');
    await expect(rows(game)).toHaveText([/Far race/, /Near race/]);
  });

  test('"This area" in the list of a host: off at first, a choice of its own, and with it on the map leads', async ({ game }) => {
    const mine = game.addRace({ id: 'mine-east', name: 'My race', start: gate(600), checkpoints: [], finish: gate(800) });
    const others = [
      { ...mine, id: 's-west', name: 'Public west', start: gate(-600), finish: gate(-560) },
      { ...mine, id: 's-east', name: 'Public east', start: gate(650), finish: gate(690) },
      { ...mine, id: 's-none', name: 'Public without start', start: undefined, finish: undefined },
    ];
    await game.open({ x: 420, y: 320 });
    const view = () => game.vt((vt) => [vt.nav.map.state.cx, vt.nav.map.state.cz, vt.nav.map.state.mpp]) as Promise<number[]>;
    const tab = (name: string) => list(game).getByRole('tab', { name }).click();
    await openRaces(game, -700, -700, 0.5);
    await expect(rows(game)).toHaveCount(0);
    await expect(list(game)).toContainText(text('races.list.noneInArea'));
    await game.vt((vt, docs) => {
      vt.raceMap.host.tabs = () => [{ id: 'others', title: 'Public races', content: document.createElement('div'), races: () => docs.map((doc: unknown) => ({ doc, start() {}, goToStart() {} })) }];
      vt.raceMap.render();
    }, others);
    // off: every race, and the map goes to them
    await tab('Public races');
    await expect(areaBox(game), 'off by default').not.toBeChecked();
    await expect(rows(game)).toHaveText([/Public west/, /Public east/, /Public without start/]);
    expect(await view(), 'the map shows the page of the tab').not.toEqual([-700, -700, 0.5]);
    // on: those that start on the map on screen; one without a start is not among them
    await game.openMap(700, 0, 1);
    await areaBox(game).check();
    await expect(rows(game)).toHaveText([/Public east/]);
    await game.openMap(-600, 0, 1);
    await expect(rows(game), 'the list follows the map').toHaveText([/Public west/]);
    await game.openMap(-700, -700, 0.5);
    await expect(rows(game)).toHaveCount(0);
    await expect(list(game)).toContainText(text('races.list.noneInArea'));
    // each list keeps its own choice
    await tab(text('races.tab.mine'));
    await expect(areaBox(game), 'my races: on').toBeChecked();
    await game.openMap(700, 0, 1);
    await expect(rows(game)).toHaveText([/My race/]);
    await areaBox(game).uncheck();
    await game.openMap(-600, 0, 1);
    await tab('Public races');
    await expect(areaBox(game), 'the list of the host: still on').toBeChecked();
    await expect(rows(game)).toHaveText([/Public west/]);
    expect(await view(), 'the map stays where it is').toEqual([-600, 0, 1]);
    // closed and opened again: the choices stay
    await game.page.locator('.map-races-button').click();
    await game.page.locator('.map-races-button').click();
    await expect(areaBox(game), 'my races: still off').not.toBeChecked();
    await tab('Public races');
    await expect(areaBox(game)).toBeChecked();
    await areaBox(game).uncheck();
    await expect(rows(game)).toHaveCount(3);
  });

  for (const others of [0, 20])
    test(`a picked race shows its whole course on the map, only to look at (${others} other races in the list)`, async ({ game }) => {
      game.addRace({ id: 'long', name: 'Long race', start: gate(150), checkpoints: [gate(400)], finish: gate(660) });
      game.addRace({ id: 'round', name: 'Round race', kind: 'circuit', laps: 2, start: gate(420), checkpoints: [gate(500)], finish: undefined });
      for (let i = 0; i < others; i++) game.addRace({ id: `z-${i}`, name: `Z ${i}` });
      await game.open({ x: 420, y: 15 });
      await openAllRaces(game, -700, -700, 0.5);
      /** Yellow of the course's checkpoints and line within a few pixels of a place. */
      const yellow = async (x: number, y: number) => {
        const p = await game.mapPoint(x, y);
        return game.page.evaluate(([px, py]) => {
          const canvas = document.elementFromPoint(px, py) as HTMLCanvasElement;
          if (!(canvas instanceof HTMLCanvasElement)) return -1;
          const box = canvas.getBoundingClientRect();
          const k = canvas.width / box.width;
          const d = canvas.getContext('2d')!.getImageData((px - box.left - 12) * k, (py - box.top - 12) * k, 24 * k, 24 * k).data;
          let n = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i]! > 200 && d[i + 1]! > 160 && d[i + 2]! < 90) n++;
          return n;
        }, [p.x, p.y] as const);
      };
      const inView = async (x: number) => {
        const p = await game.mapPoint(x, 20);
        const panel = (await list(game).boundingBox())!;
        return (p.x > panel.x + panel.width || p.y > panel.y + panel.height) && p.x > 0 && p.x < 1280 && p.y > 0 && p.y < 720;
      };
      await rows(game).filter({ hasText: 'Long race' }).locator('.race-title').click();
      for (const x of [150, 400, 660]) await expect.poll(() => inView(x), { message: `${x} is in view, not behind the panel` }).toBe(true);
      await expect.poll(() => yellow(400, 20), { message: 'the checkpoint is on the map' }).toBeGreaterThan(20);
      // a drag on the checkpoint moves the map, not the race
      const before = await game.mapPoint(400, 20);
      await drag(game, [400, 20], [400, -40]);
      expect((await game.mapPoint(400, 20)).y, 'the map moved').toBeGreaterThan(before.y + 10);
      expect(await game.vt((vt) => [vt.races.editor, vt.races.race('long').checkpoints[0].z])).toEqual([undefined, -20]);
      await rows(game).filter({ hasText: 'Round race' }).locator('.race-title').click();
      await expect.poll(() => yellow(500, 20), { message: 'the course of the other race' }).toBeGreaterThan(20);
      await game.press('Escape');
      await expect(list(game).locator('.race-picked')).toBeHidden();
      await expect.poll(() => yellow(500, 20), { message: 'the course goes with the box' }).toBe(0);
    });

  test('a race picked and copied before it is here: its course comes later, once, and nothing is lost', async ({ game }) => {
    const long = game.addRace({ id: 'long', name: 'Long race', start: gate(150), checkpoints: [gate(400)], finish: gate(660) });
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await game.page.route('**/api/user/races/long', async (route) => {
      await held;
      await route.continue();
    });
    await game.open({ x: 420, y: 320 });
    await openAllRaces(game, -700, -700, 0.5);
    const view = () => game.vt((vt) => [vt.nav.map.state.cx, vt.nav.map.state.mpp].map(Math.round)) as Promise<number[]>;
    await rows(game).locator('.race-title').click();
    await expect(list(game).locator('.race-picked')).toContainText('Long race');
    const before = await view();
    await list(game).locator('.race-picked').getByRole('button', { name: text('races.button.duplicateTip') }).click();
    expect(game.saved('races')).toHaveLength(1);
    release();
    await expect(rows(game), 'the copy').toHaveCount(2);
    await expect.poll(view, { message: 'the map shows the course' }).not.toEqual(before);
    const fitted = await view();
    const copy = game.saved<RaceDoc>('races').find((r) => r.id !== 'long')!;
    expect([copy.checkpoints, copy.finish]).toEqual([long.checkpoints, long.finish]);
    // the player moves the map; a later change of the list leaves it there
    await drag(game, [400, 20], [400, -60]);
    const moved = await game.vt((vt) => Math.round(vt.nav.map.state.cz));
    await list(game).locator('.race-picked').getByRole('button', { name: text('races.button.duplicateTip') }).click();
    await expect(rows(game)).toHaveCount(3);
    expect(await game.vt((vt) => Math.round(vt.nav.map.state.cz))).toBe(moved);
    expect(await view()).toEqual(fitted);
  });

  test('a row has start, teleport and route; the box has all actions, also for the keyboard, far down the list', async ({ game }) => {
    for (let i = 1; i <= 20; i++) game.addRace({ id: `race-${String(i).padStart(2, '0')}`, name: `Race ${String(i).padStart(2, '0')}` });
    await game.open({ x: 420, y: 320 });
    await openAllRaces(game);
    const go = [text('races.button.startTip', { name: 'Race 20' }), text('races.button.teleportTip'), text('races.button.routeTip')];
    const labels = (buttons: ReturnType<typeof rows>) => buttons.evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') ?? b.textContent));
    await game.vt((vt) => {
      vt.raceMap.host.raceButtons = () => [{ label: 'Publish', onClick() {} }, { label: 'Copy link', place: 'box', onClick() {} }];
      vt.raceMap.render();
    });
    const last = rows(game).last();
    await expect.poll(() => labels(last.locator('.race-actions button')), { message: 'the row' }).toEqual(go);
    const name = last.getByRole('button', { name: 'Race 20', exact: true });
    await expect(name).toHaveAttribute('aria-expanded', 'false');
    await name.focus();
    await game.press('Enter');
    const box = list(game).locator('.race-picked');
    await expect(box, 'the focus goes with the box').toBeFocused();
    await expect(box).toBeInViewport();
    await expect(name).toHaveAttribute('aria-expanded', 'true');
    await expect(last).toHaveClass(/picked/);
    await expect.poll(() => labels(box.locator('.race-actions button'))).toEqual([...go, text('races.board.openTip'), 'Publish', 'Copy link', text('races.button.duplicateTip'), text('races.button.editTip'), text('races.button.deleteTip')]);
    // drawn again, the focus stays on its control
    await box.getByRole('button', { name: text('races.button.duplicateTip') }).focus();
    await game.vt((vt) => vt.raceMap.render());
    await expect(box.getByRole('button', { name: text('races.button.duplicateTip') })).toBeFocused();
    await game.press('Escape');
    await expect(box).toBeHidden();
    await expect(name, 'the focus is back on the name').toBeFocused();
    await expect(name).toBeInViewport();
    await game.press('Space');
    await expect(box).toBeVisible();
    await name.click();
    await expect(box, 'a second click on the name closes it').toBeHidden();
    await (await openBox(game, 'Race 01')).getByRole('button', { name: text('races.board.openTip') }).click();
    await expect(game.page.getByRole('dialog', { name: text('races.board.title', { name: 'Race 01' }) })).toBeVisible();
  });

  test('a race of another player: the same row, "All times" in its box, and why it cannot start', async ({ game }) => {
    const far = game.addRace({ id: 'far', name: 'Far race' });
    await game.open({ x: 420, y: 320 });
    await openRaces(game);
    await game.vt((vt, doc) => {
      const actions = { start() {}, goToStart() {} };
      const none = { ...doc, id: 'none', name: 'No map race', start: undefined };
      vt.raceMap.host.tabs = () => [{ id: 'others', title: 'Others', content: document.createElement('div'), races: () => [{ doc, ...actions }, { doc: none, ...actions, buttons: [{ label: 'No map', title: 'This race has no map', disabled: true, onClick() {} }] }] }];
      vt.raceMap.render();
    }, far);
    await list(game).getByRole('tab', { name: 'Others' }).click();
    await expect(rows(game).first().locator('.race-actions button')).toHaveCount(3);
    const none = rows(game).filter({ hasText: 'No map race' });
    await expect(none.getByRole('button', { name: text('races.button.startTip', { name: 'No map race' }) })).toHaveCount(0);
    await expect(none, 'the row says why').toContainText('This race has no map');
    const box = await openBox(game, 'No map race');
    await expect(box.locator('.race-why')).toHaveText('This race has no map');
    await expect(box.getByRole('button', { name: 'No map' })).toBeDisabled();
    await (await openBox(game, 'Far race')).getByRole('button', { name: text('races.board.openTip') }).click();
    await expect(game.page.getByRole('dialog', { name: text('races.board.title', { name: 'Far race' }) })).toBeVisible();
  });

  test("an own race in a host's tab has the buttons of My races, for the saved race; others and one whose saved race is gone have the host's", async ({ game }) => {
    const mine = game.addRace({ id: 'mine', name: 'My race' });
    await game.open({ x: 420, y: 320 });
    await openRaces(game);
    await game.vt((vt, doc) => {
      const w = window as unknown as { version: number; asked: unknown[]; own: string; public: string[] };
      Object.assign(w, { version: 1, asked: [], own: 'mine', public: [] });
      // the published course ends elsewhere than the saved one
      const copy = (id: string, name: string, x: number) => ({ doc: { ...doc, id, name, start: { ...doc.start!, x }, checkpoints: [] }, start: () => w.asked.push(`start ${id}`), goToStart: () => w.asked.push(`go ${id}`), buttons: [{ icon: 'link', label: 'Copy link', onClick() {} }] });
      const { host } = vt.raceMap;
      host.raceButtons = (race: { id: string; race: { id: string } }) => [{ label: 'Publish', place: 'first', disabled: true, title: 'Not now', onClick() {} }, { icon: 'link', label: 'Copy link', onClick: () => w.asked.push(`link ${race.id} ${race.race.id}`) }];
      host.isPublic = (race: { id: string }) => w.public.includes(race.id);
      host.tabs = () => [{ id: 'public', title: 'Public', content: document.createElement('div'), races: () => [{ ...copy(`s-mine-${w.version}`, 'My race', 440), ownRace: w.own }, copy('s-other', 'Other race', 480), { ...copy('s-gone', 'Gone race', 520), ownRace: 'gone' }] }];
      vt.raceMap.render();
    }, mine);
    const tab = (name: string) => list(game).getByRole('tab', { name });
    const box = list(game).locator('.race-picked');
    const labels = () => box.locator('.race-actions button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label') ?? b.textContent));
    const asked = () => game.vt(() => (window as unknown as { asked: string[] }).asked.splice(0));
    // the box of "My races" is the pattern
    await openBox(game, 'My race');
    await expect.poll(labels).toContain('Copy link');
    const pattern = await labels();
    expect(pattern.slice(-3)).toEqual([text('races.button.duplicateTip'), text('races.button.editTip'), text('races.button.deleteTip')]);
    const others = (name: string) => [text('races.button.startTip', { name }), ...pattern.slice(1, 4), 'Copy link'];
    await tab('Public').click();
    await openBox(game, 'My race');
    // (what "Delete" does is said in other words there)
    const inTab = [...pattern.slice(0, -1), `${text('races.button.deleteTip')} ${text('races.button.deletePublicTip')}`];
    await expect.poll(labels, 'the same buttons, each once').toEqual(inTab);
    await expect(box.locator('.race-why'), 'a disabled action does not say why the race cannot start').toHaveCount(0);
    for (const name of ['Other race', 'Gone race']) {
      await openBox(game, name);
      expect(await labels(), name).toEqual(others(name));
    }
    // a click on its flag; the host's actions get the saved race, Start and teleport are those of the published one
    await box.getByRole('button', { name: text('races.button.closeBox') }).click();
    // (the flag stands under the list's panel, not behind it)
    await game.openMap(530, 180, 1);
    const flag = await game.mapPoint(440, 20);
    await game.page.mouse.click(flag.x, flag.y);
    await expect.poll(labels).toEqual(inTab);
    await box.getByRole('button', { name: 'Copy link' }).click();
    await box.getByRole('button', { name: text('races.button.startTip', { name: 'My race' }) }).click();
    await box.getByRole('button', { name: text('races.button.teleportTip') }).click();
    expect(await asked()).toEqual(['link mine mine', 'start s-mine-1', 'go s-mine-1']);
    // the host publishes an update, under another id: the box stays
    await game.vt((vt) => (((window as unknown as { version: number }).version = 2), vt.raceMap.render()));
    await expect(box).toHaveAttribute('data-race', 's-mine-2');
    // edit: the saved race; closed, the player is back on the tab
    await box.getByRole('button', { name: text('races.button.editTip') }).click();
    await game.until('the editor is open', (vt) => vt.races.editor);
    expect([(await edited(game)).id, (await edited(game)).checkpoints.length]).toEqual(['mine', 2]);
    await list(game).getByRole('button', { name: text('races.button.stopEditingTip') }).click();
    await expect(tab('Public')).toHaveAttribute('aria-selected', 'true');
    await expect(rows(game)).toHaveCount(3);
    // a copy stands in "My races", also when that list shows another part of the map and has a filter: the player goes there
    const copyName = text('races.list.copyName', { name: 'My race' });
    await tab(text('races.tab.mine')).click();
    await list(game).locator('.race-area input').check();
    await tab('Public').click();
    await openBox(game, 'My race');
    await game.openMap(6000, 6000, 1);
    await game.vt((vt) => (vt.raceMap.timeFilter.value = 'gt10'));
    await box.getByRole('button', { name: text('races.button.duplicateTip') }).click();
    await expect(tab(text('races.tab.mine'))).toHaveAttribute('aria-selected', 'true');
    await expect(box).toContainText(copyName);
    await expect(rows(game).filter({ hasText: copyName })).toHaveCount(1);
    // delete asks once more and takes the saved race; the published one stays, with the host's buttons
    const saved = () => game.saved<RaceDoc>('races').map((r) => r.id);
    await tab('Public').click();
    await openBox(game, 'My race');
    const del = box.getByRole('button', { name: inTab.at(-1)! });
    const really = box.getByRole('button', { name: text('races.button.reallyDelete') });
    await expect(box.locator('.race-why')).toHaveCount(0);
    await del.click();
    await expect(box.locator('.race-why'), 'the question says that the public race stays').toHaveText(inTab.at(-1)!);
    // the question is for this saved race: not for another one that the host names meanwhile, nor after another tab
    const other = saved().find((id) => id !== 'mine')!;
    const own = (id: string) => game.vt((vt, race) => (((window as unknown as { own: string }).own = race), vt.raceMap.render()), id);
    await own(other);
    await expect(really).toHaveCount(0);
    await own('mine');
    await expect(really).toHaveCount(0);
    await del.click();
    await expect(really).toBeVisible();
    await tab(text('races.tab.mine')).click();
    await tab('Public').click();
    await openBox(game, 'My race');
    await expect(really).toHaveCount(0);
    // in "My races" the host says which race is public
    await tab(text('races.tab.mine')).click();
    await game.vt((vt) => (((window as unknown as { public: string[] }).public = ['mine']), vt.raceMap.render()));
    await rows(game).filter({ hasNotText: copyName }).locator('.race-link').click();
    await expect(del).toBeVisible();
    await tab('Public').click();
    await openBox(game, 'My race');
    await del.click();
    expect(saved()).toContain('mine');
    await box.getByRole('button', { name: text('races.button.reallyDelete') }).click();
    await expect.poll(saved).not.toContain('mine');
    await expect.poll(labels).toEqual(others('My race'));
    await expect(rows(game)).toHaveCount(3);
    expect(await game.vt((vt) => vt.raceMap.pageRaces().map((r: { id: string }) => r.id)), 'its flag too').toContain('s-mine-2');
  });

  test("an own race without a start: a host's disabled button gives no reason in its row or box", async ({ game }) => {
    game.addRace({ id: 'empty', name: 'Without start', start: undefined, checkpoints: [], finish: undefined });
    await game.open({ x: 420, y: 320 });
    await openAllRaces(game);
    await game.vt((vt) => {
      vt.raceMap.host.raceButtons = () => [{ label: 'Publish', title: 'Publishing is off', disabled: true, onClick() {} }];
      vt.raceMap.render();
    });
    const box = await openBox(game);
    await expect(box.getByRole('button', { name: 'Publish' }), 'the button is there').toBeDisabled();
    await expect(rows(game)).not.toContainText('Publishing is off');
    await expect(box.locator('.race-why')).toHaveCount(0);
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
    await (await game.settings(text('settings.tab.graphics'))).locator('#opt-trees').uncheck();
    await game.press('Escape');
    await expect(run(game)).toContainText(text('races.run.treesOff'));
    await game.hold('KeyW', 'the car reaches the finish', (vt) => vt.races.run?.summary);
    await expect.poll(() => results(game)?.classes, { message: 'a time without trees' }).toBeTruthy();
    expect(results(game)!.best, 'none with trees').toBeUndefined();
    await game.press('Backspace', 'Enter');
    await openRaces(game);
    await expect(rows(game).getByRole('img', { name: text('races.marker.carNoTrees') }).first()).toBeVisible();
  });

  test('"Test here" drives from the chosen checkpoint or ramp without counting, and a ramp boosts', async ({ game }) => {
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

  test('F3 in a test drive: car, motorbike, go-kart; each starts from the chosen checkpoint, and the editor stays', async ({ game }) => {
    game.addRace({ id: 'round', name: 'Round race', kind: 'circuit', laps: 2, finish: undefined });
    await game.open({ x: 420, y: 15 });
    await openRaces(game);
    await edit(game);
    await game.vt((vt) => vt.races.editor.select({ kind: 'checkpoint', index: 1 }));
    await button(game, text('races.button.testFromHere')).click();
    await game.until('the test drive with the car', (vt) => vt.races.racing && vt.races.run.vehicle === 'car');
    const place = () => game.vt((vt) => ({ next: vt.races.run.run.next, x: Math.round(vt.driving.x), counts: vt.races.run.counts, editing: vt.races.editor.race.id }));
    const first = await place();
    expect(first).toMatchObject({ counts: false, editing: 'round' });
    for (const vehicle of ['bike', 'kart', 'car']) {
      // away from the place where the test began
      await game.hold('KeyW', 'some metres driven', (vt) => vt.races.run.elapsed > 1);
      await game.press('F3');
      await game.until(`the test starts again with the ${vehicle}`, (vt, v) => vt.races.run?.vehicle === v && vt.races.run.elapsed === undefined, vehicle);
      const now = await place();
      expect({ ...now, x: 0 }, `with the ${vehicle}`).toEqual({ ...first, x: 0 });
      expect(Math.abs(now.x - first.x), `the ${vehicle} starts at the same place`).toBeLessThan(3);
    }
    await game.openMap(530, -60, 0.8);
    await expect(list(game).locator('.race-edit')).toBeVisible();
    expect(game.saved('results'), 'not counted').toEqual([]);
  });

  test('gates on a bridge and in a tunnel are passed on the road, not on what is above or below', async ({ game }) => {
    for (const [id, y, from, middle, to] of [['bridge', -600, -40, 50, 100], ['tunnel', 600, -250, -200, -170]] as const) {
      game.addRace({ id, name: id, start: gate(from, y), checkpoints: [gate(middle, y)], finish: gate(to, y) });
    }
    for (const [id, y, from] of [['bridge', -600, -40], ['tunnel', 600, -250]] as const) {
      await game.open({ x: from, y: y - 5 });
      await expect(prompt(game)).toContainText(id);
      await game.press('Enter');
      await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
      await game.driveUntil(`the finish of the ${id} race`, 80, (vt) => vt.races.run?.summary);
      await expect.poll(() => game.saved<{ id: string }>('results').map((r) => r.id)).toContain(id);
    }
  });

  test('a time of another build of the map is marked, and a changed course starts the times again', async ({ game }) => {
    game.addRace({ id: 'street', name: 'Street race' });
    // a run on other roads than the test map's build has
    game.addResults('street', ['player-1', 30, { '2600-1200': { roads: 'aaaa' } }]);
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
