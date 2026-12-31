import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { gpkgLine, gpkgPolygon, writeRoadsGpkg, type RoadFeature } from '../test-helpers.ts';
import { ClassRaster, clearanceField, groundTile, nudgeTree, widenMedians, widenRect, type ClearLine, type GroundSources } from './ground.ts';
import { clearanceAt, CLEARANCE_MAX, decodeGround, encodeGround, GROUND_CHANNELS, groundShare, hardGroundOf, withoutLooks, type GroundChannel } from './ground-format.ts';
import type { CoverArea } from './survey-cover.ts';
import type { AreaKind, MappedArea } from '../../osm-additions/format.ts';
import type { Polygon } from '../../lib/geometry.ts';

const E = 2600000;
const N = 1200000;
const rect = { minE: E, minN: N, maxE: E + 100, maxN: N + 100 };
const ring = (e0: number, n0: number, e1: number, n1: number) => [E + e0, N + n0, E + e1, N + n0, E + e1, N + n1, E + e0, N + n1, E + e0, N + n0];

describe('ground raster', () => {
  it('fills polygons by area, with holes, at the right place (row 0 at the north)', () => {
    const r = new ClassRaster(rect, 100);
    r.fillPolygon([ring(10, 10, 60, 60), ring(20, 20, 30, 30)], 'forest');
    const forest = r.data.filter((v) => v === 1).length;
    assert.equal(forest, 50 * 50 - 10 * 10);
    // the sample at E+15, N+55 lies in row 44 (from the north), column 15
    assert.equal(r.data[44 * 100 + 15], 1);
    assert.equal(r.data[(100 - 25) * 100 + 25], 0, 'the hole');
  });

  it('keeps a narrow strip between two carriageways whole, also at an angle to the pixels', () => {
    // two carriageways of 9 m, 2 m apart, at 20° to the grid; pixels of 2 m from 4 × 4 samples
    const d = [Math.cos(0.35), Math.sin(0.35)] as const;
    const at = (s: number, u: number) => [E + 10 + d[0] * s - d[1] * u, N + 25 + d[1] * s + d[0] * u] as const;
    const lines = [
      { points: [...at(-20, -5.5), 0, ...at(110, -5.5), 0], width: 9 },
      { points: [...at(110, 5.5), 0, ...at(-20, 5.5), 0], width: 9 },
    ];
    const paved = (widen: boolean): number[] => {
      const r = new ClassRaster(rect, 200);
      for (const l of lines) r.strokeLine(l.points, 3, l.width, 'asphalt');
      if (widen) widenMedians(r, lines, 4);
      const { b } = r.shares(4);
      const share = (e: number, n: number) => b[(Math.floor((N + 100 - n) / 2) * 50 + Math.floor((e - E) / 2)) * 4 + 3]! / 255;
      return Array.from({ length: 60 }, (_, s) => share(...at(s + 5, 0)));
    };
    assert.ok(Math.max(...paved(false)) >= 0.5, 'it breaks up without the widening');
    assert.ok(Math.max(...paved(true)) < 0.3, `paved up to ${Math.max(...paved(true))} in the middle of the strip`);
    // a wide strip, and none at all, stay as they are
    for (const gap of [0, 7]) {
      const r = new ClassRaster(rect, 200);
      const two = [-1, 1].map((k) => ({ points: [E, N + 50 + k * (4.5 + gap / 2), 0, E + 100, N + 50 + k * (4.5 + gap / 2), 0], width: 9 }));
      for (const l of two) r.strokeLine(l.points, 3, l.width, 'asphalt');
      const before = Buffer.from(r.data);
      widenMedians(r, two, 4);
      assert.ok(before.equals(Buffer.from(r.data)), `a strip of ${gap} m`);
    }
  });

  it('gives each image pixel the share of its samples, and strokes lines at their width', () => {
    const r = new ClassRaster(rect, 100);
    r.fillPolygon([ring(0, 0, 50, 100)], 'water');
    // a 2 m wide road along N + 75, from E + 60 to E + 90
    r.strokeLine([E + 60, N + 75, 0, E + 90, N + 75, 0], 3, 2, 'asphalt');
    const { a, b } = r.shares(4);
    const tile = { size: 25, a, b, trees: new Uint16Array() };
    assert.equal(groundShare(tile, 'water', 5, 5), 1);
    assert.equal(groundShare(tile, 'water', 20, 5), 0);
    // pixel (18, 6) covers E+72…76, N+72…76: the road covers N+74…76, half of it
    assert.ok(Math.abs(groundShare(tile, 'asphalt', 18, 6) - 0.5) < 0.01);
    assert.equal(GROUND_CHANNELS.length, 8);
  });

  it('round-trips a ground file', () => {
    const size = 4;
    const a = Uint8Array.from({ length: size * size * 4 }, (_, i) => i);
    const b = Uint8Array.from({ length: size * size * 4 }, (_, i) => 255 - i);
    const trees = Uint16Array.from([1, 2, 65535, 0]);
    const back = decodeGround(encodeGround({ size, a, b, trees }));
    assert.deepEqual(back, { size, a, b, trees });
    assert.throws(() => decodeGround(new Uint8Array(20)), /not a ground file/);
  });

  it('widens building rectangles and moves lines to their right', () => {
    const w = widenRect([0, 0, 10, 0, 10, 5, 0, 5], 2);
    assert.deepEqual(w.map((v) => Math.round(v * 1000) / 1000), [-2, -2, 12, -2, 12, 7, -2, 7]);
  });

  it('says where the ground is hard: paved, or gravel as a track', () => {
    // 4 × 4 pixels: columns of asphalt, asphalt, gravel, grass
    const size = 4;
    const b = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (const [x, channel] of [[0, 3], [1, 3], [2, 2]] as const) b[(y * size + x) * 4 + channel] = 255;
    const tile = { size, a: new Uint8Array(b.length), b, trees: new Uint16Array() };
    const at = [0.02, 0.3, 0.49, 0.51, 0.74, 0.76, 0.99].map((u) => hardGroundOf(tile, u, 0.4));
    assert.deepEqual(at, ['paved', 'paved', 'paved', 'track', 'track', undefined, undefined]);
  });

  it('round-trips a ground file with its clearance plane, and reads files without one', () => {
    const size = 2;
    const tile = { size, a: new Uint8Array(16), b: new Uint8Array(16), trees: Uint16Array.from([5, 6]), clearance: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]) };
    assert.deepEqual(decodeGround(encodeGround(tile)), tile);
    assert.equal(decodeGround(encodeGround({ ...tile, clearance: undefined })).clearance, undefined);
  });

  it('has its lawn and its vineyards at the end, where the readers that do not know them do not look', () => {
    const plain = { size: 2, a: new Uint8Array(16).fill(7), b: new Uint8Array(16).fill(9), trees: Uint16Array.from([5, 6]) };
    for (const tile of [plain, { ...plain, clearance: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]) }]) {
      const [without, file] = [encodeGround(tile), encodeGround({ ...tile, lawn: Uint8Array.from([0, 255, 3, 4]) })];
      assert.deepEqual(decodeGround(file), { ...tile, lawn: Uint8Array.from([0, 255, 3, 4]) });
      assert.deepEqual(decodeGround(without), tile);
      // the same bytes but for one bit of the flags at 12, then the plane
      assert.deepEqual([[...file.keys()].filter((i) => i < without.length && file[i] !== without[i]), file[12]! ^ without[12]!, [...file.slice(without.length)]], [[12], 2, [0, 255, 3, 4]]);
      assert.deepEqual(withoutLooks(file), without);
      assert.equal(withoutLooks(without), without);
    }
    // the reader of the viewers before the lawn: it takes the parts one after the other and does not mind bytes after them
    const older = (bytes: Uint8Array): Record<string, unknown> => {
      const dv = new DataView(bytes.buffer);
      const [size, trees, clear] = [dv.getUint16(4, true), dv.getUint32(8, true), dv.getUint32(12, true) & 1];
      let at = 16;
      const take = (n: number): Uint8Array => bytes.slice(at, (at += n));
      const [a, b, t] = [take(size * size * 4), take(size * size * 4), take(trees * 4)];
      assert.ok(bytes.byteLength >= at + clear * size * size * 2, 'not truncated');
      return { size, a, b, trees: new Uint16Array(t.buffer), ...(clear ? { clearance: take(size * size * 2) } : {}) };
    };
    // the reader with the lawn and without the vineyards
    const lawnReader = (bytes: Uint8Array): Record<string, unknown> => {
      const flags = new DataView(bytes.buffer).getUint32(12, true);
      const tile = older(bytes);
      if (!(flags & 2)) return tile;
      const at = 16 + 32 + (tile.trees as Uint16Array).byteLength + (flags & 1 ? 8 : 0);
      assert.ok(bytes.byteLength >= at + 4, 'not truncated');
      return { ...tile, lawn: bytes.slice(at, at + 4) };
    };
    const extras = { clearance: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), lawn: Uint8Array.from([0, 255, 3, 4]), vines: Uint8Array.from([255, 0, 9, 1, 70, 0, 71, 72]) };
    for (let flags = 0; flags < 8; flags++) {
      const has = (['clearance', 'lawn', 'vines'] as const).filter((_, i) => flags & (1 << i));
      const tile = { ...plain, ...Object.fromEntries(has.map((k) => [k, extras[k]])) };
      const file = encodeGround(tile);
      assert.equal(file[12], flags);
      assert.deepEqual(decodeGround(file), tile);
      const { vines, ...lawned } = tile as typeof plain & Partial<typeof extras>;
      const { lawn, ...first } = lawned;
      assert.deepEqual(lawnReader(file), lawned, 'as the reader before the vineyards sees it');
      assert.deepEqual(older(file), first, 'as the reader before the lawn sees it');
      assert.deepEqual(withoutLooks(file), encodeGround(first));
      // each part that is there must be there to its last byte
      for (let cut = 1; cut <= (vines?.length ?? 0) + (lawn?.length ?? 0) + 1; cut++) assert.throws(() => decodeGround(file.slice(0, file.length - cut)), /truncated/, `flags ${flags}, ${cut} bytes short`);
    }
    assert.throws(() => encodeGround({ ...plain, vines: new Uint8Array(4) }), /vineyard size/);
    assert.throws(() => encodeGround({ ...plain, lawn: new Uint8Array(3) }), /lawn size/);
  });
});

