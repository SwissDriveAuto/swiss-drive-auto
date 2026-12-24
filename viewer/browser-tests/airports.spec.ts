import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { expect, test } from './game.ts';

// an airfield of the map (the test map has no layer `objects` of its own)
const OBJECTS: MapObject[] = [
  { kind: 'runway', osm: 'w1', x: 420, z: 200, heading: 0, length: 600, width: 30, surface: 'asphalt', names: ['36', '18'], displaced: [0, 0], stopway: [0, 0] },
  { kind: 'paving', x: 420, z: 200, paths: [[-15, -300, 15, -300, 15, 300, -15, 300]] },
  { kind: 'taxi-lines', osm: 'w2', x: 480, z: 200, paths: [[-40, 0, 20, 0]] },
  { kind: 'aircraft', osm: 'w3', x: 500, z: 200, heading: 1.57, size: 'small' },
  { kind: 'boarding-bridge', osm: 'w3', x: 520, z: 230, heading: 0.5, length: 20, size: 'medium' },
  { kind: 'airport-lights', x: 420, z: 60, paths: [[-17, 0, 17, 0, -17, 60, 17, 60]], colour: 'white', raised: true },
  { kind: 'airport-lights', x: 420, z: 60, heading: 0, paths: [[0, 0]], colour: 'red' },
  { kind: 'windsock', osm: 'n1', x: 445, z: 60 },
  { kind: 'airport-fence', osm: 'w4', x: 450, z: 100, height: 3, paths: [[0, -30, 0, 30]] },
];

test('a runway of the map is painted, an aircraft and a boarding bridge stand beside it, and its ground is paved', async ({ game }) => {
  await game.page.route('**/manifest.json*', async (route) => {
    const manifest = await (await route.fetch()).json();
    if (manifest.roadLines) manifest.objects = { ...manifest.roadLines, files: 'objects/{x}_{y}.json' };
    await route.fulfill({ json: manifest });
  });
  // (each tile of the test map has them: the runway is drawn once)
  await game.page.route('**/objects/*_*.json*', (route) => route.fulfill({ json: { format: 'yourmap-objects', version: 1, objects: OBJECTS.filter((o) => o.kind === 'runway' || !route.request().url().includes('objects/1_')) } }));
  await game.open({ x: 395, y: 20 });
  await game.until('the paint is laid and the aircraft stands', (vt) => vt.airports.count.lines >= 3 && vt.airports.count.standing >= 47 && vt.airports.count.waiting === 0);
  expect(await game.vt((vt) => [vt.worldStreamer.network.surfaceAt(420, 60), vt.worldStreamer.network.surfaceAt(450, 60)]), 'on the runway, and beside it').toEqual(['paved', 'off']);
  expect(await game.vt((vt) => vt.airportLights.count), 'no light by day').toBe(0);
  const settings = await game.settings('World');
  await settings.locator('#opt-night').check();
  await game.until('the lights shine', (vt) => vt.airportLights.count >= 5);
});
