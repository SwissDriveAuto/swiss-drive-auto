import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assign, defaultBindings, keyActions } from './bindings.ts';
import { DETAIL_CHOICES, DETAIL_OFF } from './graphics.ts';
import { SETTINGS_VERSION, MODEL_COLOUR, DETAIL_OPTIONS, DEFAULT_OPTIONS, defaultOptions, defaultSettings, effectiveOptions, fromStored, loadSettings, nextHelpLevel, raceStartsReach, saveSettings, stepFlySpeed, toStored, urlOptions, type SettingsStorage, TREE_SEASONS, treeSeason } from './settings.ts';
import { LEGACY_SETTINGS_KEY, SETTINGS_KEY } from './storage-keys.ts';

class MemoryStorage implements SettingsStorage {
  readonly data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

describe('flying speed steps', () => {
  it('moves along the ladder and stops at its ends', () => {
    assert.equal(stepFlySpeed(144, 1), 200);
    assert.equal(stepFlySpeed(144, -1), 100);
    assert.equal(stepFlySpeed(150, 1), 200);
    assert.equal(stepFlySpeed(150, -1), 144);
    assert.equal(stepFlySpeed(2000, 1), 2000);
    assert.equal(stepFlySpeed(20, -1), 20);
  });
});

describe('settings storage', () => {
  it('stores only the differences from the defaults', () => {
    assert.deepEqual(toStored(defaultSettings()), { version: 1 });
    const s = defaultSettings();
    s.bindings = assign(s.bindings, { id: 'fly', field: 'keys', index: 0 }, 'Digit0');
    s.options.padLook = 0.5;
    assert.deepEqual(toStored(s), { version: 1, bindings: { fly: { keys: ['Digit0'] } }, options: { padLook: 0.5 } });
  });

  it('remembers the vehicles by their ids, and keeps one that is not there', () => {
    assert.deepEqual([DEFAULT_OPTIONS.carModel, DEFAULT_OPTIONS.bikeModel], ['coupe', 'motocross']);
    const s = defaultSettings();
    s.options.bikeModel = 'naked';
    s.options.carModel = 'a-car-of-a-friend';
    assert.deepEqual(toStored(s).options, { carModel: 'a-car-of-a-friend', bikeModel: 'naked' });
    assert.deepEqual(fromStored(toStored(s)).settings.options, s.options);
    for (const bad of [1, '', '../x', 'Naked', {}]) assert.deepEqual(fromStored({ version: 1, options: { carModel: bad } }), { settings: defaultSettings(), warnings: ['option "carModel" ignored'] });
  });

  it('reads the look of the motorbike that earlier versions saved as a number', () => {
    const saved = (bikeLook: unknown) => fromStored({ version: 1, options: { bikeLook } });
    assert.equal(saved(1).settings.options.bikeModel, 'naked');
    assert.equal(saved(0).settings.options.bikeModel, 'motocross');
    assert.deepEqual(saved(1).warnings, []);
    assert.deepEqual(saved(9), { settings: defaultSettings(), warnings: ['option "bikeLook" ignored'] });
    assert.deepEqual(toStored(saved(1).settings).options, { bikeModel: 'naked' }, 'saved again in the new way');
  });

  it('remembers the paint of the vehicles, the colour of the model by default', () => {
    assert.deepEqual([DEFAULT_OPTIONS.carPaint, DEFAULT_OPTIONS.bikePaint], [MODEL_COLOUR, MODEL_COLOUR]);
    assert.deepEqual(fromStored({ version: 1, options: { vehicle: 1 } }).settings.options, { ...DEFAULT_OPTIONS, vehicle: 1 }, 'settings saved before the paint could be chosen');
    const s = defaultSettings();
    s.options.carPaint = 0x000000;
    s.options.bikePaint = 0xffffff;
    assert.deepEqual(toStored(s).options, { carPaint: 0, bikePaint: 0xffffff }, 'black is a colour, not the default');
    assert.deepEqual(fromStored(JSON.parse(JSON.stringify(toStored(s)))).settings.options, s.options);
    for (const bad of [-2, 1.5, 0x1000000, '#ff0000', true, null]) {
      const { settings, warnings } = fromStored({ version: 1, options: { carPaint: bad } });
      assert.equal(settings.options.carPaint, MODEL_COLOUR, String(bad));
      assert.equal(warnings.length, 1);
    }
  });

  it('remembers the vehicle and the top speed of the motorbike, clamped to their ranges', () => {
    assert.equal(DEFAULT_OPTIONS.vehicle, 0, 'the car by default');
    assert.equal(DEFAULT_OPTIONS.bikeTopSpeed, 300);
    assert.equal(DEFAULT_OPTIONS.carTopSpeed, 300);
    const s = defaultSettings();
    s.options.vehicle = 1;
    s.options.bikeTopSpeed = 140;
    const stored = toStored(s);
    assert.deepEqual(stored.options, { vehicle: 1, bikeTopSpeed: 140 });
    assert.deepEqual(fromStored(stored).settings.options, s.options);
    const odd = fromStored({ version: 1, options: { vehicle: 7, bikeTopSpeed: 9999 } }).settings.options;
    assert.equal(odd.vehicle, 2, 'the last one: the go-kart');
    assert.equal(odd.bikeTopSpeed, 300);
  });

  it('has few parked cars by default, also for settings saved before that, and keeps "Many" and "None"', () => {
    assert.equal(DEFAULT_OPTIONS.parkedCars, 1);
    assert.equal(fromStored({ version: 1, options: {} }).settings.options.parkedCars, 1);
    for (const parkedCars of [0, 2]) {
      const s = defaultSettings();
      s.options.parkedCars = parkedCars;
      assert.deepEqual(toStored(s).options, { parkedCars });
      assert.equal(fromStored(JSON.parse(JSON.stringify(toStored(s)))).settings.options.parkedCars, parkedCars);
    }
  });

  it('keeps the graphics options: high quality, full resolution and everything on by default, clamped when stored', () => {
    assert.deepEqual(
      [DEFAULT_OPTIONS.quality, DEFAULT_OPTIONS.resolution, DEFAULT_OPTIONS.trees, DEFAULT_OPTIONS.farBuildings, DEFAULT_OPTIONS.shadows, DEFAULT_OPTIONS.antialias],
      [3, 1, true, true, true, true],
    );
    const { settings, warnings } = fromStored({ version: 1, options: { quality: 9, resolution: 0.1, trees: false, farBuildings: false, shadows: false, antialias: false } });
    assert.deepEqual(warnings, []);
    const o = settings.options;
    assert.deepEqual([o.quality, o.resolution, o.trees, o.farBuildings, o.shadows, o.antialias], [3, 0.25, false, false, false, false]);
    assert.deepEqual(toStored(settings).options, { resolution: 0.25, trees: false, farBuildings: false, shadows: false, antialias: false });
    assert.deepEqual(fromStored({ version: 1, options: { quality: 0 } }).settings.options.quality, 0);
  });

  it('has the finer details of the picture by default, the automatic resolution on request, and keeps the choices', () => {
    const off = { surfaces: false, pavements: false, streetDetails: false, softShade: false, photoSky: false, waterMirror: false };
    for (const key of Object.keys(off) as (keyof typeof off)[]) assert.equal(DEFAULT_OPTIONS[key], true, key);
    assert.equal(DEFAULT_OPTIONS.autoResolution, false);
    const { settings, warnings } = fromStored({ version: 1, options: { ...off, autoResolution: true } });
    assert.deepEqual(warnings, []);
    assert.deepEqual(toStored(settings).options, { autoResolution: true, ...off });
    assert.deepEqual(fromStored({ version: 1, options: { quality: 1 } }).settings.options.surfaces, true, 'also in settings stored before them');
  });

  it('has the sky on and the tree and grass detail as the quality level by default, keeps them, and reads a saved switch as a level', () => {
    assert.deepEqual([DEFAULT_OPTIONS.sky, DETAIL_CHOICES[DEFAULT_OPTIONS.treeDetail], DETAIL_CHOICES[DEFAULT_OPTIONS.grassDetail]], [true, 'quality', 'quality']);
    assert.deepEqual(toStored(fromStored({ version: 1, options: { quality: 1 } }).settings).options, { quality: 1 });
    const { settings, warnings } = fromStored({ version: 1, options: { sky: false, treeDetail: 9, grassDetail: DETAIL_OFF } });
    assert.deepEqual(warnings, []);
    assert.deepEqual([settings.options.sky, DETAIL_CHOICES[settings.options.treeDetail], DETAIL_CHOICES[settings.options.grassDetail]], [false, 'high', 'off']);
    assert.deepEqual(fromStored(toStored(settings)).settings.options, settings.options);
    assert.ok(DETAIL_OPTIONS.has('grassDetail') && DETAIL_OPTIONS.has('treeDetail'));
    assert.equal(fromStored({ version: 1, options: { grassDetail: false } }).settings.options.grassDetail, DETAIL_OFF);
    assert.equal(fromStored({ version: 1, options: { grassDetail: true } }).settings.options.grassDetail, 0);
  });

  it('has the Xmas Edition off by default, also in settings stored before it, and keeps it', () => {
    assert.equal(DEFAULT_OPTIONS.xmasEdition, false);
    assert.equal(fromStored({ version: 1, options: { trees: false } }).settings.options.xmasEdition, false);
    const s = defaultSettings();
    s.options.xmasEdition = true;
    assert.deepEqual(toStored(s).options, { xmasEdition: true });
    assert.equal(fromStored(toStored(s)).settings.options.xmasEdition, true);
    const { settings, warnings } = fromStored({ version: 1, options: { xmasEdition: 1 } });
    assert.equal(settings.options.xmasEdition, false);
    assert.equal(warnings.length, 1);
  });

  it('keeps the snowfall off by default and stores it when it is on', () => {
    assert.equal(DEFAULT_OPTIONS.snowing, false);
    assert.equal(fromStored({ version: 1, options: { xmasEdition: true } }).settings.options.snowing, false);
    const s = defaultSettings();
    s.options.snowing = true;
    assert.deepEqual(toStored(s).options, { snowing: true });
    assert.equal(fromStored(toStored(s)).settings.options.snowing, true);
  });

  it('keeps the night off by default and stores it when it is on', () => {
    assert.equal(DEFAULT_OPTIONS.night, false);
    const s = defaultSettings();
    s.options.night = true;
    assert.deepEqual(toStored(s).options, { night: true });
    assert.equal(fromStored(toStored(s)).settings.options.night, true);
  });

  it('shows bare trees with the Xmas Edition unless a season is chosen, also with settings stored before', () => {
    const season = (options: object) => treeSeason(fromStored({ version: 1, options }).settings.options);
    assert.equal(DEFAULT_OPTIONS.treeSeason, 0);
    assert.equal(season({}), 'summer');
    assert.equal(season({ xmasEdition: true }), 'winter');
    assert.equal(season({ xmasEdition: true, treeSeason: 1 }), 'summer');
    assert.equal(season({ treeSeason: 2 }), 'winter');
    // a choice of a later version is kept in range
    assert.equal(fromStored({ version: 1, options: { treeSeason: 9 } }).settings.options.treeSeason, TREE_SEASONS.length - 1);
  });

  it('reads a numeric ?quality= as an option and leaves a level name to the game (it parses names itself)', () => {
    assert.deepEqual(urlOptions(new URLSearchParams('quality=1')), { quality: 1 });
    assert.deepEqual(urlOptions(new URLSearchParams('quality=lowest')), {});
  });

  it('saves and loads, and removes the entry when everything is back at the defaults', () => {
    const store = new MemoryStorage();
    const s = defaultSettings();
    s.bindings = assign(s.bindings, { id: 'throttle', field: 'pad', index: 0 }, 'b5');
    s.options.invertY = true;
    assert.equal(saveSettings(store, s), true);
    assert.ok(store.data.has(SETTINGS_KEY));
    const back = loadSettings(store);
    assert.deepEqual(back.warnings, []);
    assert.deepEqual(back.settings, s);
    assert.equal(saveSettings(store, defaultSettings()), true);
    assert.equal(store.data.has(SETTINGS_KEY), false);
  });

  it('moves settings saved under the old key to the new key on the first load', () => {
    const store = new MemoryStorage();
    const s = defaultSettings();
    s.options.invertY = true;
    assert.equal(saveSettings(store, s), true);
    store.data.set(LEGACY_SETTINGS_KEY, store.data.get(SETTINGS_KEY)!);
    store.data.delete(SETTINGS_KEY);
    const back = loadSettings(store);
    assert.deepEqual(back.warnings, []);
    assert.deepEqual(back.settings, s);
    assert.equal(store.data.has(LEGACY_SETTINGS_KEY), false);
    assert.ok(store.data.has(SETTINGS_KEY));
  });

  it('a reset to the defaults does not bring back settings left under the old key', () => {
    const store = new MemoryStorage();
    const s = defaultSettings();
    s.options.invertY = true;
    assert.equal(saveSettings(store, s), true);
    store.data.set(LEGACY_SETTINGS_KEY, store.data.get(SETTINGS_KEY)!);
    assert.equal(saveSettings(store, defaultSettings()), true);
    assert.equal(store.data.has(LEGACY_SETTINGS_KEY), false);
    assert.deepEqual(loadSettings(store).settings, defaultSettings());
  });

  it('ignores unknown actions and malformed entries, never throws', () => {
    const raw = {
      version: 1,
      bindings: {
        nonsense: { keys: ['KeyQ'] },
        fly: { keys: ['Digit0'], pad: ['button seven'] },
        jump: { keys: ['KeyA', 'KeyB', 'KeyC'] },
        stairs: { keys: ['Escape'] },
        roof: { neg: ['KeyY'] },
        settings: { keys: ['KeyS'] },
        forward: 'W',
        throttle: { pad: ['b5', '-a2'] },
        'mouse-lock': { pad: ['b1'] },
      },
      options: { padLook: 9, deadZone: 'wide', invertY: true, colour: 'red' },
    };
    const { settings, warnings } = fromStored(raw);
    const d = defaultBindings();
    assert.deepEqual(settings.bindings.fly, { ...d.fly, keys: ['Digit0'] }, 'the good part of an entry is kept');
    assert.deepEqual(settings.bindings.jump, d.jump, 'too many keys');
    assert.deepEqual(settings.bindings.stairs, d.stairs, 'reserved key');
    assert.deepEqual(settings.bindings.roof, d.roof, 'a button has no negative keys');
    assert.deepEqual(settings.bindings.settings, d.settings, 'fixed');
    assert.deepEqual(settings.bindings.forward, d.forward);
    assert.deepEqual(settings.bindings.throttle.pad, ['b5', '-a2']);
    assert.deepEqual(settings.bindings['mouse-lock'], d['mouse-lock'], 'keyboard only');
    assert.equal(settings.options.padLook, 1.5, 'clamped to the range');
    assert.equal(settings.options.deadZone, DEFAULT_OPTIONS.deadZone);
    assert.equal(settings.options.invertY, true);
    assert.ok(warnings.length >= 8, warnings.join('\n'));
    for (const bad of [null, 42, 'x', [], { version: 1, bindings: [] }, { version: 1, bindings: { fly: null } }]) assert.doesNotThrow(() => fromStored(bad));
  });

  it('gives the defaults for data of another version and for broken JSON', () => {
    for (const version of [0, 2, '1', undefined]) {
      const r = fromStored({ version, bindings: { fly: { keys: ['Digit0'] } } });
      assert.deepEqual(r.settings, defaultSettings());
      assert.match(r.warnings[0] ?? '', /version/);
    }
    const store = new MemoryStorage();
    store.setItem(SETTINGS_KEY, '{"version":1,');
    const r = loadSettings(store);
    assert.deepEqual(r.settings, defaultSettings());
    assert.match(r.warnings[0] ?? '', /JSON/);
  });

  it('falls back to the defaults where storage is unavailable', () => {
    assert.deepEqual(loadSettings(undefined).settings, defaultSettings());
    assert.equal(saveSettings(undefined, defaultSettings()), false);
    const refusing: SettingsStorage = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
      removeItem() {
        throw new Error('SecurityError');
      },
    };
    assert.deepEqual(loadSettings(refusing).settings, defaultSettings());
    const s = defaultSettings();
    s.options.padLook = 0.5;
    assert.equal(saveSettings(refusing, s), false);
  });

  it('takes options set in the URL over the stored ones', () => {
    const url = urlOptions(new URLSearchParams('invertY=1&padLook=0.4&deadZone=abc&mouseLook='));
    assert.deepEqual(url, { invertY: true, padLook: 0.4 });
    const s = defaultSettings();
    s.options.padLook = 0.8;
    s.options.invertY = false;
    s.options.padSteer = 0.6;
    const o = effectiveOptions(s, url);
    assert.deepEqual([o.invertY, o.padLook, o.padSteer], [true, 0.4, 0.6]);
    assert.deepEqual(urlOptions(new URLSearchParams('invertY=0')), { invertY: false });
  });
});

