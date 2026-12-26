/**
 * A second app on the engine: the template for a host of your own (viewer/ENGINE.md). It imports only the public API
 * (`your-map-your-rules/engine`), keeps races in memory (`MemoryUserStore`: gone on reload), and adds one plugin with a
 * menu page (a profile, beside "Settings" in the menu at the top right), an entry below "Settings" that opens the card again, a settings page, a button per race, a line in
 * the start panel, a box after a finish, a corner line, a card over the game that holds its input, a loading screen of its own with one of the player's keys, a log of every finish, and made-up race stats and leaderboards
 * (a host's server would give real ones): a Plays column in the races list, an "All times" dialog with a tab of its own,
 * a "Popular" tab built with the engine's `raceTable`, and a "Public races" tab with the engine's own list. When the server has a house package, its files come from
 * URLs that a function of this host gives (`houseUrls`). Two extra objects stand near the start: a fountain, and the
 * same one as a preview (`extraObjects`). On the settings page two buttons show a new version in the place of the first
 * fountain and take it away again, and take the player there (`ctx.objects`, `ctx.teleport`). Pictures saved in the pause
 * have a made-up logo, and the box for them has a button of this host; its settings page lists the shared ones and opens
 * them again (`ctx.openPicture`). Players can drop an object of their own on the
 * game (`tryObjectPlugin`).
 */
import {
  controlText,
  type ExtraObject,
  FIRST_PLAYER,
  memoryLeaderboard,
  MemoryUserStore,
  PackageSource,
  playerResults,
  RACE_CLASSES,
  raceRow,
  raceTable,
  readKeyboardLayout,
  startGame,
  tryObjectPlugin,
  type GameHandle,
  type GamePlugin,
  type PlaceName,
  type HouseSource,
  type LoadingScreen,
  type PackageStamp,
  type PausePicture,
  type PluginContext,
  type RaceAbortedEvent,
  type RaceDoc,
  type RacePlaces,
  type RaceFinishedEvent,
  type RaceStats,
  type ResultDoc,
} from 'your-map-your-rules/engine';
import { municipalityAt } from 'your-map-your-rules/municipalities';
import 'your-map-your-rules/engine/style.css';
import 'your-map-your-rules/engine/map.css';
import fountainModel from '../objects/wooden-fountain/model.glb?url&no-inline';
import fountain from '../objects/wooden-fountain/object.json';
import fountainHash from './fountain-hash.json';

/** Every finish this visit (the plugin's page lists them; test scripts read them). */
const finishes: RaceFinishedEvent[] = [];
/** The pictures that the player shared this visit. */
const pictures: Omit<PausePicture, 'fileName'>[] = [];
/** Every run that ended without a finish (test scripts read them). */
const aborted: RaceAbortedEvent[] = [];
/** The plugin's context, for the console and test scripts. */
let context: PluginContext<GameHandle> | undefined;

