/** A paste into the game on an invented map, without a page: what it does to the player, and when it does nothing. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { LV95 } from '../../tools/lib/crs.ts';
import { PLACE_KINDS, PLACES_FORMAT, type Place } from '../../tools/map/world/nav-format.ts';
import { makeGamePaste, type GamePasteHost } from './game-paste.ts';
import { t } from './locale.ts';
import { checkPlaces, PlaceIndex } from './places.ts';
import { PluginHost, type PastedText } from './plugins.ts';
import type { Arrival } from './teleport.ts';

const k = (kind: (typeof PLACE_KINDS)[number]) => PLACE_KINDS.indexOf(kind);
const places: Place[] = [
  ['Örlau', k('town'), 3000, 0, 5],
  ['Lake Road', k('street'), 800, 0, 300, 'Örlau'],
  ['Lake Road', k('street'), -400, 0, 300, 'Westau'],
];
const country: Place[] = [['Fernwald', k('town'), 90_000, 0, 5]];

/** A game at (0, 0) whose map is 10 km wide; `wait` ends the reading of the places. */
function setup({ seats = 1, late = false, pads = false }: { seats?: number; late?: boolean; pads?: boolean } = {}) {
  const index = new PlaceIndex(checkPlaces({ format: PLACES_FORMAT, version: 1, places }), undefined, { file: checkPlaces({ format: PLACES_FORMAT, version: 1, places: country }), reaches: () => false });
  const log: unknown[] = [];
  const state = { free: true, busy: false, otherBusy: false, run: undefined as object | undefined, disposed: false, teleports: 0, mapCovered: false };
  const plugins = new PluginHost();
  let wait = (): void => undefined;
  const read = late ? new Promise<void>((done) => (wait = done)) : Promise.resolve();
  // (on the split screen the first one plays with a gamepad)
  const people = Array.from({ length: seats }, (_, i) => ({ ride: undefined as object | undefined, desktop: { hasKeys: !pads && i === seats - 1 }, walker: { position: new Vector3() } }));
  const body = {};
  const inGame = {};
  const page = Object.assign(new EventTarget(), { body, activeElement: body as object | null });
  const gone = new AbortController();
  const { onMap, watch } = makeGamePaste({
    page,
    container: { contains: (el: object) => el === inGame },
    game: {
      get disposed() { return state.disposed; },
      scenery: { origin: { e0: 2_600_000, n0: 1_200_000 } },
      worldPkg: { manifest: { map: {} } },
      nav: { placeIndex: late ? undefined : index, searchOnMap: (text: string) => log.push(['map', text]) },
      races: { get run() { return state.run; } },
      seats: people,
    },
    projection: () => undefined,
    mapAt: (x: number, z: number) => (Math.max(Math.abs(x), Math.abs(z)) < 5000 ? 'here' : x > 0 && x < 20_000 && Math.abs(z) < 5000 ? 'far' : 'none'),
    allPlaces: () => read.then(() => index),
    free: () => state.free,
    busy: (seat: object) => (seat === people.find((p) => p.desktop.hasKeys) ? state.busy : state.otherBusy),
    coversMap: () => state.mapCovered,
    teleports: () => state.teleports,
    plugins,
    teleport: (seat: (typeof people)[number], x: number, z: number, label: string, arrival?: Arrival) => log.push(['go', people.indexOf(seat), Math.round(x), Math.round(z), label, arrival]),
    say: (_: unknown, text: string) => log.push(text),
    unsay: () => undefined,
    signal: gone.signal,
  } as unknown as GamePasteHost);
  const paste = async (text: string, target?: object): Promise<{ taken: boolean; did: unknown[] }> => {
    const e = Object.assign(new Event('paste', { cancelable: true }), { clipboardData: { getData: () => text } });
    if (target) e.composedPath = () => [target as EventTarget];
    log.length = 0;
    page.dispatchEvent(e);
    await new Promise((r) => setTimeout(r));
    return { taken: e.defaultPrevented, did: [...log] };
  };
  return { paste, state, people, log, wait: () => wait(), gone, page, inGame, plugins, onMap, watch };
}

