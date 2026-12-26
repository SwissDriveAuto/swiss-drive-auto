import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { makeGameRecipe, type GameRecipeHost } from './game-recipe.ts';
import { DEFAULT_QUALITY } from './graphics.ts';
import { checkRecipe, type PictureRecipe } from './picture-recipe.ts';
import { DEFAULT_OPTIONS, type Options } from './settings.ts';

/** Made-up places in the map's coordinates: [east, north, height]. */
const EYE = [2605123.4567, 1204321.9876, 812.3456] as const;
const CAR = [2605130.25, 1204330.75, 808.125] as const;

/** A game that was started in the block with this origin, with the same things at the same places of the map. */
function gameAt(e0: number, n0: number, opened?: ReturnType<GameRecipeHost['opened']>, second?: Partial<Options>): { recipe: PictureRecipe; look: Vector3 } {
  const world = ([e, n, y]: readonly [number, number, number]) => ({ x: e - e0, y, z: n0 - n });
  const eye = world(EYE);
  const car = world(CAR);
  // the camera hangs on the head of the player, as in the game
  const rig = new Group();
  rig.position.set(eye.x, eye.y - 1.6, eye.z);
  rig.rotation.y = -Math.PI / 6;
  const camera = new PerspectiveCamera(50, 1.5, 0.05, 500);
  camera.position.y = 1.6;
  camera.rotation.set(-0.2, 0, 0);
  rig.add(camera);
  const removal = (kind: string, e: number, n: number) => ({ kind, e, n, label: 'Example street 1', ref: kind === 'building' ? 'b-1' : undefined });
  const vehicle = { position: car, yaw: -Math.PI / 2, pitch: 0.1, roll: -0.05, steer: 0.2, wheelSpin: 40, braking: true, grounded: true, speed: 22 };
  const driving = (kind: string) => ({ placed: true, active: true, kind, vehicle: { position: car, drawn: vehicle }, bike: { drawn: { wheelie: 0, groundPitch: 0, compress: 0 } } });
  const seats = [{ driving: driving('car') }, ...(second ? [{ driving: driving(second.vehicle ? 'bike' : 'car') }] : [])];
  const gate = world([CAR[0] + 50, CAR[1], 0]);
  const host = {
    game: {
      scenery: { origin: { e0, n0 }, buildingStyle: 'facades' },
      worldPkg: { look: 'game', manifest: { crs: { horizontal: 'EPSG:2056', vertical: 'LN02' } }, trains: { enabled: false, list: [] } },
      walker: { fly: false },
      seats,
      removals: { applied: [removal('tree', EYE[0] + 9, EYE[1]), removal('tree', EYE[0] + 9000, EYE[1]), removal('building', EYE[0], EYE[1] + 30)] },
      objectScene: { drawnItems: [{ id: 'secret-id', name: 'My own name', kind: 'object', type: 'bench', at: [CAR[0], CAR[1]], heading: 0, size: [2, 0.6] }] },
      races: { obstacleMode: 'arcade', scene: { drawn: { gates: [{ gate: { x: gate.x, z: gate.z, yaw: 0, width: 14, look: 'checkpoint' }, y: 809, state: 'next' }], starts: [] }, shownRamps: [], ghost: { shown: undefined } } },
    },
    prefs: { options: () => ({ ...DEFAULT_OPTIONS, night: true }) },
    optionsOf: (seat: unknown, o: Options) => (seat === seats[1] ? { ...o, ...second } : o),
    graphics: { quality: DEFAULT_QUALITY, waterTime: 5 },
    antialias: true,
    house: { house: undefined, placement: { x: 0, z: 0 } },
    objects: { ownObjects: new Map(), shownExtraObjects: () => [] },
    stamp: () => ({ data: 'swissALTI3D 2020' }),
    revisions: () => ({ '2600-1200': { revision: 'r-1' } }),
    gameName: 'A game',
    hostVersion: 'v1\nabc',
    opened: () => opened,
  } as unknown as GameRecipeHost;
  const recipe = makeGameRecipe(host)({ picture: { format: 'screen', width: 1500, height: 1000 }, camera, distance: 7, time: 12 });
  assert.ok(recipe);
  return { recipe, look: camera.getWorldDirection(new Vector3()) };
}

