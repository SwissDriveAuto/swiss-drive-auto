import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { expect, gate, test } from './game.ts';

// a football pitch of the map (the test map has no layer `objects` of its own), and a court whose sport nobody draws
const OBJECTS: MapObject[] = [
  { kind: 'pitch', osm: 'w1', x: 420, z: 200, heading: 0.5, length: 100, width: 64, sports: ['soccer'], surface: 'artificial' },
  { kind: 'pitch', osm: 'w2', x: 520, z: 200, heading: 0, length: 24, width: 11, sports: ['tennis'], surface: 'clay' },
];

test('a football pitch of the map is drawn on the ground, in a race too', async ({ game }) => {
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
  game.addRace({ id: 'pitch', name: 'Past the pitch', start: gate(400), checkpoints: [gate(500)], finish: gate(600) });
  await game.open({ x: 395, y: 20 });
  const drawn = '(vt) => vt.objects.count.objects === 1 && vt.objects.count.laid === 1 && vt.objects.count.standing === 4 && vt.objects.count.waiting === 0';
  await game.until('the pitch is drawn', drawn);
  expect(await game.vt((vt) => [vt.objects.bare(420, 200), vt.objects.bare(520, 200)]), 'no blades of grass on it').toEqual([true, false]);
  await expect(game.page.locator('#race-prompt')).toContainText('Past the pitch');
  await game.press('Enter');
  await game.until('the race is ready on the line', (vt) => vt.races.racing && vt.driving?.active);
  await game.until('the pitch is still there', drawn);
});