test('coordinates of the map, a link and latitude with longitude teleport there, also to an area that is not loaded', async () => {
  const { paste } = setup();
  for (const text of ['2600120,1200340', '2600120, 1200340', '2600120 1200340', '\n2600120 1200340\nsecond line']) assert.deepEqual(await paste(text), { taken: true, did: [['go', 0, 120, -340, '', {}]] }, text);
  assert.deepEqual((await paste('https://example.test/?at=2609000,1200000,20,0')).did, [['go', 0, 9000, 0, '', { above: 20, yaw: -0 }]]);
  const { lat, lon } = LV95.toWgs84({ e: 2600120, n: 1200340 });
  for (const sep of [',', ', ', ' ', '\n']) {
    const [[what, seat, x, z]] = (await paste(`${lat.toFixed(6)}${sep}${lon.toFixed(6)}`)).did as [[string, number, number, number]];
    assert.ok(what === 'go' && seat === 0 && Math.hypot(x - 120, z + 340) < 3, `${x}, ${z}`);
  }
});

test('the exact name of a place teleports there, of several to the nearest, which the label names', async () => {
  const { paste } = setup();
  assert.deepEqual((await paste('orlau')).did, [['go', 0, 3000, 0, 'Örlau', { aim: 'ground' }]]);
  assert.deepEqual((await paste(' LAKE ROAD\n')).did, [['go', 0, -400, 0, 'Lake Road, Westau', { aim: 'ground' }]]);
});

test('a part of a name opens the map with it; other text and points without a map only say so', async () => {
  const { paste } = setup();
  assert.deepEqual((await paste('lake')).did, [['map', 'lake']]);
  assert.deepEqual((await paste('2700000, 1200000')).did, [t('map.noMapThere')]);
  assert.deepEqual((await paste('48.5, 2.5')).did, [t('map.noMapThere')]);
  assert.deepEqual((await paste('Fernwald')).did, [t('map.noMap', { place: 'Fernwald' })]);
  for (const text of ['Dear all, see you at Örlau', 'Örlau\nand some more', 'x'.repeat(500), '…']) assert.deepEqual((await paste(text)).did, [t('map.paste.nothing')], text);
  for (const text of ['', '  \n', 'Örlau '.repeat(1000)]) assert.deepEqual(await paste(text), { taken: text.trim().length > 0 && text.length < 1000, did: [] }, 'nothing at all');
});

test('a paste into a field, over a covered game or after the end of the game is not for it', async () => {
  const { paste, state, gone } = setup();
  for (const field of [{ tagName: 'INPUT' }, { tagName: 'textarea' }, { tagName: 'DIV', isContentEditable: true }]) assert.deepEqual(await paste('Örlau', field), { taken: false, did: [] });
  assert.equal((await paste('Örlau', { tagName: 'BUTTON' })).did.length, 1);
  for (const key of ['free', 'busy'] as const) {
    state[key] = !state[key];
    assert.deepEqual(await paste('2600120,1200340'), { taken: false, did: [] }, key);
    state[key] = !state[key];
  }
  gone.abort();
  assert.deepEqual(await paste('Örlau'), { taken: false, did: [] });
});

test('in a race it teleports as the map does, but a name that was looked up before the race does not end it', async () => {
  const g = setup({ late: true });
  assert.deepEqual((await g.paste('Örlau')).did, [t('map.nav.loading')]);
  g.state.run = {};
  g.wait();
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(g.log, [t('map.nav.loading')]);
  assert.deepEqual((await g.paste('Örlau')).did.at(-1), ['go', 0, 3000, 0, 'Örlau', { aim: 'ground' }]);
});

test('a race that was restarted while the places were read is not ended; the same attempt is', async () => {
  for (const again of [true, false]) {
    const g = setup({ late: true });
    g.state.run = {};
    await g.paste('Örlau');
    if (again) g.state.run = {};
    g.wait();
    await new Promise((r) => setTimeout(r));
    assert.equal(g.log.length, again ? 1 : 2);
  }
});

test('a name that was looked up before the player got on a train or gave the keys to another one moves nobody', async () => {
  for (const change of [(g: ReturnType<typeof setup>) => void (g.people[0]!.ride = {}), (g: ReturnType<typeof setup>) => void g.people.push({ ...g.people[0]!, desktop: { hasKeys: true } }) ]) {
    const g = setup({ late: true, pads: true });
    await g.paste('Örlau');
    change(g);
    g.wait();
    await new Promise((r) => setTimeout(r));
    assert.deepEqual(g.log, [t('map.nav.loading')]);
  }
});