/** All numbers to a hundredth of a millimetre: the origins differ, and so do the last digits of a sum. */
const rounded = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_, x: unknown) => (typeof x === 'number' ? Number(x.toFixed(5)) + 0 : x)));

test('a game that was started in another block, with another origin, gives the same recipe', () => {
  const here = gameAt(2600000, 1200000);
  const there = gameAt(2696000, 1088000);
  assert.deepEqual(rounded(there.recipe), rounded(here.recipe));
  assert.ok(!JSON.stringify(here.recipe).includes('2600000'), 'the origin is not in it');
});

test('the camera and the vehicle are where they are on the map, with the height above the sea', () => {
  const { recipe, look } = gameAt(2696000, 1088000);
  const { camera, vehicles, player } = recipe;
  [camera.e, camera.n, camera.height].forEach((v, i) => assert.ok(Math.abs(v - EYE[i]!) < 1e-6));
  assert.ok(Math.abs(camera.heading - 30) < 1e-9, `${camera.heading}`);
  // the angles give the direction that the camera looks in
  const [to, up] = [camera.heading, camera.pitch].map((d) => (d * Math.PI) / 180) as [number, number];
  assert.ok(look.distanceTo(new Vector3(Math.sin(to) * Math.cos(up), Math.sin(up), -Math.cos(to) * Math.cos(up))) < 1e-9);
  assert.deepEqual([camera.fov, camera.aspect, camera.distance], [50, 1.5, 7]);
  const [car] = vehicles;
  assert.deepEqual([car!.e, car!.n, car!.height], [...CAR]);
  assert.ok(Math.abs(car!.heading - 90) < 1e-9);
  assert.equal(player.mode, 'drive');
});

test('it is a recipe that can be read, with what is near, and nothing private', () => {
  const { recipe } = gameAt(2600000, 1200000);
  assert.deepEqual(checkRecipe(JSON.parse(JSON.stringify(recipe))), recipe);
  assert.equal(recipe.world.removed.trees.length, 1, 'the tree 9 km away is not in the view');
  assert.equal(recipe.options.night, true);
  assert.equal(recipe.versions.host, 'v1 abc');
  assert.deepEqual(recipe.versions.map.blocks, { '2600-1200': { revision: 'r-1' } });
  for (const secret of ['Example street', 'secret-id', 'My own name']) assert.ok(!JSON.stringify(recipe).includes(secret), secret);
});

test('an opened picture that is saved again has what it shows, with the camera and the map of now', () => {
  const { vehicles, player, moment, world, leftOut, options } = gameAt(2600000, 1200000).recipe;
  const opened = { vehicles: [{ ...vehicles[0]!, speed: 1 }], player: { ...player, mode: 'walk' as const }, options: { ...options, night: false }, moment: { lights: 1, water: 2 }, world: { ...world, trains: [] }, leftOut };
  const { recipe } = gameAt(2696000, 1088000, opened);
  const { versions, camera } = gameAt(2696000, 1088000).recipe;
  assert.deepEqual(rounded(recipe), rounded({ ...recipe, ...opened, versions, camera }));
  assert.deepEqual([recipe.player.mode, recipe.options.night, recipe.moment.water], ['walk', false, 2]);
});

test('two people at the screen: each vehicle has the model and the colour of its own person', () => {
  const looks = (second: Partial<Options>) => gameAt(2600000, 1200000, undefined, second).recipe.vehicles.map((v) => [v.kind, v.model, v.paint]);
  const { carModel, carPaint } = DEFAULT_OPTIONS;
  assert.deepEqual(looks({ carModel: 'other-car', carPaint: 0x2255aa }), [['car', carModel, carPaint], ['car', 'other-car', 0x2255aa]]);
  assert.deepEqual(looks({ vehicle: 1, bikeModel: 'other-bike', bikePaint: 0xffcc00, carPaint: 0x2255aa }), [['car', carModel, carPaint], ['bike', 'other-bike', 0xffcc00]]);
});
