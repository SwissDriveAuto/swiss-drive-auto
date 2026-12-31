import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import { RAILS_FORMAT, type RailPath, type RailsFile } from '../../tools/map/world/rails-format.ts';
import { checkRails, lineOf, placeOn, RailNet, sinkAt, spanAt } from './rail-paths.ts';
import { bedGeometry, railGeometry, RailTracks, trackTiles } from './rail-tracks.ts';

/** A path through [x, z] points in metres at 100 m height. */
const path = (points: [number, number][], more: Partial<RailPath> = {}): RailPath => ({ points: points.flatMap(([x, z]) => [x * 100, 10000, z * 100]), kind: 'main', spans: [], switches: [], ...more });
const file = (paths: RailPath[], more: Partial<RailsFile> = {}): RailsFile => ({ format: RAILS_FORMAT, version: 1, x0: 0, z0: 0, paths, stations: [], ...more });

describe('rail paths in the viewer', () => {
  it('finds the place and an even direction along a line', () => {
    const l = lineOf([0, 10, 0, 100, 11, 0, 200, 12, 10]);
    const p = placeOn(l, 50);
    assert.deepEqual([p.x, p.y, p.z], [50, 10.5, 0]);
    assert.ok(Math.abs(p.slope - 0.01) < 1e-9);
    let last = placeOn(l, 0);
    for (let d = 1; d <= l.length; d++) {
      const q = placeOn(l, d);
      assert.ok(Math.abs(Math.hypot(q.dx, q.dz) - 1) < 1e-9);
      assert.ok(Math.abs(q.dz - last.dz) < 0.003, `turn at ${d}`);
      last = q;
    }
    assert.deepEqual([placeOn(l, -5).x, placeOn(l, 999).x], [0, 200]);
  });

  it('reads the files of several blocks into one frame and refuses another file', () => {
    const net = new RailNet([file([path([[0, 0], [10, 0]])]), file([path([[0, 0], [10, 0]])], { x0: 500, z0: 20, stations: [{ name: 'Musterwil', stops: [{ path: 0, at: 5 }] }] })]);
    assert.deepEqual([net.tracks[1]!.x[0], net.tracks[1]!.z[0]], [500, 20]);
    assert.deepEqual(net.stations, [{ name: 'Musterwil', stops: [{ track: 1, at: 5 }] }]);
    assert.throws(() => checkRails({ format: 'yourmap-tunnels', version: 1, paths: [], stations: [] }));
  });

  it('adds a neighbouring block: a station on the border is one, and only the tiles with new tracks are made again', () => {
    const net = new RailNet([file([path([[10, 10], [1000, 10]])], { stations: [{ name: 'Musterwil', number: 7, stops: [{ path: 0, at: 985 }] }] })]);
    const tiles = trackTiles(net);
    for (const t of tiles.values()) delete t.stale;
    net.add(file([path([[0, 0], [600, 0]])], { x0: 1000, z0: 10, stations: [{ name: 'Musterwil', number: 7, stops: [{ path: 0, at: 5 }] }, { name: 'Musterwil', number: 8, stops: [{ path: 0, at: 500 }] }] }));
    assert.deepEqual(net.stations.map((s) => s.stops.map((q) => q.track)), [[0, 1], [1]]);
    trackTiles(net, tiles, 1);
    assert.deepEqual([...tiles.values()].filter((t) => t.stale).map((t) => t.x).sort(), [3, 4, 5, 6]);
    assert.equal(tiles.get('0,0')!.stale, undefined);
  });

  it('adds nothing of a broken file', () => {
    const net = new RailNet([file([path([[0, 0], [100, 0]])])]);
    const broken = [{ ...path([[0, 0], [9, 0]]), points: null }, { ...path([[0, 0], [9, 0]]), points: [1, 2, 3] }] as unknown as RailPath[];
    for (const b of broken) assert.throws(() => net.add(file([path([[0, 50], [100, 50]]), b])));
    assert.throws(() => net.add(file([path([[0, 50], [100, 50]])], { stations: [{ name: 'Musterwil', stops: [{ path: 3, at: 0 }] }] })));
    assert.deepEqual([net.tracks.length, net.stations.length], [1, 0]);
  });

  it('has ballast on both sides of a street on one long piece', () => {
    const net = new RailNet([file([path([[0, 0], [100, 0]], { spans: [[45, 55, 'street']] })])]);
    assert.deepEqual([25, 50, 75].map((x) => net.onBallast(x, 1, 2.4)), [true, false, true]);
  });

  it('draws the texture of the beds in parts, and the tiles after it', () => {
    const tracks = new RailTracks(() => undefined);
    tracks.grow(new RailNet([file([path([[0, 0], [100, 0]])])]));
    const eye = new Vector3(50, 2, 0);
    tracks.update([eye], 'high');
    assert.equal(tracks.count.shown, 0);
    for (let i = 0; i < 512 && !tracks.count.shown; i++) tracks.update([eye], 'high');
    assert.equal(tracks.count.shown, 1);
    tracks.dispose();
  });

  it('draws the tracks around two cameras, and drops those of one that leaves', () => {
    const tracks = new RailTracks(() => undefined);
    tracks.grow(new RailNet([file([path([[0, 0], [100, 0]]), path([[20000, 0], [20100, 0]])])]));
    const shown = (...xs: number[]): number => {
      for (let i = 0; i < 600; i++) tracks.update(xs.map((x) => new Vector3(x, 2, 0)), 'high');
      return tracks.count.shown;
    };
    assert.deepEqual([shown(50), shown(50, 20050), shown(50, 50), shown(20050)], [1, 2, 1, 1]);
    tracks.dispose();
  });

  it('says where the ballast lies, for the grass', () => {
    const net = new RailNet([file([path([[0, 0], [100, 0], [200, 0], [300, 0]], { spans: [[100, 200, 'bridge']] })])]);
    assert.deepEqual([[50, 2], [50, 3], [150, 0], [299, -2], [303, 0], [4000, 0]].map(([x, z]) => net.onBallast(x!, z!, 2.4)), [true, false, false, true, false, false]);
  });

  it('comes down to a street, and is level with it over its whole width', () => {
    const at = [80, 96, 98, 100, 108, 110].map((d) => sinkAt([[100, 108, 'street'], [200, 300, 'tunnel']], d));
    assert.deepEqual([at[0], at[1]], [0, 0]);
    assert.ok(at[2]! > 0.1 && at[2]! < at[3]!);
    assert.equal(at[3], at[4]);
    assert.ok(at[5]! < at[4]! && at[5]! > 0);
  });

  it('says what the track lies on', () => assert.deepEqual([5, 15, 20].map((d) => spanAt([[10, 20, 'tunnel']], d)), [undefined, 'tunnel', undefined]));
});