test('a height without sense brings nobody out of sight of the map', async () => {
  assert.deepEqual((await setup().paste('2600120,1200340,1e100')).did, [['go', 0, 120, -340, '', { above: 20_000 }]]);
});

test('a second paste that is nothing takes back the one that waits', async () => {
  const g = setup({ late: true });
  await g.paste('Örlau');
  await g.paste('two\nlines');
  g.wait();
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(g.log, [t('map.paste.nothing')]);
});

test('what has the focus outside the game keeps its paste, and a game that is gone takes none', async () => {
  const g = setup();
  for (const [el, taken] of [[{}, false], [g.inGame, true], [null, true], [g.page.body, true]] as const) {
    g.page.activeElement = el;
    assert.equal((await g.paste('Örlau')).taken, taken);
  }
  g.state.disposed = true;
  assert.deepEqual(await g.paste('Örlau'), { taken: false, did: [] });
});

test('while the places are read a newer paste wins, and an opened menu ends it', async () => {
  const g = setup({ late: true });
  await g.paste('Örlau');
  await g.paste('2600120,1200340');
  const late = setup({ late: true });
  await late.paste('Örlau');
  late.state.free = false;
  g.wait();
  late.wait();
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(g.log, [['go', 0, 120, -340, '', {}]]);
  assert.deepEqual(late.log, [t('map.nav.loading')]);
});

test('on the split screen it takes the one who plays with the keyboard, and opens no map', async () => {
  const { paste } = setup({ seats: 2 });
  assert.deepEqual((await paste('Örlau')).did, [['go', 1, 3000, 0, 'Örlau', { aim: 'ground' }]]);
  assert.deepEqual((await paste('lake')).did, [t('map.paste.nothing')]);
});

test('on the split screen with two gamepads a paste is nobody\'s; one player with a gamepad still has it', async () => {
  assert.deepEqual(await setup({ seats: 2, pads: true }).paste('Örlau'), { taken: false, did: [] });
  assert.equal((await setup({ pads: true }).paste('Örlau')).did.length, 1);
});

/** A game with a plugin that takes what starts with "mine:"; `got`: all that it was asked about. */
function withPlugin(opts?: Parameters<typeof setup>[0]) {
  const g = setup(opts);
  const got: PastedText[] = [];
  g.plugins.slots.add('paste', { take: (p) => (got.push(p), p.text.startsWith('mine:')) });
  return { ...g, got };
}

test('a plugin gets a pasted text first; what it takes does nothing else, the rest is as without it', async () => {
  const { paste, got } = withPlugin();
  assert.deepEqual(await paste(' mine:2600120,1200340\n'), { taken: true, did: [] });
  assert.equal(got[0]!.text, 'mine:2600120,1200340');
  assert.deepEqual((await paste('2600120,1200340')).did, [['go', 0, 120, -340, '', {}]]);
  assert.deepEqual((await paste('Örlau')).did, [['go', 0, 3000, 0, 'Örlau', { aim: 'ground' }]]);
  assert.deepEqual((await paste('mine\nnot')).did, [t('map.paste.nothing')]);
  assert.equal(got.length, 4);
  await paste('mine:'.repeat(300));
  await paste('mine:a', { tagName: 'INPUT' });
  assert.equal(got.length, 4, 'no long text, and none for a field of the page');
});

test('of several plugins the first that takes a text has it, and one that throws takes none', async (c) => {
  const errors = c.mock.method(console, 'error', () => undefined);
  const g = setup();
  const asked: string[] = [];
  g.plugins.slots.add('paste', { take: () => { throw new Error('Örlau'); } });
  g.plugins.slots.add('paste', { take: () => (asked.push('second'), true) });
  g.plugins.slots.add('paste', { take: () => (asked.push('third'), true) });
  assert.deepEqual(await g.paste('Örlau'), { taken: true, did: [] });
  assert.deepEqual(asked, ['second']);
  assert.deepEqual(errors.mock.calls.map((e) => e.arguments), [['[plugins] a paste entry failed']], 'not the error: it can hold the text');
});

