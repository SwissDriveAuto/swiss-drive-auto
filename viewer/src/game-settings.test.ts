/** An opened picture lies over the player's settings: nothing of it reaches plugins, the storage or the player's vehicles. */
import assert from 'node:assert/strict';
import { it, type TestContext } from 'node:test';
import { loadGameSettings, makeGameSettings, type GameSettingsHost } from './game-settings.ts';
import type { Options } from './settings.ts';

const PICTURE = { night: true, xmasEdition: true, trees: false, quality: 0 } as const satisfies Partial<Options>;

/** The settings of a game without a map: one motorbike rider and a ghost. */
function game(t: TestContext) {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { screen: { width: 1920, height: 1080 } } });
  t.after(() => (before ? Object.defineProperty(globalThis, 'window', before) : Reflect.deleteProperty(globalThis, 'window')));
  const saved = new Map<string, string>();
  const storage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) } as unknown as Storage;
  const prefs = loadGameSettings({ storage, visit: {}, coarsePointer: false });
  const root = { traverse: () => undefined };
  const driving = { night: false, model: { root }, bikeModel: { root, xmas: false }, kartModel: { root, xmas: false }, car: {}, bike: {}, setCarLook: () => false, setBikeLook: () => false };
  const ghost = { night: false, bike: { xmas: false }, kart: { xmas: false }, setBikeLook: () => undefined };
  const graphics = { quality: 'medium', setQuality: (q: string) => void (graphics.quality = q), setShadows() {}, setSky() {}, setSnow() {}, setLook() {} };
  const events: { options: Options }[] = [];
  const applied = makeGameSettings({
    game: { seats: [{ driving }], races: { scene: { ghost }, obstacleMode: 'free' } },
    features: { imagery: false },
    graphics,
    vehicles: { car: () => undefined, bike: () => undefined },
    plugins: { events: { emit: (_: string, e: { options: Options }) => events.push(e) } },
    storage,
    prefs,
    drawn: { resolution: prefs.options().resolution },
    sweptOff: new Set(),
  } as unknown as GameSettingsHost);
  return { prefs, applied, saved, events, looks: () => [driving.night, driving.bikeModel.xmas, driving.kartModel.xmas, ghost.night, ghost.bike.xmas, ghost.kart.xmas] };
}

it('settings applied while a picture is open: plugins and the storage get the player\'s, the game shows the picture\'s', (t) => {
  const { prefs, applied, saved, events } = game(t);
  const own = prefs.options();
  applied.showPicture({ options: PICTURE, rules: 'free' });
  assert.deepEqual([prefs.options(), prefs.own()], [{ ...own, ...PICTURE }, own]);
  applied.applySettings({ ...prefs.settings, options: { ...prefs.settings.options, compass: !own.compass } });
  assert.deepEqual(events.map((e) => e.options), [{ ...own, compass: !own.compass }]);
  const text = [...saved.values()].join();
  assert.ok(text.includes('compass'), text);
  for (const k of Object.keys(PICTURE)) assert.ok(!text.includes(k), `${k} in ${text}`);
});

it('a vehicle that is read for a picture does not put its night and its hats on the vehicles of the player', (t) => {
  const { applied, looks } = game(t);
  applied.showPicture({ options: PICTURE, rules: 'free' });
  applied.useVehicleLooks();
  applied.showPicture(undefined);
  assert.deepEqual(looks(), [false, false, false, false, false, false]);
});
