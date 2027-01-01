/** Each key of the help does its action in its mode. */
import { SPECS, type ActionId } from '../src/bindings.ts';
import { expect, test, text, type Game, type Vt } from './game.ts';

/** What the page tells about the player now, for "this key changes that". */
const PROBES = {
  north: (vt: Vt) => -vt.walker.position.z,
  east: (vt: Vt) => vt.walker.position.x,
  height: (vt: Vt) => vt.walker.position.y,
  left: (vt: Vt) => -vt.camera.getWorldDirection(vt.camera.position.clone()).x,
  up: (vt: Vt) => vt.camera.getWorldDirection(vt.camera.position.clone()).y,
  speed: (vt: Vt) => vt.driving.speedKmh,
  vehicleLeft: (vt: Vt) => vt.driving.yaw,
} as const;
type Probe = keyof typeof PROBES;

/** Holds `code` until the probe went up (1) or down (−1) by `by`. */
async function changes(game: Game, code: string, probe: Probe, dir: 1 | -1, by: number): Promise<void> {
  const read = PROBES[probe];
  const before = await game.vt(read);
  await game.page.keyboard.down(code);
  try {
    await expect.poll(async () => ((await game.vt(read)) - before) * dir, { message: `${code} changes "${probe}" by more than ${by * dir}`, intervals: [50] }).toBeGreaterThan(by);
  } finally {
    await game.page.keyboard.up(code);
  }
}

/** Presses `code` and waits for `value` to be another one; returns it. */
async function switches<T>(game: Game, code: string, what: string, value: ((vt: Vt) => T) | string): Promise<T> {
  const before = await game.vt(value);
  await game.press(code);
  await expect.poll(async () => JSON.stringify(await game.vt(value)), { message: `${code} changes ${what}` }).not.toBe(JSON.stringify(before));
  return game.vt<T>(value);
}

type Check = (game: Game, code: string, dir: 1 | -1) => Promise<unknown>;
const axis = (probe: Probe, by: number): Check => (game, code, dir) => changes(game, code, probe, dir, by);
const option = (name: string): Check => (game, code) => switches(game, code, `the option ${name}`, `(vt) => vt.settings.options.${name}`);
const says = (like: string): Check => async (game, code) => {
  await game.press(code);
  await game.note(like);
};

/** A panel that a key opens and closes again. */
const opens = (what: string, isOpen: (vt: Vt) => unknown): Check => async (game, code) => {
  await game.press(code);
  await game.until(`${code} opens ${what}`, isOpen);
  await game.press(code);
  await expect.poll(async () => !(await game.vt(isOpen)), { message: `${code} closes ${what}` }).toBe(true);
};
/** Keys that act in every mode. */
const GENERAL: Partial<Record<ActionId, Check>> = {
  settings: opens('the settings', (vt) => vt.settings.open),
  map: opens('the map', (vt) => vt.nav.mapOpen),
  pause: opens('the pause', (vt) => vt.pause.on),
  buildings: option('buildingLook'),
  ground: option('groundLook'),
  quality: option('quality'),
  help: option('helpLevel'),
};

const WALK: Partial<Record<ActionId, Check>> = {
  forward: axis('north', 0.5),
  // the probe looks east to west: turning right is negative
  turn: (game, code, dir) => changes(game, code, 'left', dir === 1 ? -1 : 1, 0.1),
  look: axis('up', 0.1),
  strafe: axis('east', 0.5),
  jump: axis('height', 0.2),
  crouch: (game, code) => switches(game, code, 'crouching', (vt) => vt.walker.crouched),
  fly: (game, code) => switches(game, code, 'flying', (vt) => vt.walker.fly),
  vehicle: option('vehicle'),
  'race-start': says(text('game.race.noStart').slice(0, 20)),
  'race-driver': says(text('game.race.noStart').slice(0, 20)),
  drive: async (game, code) => {
    await switches(game, code, 'driving', (vt) => !!vt.driving?.active);
    await switches(game, code, 'driving', (vt) => !!vt.driving?.active);
  },
};

const FLY: Partial<Record<ActionId, Check>> = {
  forward: WALK.forward!,
  strafe: WALK.strafe!,
  climb: axis('height', 0.5),
  'fly-faster': option('flySpeed'),
  'fly-slower': option('flySpeed'),
};

const DRIVE: Partial<Record<ActionId, Check>> = {
  throttle: (game, code, dir) => (dir === 1 ? changes(game, code, 'speed', 1, 8) : changes(game, code, 'speed', -1, 4)),
  steer: async (game, code, dir) => {
    await game.hold('KeyW', 'the car drives', (vt) => vt.driving.speedKmh > 15);
    await changes(game, code, 'vehicleLeft', dir === 1 ? -1 : 1, 0.05);
  },
  handbrake: async (game, code) => {
    await game.hold('KeyW', 'the car drives', (vt) => vt.driving.speedKmh > 25);
    await game.hold(code, 'the handbrake stops the car', (vt) => vt.driving.speedKmh < 3);
  },
  'drive-view': (game, code) => switches(game, code, 'the camera', (vt) => vt.driving.view),
  'drive-reset': says(text('game.drive.reset')),
  'jump-hill': async (game, code) => {
    await switches(game, code, 'a hill', (vt) => vt.hills.length);
    await switches(game, code, 'a hill', (vt) => vt.hills.length);
  },
  'hill-strength': async (game, code) => {
    const before = await game.vt((vt) => vt.settings.options.hillStrength);
    await game.press(code);
    await game.until('another strength', `(vt) => vt.settings.options.hillStrength !== ${before}`);
  },
  vehicle: async (game, code) => {
    await switches(game, code, 'the vehicle', (vt) => vt.driving.kind);
    await switches(game, code, 'the vehicle', (vt) => vt.driving.kind);
  },
};

