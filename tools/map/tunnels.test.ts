/** Road tunnels: the tube, the tunnel line's deck and its joins, the portals and the terrain to open, on made-up geometry at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import type { Grid } from './raster.ts';
import { roadCentrelines, roadMesh } from './road-mesh.ts';
import { buildRoadNetwork, fitTerrainToRoads, profileAt } from './road-network.ts';
import { classifyRoad } from './roads.ts';
import { fixtureRoad, tunnelHill, tunnelLines } from './tunnel-fixture.ts';
import { TerrainPosts } from './terrain.ts';
import { collarDeck, halfWidthAt, insideMouth, insideOpening, MAX_OPEN, mergeMouths, MIN_OPEN, portalPush, roofAt, sectionOutline, TUBE_COLLAR, tubeSection, type TunnelPortal } from './tunnels.ts';
import { tunnelPortals } from './tunnel-portals.ts';
import { ROAD_TUNNEL_CODE } from './types.ts';

// fictional coordinates
const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const area: Rect = { minE: E - 300, minN: N - 300, maxE: E + 300, maxN: N + 300 };
const square: Rect = { minE: E - 250, minN: N - 250, maxE: E + 250, maxN: N + 250 };

const hill = tunnelHill;
const road = fixtureRoad;

describe('road tunnels', () => {
  it('sizes the tube from the road: walls, arch, walkways', () => {
    const t = tubeSection(5, 0.5);
    assert.ok(Math.abs(t.halfWidth - 3.9) < 1e-9);
    assert.ok(t.wallHeight > 2.2 && t.wallHeight < 3.6);
    assert.ok(Math.abs(t.height - (t.wallHeight + t.rise)) < 1e-9);
    assert.ok(Math.abs(roofAt(t, 0) - t.height) < 1e-9, 'the crown over the centre');
    assert.equal(roofAt(t, t.halfWidth + 1), 0, 'nothing beyond the walls');
    assert.ok(Math.abs(roofAt(t, t.halfWidth) - t.wallHeight) < 1e-9, 'the walls are vertical');
    assert.equal(halfWidthAt(t, 1), t.halfWidth);
    assert.ok(halfWidthAt(t, t.height) < 1e-6);
    const motorway = tubeSection(11.5, 0.6);
    assert.ok(motorway.height > t.height && motorway.halfWidth > 6.5, 'a motorway bore is wider and higher');
    const ring = sectionOutline(t, 10);
    assert.deepEqual(ring[0], [-t.halfWidth, 0]);
    assert.deepEqual(ring[ring.length - 1], [t.halfWidth, 0]);
  });

  it('keeps tunnel lines only where asked, with their name', () => {
    const a = { objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Tunnel', name: ' Fictional Tunnel ' };
    assert.equal(classifyRoad(a), 'tunnel', 'a tunnel is not a surface road');
    const line = classifyRoad(a, { tunnels: true });
    assert.ok(typeof line === 'object' && line.tunnel === true && line.name === 'Fictional Tunnel');
    const gallery = classifyRoad({ ...a, kunstbaute: 'Galerie' }, { tunnels: true });
    assert.ok(typeof gallery === 'object' && !gallery.tunnel, 'a gallery stays an open road');
  });

  it('drives the tunnel at its own heights, smoothed, and joins the roads outside at the portals', () => {
    const net = buildRoadNetwork(tunnelLines(), area, { heightAt: hill });
    const tunnel = net.lines.find((l) => l.tunnel)!;
    assert.ok(tunnel, 'the tunnel line is in the network');
    assert.equal(tunnel.name, 'Fictional Tunnel');
    const mid = profileAt(tunnel.profile, tunnel.length / 2).h;
    assert.ok(Math.abs(mid - 502) < 0.6, `the deck in the middle at its own height, not over the ridge (${mid.toFixed(2)})`);
    for (let s = 0; s <= tunnel.length; s += 5) assert.ok(profileAt(tunnel.profile, s).h < 503, 'never up on the ridge');
    // at each portal the road outside meets the tunnel's deck
    for (const out of net.lines.filter((l) => !l.tunnel)) {
      const nearEnd = Math.abs(out.pts[0]![0] - E) > Math.abs(out.pts[out.pts.length - 1]![0] - E) ? out.length : 0;
      const h = profileAt(out.profile, nearEnd).h;
      assert.ok(Math.abs(h - 500) < 0.3, `the road outside reaches the portal at the deck (${h.toFixed(2)})`);
    }
    // the terrain is fitted to the roads outside, not pulled down over the tunnel
    const size = 200;
    const grid: Grid = { minE: E - 200, maxN: N + 200, res: 2, width: size, height: size, bands: 1, data: new Float32Array(size * size) };
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) grid.data[r * size + c] = hill(E - 200 + (c + 0.5) * 2, 0);
    const posts = new TerrainPosts({ minE: E - 150, minN: N - 50, maxE: E + 150, maxN: N + 50 }, 2, grid);
    const before = Float64Array.from(posts.heights);
    fitTerrainToRoads(posts, net);
    for (let j = 0; j <= posts.ny; j++)
      for (let k = 0; k <= posts.nx; k++) {
        const p = posts.post(k, j);
        if (Math.abs(p[0] - E) < 98) assert.equal(posts.heights[j * (posts.nx + 1) + k], before[j * (posts.nx + 1) + k], 'the ridge over the tunnel stays');
      }
  });

  it('marks the tunnel road for the viewer and names the tunnel in the centrelines', () => {
    const net = buildRoadNetwork(tunnelLines(), area, { heightAt: hill });
    const file = roadCentrelines(net, square, origin).file;
    const t = file.lines.filter((l) => l.tunnel);
    assert.equal(t.length, 1);
    assert.deepEqual(t[0]!.tunnel, { name: 'Fictional Tunnel' });
    assert.ok(file.lines.filter((l) => !l.tunnel).length === 2);
    const mesh = roadMesh(net, square, origin, { lift: 0.03 }).mesh;
    const codes = new Set<number>();
    for (let i = 0; i < mesh.uvs2.length; i += 2) codes.add(mesh.uvs2[i + 1]! >= ROAD_TUNNEL_CODE ? 1 : 0);
    assert.deepEqual([...codes].sort(), [0, 1], 'tunnel vertices carry the tunnel code, the others not');
  });

  it('finds the portals and the terrain to open at each, as far as the hill is lower than the roof', () => {
    const net = buildRoadNetwork(tunnelLines(), area, { heightAt: hill });
    const f = tunnelPortals(net, { heightAt: hill, origin });
    assert.equal(f.lines, 1);
    assert.ok(Math.abs(f.length - 200) < 1);
    assert.equal(f.portals.length, 2);
    for (const p of f.portals) {
      assert.equal(p.name, 'Fictional Tunnel');
      assert.ok(!p.closed);
      // the portal at ±100 m (world x), facing into the ridge
      assert.ok(Math.abs(Math.abs(p.x) - 100) < 0.5 && Math.abs(p.z) < 0.5);
      assert.ok(Math.sign(p.dx) === -Math.sign(p.x), 'into the tunnel');
      assert.ok(Math.abs(p.y - 500) < 0.3);
      // the hill rises 0.5 m per metre: the roof (4.6 m) plus the margin (2 m) are covered after about 13 m
      assert.ok(p.open >= MIN_OPEN && p.open < 30, `opened ${p.open} m`);
      assert.ok(p.openings.length >= 1);
      const inside = (a: number, h: number, u = 0) => p.openings.some((b) => insideOpening(b, p.x + p.dx * a - p.dz * u, p.y + h, p.z + p.dz * a + p.dx * u));
      assert.ok(inside(5, 2), 'the mouth is open');
      assert.ok(inside(-TUBE_COLLAR + 0.5, 1), 'from the head wall');
      assert.ok(!inside(-TUBE_COLLAR - 2, 1), 'not in front of it');
      assert.ok(!inside(5, 12), 'not above the roof');
      assert.ok(!inside(5, -3), 'not under the deck');
      assert.ok(!inside(5, 2, 8), 'not beside the tube');
      assert.ok(!inside(60, 2), 'not deep in the hill');
    }
  });

  it('keeps portals of the given tiles only, and none where tunnel lines meet each other', () => {
    const lines = tunnelLines();
    // the tunnel cut in two inside the ridge
    const split = [lines[0]!, road([[-100, 0, 500], [0, 0, 502]], { tunnel: true }), road([[0, 0, 502], [100, 0, 500]], { tunnel: true }), lines[2]!];
    const net = buildRoadNetwork(split, area, { heightAt: hill });
    assert.equal(tunnelPortals(net, { heightAt: hill, origin }).portals.length, 2);
    const east = tunnelPortals(net, { heightAt: hill, origin, include: (p) => p[0] > E });
    assert.equal(east.portals.length, 1);
    assert.ok(east.portals[0]!.x > 0);
  });

  it('lowers the head wall under a road that passes over the mouth (v0.34)', () => {
    // the west portal at E-100: a road crossing north-south 2 m in front of it, 5.5 m above the deck (the tube is about 4.6 m high)
    const over = road([[-102, -60, 505.5], [-102, 60, 505.5]]);
    // the road on an embankment 5.5 m high and 8 m wide across the plain
    const bank = (e: number, n: number) => (Math.abs(e - (E - 102)) < 4 ? 505.5 : hill(e, n));
    const net = buildRoadNetwork([...tunnelLines(), over], area, { heightAt: bank });
    const portals = tunnelPortals(net, { heightAt: bank, origin }).portals;
    const west = portals.find((p) => p.x < 0)!;
    const east = portals.find((p) => p.x > 0)!;
    const sec = tubeSection(west.width, west.shoulder);
    assert.ok(west.wallTop !== undefined && Math.abs(west.y + sec.height + west.wallTop - (505.5 - 1)) < 0.3, `wall top ${west.wallTop} under the road`);
    assert.equal(east.wallTop, undefined, 'no road over the east mouth: the full head wall');
  });

  it('closes a tunnel that ends deep in the hill, and caps the opening at its maximum', () => {
    const deadEnd = [road([[-250, 0], [-100, 0]]), road([[-100, 0, 500], [0, 0, 500]], { tunnel: true })];
    const net = buildRoadNetwork(deadEnd, area, { heightAt: hill });
    const f = tunnelPortals(net, { heightAt: hill, origin });
    assert.equal(f.portals.length, 2);
    const inner = f.portals.find((p) => Math.abs(p.x) < 1)!;
    assert.ok(inner.closed && inner.openings.length === 0, 'the end under the crest is closed');
    // a tunnel under a shallow cover is opened at most MAX_OPEN m
    const flatNet = buildRoadNetwork(tunnelLines(), area, { heightAt: () => 500 });
    for (const p of tunnelPortals(flatNet, { heightAt: () => 500, origin }).portals) assert.ok(p.open <= MAX_OPEN);
  });

  it('carries and holds the car in the collar, and stops it at the head wall', () => {
    const net = buildRoadNetwork(tunnelLines(), area, { heightAt: hill });
    const p = tunnelPortals(net, { heightAt: hill, origin }).portals[0]!;
    const sec = tubeSection(p.width, p.shoulder);
    const at = (a: number, u: number) => ({ x: p.x + p.dx * a - p.dz * u, z: p.z + p.dz * a + p.dx * u });
    const c = at(-1, 0);
    assert.ok(Math.abs(collarDeck(p, c.x, c.z)! - (p.y - p.grade)) < 1e-6);
    assert.equal(collarDeck(p, at(-6, 0).x, at(-6, 0).z), undefined);
    // in the collar by its wall: pushed back in
    const w = at(-1, sec.halfWidth - 0.2);
    const push = portalPush(p, w.x, w.z, p.y + 0.5, p.y + 1.5, 0.5)!;
    assert.ok(push, 'the collar wall pushes');
    const back = -push.x * p.dz + push.z * p.dx;
    assert.ok(back < 0, 'towards the centre');
    // in the middle of the mouth: free; in front of the head wall beside it: pushed out
    assert.equal(portalPush(p, c.x, c.z, p.y + 0.5, p.y + 1.5, 0.5), undefined);
    const f = at(-TUBE_COLLAR - 0.2, sec.halfWidth + 1.5);
    const out = portalPush(p, f.x, f.z, p.y + 0.5, p.y + 1.5, 0.5)!;
    assert.ok(out && out.x * p.dx + out.z * p.dz < 0, 'the head wall pushes back out');
  });
});

describe('mouths of side-by-side tunnel lines', () => {
  const portal = (x: number, z: number, over: Partial<TunnelPortal> = {}): TunnelPortal => ({ x, y: 300, z, dx: 0, dz: -1, grade: 0, width: 6, shoulder: 0.45, open: 20, openings: [[x, z, 0, -1, 10, 5, 300, 0, 1.5, 7]], ...over });
  it('leaves single and distant portals alone', () => {
    const ps = [portal(0, 0), portal(100, 0), portal(0, 100, { closed: true })];
    assert.deepEqual(mergeMouths(ps), ps);
  });
  it('merges two staggered portals of lines one carriageway apart into one mouth over their union', () => {
    const [m, ...rest] = mergeMouths([portal(3, -3.4, { name: 'Fictional Tunnel' }), portal(0, 0)]);
    assert.equal(rest.length, 0);
    const hw = tubeSection(6, 0.45).halfWidth;
    const merged = tubeSection(m!.width, m!.shoulder).halfWidth;
    // the union spans both tubes: 3 m between the axes plus a tube's half width on each side
    assert.ok(Math.abs(merged - (hw + 1.5)) < 1e-6);
    // the mouth sits at the outermost portal (z = 0 is further out: the direction is −z, into the tunnel)
    assert.ok(Math.abs(m!.z - 0) < 1e-6);
    assert.ok(Math.abs(m!.x - 1.5) < 1e-6);
    assert.ok(Math.abs((m!.reach ?? 0) - 3.4) < 1e-6);
    assert.equal(m!.openings.length, 2);
    assert.equal(m!.name, 'Fictional Tunnel');
  });
  it('says which points the merged collar encloses past the outermost portal', () => {
    const [m] = mergeMouths([portal(3, -3.4), portal(0, 0)]);
    // 2 m in (z −2), on the middle of the union, at mid height: enclosed
    assert.equal(insideMouth(m!, 1.5, 301.5, -2), true);
    // outside the mouth (in front of the outermost portal), beyond the reach, over the roof, beside the union: not
    assert.equal(insideMouth(m!, 1.5, 301.5, 2), false);
    assert.equal(insideMouth(m!, 1.5, 301.5, -9), false);
    assert.equal(insideMouth(m!, 1.5, 320, -2), false);
    assert.equal(insideMouth(m!, 1.5 + 9, 301.5, -2), false);
    // a single portal has no merged collar
    assert.equal(insideMouth(portal(0, 0), 0, 301.5, -2), false);
  });
  it('keeps portals that face another way or whose tubes do not touch', () => {
    assert.equal(mergeMouths([portal(0, 0), portal(0, -5, { dx: 1, dz: 0 })]).length, 2);
    assert.equal(mergeMouths([portal(0, 0), portal(14, -2)]).length, 2);
  });
  it('the merged collar holds a car anywhere across the union', () => {
    const [m] = mergeMouths([portal(3, -3.4), portal(0, 0)]);
    assert.ok(collarDeck(m!, 1.5, -1) !== undefined);
    // 7 m beside the axes of the union's middle is past the union's wall: not on the collar
    assert.equal(collarDeck(m!, 1.5 + 9, -1), undefined);
    // the collar reaches the innermost portal's start
    assert.ok(collarDeck(m!, 1.5, -3.2) !== undefined);
    assert.equal(portalPush(m!, 1.5, -2, 300, 302, 1), undefined);
  });
});