describe('a new default against saved bindings', () => {
  it('gives M to the map, and the colours no key, without saved bindings', () => {
    const { settings, warnings } = fromStored({ version: 1, bindings: { fly: { keys: ['Digit0'] } } });
    assert.deepEqual(warnings, []);
    assert.deepEqual(settings.bindings.map.keys, ['KeyM']);
    assert.deepEqual(settings.bindings.colours.keys, []);
  });

  it('keeps a saved M on another action and takes it from the map instead, with a warning', () => {
    const { settings, warnings } = fromStored({ version: 1, bindings: { colours: { keys: ['KeyM', 'Digit0'] } } });
    assert.deepEqual(settings.bindings.colours.keys, ['KeyM', 'Digit0']);
    assert.deepEqual(settings.bindings.map.keys, []);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /^map: M is used by your own binding of colours/);
    // a saved map binding is the user's own too: nothing is taken
    const both = fromStored({ version: 1, bindings: { colours: { keys: ['KeyM'] }, map: { keys: ['KeyM'] } } });
    assert.deepEqual([both.settings.bindings.colours.keys, both.settings.bindings.map.keys], [['KeyM'], ['KeyM']]);
  });
  it('D-pad up opens the map in a vehicle, unless the player has given it to something else there', () => {
    assert.deepEqual(fromStored({ version: 1, bindings: {} }).settings.bindings['drive-map'].pad, ['b12']);
    const own = fromStored({ version: 1, bindings: { 'drive-view': { pad: ['b12'] }, map: { pad: ['b13'] } } }).settings.bindings;
    assert.deepEqual([own['drive-view'].pad, own['drive-map'].pad, own.map.pad], [['b12'], [], ['b13']]);
    const stored = fromStored({ version: 1, bindings: { 'drive-map': { keys: ['KeyC'] }, sprint: { keys: ['KeyC'] } } }).settings.bindings;
    assert.deepEqual([stored['drive-map'].keys, stored.sprint.keys, keyActions(stored, 'KeyC', 'walk')], [[], [], ['crouch']], 'no key for what only the gamepad does');
    assert.deepEqual(fromStored({ version: 1, bindings: { fly: { pad: ['b12'] } } }).settings.bindings['drive-map'].pad, ['b12'], 'on foot it is another button');
  });
});

