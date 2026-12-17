/**
 * A second app on the engine: the template for a host of your own (viewer/ENGINE.md). It imports only the public API
 * (`your-map-your-rules/engine`), keeps races in memory (`MemoryUserStore`: gone on reload), and adds one plugin with a
 * settings page, a button per race, a line in the start panel, a box after a finish, a corner line and a log of every
 * finish.
 */
import { MemoryUserStore, PackageSource, startGame, type GameHandle, type GamePlugin, type RaceFinishedEvent } from 'your-map-your-rules/engine';
import 'your-map-your-rules/engine/style.css';
import 'your-map-your-rules/engine/map.css';

/** Every finish this visit (the plugin's page lists them; test scripts read them). */
const finishes: RaceFinishedEvent[] = [];

const examplePlugin: GamePlugin<GameHandle> = {
  name: 'example',
  setup(ctx) {
    // a settings page that lists the finishes
    const content = document.createElement('div');
    const intro = document.createElement('p');
    intro.textContent = 'This page comes from the example host’s plugin. Finishes of this visit:';
    const list = document.createElement('ul');
    content.append(intro, list);
    const renderList = () => {
      list.replaceChildren(
        ...finishes.map((f) => {
          const li = document.createElement('li');
          li.textContent = `${f.race.name}: ${f.time.toFixed(2)} s on the ${f.vehicle}${f.counts ? '' : ' (test drive)'}${f.trees ? '' : ', without trees'}`;
          return li;
        }),
      );
      if (!finishes.length) list.append(Object.assign(document.createElement('li'), { textContent: 'none yet' }));
    };
    renderList();
    ctx.slot('settings.sections', { id: 'example', title: 'Example host', content, onShow: renderList });

    // a button in every row of the races list
    ctx.slot('races.raceActions', {
      buttons: (race) => [{ label: 'Hello', title: 'A button from the example host', onClick: () => ctx.note(`Hello from the example host: ${race.name}`) }],
    });

    // a line in the start panel of every race, and a box after each finish
    ctx.slot('race.startPanel', {
      render: (race) => Object.assign(document.createElement('div'), { className: 'small', textContent: `Example host: ${finishes.filter((f) => f.raceId === race.id).length} finish(es) of this race this visit` }),
    });
    ctx.slot('race.finished', {
      render: (f) => Object.assign(document.createElement('div'), { textContent: `Example host: ${f.race.name} finished in ${f.time.toFixed(2)} s${f.counts ? '' : ' (test drive)'}` }),
    });

    // a status line in the corner
    const corner = document.createElement('span');
    corner.textContent = 'Example host · races in memory';
    ctx.slot('hud.corner', { element: corner });

    ctx.on('raceFinished', (e) => {
      finishes.push(e);
      console.info('[example] raceFinished', JSON.stringify({ raceId: e.raceId, time: e.time, splits: e.splits, vehicle: e.vehicle, counts: e.counts, record: e.record, start: e.start, trees: e.trees, physicsModified: e.physicsModified }));
    });
    ctx.on('worldReady', (e) => console.info('[example] worldReady', JSON.stringify(e)));
  },
};

const store = new MemoryUserStore();
const handle = await startGame({
  container: document.getElementById('game')!,
  source: new PackageSource('./map/'),
  userStore: store,
  // settings last for the visit only; no imagery and no removals, as a hosted game might run
  features: { imagery: false, removals: false, xr: false, addresses: true },
  plugins: [examplePlugin],
});
// for the console and test scripts
Object.assign(window, { example: { handle, store, finishes } });