const examplePlugin: GamePlugin<GameHandle> = {
  name: 'example',
  setup(ctx) {
    context = ctx;
    // a screen of the host's own over the game: while it is open, no key, mouse or gamepad moves the player behind it.
    // A modal <dialog> also keeps the clicks and the focus to itself; Escape closes it
    const howTo = document.createElement('dialog');
    const howToForm = Object.assign(document.createElement('form'), { method: 'dialog' });
    howToForm.append(
      Object.assign(document.createElement('p'), { textContent: 'This card comes from the example host. The game does not listen while it is open.' }),
      Object.assign(document.createElement('button'), { textContent: 'Start playing' }),
    );
    howTo.append(howToForm);
    const showHowTo = () => {
      const release = ctx.holdInput?.();
      document.body.append(howTo);
      howTo.addEventListener(
        'close',
        () => {
          howTo.remove();
          release?.();
        },
        { once: true },
      );
      howTo.showModal();
    };
    ctx.on('worldReady', showHowTo);
    ctx.signal.addEventListener('abort', () => howTo.remove());

    // a settings page that lists the finishes
    const content = document.createElement('div');
    const intro = document.createElement('p');
    intro.textContent = 'This page comes from the example host’s plugin. Finishes of this visit:';
    const list = document.createElement('ul');
    const actions = document.createElement('p');
    const shared = document.createElement('p');
    content.append(intro, list, actions, shared);

    // a new version of the fountain in the place of the old one: only this player sees it, and in a race the old one is there
    const swap = Object.assign(document.createElement('button'), { type: 'button' });
    let swapped = false;
    const showSwap = (on: boolean) => {
      swapped = on;
      swap.textContent = on ? 'Show the old fountain' : 'Show the new fountain';
      const old = middle && extraObjects(middle)[0]!;
      ctx.objects?.show(on && old ? [{ ...old, id: 'fountain-new', name: 'Fountain, version 2', place: { ...old.place, heading: 135 }, insteadOf: old.id }] : []);
    };
    swap.addEventListener('click', () => showSwap(!swapped));
    showSwap(false);
    // the player goes there, as with the teleport of the map
    const visit = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Go to the fountain' });
    visit.addEventListener('click', () => middle && void ctx.teleport?.({ e: middle.e0 - 3, n: middle.n0 + 4, heading: 0, label: 'Fountain' }));
    if (middle) actions.append(swap, ' ', visit);
    const renderList = () => {
      list.replaceChildren(
        ...finishes.map((f) => {
          const li = document.createElement('li');
          li.textContent = `${f.race.name}: ${f.time.toFixed(2)} s on the ${f.vehicle}${f.counts ? '' : ' (test drive)'}${f.trees ? '' : ', without trees'}${f.realistic ? ', realistic' : ''}`;
          return li;
        }),
      );
      if (!finishes.length) list.append(Object.assign(document.createElement('li'), { textContent: 'none yet' }));
      // the shared pictures: a click shows the view again (a real host has the recipes on its server)
      shared.replaceChildren(
        ...pictures.flatMap(({ recipe }, i) => {
          if (!recipe) return [];
          const open = Object.assign(document.createElement('button'), { type: 'button', textContent: `Open picture ${i + 1}` });
          open.addEventListener('click', async () => {
            const result = await ctx.openPicture?.(recipe);
            if (result && !result.opened) ctx.note(result.text);
            else console.info('[example] opened a picture; not the same:', result?.differences.map((d) => d.what).join(', ') || 'nothing');
          });
          return [open, ' '];
        }),
      );
    };
    renderList();
    ctx.slot('settings.sections', { id: 'example', title: 'Example host', content, onShow: renderList });

    // a button in the box of each of the player's races (a click on its name in the races list). Until its first click it
    // also stands first in the race's row, and at the right of the race's name in the editor, with a border that glows
    const greeted = new Set<string>();
    ctx.slot('races.raceActions', {
      buttons: (race) => [
        {
          label: 'Hello',
          icon: 'done',
          title: 'A button from the example host',
          ...(greeted.has(race.id) ? {} : { place: 'first', emphasis: true }),
          // a race that ends nowhere cannot be greeted: the button is there, grey and without the glow
          disabled: !race.race?.finish,
          onClick: () => {
            greeted.add(race.id);
            ctx.note(`Hello from the example host: ${race.name}`);
            ctx.races.refreshList?.();
          },
        },
      ],
    });

    // a line in the start panel of every race, and a box after each finish
    ctx.slot('race.startPanel', {
      render: (race) => Object.assign(document.createElement('div'), { className: 'small', textContent: `Example host: ${finishes.filter((f) => f.raceId === race.id).length} finish(es) of this race this visit` }),
    });
    ctx.slot('race.finished', {
      render: (f) => Object.assign(document.createElement('div'), { textContent: `Example host: ${f.race.name} finished in ${f.time.toFixed(2)} s${f.counts ? '' : ' (test drive)'}` }),
    });

    // a button beside "Save" in the pause: a real host sends the picture to its server, or opens a share dialog
    ctx.slot('pause.picture', {
      render: (picture) => {
        const button = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Share', title: 'Share the picture (example host)' });
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            const { blob, format, width, height, credits, recipe } = await picture.take();
            // (the sources of the map stand beside a published picture: they are not in it)
            pictures.push({ blob, format, width, height, credits, recipe });
            button.textContent = `Shared ${pictures.length}`;
          } catch (err) {
            // the player closed the box or went on, or the device cannot make it
            console.info('[example] no picture to share', err);
          }
          button.disabled = false;
        });
        return button;
      },
    });

    // a status line in the corner
    const corner = document.createElement('span');
    ctx.slot('hud.corner', { element: corner });

    // a page of the host's own in the menu at the top right, which the corner line also opens
    const profile = document.createElement('form');
    const label = Object.assign(document.createElement('label'), { textContent: 'Player name ' });
    const nameInput = Object.assign(document.createElement('input'), { type: 'text', maxLength: 24, autocomplete: 'off' });
    label.append(nameInput);
    profile.append(label, Object.assign(document.createElement('button'), { type: 'submit', textContent: 'Save' }));
    let playerName = 'Guest';
    const nameButton = Object.assign(document.createElement('button'), { type: 'button', title: 'Open the profile' });
    nameButton.addEventListener('click', () => ctx.openMenuPage?.('example-profile'));
    const showName = () => (nameButton.textContent = playerName);
    showName();
    corner.append('Example host · races in memory · ', nameButton);
    profile.addEventListener('submit', (e) => {
      e.preventDefault();
      playerName = nameInput.value.trim() || 'Guest';
      showName();
      ctx.note(`Hello ${playerName}`);
    });
    ctx.slot('menu.pages', { id: 'example-profile', title: 'Profile', content: profile, onShow: () => (nameInput.value = playerName) });

    // an entry of the menu that runs something: it stands below "Settings"
    ctx.slot('menu.actions', { id: 'example-how-to', title: 'How to play', run: showHowTo });

    // made-up stats and leaderboards, the same for a race on every visit (a host's server gives real ones)
    ctx.slot('races.stats', { load: async (ids) => Object.fromEntries(ids.map((id) => [id, madeUpStats(id)])) });
    ctx.slot('races.leaderboard', {
      source: (race) => {
        const rows = PLAYERS.flatMap((player, i) => {
          const seed = hash(`${race.id}:${player}`);
          const c = RACE_CLASSES[(seed >>> 3) % (i % 3 ? 2 : 4)]!;
          return [{ player, class: c, time: 60 + (seed % 9000) / 100, runs: 1 + (seed % 7) }];
        });
        const categories = RACE_CLASSES.map((c) => ({ class: c, plays: rows.filter((r) => r.class === c).reduce((n, r) => n + r.runs, 0), last: '2026-12-01T12:00:00Z' }));
        return memoryLeaderboard(rows, categories);
      },
      tabs: (race) => [{ id: 'example-recent', title: 'Recent plays', content: Object.assign(document.createElement('p'), { className: 'small', textContent: `A tab of the example host for ${race.name}: a host could list the latest plays here.` }) }],
    });

    // a tab of the races list built with the engine's table: the host's typical time in the time column
    const popular = document.createElement('div');
    const showPopular = async () => {
      const entries = await store.list('races');
      const docs = (await Promise.all(entries.map((e) => store.get<RaceDoc>('races', e.id)))).filter((d): d is RaceDoc => !!d);
      const items = await Promise.all(
        docs.map(async (doc) => {
          // the results of the first local player (a host without local players has only that one)
          const results = playerResults(await store.get<ResultDoc>('results', doc.id), FIRST_PLAYER);
          const row = raceRow({ race: { id: doc.id, name: doc.name, kind: doc.kind, laps: doc.laps, gates: doc.checkpoints.length, ramps: doc.ramps.length }, ...(results ? { results } : {}) });
          return { row, stats: madeUpStats(doc.id), buttons: [{ label: 'Start', icon: 'start', onClick: () => void ctx.races.start(doc.id) }] };
        }),
      );
      items.sort((a, b) => b.stats.plays - a.stats.plays);
      popular.replaceChildren(items.length ? raceTable(items, { time: 'host', plays: true }) : Object.assign(document.createElement('p'), { className: 'small', textContent: 'No races yet.' }));
    };
    ctx.slot('races.tabs', { id: 'example-popular', title: 'Popular', content: popular, onShow: () => void showPopular() });

    // a tab with races of other players, in the engine's own list: search, filters and "This area" come with it
    // (a real host computes the places on its server, once for each race)
    const withPlaces = ({ package: { origin }, start, checkpoints, finish }: RaceDoc): { places?: RacePlaces } => {
      if (!origin || !start) return {};
      const at = ({ x, z }: { x: number; z: number }): PlaceName => {
        const m = municipalityAt({ e: origin.e0 + x, n: origin.n0 - z });
        return m ? { town: m.name, country: m.country, ...(m.canton ? { canton: m.canton } : {}) } : {};
      };
      return { places: { start: at(start), ...(finish ? { finish: at(finish) } : {}), gates: [start, ...checkpoints, ...(finish ? [finish] : [])].map(at) } };
    };
    let published: RaceDoc[] = [];
    ctx.on('worldReady', ({ stamp }) => {
      if (stamp) published = publicRaces(stamp);
      ctx.races.refreshList?.();
    });
    const drive = async (doc: RaceDoc, go: (id: string) => Promise<unknown>) => {
      const problem = await ctx.races.addShared(doc);
      if (problem) ctx.note(problem);
      else await go(doc.id);
    };
    ctx.slot('races.tabs', {
      id: 'example-public',
      title: 'Public races',
      content: document.createElement('div'),
      races: () =>
        published.map((doc) => ({
          doc,
          owner: PLAYERS[0]!,
          ...withPlaces(doc),
          start: () => void drive(doc, (id) => ctx.races.start(id)),
          goToStart: () => void drive(doc, (id) => ctx.races.goToStart(id)),
        })),
    });

    ctx.on('raceFinished', (e) => {
      finishes.push(e);
      console.info('[example] raceFinished', JSON.stringify({ raceId: e.raceId, time: e.time, splits: e.splits, vehicle: e.vehicle, counts: e.counts, record: e.record, start: e.start, trees: e.trees, realistic: e.realistic, physicsModified: e.physicsModified }));
    });
    // a run that ends without a finish: with a new run, a `raceReady` follows
    ctx.on('raceAborted', (e) => {
      aborted.push(e);
      console.info('[example] raceAborted', JSON.stringify({ raceId: e.raceId, reason: e.reason, start: e.start, counts: e.counts }));
    });
    ctx.on('worldReady', (e) => console.info('[example] worldReady', JSON.stringify(e)));
  },
};