describe("a device's own default quality", () => {
  const phone = defaultOptions('lowest');
  const memory = (): SettingsStorage & { text: () => string | null } => {
    const items = new Map<string, string>();
    return { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v), removeItem: (k) => void items.delete(k), text: () => [...items.values()][0] ?? null };
  };

  it('is what loads while nothing is saved, and is not written by another change', () => {
    const store = memory();
    const { settings } = loadSettings(store, phone);
    assert.equal(settings.options.quality, 0);
    settings.options.night = true;
    saveSettings(store, settings, phone);
    assert.deepEqual(JSON.parse(store.text()!).options, { night: true });
  });

  it('keeps a chosen quality, also the one that other devices start on', () => {
    const store = memory();
    const s = defaultSettings(phone);
    s.options.quality = DEFAULT_OPTIONS.quality;
    saveSettings(store, s, phone);
    assert.equal(loadSettings(store, phone).settings.options.quality, DEFAULT_OPTIONS.quality);
  });

  it('does not change a saved quality', () => {
    assert.equal(fromStored({ version: 1, options: { quality: 2 } }, phone).settings.options.quality, 2);
    assert.equal(defaultOptions().quality, DEFAULT_OPTIONS.quality);
  });
});

describe('the defaults of a touch screen', () => {
  it('leave out the key help and the frame rate, and keep them when the player chose them', () => {
    const touch = defaultOptions('lowest', true);
    assert.deepEqual([touch.helpLevel, touch.showStats], [0, false]);
    const { settings } = fromStored({ version: 1, options: { helpLevel: 2, showStats: true } }, touch);
    assert.deepEqual([settings.options.helpLevel, settings.options.showStats], [2, true]);
  });
});