describe('rail tracks', () => {
  const net = new RailNet([file([path([[10, 10], [1010, 10]], { spans: [[200, 400, 'tunnel'], [600, 700, 'bridge'], [800, 900, 'street']] })])]);
  const tiles = [...trackTiles(net).values()];

  it('puts every part of the track outside the tunnels in one tile', () => {
    const parts = tiles.flatMap((t) => t.parts);
    assert.ok(Math.abs(parts.reduce((s, p) => s + p.to - p.from, 0) - 800) < 1e-6);
    assert.ok(parts.every((p) => p.to <= 200 || p.from >= 400));
    assert.ok(tiles.length <= 4);
  });

  it('makes beds, decks on bridges and rails whose faces look outwards', () => {
    let deck = 0;
    for (const t of tiles) {
      const g = bedGeometry(t);
      if (g.deck) deck++;
      for (const m of [g.bed, g.deck, railGeometry(t)]) {
        if (!m) continue;
        const [p, n, idx] = [m.getAttribute('position'), m.getAttribute('normal'), m.getIndex()!];
        for (let i = 0; i < idx.count; i += 3) {
          const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
          const u = [p.getX(b) - p.getX(a), p.getY(b) - p.getY(a), p.getZ(b) - p.getZ(a)] as const;
          const v = [p.getX(c) - p.getX(a), p.getY(c) - p.getY(a), p.getZ(c) - p.getZ(a)] as const;
          const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
          assert.ok(f[0] * n.getX(a) + f[1] * n.getY(a) + f[2] * n.getZ(a) > 0);
          // up on top, or away from the middle of the track
          assert.ok(n.getY(a) > -0.01 || p.getY(a) < 99.5);
        }
      }
    }
    assert.ok(deck > 0);
  });

  it('gives the rails a bright top, and lays them flush in concrete in a street', () => {
    const [ground, street] = [[60, 160], [830, 870]].map(([from, to]) => {
      const [only] = trackTiles(new RailNet([file([path([[from!, 10], [to!, 10]], { spans: from! > 800 ? [[-10, 110, 'street']] : [] })])])).values();
      const g = railGeometry(only!)!;
      const [p, c] = [g.getAttribute('position'), g.getAttribute('color')];
      const points = Array.from({ length: p.count }, (_, i) => ({ y: p.getY(i) - 100, bright: c.getY(i) > 0.3 }));
      assert.ok(points.some((q) => q.bright));
      const top = Math.max(...points.map((q) => q.y));
      // nothing is higher than the bright top
      assert.ok(points.filter((q) => q.bright).every((q) => Math.abs(q.y - top) < 1e-4));
      return { top, under: Math.min(...points.map((q) => q.y)) };
    });
    assert.ok(Math.abs(ground!.top - 0.36) < 0.01 && ground!.under > 0.15, JSON.stringify(ground));
    assert.ok(Math.abs(street!.top - 0.08) < 0.01 && street!.under < 0, JSON.stringify(street));
  });
});