/** Actions that another test presses the keys of. */
const ELSEWHERE: Partial<Record<ActionId, string>> = {
  run: 'move.spec.ts',
  'mouse-lock': 'move.spec.ts',
  lean: 'drive.spec.ts',
  'drive-run': 'race-drive.spec.ts',
  'race-abort': 'race-drive.spec.ts',
  'vehicle-look': 'split-screen.spec.ts',
  'map-teleport': 'map.spec.ts',
  roof: 'house.spec.ts',
  stairs: 'house.spec.ts',
  'level-up': 'house.spec.ts',
  'level-down': 'house.spec.ts',
  design: 'race-3d.spec.ts',
  'place-forward': 'house-place.spec.ts',
  'place-side': 'house-place.spec.ts',
  'place-turn': 'house-place.spec.ts',
  'place-raise': 'house-place.spec.ts',
  'place-fine': 'house-place.spec.ts',
  'place-ground': 'house-place.spec.ts',
  'place-here': 'house-place.spec.ts',
  'place-save': 'house-place.spec.ts',
};

/** All keys of an action, with the direction of an axis. */
const keysOf = (id: string): [string, 1 | -1][] => {
  const a = SPECS.find((s) => s.id === id)!;
  return [...(a.keys ?? []).map((k): [string, 1] => [k, 1]), ...(a.negKeys ?? []).map((k): [string, -1] => [k, -1])];
};

async function pressAll(game: Game, checks: Partial<Record<ActionId, Check>>, reset: () => Promise<unknown>): Promise<void> {
  for (const [id, check] of Object.entries(checks))
    for (const [code, dir] of keysOf(id))
      await test.step(`${code}: ${id}`, async () => {
        await reset();
        await check(game, code, dir);
      });
}

test('keys: every key of the help has a test', () => {
  const tested = new Set([GENERAL, WALK, FLY, DRIVE, ELSEWHERE].flatMap((c) => Object.keys(c)));
  const missing = SPECS.filter((a) => (a.keys?.length || a.negKeys?.length) && !tested.has(a.id) && !/^(design|level)-/.test(a.id)).map((a) => a.id);
  expect(missing, 'actions with a key but without a test here').toEqual([]);
});

test('keys: walking', { tag: '@core' }, async ({ game }) => {
  await game.open({ x: 0, y: -60 });
  await pressAll(game, WALK, () =>
    game.vt((vt) => {
      vt.walker.fly = false;
      vt.setView(0);
    }),
  );
});

test('keys: flying', async ({ game }) => {
  await game.open({ x: 0, y: -60, up: 60 });
  await pressAll(game, FLY, () => game.vt((vt) => vt.setView(0)));
});

test('keys: driving', async ({ game }) => {
  await game.open({ x: 420, y: 20 });
  await pressAll(game, DRIVE, () => game.drive());
});

test('keys: the next engine sound has no key at first; with one it changes the engine of the vehicle in use, also in a race', async ({ game }) => {
  game.addRace({ id: 'street' });
  await game.open({ x: 420, y: 20 });
  const hint = game.page.locator('#drive-keys', { hasText: text('bindings.action.engineSound.short') });
  await game.drive();
  await expect(hint, 'not in the help without a key').toHaveCount(0);
  const page = await game.settings(text('settings.tab.keys'));
  await page.locator('[data-key="k:engine-sound:keys:0"]').click();
  await game.press('F7');
  await expect.poll(() => game.vt((vt) => vt.settings.bindings['engine-sound'].keys)).toEqual(['F7']);
  await game.press('Escape');
  await expect(hint).toHaveCount(1);
  const choices = () => game.vt((vt) => ['carSound', 'bikeSound', 'kartSound'].map((k) => vt.settings.options[k]));
  await game.press('F7');
  await expect.poll(choices, 'the car').toEqual([1, 0, 0]);
  await game.press('F3', 'F3');
  await game.until('the go-kart', (vt) => vt.driving.kind === 'kart');
  await game.press('F7');
  await expect.poll(choices, 'the go-kart has its own').toEqual([1, 0, 1]);
  await game.note(text('game.sound.now', { name: text('game.sound.builtin.kart') }));
  await game.vt((vt) => vt.startRace('street'));
  await game.until('the race', (vt) => vt.races.racing && vt.driving?.active);
  await game.press('F7');
  await expect.poll(choices, 'in a race').toEqual([1, 0, 2]);
  expect(await game.vt((vt) => vt.races.racing), 'the race goes on').toBe(true);
  expect(await game.savedOptions()).toMatchObject({ carSound: 1, kartSound: 2 });
});

test('keys: in every mode', async ({ game }) => {
  // without ?quality=, which wins over the key
  await game.open({ x: 420, y: 20 }, { quality: '' });
  await pressAll(game, GENERAL, async () => undefined);
  await game.drive();
  await pressAll(game, GENERAL, async () => undefined);
});