/** Made-up players of the example's leaderboards. */
const PLAYERS = ['Ada', 'Bo', 'Cy', 'Di', 'Ed', 'Flo', 'Gus', 'Hal', 'Ivy', 'Jo', 'Kai', 'Lu', 'Mo', 'Nia', 'Oz', 'Pia', 'Quin', 'Rae', 'Sol', 'Tam', 'Uma', 'Vic'];

/** Made-up races of other players: one near the middle of the map, two farther away, and one without a start. */
function publicRaces(stamp: PackageStamp): RaceDoc[] {
  const made = '2026-12-01T12:00:00Z';
  const race = (id: string, name: string, x?: number): RaceDoc => ({
    format: 'yourmap-race', version: 1, id, name, created: made, updated: made, package: stamp, kind: 'sprint', laps: 1, gateWidth: 14, checkpoints: [], ramps: [], showRamps: false,
    ...(x === undefined ? {} : { start: { x, z: 0, yaw: 0 }, finish: { x, z: -300, yaw: 0 } }),
  });
  return [race('s-middle', 'In the middle', 0), race('s-west', 'In the west', -5000), race('s-east', 'In the east', 5000), race('s-draft', 'Not finished')];
}

/** A number from a text, the same on every visit. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Made-up stats of a race. */
function madeUpStats(id: string): RaceStats {
  const seed = hash(id);
  return { plays: 3 + (seed % 240), typical: { time: 70 + (seed % 12000) / 100, class: RACE_CLASSES[seed % 4]! }, last: new Date(Date.UTC(2026, 11, 1 + (seed % 19))).toISOString() };
}