describe('the key help', () => {
  it('is closed at the first start, and a saved full help stays', () => {
    assert.equal(defaultOptions().helpLevel, 1);
    assert.equal(fromStored({ version: 1, options: { helpLevel: 2 } }).settings.options.helpLevel, 2);
  });
});

describe('nextHelpLevel', () => {
  it('steps full, driving keys only, none and back while driving', () => {
    assert.deepEqual([2, 1, 0].map((l) => nextHelpLevel(l, true)), [1, 0, 2]);
  });
  it('on foot only hides or shows the full help', () => {
    assert.deepEqual([2, 1, 0].map((l) => nextHelpLevel(l, false)), [1, 2, 2]);
  });
});

describe('raceStartsReach', () => {
  it('only near them by default: within 50 m', () => {
    assert.equal(raceStartsReach(DEFAULT_OPTIONS), 50);
    assert.equal(raceStartsReach({ showRaceStarts: true, raceStarts: 0, raceStartsRange: 200 }), 200);
  });

  it('everywhere: no limit', () => {
    assert.equal(raceStartsReach({ showRaceStarts: true, raceStarts: 1, raceStartsRange: 200 }), undefined);
  });

  it('the starts are on by default; off: no limit for the race that the player chose', () => {
    assert.equal(DEFAULT_OPTIONS.showRaceStarts, true);
    assert.equal(raceStartsReach({ showRaceStarts: false, raceStarts: 0, raceStartsRange: 200 }), undefined);
  });
});

it('the strength of the hill: the strongest at the start, and in place of one that does not exist', () => {
  const read = (hillStrength: unknown) => fromStored({ version: SETTINGS_VERSION, options: { hillStrength } }).settings.options.hillStrength;
  assert.equal(DEFAULT_OPTIONS.hillStrength, 4);
  assert.deepEqual([0, 3, -1, 5, 1.5, 'x', null].map(read), [0, 3, 4, 4, 4, 4, 4]);
});