test('a plugin learns that its paste does not count any more', async () => {
  type G = ReturnType<typeof withPlugin>;
  const changes: [string, (g: G) => unknown][] = [
    ['a newer paste', (g) => g.paste('Örlau')],
    ['a text pasted into the map', (g) => g.onMap('Örlau', () => true)],
    ['a teleport', (g) => g.state.teleports++],
    ['something opened', (g) => (g.state.free = false)],
    ['a question', (g) => (g.state.busy = true)],
    ['another run', (g) => (g.state.run = {})],
    ['a train', (g) => (g.people[0]!.ride = {})],
    ['the focus elsewhere', (g) => (g.page.activeElement = {})],
    ['the end of the game', (g) => (g.state.disposed = true)],
  ];
  for (const [what, change] of changes) {
    const g = withPlugin();
    await g.paste('mine:1');
    assert.equal(g.got[0]!.current(), true, what);
    await change(g);
    assert.equal(g.got[0]!.current(), false, what);
  }
});

test('on the split screen the train of who pasted counts, and not that of the other one', async () => {
  const g = withPlugin({ seats: 2 });
  await g.paste('mine:1');
  g.people[0]!.ride = {};
  assert.equal(g.got[0]!.current(), true);
  g.people[1]!.ride = {};
  assert.equal(g.got[0]!.current(), false);
});

test('on the split screen a plugin moves nobody once the other one has a map or a question open, or is on the way of a teleport', async () => {
  const g = withPlugin({ seats: 2 });
  await g.paste('mine:1');
  assert.equal(g.got[0]!.current(), true);
  g.state.otherBusy = true;
  g.watch();
  g.state.otherBusy = false;
  assert.equal(g.got[0]!.current(), false);
  g.state.otherBusy = true;
  assert.equal((await g.paste('mine:2')).taken, true);
  assert.equal(g.got[1]!.current(), false, 'already before the paste');
  assert.deepEqual((await g.paste('Örlau')).did, [['go', 1, 3000, 0, 'Örlau', { aim: 'ground' }]], 'the paste of the engine moves only its own person');
});

test('a newer paste that is too long ends the one that a plugin still has, and not the place that is looked up', async () => {
  const g = withPlugin({ late: true });
  await g.paste('mine:1');
  assert.equal((await g.paste('x'.repeat(1001))).taken, false);
  assert.equal(g.got[0]!.current(), false);
  await g.paste('Örlau');
  await g.paste('x'.repeat(1001));
  g.wait();
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(g.log, [['go', 0, 3000, 0, 'Örlau', { aim: 'ground' }]]);
});

test('what was opened and closed again ends a paste of a plugin for good', async () => {
  const g = withPlugin();
  await g.paste('mine:1');
  g.watch();
  assert.equal(g.got[0]!.current(), true);
  g.state.free = false;
  g.watch();
  g.state.free = true;
  assert.equal(g.got[0]!.current(), false);
});

test('a search on the map leaves a place alone that is still looked up; a text that a plugin takes there does not', async () => {
  for (const [text, goes] of [['Örlau', true], ['mine:1', false]] as const) {
    const g = withPlugin({ late: true });
    await g.paste('Lake Road');
    g.onMap(text, () => true);
    g.log.length = 0;
    g.wait();
    await new Promise((r) => setTimeout(r));
    assert.equal(g.log.length > 0, goes, text);
  }
});

test('a text pasted into the search of the map goes to the plugins only, until the map changes', () => {
  const g = withPlugin();
  g.state.free = false; // (the map covers the game)
  let same = true;
  assert.equal(g.onMap('Örlau', () => same), false, 'the search has it');
  assert.equal(g.onMap(' mine:1 ', () => same), true);
  assert.equal(g.got.at(-1)!.text, 'mine:1');
  assert.equal(g.got.at(-1)!.current(), true);
  same = false;
  assert.equal(g.got.at(-1)!.current(), false);
  same = true;
  g.state.mapCovered = true;
  assert.equal(g.got.at(-1)!.current(), false);
  assert.equal(g.onMap('mine:2', () => same), false, 'a page is over the map');
  assert.deepEqual(g.log, []);
});