/**
 * The example's own loading screen. Its hint names the player's key, read when it is shown: give `controlText` what
 * `startGame` gets as `settingsStorage` (this example has none, so it is the default key), and leave the hint out when
 * the action has no key.
 */
function loadingScreen(): LoadingScreen {
  const el = document.getElementById('loading')!;
  const status = el.querySelector('#loading-status')!;
  const hint = el.querySelector('#loading-hint')!;
  const showHint = (layout?: ReadonlyMap<string, string>) => {
    const key = controlText('help', { layout });
    hint.textContent = key ? `${key} shows and hides the help.` : '';
  };
  showHint();
  // the keyboard layout's key names arrive a moment later
  void readKeyboardLayout().then(showHint);
  return {
    step: (label) => (status.textContent = label),
    done: () => el.remove(),
    fail: (message) => (status.textContent = message),
  };
}

/**
 * The URL of each file of the house. A real host asks its server here for a signed URL of each `key`, and for new ones
 * when `renew` is set (the old ones have expired); this one only adds a made-up token to the dev server's addresses.
 */
const houseUrls: HouseSource['resolve'] = async (files, _signal, opts) => {
  const token = opts?.renew ? 'example-renewed' : 'example';
  return new Map(files.map((f) => [f.key, new URL(`./house/${f.key}?token=${token}`, location.href).href]));
};