describe('clearance for trees', () => {
  // a 100 m tile of 50 pixels (2 m), a 5 m road (shoulders to 2.95 m) along N + 50, a 1.2 m path along E + 80, a 10 × 10 m building
  const road: ClearLine = { points: [E - 50, N + 50, 0, E + 150, N + 50, 0], hw: 2.5, ext: 2.95, narrow: false };
  const path: ClearLine = { points: [E + 80, N - 50, 0, E + 80, N + 150, 0], hw: 0.6, ext: 0.85, narrow: true };
  const house = { c: [E + 10, N + 10, E + 20, N + 10, E + 20, N + 20, E + 10, N + 20] };
  const tile = { size: 50, a: new Uint8Array(50 * 50 * 4), b: new Uint8Array(50 * 50 * 4), trees: new Uint16Array(), clearance: clearanceField(rect, 50, [road, path], [house]) };
  /** The clearance at (E + e, N + n). */
  const at = (e: number, n: number, ch: 0 | 1) => clearanceAt(tile, e / 100, (100 - n) / 100, ch)!;

  it('is the distance to the edge of the drawn road (shoulders included), negative on it', () => {
    // on the centreline the interpolation between pixel centres 1 m off it reads less deep: still well inside
    assert.ok(at(30, 50, 0) < -1.5);
    for (const [n, want] of [
      [51, -1.95],
      [55, 2.05],
      [58.3, 5.35],
      [40, 7.05],
      [65, 12.05],
    ] as const)
      assert.ok(Math.abs(at(30, n, 0) - want) < 0.1, `N + ${n}: ${at(30, n, 0)} vs ${want}`);
  });

  it('is the distance to a building plan, negative inside, and saturates far away', () => {
    assert.ok(Math.abs(at(15, 25, 0) - 5) < 0.1);
    assert.ok(at(15, 15, 0) < 0);
    assert.equal(at(50, 85, 0), CLEARANCE_MAX);
  });

  it('keeps narrow paths in their own channel', () => {
    assert.ok(Math.abs(at(83, 30, 1) - (3 - 0.85)) < 0.1);
    assert.ok(at(83, 30, 0) > 15, 'the path is not a road for the crowns');
  });

  it('extrapolates linearly to the tile edge', () => {
    // the pixel centres nearest the south edge lie 1 m inside it; the distance to the building keeps growing beyond them
    assert.ok(Math.abs(at(15, 0.2, 0) - 9.8) < 0.05, String(at(15, 0.2, 0)));
  });

  it('nudges a mapped tree out of the carriageway, drops one in the middle, leaves the rest', () => {
    assert.deepEqual(nudgeTree(E + 30, N + 60, [road]), [E + 30, N + 60]);
    const moved = nudgeTree(E + 30, N + 52, [road])!;
    assert.ok(Math.abs(moved[0] - (E + 30)) < 1e-9 && Math.abs(moved[1] - (N + 53.1)) < 1e-9, String(moved));
    assert.equal(nudgeTree(E + 30, N + 50.2, [road]), undefined);
    // a nudge onto the path is a drop
    assert.equal(nudgeTree(E + 80, N + 51.5, [road, path]), undefined);
  });
});

