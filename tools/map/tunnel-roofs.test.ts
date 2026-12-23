/** Low underpasses: the flat roof that fits under the road above, and the ground that is opened only inside the concrete. Made-up geometry at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import { BRIDGE_DECK, buildRoadNetwork, pointAt, profileAt, type RoadNetwork } from './road-network.ts';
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

  it('fits the roof also under a footbridge that crosses in front of the portal, over the collar', () => {
    const heightAt = bank(3.2);
    const path = DECK + 3.1;
    // 1.5 m in front of the western portal
    const net = buildRoadNetwork([...lines(3.2), fixtureRoad([[-HALF - 1.5, -40, path], [-HALF - 1.5, 40, path]], { width: 1.2, kind: '1m Weg', carried: true })], area, { heightAt });
    fitRoofs(net, heightAt);
    const [tunnel] = tunnelsOf(net);
    const crossing = net.lines.find((l) => l.width === 1.2)!;
    const surface = profileAt(crossing.profile, crossing.length / 2).h - DECK - BRIDGE_DECK;
    assert.ok(surface > 2.1 && surface < 2.8, `the footbridge's underside is ${surface.toFixed(2)} m over the deck`);
    assert.ok(tunnel!.roof! + BOX_SLAB < surface, `the slab at ${(tunnel!.roof! + BOX_SLAB).toFixed(2)} m under the path at ${surface.toFixed(2)} m`);
    assert.ok(tunnel!.roof! >= LEAST_ROOM);
  });

  it('does not squeeze a tunnel for a path in front of the portal that no roof can clear', () => {
    const heightAt = bank(3.2);
    const roofs = [undefined, DECK + 2.5].map((h) => {
      const net = buildRoadNetwork([...lines(3.2), ...(h ? [fixtureRoad([[-HALF - 1.5, -40, h], [-HALF - 1.5, 40, h]], { width: 1.2, kind: '1m Weg', carried: true })] : [])], area, { heightAt });
      return { ...fitRoofs(net, heightAt), roof: tunnelsOf(net)[0]!.roof };
    });
    assert.deepEqual(roofs[1], roofs[0]);
  });

  it('keeps the arch of a tunnel that another road network goes on with', () => {
    const heightAt = bank(3.2);
    const net = buildRoadNetwork(lines(3.2), area, { heightAt });
    // the detail ends in the middle of the tunnel
    assert.deepEqual(fitRoofs(net, heightAt, (p) => p[0] < E), { low: 0, tight: 0 });
    assert.equal(tunnelsOf(net)[0]!.roof, undefined);
    assert.equal(fitRoofs(net, heightAt, (p) => p[0] < E + 100).low, 1, 'a low one that ends before it is a box');
  });

  it('opens the outside of a sharp bend too, and stays in the concrete', () => {
    // 45° at the middle, in one line and in two
    const [far, side] = [HALF * Math.SQRT1_2, HALF * Math.SQRT1_2];
    const ground = () => DECK + 1.5;
    for (const parts of [[[[-HALF, 0], [0, 0], [far, side]]], [[[-HALF, 0], [0, 0]], [[0, 0], [far, side]]]]) {
      const net = buildRoadNetwork([fixtureRoad([[-200, 0], [-HALF, 0]]), ...parts.map((points) => fixtureRoad(points, { tunnel: true })), fixtureRoad([[far, side], [far + 100, side + 100]])], area, { heightAt: ground });
      fitRoofs(net, ground);
      const file = tunnelPortals(net, { heightAt: ground, origin });
      const [l] = tunnelsOf(net);
      assert.ok(l!.roof !== undefined);
      const hw = tubeSection(l!.width, l!.ext - l!.hw, l!.roof).halfWidth;
      const boxes = file.portals.flatMap((p) => p.openings);
      const open = (e: number, n: number) => boxes.some((b) => insideOpening(b, e, DECK + 1, -n));
      // the distance to the mitred centre line, measured across each leg
      const across = (e: number, n: number) => (e * Math.cos(Math.PI / 8) + n * Math.sin(Math.PI / 8) > 0 ? Math.abs((n - e) * Math.SQRT1_2) : Math.abs(n));
      for (let e = -8; e <= 6; e += 0.25)
        for (let n = -7; n <= 7; n += 0.25) {
          if (Math.hypot(e, n) > 7) continue;
          const u = across(e, n);
          if (u < hw - 0.05) assert.ok(open(e, n), `open at ${e}, ${n} (${parts.length} lines)`);
          if (u > hw + BOX_WALL) assert.ok(!open(e, n), `closed at ${e}, ${n} (${parts.length} lines)`);
        }
    }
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
