/** Low underpasses: the flat roof that fits under the road above, and the ground that is opened only inside the concrete. Made-up geometry at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { buildRoadNetwork, pointAt, profileAt, type RoadNetwork } from './road-network.ts';
import type { RoadLine } from './roads.ts';
import { fixtureRoad, tunnelHill, tunnelLines } from './tunnel-fixture.ts';
import { tunnelPortals } from './tunnel-portals.ts';
import { fitRoofs, LEAST_ROOM } from './tunnel-roofs.ts';
import { BOX_SLAB, BOX_WALL, insideOpening, portalPush, tubeSection } from './tunnels.ts';

const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const area: Rect = { minE: E - 300, minN: N - 300, maxE: E + 300, maxN: N + 300 };
const HALF = 12;
const DECK = 500;

/** An embankment along N, `cover` m high, that the road along E goes under between ±HALF. */
const bank = (cover: number) => (e: number, _n: number) => DECK + cover * Math.max(0, Math.min(1, (HALF - Math.abs(e - E)) / 3));
const lines = (cover: number, tunnel: number[][][] = [[[-HALF, 0], [HALF, 0]]]): RoadLine[] => [
  fixtureRoad([[-200, 0], [-HALF, 0]]),
  ...tunnel.map((points) => fixtureRoad(points, { tunnel: true, name: 'Fictional Underpass' })),
  fixtureRoad([[HALF, 0], [200, 0]]),
  fixtureRoad([[0, -200, DECK + cover], [0, 200, DECK + cover]], { width: 7 }),
];
function build(cover: number, tunnel?: number[][][], within = area) {
  const heightAt = bank(cover);
  const net = buildRoadNetwork(lines(cover, tunnel), within, { heightAt });
  const roofs = fitRoofs(net, heightAt);
  return { net, roofs, heightAt, file: tunnelPortals(net, { heightAt, origin }) };
}
const tunnelsOf = (net: RoadNetwork) => net.lines.filter((l) => l.tunnel);

describe('low tunnels', () => {
  for (const cover of [2.6, 3.2, 4])
    it(`fits a flat roof under a road ${cover} m over the deck`, () => {
      const { net, roofs } = build(cover);
      const [tunnel] = tunnelsOf(net);
      const upper = net.lines.find((l) => l.width === 7)!;
      assert.deepEqual(roofs, { low: 1, tight: 0 });
      assert.ok(tubeSection(5, tunnel!.ext - tunnel!.hw).height > cover, 'its arch would stand through that road');
      const top = profileAt(tunnel!.profile, tunnel!.length / 2).h + tunnel!.roof! + BOX_SLAB;
      const road = profileAt(upper.profile, upper.length / 2).h;
      assert.ok(top < road && top > road - 0.5, `the slab lies ${(road - top).toFixed(2)} m under the road`);
      assert.ok(tunnel!.roof! >= LEAST_ROOM);
    });

  it('keeps the least room under a road that is too low, and counts it', () => {
    const { net, roofs } = build(1.9);
    assert.deepEqual(roofs, { low: 1, tight: 1 });
    assert.equal(tunnelsOf(net)[0]!.roof, LEAST_ROOM);
  });

  it('opens the ground through the whole tunnel, and only inside the concrete', () => {
    // a bend, and a stretch in the middle that has no mouth
    for (const parts of [undefined, [[[-HALF, 0], [-4, 0]], [[-4, 0], [4, 1]], [[4, 1], [HALF, 0]]]]) {
      const { net, file } = build(3.2, parts);
      assert.equal(file.portals.length, 2);
      const boxes = file.portals.flatMap((p) => p.openings);
      for (const l of tunnelsOf(net)) {
        const sec = tubeSection(l.width, l.ext - l.hw, l.roof);
        for (let s = 0.2; s < l.length; s += 0.5) {
          const p = pointAt(l, s);
          const deck = profileAt(l.profile, s).h;
          const open = (n: number, h: number) => boxes.some((b) => insideOpening(b, p[0] - E, deck + h, N - p[1] - n));
          assert.ok(open(0, 0) && open(0, sec.height), `open at ${s}`);
          assert.ok(!open(0, sec.height + BOX_SLAB), 'closed over the slab');
          for (const side of [-1, 1]) assert.ok(!open(side * (sec.halfWidth + BOX_WALL + 0.3), 1), 'closed beside the walls');
        }
      }
    }
  });

  it('gives the same tunnel in the next block, whose network ends elsewhere', () => {
    const [a, b] = [build(3.2), build(3.2, undefined, { ...area, minE: E - 180, maxN: N + 170 })];
    assert.deepEqual(b.file.portals, a.file.portals);
  });

  it('leaves long and deep tunnels as they were', () => {
    const net = buildRoadNetwork(tunnelLines(), area, { heightAt: tunnelHill });
    const before = tunnelPortals(net, { heightAt: tunnelHill, origin });
    assert.deepEqual(fitRoofs(net, tunnelHill), { low: 0, tight: 0 });
    assert.deepEqual(tunnelPortals(net, { heightAt: tunnelHill, origin }), before);
    assert.ok(before.portals.every((p) => p.roof === undefined));
  });

  it('lets a car through a mouth that is only a little higher than it', () => {
    const { file } = build(2.2);
    const [p] = file.portals;
    assert.equal(p!.roof, LEAST_ROOM);
    // the car's collision ball in front of the mouth, and on the wall beside it
    const push = (u: number) => portalPush(p!, p!.x - p!.dx * 2.2 - p!.dz * u, p!.z - p!.dz * 2.2 + p!.dx * u, p!.y + 1.89, p!.y + 1.9, 0.9);
    assert.equal(push(0), undefined);
    assert.ok(push(4.5));
  });
});