/** Whether the dev server serves a house (the sample house without MAP_DIR, or the one of HOUSE_DIR). */
const served = (await fetch('./packages.json')
  .then((r) => r.json())
  .catch(() => ({}))) as { house?: boolean; interior?: string | false; map?: boolean };

/** The middle of the map; undefined without one. */
const middle = served.map ? ((await (await fetch('./map/manifest.json')).json()) as { origin: { e0: number; n0: number } }).origin : undefined;

/**
 * The host's own objects in the map: the fields of `object.json`, and where each stands. This host puts them in front of
 * the start, north of the middle of the map; a real one reads them from its server, or from its copy of an object
 * release.
 */
function extraObjects(origin: { e0: number; n0: number }): ExtraObject[] {
  const object = { ...(fountain as unknown as ExtraObject), model: fountainModel, sha256: fountainHash.sha256 };
  const at = (east: number, north: number) => ({ map: 'lv95', at: [origin.e0 + east, origin.n0 + north] as const, heading: 180 });
  return [
    { ...object, id: 'fountain', place: at(-3, 12) },
    { ...object, id: 'fountain-preview', name: 'New wooden fountain', place: at(3, 12), state: 'preview' },
  ];
}

const store = new MemoryUserStore();
/** What stands at the top of the page "Credits" and in the pictures of the pause: a made-up sign, two hills and a road. Your logo goes here. */
const EXAMPLE_SIGN = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120" role="img" aria-label="Example Drive">
  <rect width="240" height="120" rx="16" fill="#23465c"/>
  <path d="M0 96 70 34l44 40 38-30 88 60v4a12 12 0 0 1-12 12H16a16 16 0 0 1-16-16Z" fill="#6fa287"/>
  <path d="m104 120 12-40h8l12 40Z" fill="#f0e6c8"/>
</svg>`;
const exampleSign = (): Element => document.importNode(new DOMParser().parseFromString(EXAMPLE_SIGN, 'image/svg+xml').documentElement, true);

const handle = await startGame({
  container: document.getElementById('game')!,
  gameName: 'Example Drive',
  creditsTop: exampleSign(),
  // an address of an image; a host has a file for it
  pictureLogo: `data:image/svg+xml,${encodeURIComponent(EXAMPLE_SIGN)}`,
  source: new PackageSource('./map/'),
  ...(served.house ? { house: { resolve: houseUrls, interior: served.interior ?? false } } : {}),
  userStore: store,
  // "Edit map", "Objects" on the map: what the player places lasts for the visit only, too
  placedObjects: { store },
  // a list; a host with many objects gives a function, which is asked for the areas around the player
  ...(middle ? { extraObjects: extraObjects(middle) } : {}),
  ...(middle && !served.house ? { start: { e: middle.e0, n: middle.n0, height: 3, heading: 0 } } : {}),
  // settings last for the visit only; no imagery, no removals and no file of the settings, as a hosted game might run
  features: { imagery: false, removals: false, xr: false, addresses: true, settingsFile: false },
  // with a file of their own, players see how it looks in the map (it stays in their browser)
  plugins: [examplePlugin, tryObjectPlugin()],
  loading: loadingScreen(),
});
// for the console and test scripts
Object.assign(window, { example: { handle, store, finishes, aborted, pictures, context } });
