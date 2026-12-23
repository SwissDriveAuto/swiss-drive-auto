import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { expect, test, text, type Game, type Vt } from './game.ts';

// a speed table with a zebra crossing on the street, and a hump behind it (the test map has no layer `objects` of its own)
const size = { width: 7, height: 0.08 };
const OBJECTS: MapObject[] = [
  { kind: 'crossing', osm: 'n1', x: 480, z: -20, heading: Math.PI / 2 },
  { kind: 'speed-table', osm: 'n1', x: 480, z: -20, heading: Math.PI / 2, length: 8, ...size },
  { kind: 'speed-hump', osm: 'n2', x: 520, z: -20, heading: Math.PI / 2, length: 4, ...size },
];

test.beforeEach(async ({ game }) => {
  await game.page.route('**/manifest.json*', async (route) => {
    const manifest = await (await route.fetch()).json();
    if (manifest.roadLines) manifest.objects = { ...manifest.roadLines, files: 'objects/{x}_{y}.json' };
    await route.fulfill({ json: manifest });
  });
  await game.page.route('**/objects/*_*.json*', (route) => route.fulfill({ json: { format: 'yourmap-objects', version: 1, objects: OBJECTS } }));
});

/** How far the road at `x` stands over the straight line between 10 m before and 10 m after it, m. */
const lift = (game: Game, x: number) =>
  game.vt((vt: Vt, at: number) => {
    const y = (e: number): number => vt.village.network.groundAt(e, -20, vt.village.terrainHeightAt(e, -20), vt.village.terrainHeightAt(e, -20));
    return y(at) - (y(at - 10) + y(at + 10)) / 2;
  }, x);

const setting = async (game: Game, tab: 'driving' | 'world', id: string) => {
  await (await game.settings(text(`settings.tab.${tab}`))).locator(id).click();
  await game.press('Escape');
};

test('the car goes up and down on a mapped speed table and a hump with the setting, and stays on the ground', async ({ game }) => {
  await game.open({ x: 420, y: 18.3, heading: 90 });
  await game.until('the road is loaded', (vt) => vt.village.network.segmentCount > 0);
  expect(Math.abs(await lift(game, 480)), 'flat by default').toBeLessThan(0.02);
  await setting(game, 'world', '#opt-roadHumps');
  await expect.poll(() => lift(game, 480)).toBeGreaterThan(0.06);
  expect(await lift(game, 520)).toBeGreaterThan(0.06);
  await game.drive({ x: 420, y: 18.3, heading: 90 });
  const jump = await game.driveUntil('the car is over both', 50, (vt) => vt.driving.x > 540);
  expect(jump, 'the largest jump between two pictures, m').toBeLessThan(0.06);
});

for (const realistic of [false, true])
  test(`${realistic ? 'a realistic race has the table' : 'an arcade race has the flat road'}, whatever the setting says`, async ({ game }) => {
    const gate = (x: number) => ({ x, z: -20, yaw: -Math.PI / 2 });
    game.addRace({ id: 'bumpy', name: 'Bumpy race', start: gate(400), checkpoints: [gate(500)], finish: gate(600) });
    await game.open({ x: 395, y: 20 });
    await setting(game, realistic ? 'driving' : 'world', realistic ? '#opt-realisticRaces' : '#opt-roadHumps');
    await expect(game.page.locator('#race-prompt')).toContainText('Bumpy race');
    if (!realistic) await expect.poll(() => lift(game, 480), { message: 'the free drive before' }).toBeGreaterThan(0.06);
    await game.press('Enter');
    await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
    if (realistic) await expect.poll(() => lift(game, 480)).toBeGreaterThan(0.06);
    else expect(Math.abs(await lift(game, 480))).toBeLessThan(0.02);
  });
