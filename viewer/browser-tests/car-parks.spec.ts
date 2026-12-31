import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { expect, gate, test, text, type Game } from './game.ts';

// two rows of a car park of the map, with a lane between them (the test map has no layer `objects` of its own)
const OBJECTS: MapObject[] = [60, 71].flatMap((south, row) => Array.from({ length: 16 }, (_, i): MapObject => ({ kind: 'parking-space', osm: 'w1', x: 420 + i * 2.5, z: south, heading: row ? Math.PI : 0, lines: i ? 'left' : 'both', guessed: ['place'] })));

test.beforeEach(async ({ game }) => {
  await game.page.route('**/manifest.json*', async (route) => {
    const manifest = await (await route.fetch()).json();
    if (manifest.roadLines) manifest.objects = { ...manifest.roadLines, files: 'objects/{x}_{y}.json' };
    await route.fulfill({ json: manifest });
  });
  // (each tile of the test map would have them)
  let sent = false;
  await game.page.route('**/objects/*_*.json*', (route) => {
    const objects = sent ? [] : OBJECTS;
    sent = true;
    return route.fulfill({ json: { format: 'yourmap-objects', version: 1, objects } });
  });
});

/** The parked cars that are drawn, and the pieces of the lines. */
const seen = (game: Game) =>
  game.vt((vt) => {
    const drawn = (name: string): number => {
      const mesh = vt.scene.getObjectByName(name);
      return mesh?.visible ? mesh.count : 0;
    };
    return { cars: ['hatchback', 'estate', 'saloon', 'tall', 'van'].reduce((n, kind) => n + drawn(kind) + drawn(`${kind}-far`), 0), lines: drawn('parking-lines') };
  });

for (const realistic of [false, true])
  test(`a car park has its lines and its cars; ${realistic ? 'a realistic race keeps both' : 'an arcade race has only the lines'}`, async ({ game }) => {
    game.addRace({ id: 'park', name: 'Past the car park', start: gate(400), checkpoints: [gate(500)], finish: gate(600) });
    // (the lines are detail of medium and high)
    await game.open({ x: 395, y: 20 }, { quality: 'medium' });
    // each row has a line more than places, and each line two pieces
    await expect.poll(async () => (await seen(game)).lines).toBe(2 * (OBJECTS.length + 2));
    // few cars by default
    await expect.poll(async () => (await seen(game)).cars).toBeGreaterThan(0);
    expect((await seen(game)).cars).toBeLessThan(OBJECTS.length / 3);
    await (await game.settings(text('settings.tab.graphics'))).locator('#opt-parkedCars').selectOption('0');
    await expect.poll(async () => (await seen(game)).cars).toBeGreaterThan(OBJECTS.length / 3);
    await game.press('Escape');
    if (realistic) {
      await (await game.settings(text('settings.tab.driving'))).locator('#opt-realisticRaces').click();
      await game.press('Escape');
    }
    await expect(game.page.locator('#race-prompt')).toContainText('Past the car park');
    await game.press('Enter');
    await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
    if (realistic) await expect.poll(async () => (await seen(game)).cars).toBeGreaterThan(OBJECTS.length / 3);
    else await expect.poll(async () => (await seen(game)).cars).toBe(0);
    expect((await seen(game)).lines).toBe(2 * (OBJECTS.length + 2));
  });