describe('ground tile from swissTLM3D', () => {
  /** A GeoPackage with one feature table (`objektart` and an R-tree index), as swissTLM3D has them. */
  const writeTable = (file: string, table: string, rows: readonly { objektart: string; e0: number; n0: number; e1: number; n1: number }[]) => {
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB, objektart TEXT);
      CREATE VIRTUAL TABLE rtree_${table}_geom USING rtree(id, minx, maxx, miny, maxy);`);
    const insert = db.prepare(`INSERT INTO ${table} (geom, objektart) VALUES (?, ?)`);
    const index = db.prepare(`INSERT INTO rtree_${table}_geom VALUES (?, ?, ?, ?, ?)`);
    for (const r of rows) {
      const sq: [number, number][] = [[E + r.e0, N + r.n0], [E + r.e1, N + r.n0], [E + r.e1, N + r.n1], [E + r.e0, N + r.n1], [E + r.e0, N + r.n0]];
      index.run(insert.run(gpkgPolygon([sq]), r.objektart).lastInsertRowid, E + r.e0, E + r.e1, N + r.n0, N + r.n1);
    }
    db.close();
  };

  it('paints paved runways, taxiways and aprons, and railway platforms, over the land cover, those of airports as asphalt without slabs; grass runways stay grass', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      const file = path.join(dir, 'tlm.gpkg');
      writeTable(file, 'tlm_areale_verkehrsareal', [
        { objektart: 'Flughafenareal', e0: 0, n0: 0, e1: 100, n1: 100 },
        { objektart: 'Gleisareal', e0: 80, n0: 80, e1: 100, n1: 100 },
      ]);
      writeTable(file, 'tlm_bauten_verkehrsbaute_ply', [
        { objektart: 'Hartbelagpiste', e0: 0, n0: 40, e1: 100, n1: 60 },
        { objektart: 'Rollfeld Hartbelag', e0: 0, n0: 0, e1: 20, n1: 20 },
        { objektart: 'Graspiste', e0: 0, n0: 70, e1: 60, n1: 76 },
        { objektart: 'Perron', e0: 84, n0: 84, e1: 96, n1: 96 },
      ]);
      // a copse reaching over the apron's edge: the apron stays paved
      writeTable(file, 'tlm_bb_bodenbedeckung', [{ objektart: 'Gehoelzflaeche', e0: 12, n0: 0, e1: 32, n1: 20 }]);
      const { tile } = groundTile(rect, 25, { gpkg: file, buildings: [], trees: false });
      // pixels of 4 m, row 0 at the north; grass is what no channel covers
      const px = (e: number, n: number) => [Math.floor(e / 4), Math.floor((100 - n) / 4)] as const;
      const share = (channel: GroundChannel, e: number, n: number) => groundShare(tile, channel, ...px(e, n));
      const grass = (e: number, n: number) => 1 - GROUND_CHANNELS.reduce((s, c) => s + share(c, e, n), 0);
      // (a little of the channel of the wetlands tells it from the paving of a village)
      const tarmac = (e: number, n: number) => [share('asphalt', e, n), share('wetland', e, n)].map((v) => Math.round(v * 20) / 20);
      assert.deepEqual(tarmac(50, 50), [0.85, 0.15], 'paved runway');
      assert.deepEqual(tarmac(10, 10), [0.85, 0.15], 'paved apron');
      assert.deepEqual(tarmac(18, 10), [0.85, 0.15], 'the apron under the copse');
      assert.ok(share('forest', 26, 10) > 0, 'the copse beside the apron');
      assert.equal(grass(30, 73), 1, 'grass runway');
      assert.equal(grass(50, 30), 1, 'the airport area between the runways');
      assert.equal(share('asphalt', 90, 90), 1, 'platform over the track area');
      assert.equal(share('gravel', 82, 82), 1, 'track area');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps a stream one line at every angle, up to its culvert and under a road, and takes nothing from the paving beside it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      let files = 0;
      /** The image, with pixels of `pixel` m, of streams given by their ends (from the middle of the tile). */
      const paint = (pixel: number, streams: { from: [number, number]; to: [number, number]; verlauf?: string }[], more: (file: string) => void = () => {}) => {
        const file = path.join(dir, `${files++}.gpkg`);
        more(file);
        const db = new DatabaseSync(file);
        db.exec(`CREATE TABLE tlm_gewaesser_fliessgewaesser (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, geom BLOB, objektart TEXT, verlauf TEXT);
          CREATE VIRTUAL TABLE rtree_tlm_gewaesser_fliessgewaesser_geom USING rtree(id, minx, maxx, miny, maxy);`);
        const half = 32 * pixel;
        for (const { from, to, verlauf = 'Oberirdisch' } of streams) {
          const [[e0, n0], [e1, n1]] = [from, to].map(([e, n]) => [E + half + e, N + half + n]) as [[number, number], [number, number]];
          const { lastInsertRowid } = db.prepare("INSERT INTO tlm_gewaesser_fliessgewaesser (geom, objektart, verlauf) VALUES (?, 'Fliessgewaesser', ?)").run(gpkgLine([[e0, n0, 0], [e1, n1, 0]]), verlauf);
          db.prepare('INSERT INTO rtree_tlm_gewaesser_fliessgewaesser_geom VALUES (?, ?, ?, ?, ?)').run(lastInsertRowid, Math.min(e0, e1), Math.max(e0, e1), Math.min(n0, n1), Math.max(n0, n1));
        }
        db.close();
        const { tile } = groundTile({ minE: E, minN: N, maxE: E + 2 * half, maxN: N + 2 * half }, 64, { gpkg: file, buildings: [], trees: false });
        /** The share at a place as the graphics card reads it, between the pixels. */
        return (channel: GroundChannel, e: number, n: number): number => {
          const [x, y] = [(half + e) / pixel - 0.5, (half - n) / pixel - 0.5];
          const [i, j] = [Math.floor(x), Math.floor(y)];
          const [s, t] = [x - i, y - j];
          const at = (a: number, b: number) => groundShare(tile, channel, a, b);
          return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
        };
      };
      // the viewer draws water from a share of 0.5 on, moved by at most 0.072 with its noise (vtSharp in viewer/src/ground-material.ts)
      for (const pixel of [2, 4])
        for (const deg of [0, 5, 20, 45, 70, 90])
          for (const off of [0, 0.25, 0.5, 0.75]) {
            const d = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)] as const;
            const at = (s: number): [number, number] => [(d[0] * s + off) * pixel, (d[1] * s + off) * pixel];
            const share = paint(pixel, [{ from: at(-60), to: at(60) }]);
            for (let s = -25; s <= 25; s += 0.5) assert.ok(share('water', ...at(s)) > 0.572, `${pixel} m, ${deg}°, ${off}: ${share('water', ...at(s))} at ${s}`);
            const beside = [-d[1] * 1.7 * pixel, d[0] * 1.7 * pixel] as const;
            assert.ok(share('water', at(0)[0] + beside[0], at(0)[1] + beside[1]) < 0.3, `${pixel} m, ${deg}°: a narrow line`);
          }
      // into a culvert in the east, under a road in the middle
      const share = paint(2, [{ from: [-60, 1], to: [30, 1] }, { from: [30, 1], to: [60, 1], verlauf: 'Unterirdisch' }], (file) => writeRoadsGpkg(file, [{ objektart: '6m Strasse', points: [[E + 64, N - 50, 500], [E + 64, N + 200, 500]] }]));
      assert.deepEqual([-20, 0, 20, 34, 50].map((e) => share('water', e, 1) > 0.5), [true, false, true, false, false], 'not on the road, not in the culvert');
      assert.equal(share('asphalt', 0, 1), 1, 'the road');
      // a yard that ends 1 m beside the stream keeps its edge
      const yard = (file: string) => writeTable(file, 'tlm_areale_verkehrsareal', [{ objektart: 'Privates Fahrareal', e0: 0, n0: 66, e1: 128, n1: 90 }]);
      const [without, beside] = [paint(2, [], yard), paint(2, [{ from: [-60, 1], to: [60, 1] }], yard)];
      for (let n = -4; n < 20; n += 0.5) assert.equal(beside('asphalt', 5, n), without('asphalt', 5, n), `the yard at ${n}`);
      // seen from far away it fades: no wider than it is
      assert.ok(paint(8, [{ from: [-200, 4], to: [200, 4] }])('water', 0, 4) < 0.25);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('paints the pavements of a town from the edge of its streets on, the same in the tiles beside each other', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      const file = path.join(dir, 'tlm.gpkg');
      const road = (n: number, over: Partial<RoadFeature> = {}): RoadFeature => ({ objektart: '6m Strasse', points: [[E - 100, N + n, 500], [E + 300, N + n, 500]], ...over });
      writeRoadsGpkg(file, [road(20), road(40, { kunstbaute: 'Bruecke' }), road(60, { objektart: 'Autobahn' }), road(85, { richtungsgetrennt: 'Wahr' })]);
      const at = (r: typeof rect, src: Partial<Parameters<typeof groundTile>[2]>) => {
        const { tile } = groundTile(r, 200, { gpkg: file, buildings: [], trees: false, ...src });
        return (e: number, n: number) => groundShare(tile, 'asphalt', Math.floor((e * 200) / (r.maxE - r.minE)), 199 - Math.floor((n * 200) / (r.maxN - r.minN)));
      };
      const built = () => 0.2;
      const town = at(rect, { pavements: { built } });
      const paved = (f: (e: number, n: number) => number) => [13, 15, 25, 26, 35, 45, 53, 67, 76, 87, 90].map((n) => f(50, n + 0.1));
      // the street is 7 m wide, its pavements 2.2 m; none on the bridge and the motorway, and on the divided street, which lies south of its line, only on the right
      assert.deepEqual(paved(town), [0, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0]);
      assert.deepEqual(paved(at(rect, { pavements: { built: () => 0.05 } })), Array(11).fill(0), 'open country');
      assert.deepEqual(paved(at(rect, {})), Array(11).fill(0), 'without the rule');
      const wide = at(rect, { pavements: { built }, widths: new Map([['{ROAD 1}', { uuid: '{ROAD 1}', width: 9, share: 1, source: 'measured' }]]) });
      assert.deepEqual([13.6, 26.1, 27.1].map((n) => wide(50, n)), [1, 1, 0], 'beside the measured width');
      const other = at(rect, { pavements: { built, decided: (e) => e < E + 50 } });
      assert.deepEqual([[40, 15.1], [40, 20], [60, 15.1]].map(([e, n]) => other(e!, n!)), [0, 1, 1], 'another source decides in the west: only the street');
      const ring = path.join(dir, 'ring.gpkg');
      const circle = Array.from({ length: 25 }, (_, i): [number, number, number] => [E + 50 + 12 * Math.cos((i * Math.PI) / 12), N + 50 + 12 * Math.sin((i * Math.PI) / 12), 500]);
      writeRoadsGpkg(ring, [{ objektart: '4m Strasse', kreisel: 'Wahr', points: circle }, { objektart: '8m Strasse', points: [circle[0]!, [E + 150, N + 50, 500]] }]);
      const island = at(rect, { gpkg: ring, pavements: { built } });
      assert.deepEqual([[50, 50], [56.6, 50], [56.6, 54], [50, 34.5], [70, 55.5]].map(([e, n]) => island(e!, n!)), [0, 0, 0, 1, 1], 'nothing is paved on the island of a roundabout');
      // one tile of 200 m and the 100 m tile in its south-west corner, with pixels of 1 m and half a metre
      const big = at({ minE: E, minN: N, maxE: E + 200, maxN: N + 200 }, { pavements: { built } });
      for (let n = 0; n < 99; n++) assert.ok(Math.abs(big(99, n) - (town(99, n) + town(99, n + 0.5) + town(99.5, n) + town(99.5, n + 0.5)) / 4) <= 0.26, `${n}`);
      const east = at({ minE: E + 100, minN: N, maxE: E + 200, maxN: N + 100 }, { pavements: { built } });
      for (let n = 0.25; n < 100; n += 0.5) assert.equal(east(0.2, n), town(99.8, n), `at the edge, ${n}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('mows only the grass of a park: no road, square or pitch in it, and nothing else of the tile changes', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      const file = path.join(dir, 'tlm.gpkg');
      writeRoadsGpkg(file, [{ objektart: '4m Strasse', points: [[E - 100, N + 50, 500], [E + 200, N + 50, 500]] }]);
      const box = (e0: number, n0: number, e1: number, n1: number): Polygon => [[[E + e0, N + n0], [E + e1, N + n0], [E + e1, N + n1], [E + e0, N + n1], [E + e0, N + n0]]];
      const areas: MappedArea[] = [{ kind: 'square', osm: 'w1', polygons: [box(60, 60, 80, 80)], gravel: false, orientation: null, capacity: null }];
      const of = (parks?: Polygon[]) => groundTile(rect, 200, { gpkg: file, buildings: [], trees: false, areas, ...(parks ? { parks } : {}) }).tile;
      const { lawn, ...rest } = of([box(20, 20, 90, 90)]);
      const at = (e: number, n: number) => lawn![(199 - n * 2) * 200 + e * 2];
      assert.deepEqual([at(30, 30), at(30, 80), at(30, 50), at(70, 70), at(10, 30)], [255, 255, 0, 0, 0], 'two places of the park, its road, its square, beside it');
      assert.deepEqual(rest, of());
      assert.equal(of([box(62, 62, 70, 70)]).lawn, undefined, 'a park that is all paved');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('paints squares and parking of OpenStreetMap: after the survey, before the rule', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      const file = path.join(dir, 'tlm.gpkg');
      writeRoadsGpkg(file, [{ objektart: '4m Strasse', points: [[E - 100, N + 50, 500], [E + 200, N + 50, 500]] }]);
      const area = (kind: AreaKind, e0: number, n0: number, e1: number, n1: number, gravel = false): MappedArea => ({ kind, osm: 'w1', polygons: [[[[E + e0, N + n0], [E + e1, N + n0], [E + e1, N + n1], [E + e0, N + n1], [E + e0, N + n0]]]], gravel, orientation: null, capacity: null });
      const areas = [area('square', 10, 55, 90, 90), area('green', 20, 70, 30, 80), area('pedestrian', 10, 10, 20, 20, true), area('parking', 70, 40, 90, 47.5, true)];
      const at = (more: Partial<GroundSources>) => {
        const { tile } = groundTile(rect, 200, { gpkg: file, buildings: [], trees: false, ...more });
        return (e: number, n: number) => [groundShare(tile, 'asphalt', e * 2, 199 - n * 2), groundShare(tile, 'gravel', e * 2, 199 - n * 2)];
      };
      const all = at({ areas, pavements: { built: () => 0.2 } });
      assert.deepEqual([[50, 80], [25, 75], [15, 15], [95, 80]].map(([e, n]) => all(e!, n!)), [[1, 0], [0, 0], [0, 1], [0, 0]], 'the square, its lawn, a gravel area, beside them');
      assert.deepEqual([all(80, 46), all(60, 46)], [[0, 1], [1, 0]], 'OpenStreetMap before the rule, the rule elsewhere');
      const half = at({ areas, pavements: { built: () => 0.2 }, survey: { areas: () => [], covered: (e) => e < E + 60, built: () => 0.2 } });
      assert.deepEqual([half(50, 80), half(80, 80)], [[0, 0], [1, 0]], 'nothing where the survey has data');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('paints the areas of the cadastral survey where it has data, and the rule beside it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      const file = path.join(dir, 'tlm.gpkg');
      // a street of 5 m along N + 50; the survey knows the land west of E + 60
      writeRoadsGpkg(file, [{ objektart: '4m Strasse', points: [[E - 100, N + 50, 500], [E + 200, N + 50, 500]] }]);
      const box = (e0: number, n0: number, e1: number, n1: number): Polygon => [[[E + e0, N + n0], [E + e1, N + n0], [E + e1, N + n1], [E + e0, N + n1], [E + e0, N + n0]]];
      const cover: CoverArea[] = [
        { kind: 'road', polygon: box(-50, 45, 60, 53) },
        // a farm track goes off to the south
        { kind: 'road', polygon: box(5, 0, 9, 45) },
        { kind: 'pavement', polygon: box(-50, 53, 60, 56) },
        { kind: 'island', polygon: box(20, 40, 26, 45) },
        { kind: 'island', polygon: box(30, 20, 45, 45) },
        { kind: 'paved', polygon: box(20, 60, 50, 80) },
        { kind: 'vineyard', polygon: box(0, 85, 50, 100) },
      ];
      const at = (built: number, areas = cover, r = rect) => {
        const { tile } = groundTile(r, 200, { gpkg: file, buildings: [{ c: [E + 10, N + 62, E + 16, N + 62, E + 16, N + 68, E + 10, N + 68].map((v, i) => v + (i % 2 ? 0 : 60)) }, { c: [E + 6, N + 62, E + 12, N + 62, E + 12, N + 68, E + 6, N + 68] }], trees: false, pavements: { built: () => built }, survey: { areas: () => areas, covered: (e) => e < E + 60, built: () => built } });
        const share = (c: GroundChannel) => (e: number, n: number) => groundShare(tile, c, Math.floor(((E + e - r.minE) / 100) * 200), 199 - Math.floor(((N + n - r.minN) / 100) * 200));
        return { asphalt: share('asphalt'), gravel: share('gravel'), clear: (e: number, n: number) => clearanceAt(tile, (E + e - r.minE) / 100, (r.maxN - N - n) / 100, 0)! };
      };
      const town = at(0.2);
      assert.deepEqual([[15, 46], [15, 54], [15, 57], [30, 70], [7, 10]].map(([e, n]) => town.asphalt(e!, n!)), [1, 1, 0, 1, 1], 'road area, pavement, garden, yard, road area in a town');
      assert.deepEqual([[23, 42], [38, 30]].map(([e, n]) => [town.asphalt(e!, n!), town.gravel(e!, n!)]), [[0, 1], [0, 0]], 'a small island is of stone, a large one grass');
      assert.equal(town.asphalt(80, 47), 1, 'the pavement of the rule where the survey has no data');
      assert.deepEqual([town.gravel(4, 65), town.gravel(78, 65)], [0, 1], 'the ring around a building only without the survey');
      const country = at(0.01);
      assert.deepEqual([country.asphalt(7, 40), country.asphalt(7, 10), country.asphalt(30, 70), country.gravel(30, 70), country.asphalt(80, 47)], [1, 0, 0, 1, 0], 'near the road, the track, the yard, no rule');
      // the drawn edge with its shoulder is at N + 52.95, that of the road area in the south at N + 45
      assert.ok(Math.abs(town.clear(15, 43) - 2) < 0.2, `${town.clear(15, 43)}`);
      assert.ok(town.clear(15, 46) < 0 && town.clear(23, 42) < 0 && town.clear(38, 30) < 0, 'road areas and islands count as road');
      assert.ok(country.clear(7, 10) > 5, 'the track does not');
      const east = at(0.2, cover, { minE: E + 25, minN: N, maxE: E + 125, maxN: N + 100 });
      for (let n = 0.25; n < 100; n += 0.5) assert.deepEqual([east.asphalt(40.25, n), east.gravel(40.25, n), east.clear(40.25, n)], [town.asphalt(40.25, n), town.gravel(40.25, n), town.clear(40.25, n)], `another tile, ${n}`);
      const empty = at(0.2, []);
      assert.deepEqual([empty.asphalt(15, 46), empty.asphalt(15, 54)], [0, 0], 'the survey says that there is nothing');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('makes all paved ground beside a motorway asphalt of the road, without the slabs of a pavement', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      const box = (n0: number, n1: number): Polygon => [[[E - 50, N + n0], [E + 150, N + n0], [E + 150, N + n1], [E - 50, N + n1], [E - 50, N + n0]]];
      const cover: CoverArea[] = [{ kind: 'road', polygon: box(35, 50) }, { kind: 'paved', polygon: box(32, 35) }, { kind: 'pavement', polygon: box(82, 84) }, { kind: 'paved', polygon: box(10, 14) }];
      const marks = (objektart: string): number[][] => {
        const file = path.join(dir, `${objektart}.gpkg`);
        writeRoadsGpkg(file, [
          // drawn from N + 39.5 to 50.5, on the right of its line
          { objektart, richtungsgetrennt: 'Wahr', verkehrsbedeutung: 'Hochleistungsstrasse', points: [[E - 100, N + 50, 500], [E + 200, N + 50, 500]] },
          { objektart: '8m Strasse', points: [[E - 100, N + 86, 500], [E + 200, N + 86, 500]] },
          // a connector that ties a ramp to the line, over the paved strip between the carriageways
          { objektart: 'Verbindung', belagsart: 'k_W', points: [[E + 50, N + 50, 500], [E + 50, N + 56, 500]] },
        ]);
        // what swissTLM3D has paved between the carriageways
        writeTable(file, 'tlm_areale_verkehrsareal', [{ objektart: 'Verkehrsflaeche', e0: -50, n0: 52, e1: 150, n1: 55 }]);
        const { tile } = groundTile(rect, 200, { gpkg: file, buildings: [], trees: false, survey: { areas: () => cover, covered: () => true, built: () => 0.01 } });
        return [37, 33, 45, 53, 83, 12].map((n) => (['asphalt', 'wetland', 'gravel'] as const).map((c) => Math.round(groundShare(tile, c, 100, 199 - n * 2) * 100) / 100));
      };
      const [tarmac, slabs, gravel] = [[0.85, 0.15, 0], [1, 0, 0], [0, 0, 1]];
      assert.deepEqual(marks('Autobahn'), [tarmac, tarmac, tarmac, tarmac, slabs, gravel], 'the road area, the yard beside it, under the road, a paved area of swissTLM3D, the pavement of a street, a yard far from it');
      assert.deepEqual(marks('8m Strasse').slice(0, 2), [slabs, gravel], 'not beside a street');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('paves the ground around the houses of a town, and lays gravel around those elsewhere', () => {
    const rect = { minE: E, minN: N, maxE: E + 100, maxN: N + 100 };
    const house = { c: [E + 40, N + 40, E + 60, N + 40, E + 60, N + 60, E + 40, N + 60] };
    const beside = (share?: number) => {
      const { tile } = groundTile(rect, 100, { buildings: [house], trees: false, ...(share === undefined ? {} : { built: () => share }) });
      return (['asphalt', 'gravel'] as const).map((c) => Math.round(groundShare(tile, c, 61, 50)));
    };
    assert.deepEqual(beside(0.2), [1, 0]);
    assert.deepEqual(beside(0.01), [0, 1]);
    assert.deepEqual(beside(), [0, 1]);
  });

  it('gives the area of a road the surface of the road on the ground beside it, and nothing of a bridge to the ground', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      let files = 0;
      const box = (e0: number, n0: number, e1: number, n1: number): Polygon => [[[E + e0, N + n0], [E + e1, N + n0], [E + e1, N + n1], [E + e0, N + n1], [E + e0, N + n0]]];
      /** The asphalt at some places of a town. */
      const asphalt = (roads: RoadFeature[], areas: CoverArea[], at: number[][], decks: [number, number][][] = []): number[] => {
        const file = path.join(dir, `${files++}.gpkg`);
        writeRoadsGpkg(file, roads);
        const { tile } = groundTile(rect, 200, { gpkg: file, buildings: [], trees: false, pavements: { built: () => 0.2, decks }, survey: { areas: () => areas, covered: () => true, built: () => 0.2 } });
        return at.map(([e, n]) => groundShare(tile, 'asphalt', Math.floor(e! * 2), 199 - Math.floor(n! * 2)));
      };
      // a track of 3.5 m from west to east, drawn from N + 48.25 to 51.75; the survey has it 7 m wide
      const track: RoadFeature = { objektart: '3m Strasse', belagsart: 'Natur', points: [[E - 50, N + 50, 500], [E + 150, N + 50, 500]] };
      const area: CoverArea = { kind: 'road', polygon: box(-50, 46.5, 150, 53.5) };
      assert.deepEqual(asphalt([track], [area], [[10, 53], [50, 47], [90, 50]]), [0, 0, 0], 'no strips of asphalt beside a track in a town');
      // a paved street of 9 m to the north, from N + 60 on: it has the part of the area that is nearer to its edge
      const street: RoadFeature = { objektart: '8m Strasse', points: [[E - 50, N + 64.5, 500], [E + 150, N + 64.5, 500]] };
      assert.deepEqual(asphalt([track, street], [{ kind: 'road', polygon: box(-50, 46.5, 150, 69) }], [[50, 53], [50, 58.5]]), [0, 1]);
      assert.deepEqual(asphalt([track], [{ kind: 'road', polygon: box(0, 70, 40, 100) }], [[20, 90]]), [1], 'a square with no road near');

      // a bridge of 9 m from south to north
      const line: [number, number, number][] = [[E + 50, N - 50, 510], [E + 50, N + 150, 510]];
      const bridge: RoadFeature = { objektart: '8m Strasse', kunstbaute: 'Bruecke', points: line };
      const beside = [[50, 53], [57, 53], [43, 47]];
      assert.deepEqual(asphalt([track, bridge], [area], beside).slice(1), [0, 0], 'nor where a bridge goes over it');
      const over: CoverArea[] = [{ kind: 'road', polygon: box(43, -50, 57, 150) }, { kind: 'pavement', polygon: box(54.5, -50, 57, 150) }];
      assert.deepEqual(asphalt([bridge], over, [[44, 20], [55.75, 20]]), [0, 0], 'the edge and the pavement of a bridge are not on the ground below it');
      const deck: [number, number][] = [[E + 50, N], [E + 50, N + 50]];
      assert.deepEqual(asphalt([{ objektart: '8m Strasse', points: line }], over, [[55.75, 20], [55.75, 80]], [deck]), [0, 1], 'the same on a deck that the data does not mark, but not beside it');
      // the street of N + 64.5 goes under the bridge, with a pavement of its own from N + 57 to 60; the bridge ends at N + 90
      const under = asphalt([street, { ...bridge, points: [line[0]!, [E + 50, N + 90, 510]] }, { objektart: '8m Strasse', points: [[E + 50, N + 90, 510], line[1]!] }], [...over, { kind: 'pavement', polygon: box(0, 57, 100, 60) }], [[52, 58], [56, 58], [80, 58], [55.75, 92], [55.75, 80]]);
      assert.deepEqual(under, [1, 1, 1, 1, 0], 'the pavement of the street below stays, and that at the end of the bridge');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('paints no pavement on the island of a roundabout, wherever and however the streets meet it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      const ringAt = (from: number, to: number, radius: number) => Array.from({ length: to - from + 1 }, (_, i): [number, number, number] => [E + 50 + radius * Math.cos(((from + i) * Math.PI) / 12), N + 50 + radius * Math.sin(((from + i) * Math.PI) / 12), 500]);
      const ring = (from: number, to: number, radius = 12): RoadFeature => ({ objektart: '4m Strasse', kreisel: 'Wahr', points: ringAt(from, to, radius) });
      const street = (...points: [number, number][]): RoadFeature => ({ objektart: '8m Strasse', points: points.map(([e, n]) => [E + e, N + n, 500]) });
      const cases: Record<string, RoadFeature[]> = {
        // the ring starts in the west, so the street from the east meets it at a point between
        between: [ring(12, 36), street([62, 50], [150, 50])],
        // the street comes in along the ring
        flat: [ring(0, 24), street([62, 50], [58, 150])],
      };
      for (const [name, roads] of Object.entries(cases)) {
        const file = path.join(dir, `${name}.gpkg`);
        writeRoadsGpkg(file, roads);
        for (const r of [rect, { minE: E + 40, minN: N + 40, maxE: E + 52, maxN: N + 52 }]) {
          const [tile, plain] = [{ pavements: { built: () => 0.2 } }, {}].map((src) => groundTile(r, 100, { gpkg: file, buildings: [], trees: false, ...src }).tile);
          const side = r.maxE - r.minE;
          // only the end of the street itself may reach in; the ring is 5 m wide, so its inner edge lies 9.5 m from the middle; a metre less for the polygon
          for (let x = 0; x < 100; x++)
            for (let y = 0; y < 100; y++) {
              const [e, n] = [r.minE + ((x + 0.5) * side) / 100, r.maxN - ((y + 0.5) * side) / 100];
              if (Math.hypot(e - E - 50, n - N - 50) < 8.5) assert.equal(groundShare(tile!, 'asphalt', x, y), groundShare(plain!, 'asphalt', x, y), `${name}: ${e - E}, ${n - N}`);
            }
        }
      }
      // two halves of a big ring, the western one far beyond the edge of the tile
      const big = path.join(dir, 'big.gpkg');
      writeRoadsGpkg(big, [ring(6, 18, 40), ring(18, 30, 40), street([90, 50], [94, 150])]);
      const [tile, plain] = [{ pavements: { built: () => 0.2 } }, {}].map((src) => groundTile({ minE: E + 78, minN: N + 40, maxE: E + 90, maxN: N + 52 }, 100, { gpkg: big, buildings: [], trees: false, ...src }).tile);
      for (let x = 0; x < 100; x++) for (let y = 0; y < 100; y++) if (Math.hypot(28 + (x + 0.5) * 0.12, 2 - (y + 0.5) * 0.12) < 36.5) assert.equal(groundShare(tile!, 'asphalt', x, y), groundShare(plain!, 'asphalt', x, y), `big: ${x}, ${y}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('gives the tiles beside each other the same pavement where a wide street turns back to a divided one', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      const file = path.join(dir, 'tlm.gpkg');
      const line = (points: [number, number][], over: Partial<RoadFeature> = {}): RoadFeature => ({ objektart: '10m Strasse', points: points.map(([e, n]) => [E + e, N + n, 500]), ...over });
      // the edge of the tiles is at 0; the street, 14 m wide, comes from the west and turns back to its end at -20.25
      writeRoadsGpkg(file, [line([[-80, 30], [-12.6, 47], [-20.25, 52.05]]), line([[-20.25, 52.05], [-20.3, 120]], { richtungsgetrennt: 'Wahr' })]);
      const src = { gpkg: file, buildings: [], trees: false, pavements: { built: () => 0.2 }, widths: new Map([['{ROAD 1}', { uuid: '{ROAD 1}', width: 14, share: 1, source: 'most' as const }]]) };
      const east = groundTile({ minE: E, minN: N, maxE: E + 100, maxN: N + 100 }, 400, src).tile;
      const both = groundTile({ minE: E - 100, minN: N - 50, maxE: E + 100, maxN: N + 150 }, 800, src).tile;
      for (let y = 0; y < 400; y++) for (let x = 0; x < 20; x++) assert.equal(groundShare(east, 'asphalt', x, y), groundShare(both, 'asphalt', 400 + x, 200 + y), `${x}, ${y}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('paints a carriageway where the roads draw it: beside its line, back on it before a road beyond the tile', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ground-'));
    try {
      const file = path.join(dir, 'tlm.gpkg');
      const motorway = (e0: number, e1: number, n: number) => ({ objektart: 'Autobahn', richtungsgetrennt: 'Wahr', points: [[E + e0, N + n, 500], [E + e1, N + n, 500]] as [number, number, number][] });
      // two motorways east along their inner edges: one goes on, the other becomes a ramp 60 m east of the tile
      writeRoadsGpkg(file, [motorway(-400, 160, 80), motorway(160, 500, 80), motorway(-400, 160, 40), { ...motorway(160, 500, 40), objektart: 'Ausfahrt' }]);
      const { tile } = groundTile(rect, 100, { gpkg: file, buildings: [], trees: false });
      const asphalt = (e: number) => (n: number) => groundShare(tile, 'asphalt', e, 99 - n) > 0.5;
      const middle = (at: (n: number) => boolean, from: number, to: number) => {
        const on = Array.from({ length: to - from }, (_, k) => from + k).filter(at);
        assert.ok(on.length >= 11 && on.length <= 12, `its width: ${on.length}`);
        return (on[0]! + on[on.length - 1]! + 1) / 2;
      };
      for (const e of [2, 97]) assert.equal(middle(asphalt(e), 60, 100), 75, 'five metres south of its line');
      assert.equal(middle(asphalt(2), 10, 60), 35, 'far from the ramp');
      assert.ok(middle(asphalt(97), 10, 60) > 36.5, 'on its way back to the line');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
