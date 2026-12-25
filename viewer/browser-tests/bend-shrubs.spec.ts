import { expect, test } from './game.ts';

/** The corner where the East Road and the Bridge Road meet, and nothing else: its outside is in the south-east. */
const CORNER = { x: 700, y: -600 };

test('shrubs stand at the outside of a bend, and nothing that a vehicle meets changes with them', async ({ game }) => {
  const look = () =>
    game.vt((vt, corner) => {
      const w = vt.worldStreamer;
      const a = w.shrubs.mesh.geometry.getAttribute('vtShrub');
      const places = Array.from({ length: w.shrubs.count }, (_, i) => [a.getX(i) - corner.x, a.getZ(i) + corner.y] as [number, number]);
      return { places, trunks: w.trunksNear(corner.x, -corner.y, 150) };
    }, CORNER);
  const at = { x: CORNER.x + 8, y: CORNER.y - 8 };
  await game.open(at, { quality: 'medium' });
  await game.until('the shrubs stand', (vt) => vt.world.loading === 0 && vt.worldStreamer.shrubs?.count > 5 && !vt.worldStreamer.shrubs.planting);
  const medium = await look();
  // [east of the corner, south of it]: never in the inside, which is north-west of it, nor on the two roads
  for (const [east, south] of medium.places) expect(Math.max(east, south), `${east}, ${south}`).toBeGreaterThan(4 + 2);
  // the lowest quality has none, with the same trunks
  await game.open(at, { quality: 'lowest' });
  await game.until('the ground is drawn', (vt) => vt.world.loading === 0 && vt.worldStreamer.shrubs !== undefined);
  const lowest = await look();
  expect(lowest.places).toEqual([]);
  expect(lowest.trunks).toEqual(medium.trunks);
});
