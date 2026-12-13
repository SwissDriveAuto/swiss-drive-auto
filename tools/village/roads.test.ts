import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { zipSync } from 'fflate';
import { parseGpkgLines } from './geopackage.ts';
import type { Grid } from './raster.ts';
import { classifyRoad, clipPolyline, readRoads, roadCentrelines, roadMesh, roadSurface, type RoadLine } from './roads.ts';
import { TerrainPosts } from './terrain.ts';
import { gpkgLine, writeRoadsGpkg } from './test-helpers.ts';
import { extractFirstEntry } from './zip.ts';

const E = 2600000;
const N = 1200000;
const origin = { e0: E, n0: N };
const rect = { minE: E, minN: N, maxE: E + 100, maxN: N + 100 };

/** Height grid at 2 m over `rect` (plus a margin) from a function. */
function gridOf(h: (e: number, n: number) => number): Grid {
  const res = 2;
  const size = 56;
  const minE = E - 6;
  const maxN = N + 106;
  const data = new Float32Array(size * size);
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) data[r * size + c] = h(minE + (c + 0.5) * res, maxN - (r + 0.5) * res);
  return { minE, maxN, res, width: size, height: size, bands: 1, data };
}
const flat = new TerrainPosts(rect, 4, gridOf(() => 500));
const bumpy = new TerrainPosts(rect, 4, gridOf((e, n) => 500 + 3 * Math.sin((e - E) / 7) + 2 * Math.cos((n - N) / 5)));

const road = (points: number[][], over: Partial<RoadLine> = {}): RoadLine => ({ kind: '4m Strasse', surface: 'paved', width: 5, carried: false, points: points.flat(), ...over });

/** Unit-free check of every triangle: facing up, and the area it covers. */
function area(mesh: { positions: number[]; indices: number[] }): number {
  let total = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[t + k]! * 3);
    const P = mesh.positions;
    const ux = P[b!]! - P[a!]!;
    const uz = P[b! + 2]! - P[a! + 2]!;
    const vx = P[c!]! - P[a!]!;
    const vz = P[c! + 2]! - P[a! + 2]!;
    const ny = uz * vx - ux * vz;
    assert.ok(ny > 0, `triangle ${t / 3} faces down`);
    total += ny / 2;
  }
  return total;
}

describe('roads', () => {
  it('parses GeoPackage line geometry: LineString Z and 2D MultiLineString', () => {
    assert.deepEqual(parseGpkgLines(gpkgLine([[E, N, 400], [E + 10, N + 5, 401]])), [[E, N, 400, E + 10, N + 5, 401]]);
    // header without envelope, big-endian WKB MultiLineString of two 2D lines
    const wkb = new DataView(new ArrayBuffer(9 + 2 * (9 + 2 * 16)));
    wkb.setUint8(0, 0);
    wkb.setUint32(1, 5);
    wkb.setUint32(5, 2);
    let o = 9;
    for (const line of [[[1, 2], [3, 4]], [[5, 6], [7, 8]]]) {
      wkb.setUint8(o, 0);
      wkb.setUint32(o + 1, 2);
      wkb.setUint32(o + 5, 2);
      o += 9;
      for (const [x, y] of line) {
        wkb.setFloat64(o, x!);
        wkb.setFloat64(o + 8, y!);
        o += 16;
      }
    }
    const blob = new Uint8Array(8 + wkb.byteLength);
    blob.set([0x47, 0x50, 0, 0]);
    blob.set(new Uint8Array(wkb.buffer), 8);
    const lines = parseGpkgLines(blob);
    assert.equal(lines.length, 2);
    assert.deepEqual(lines[1]!.slice(0, 2), [5, 6]);
    assert.ok(Number.isNaN(lines[1]![2]), '2D lines have no height');
  });

  it('classifies roads by class, surface and structure', () => {
    assert.deepEqual(classifyRoad({ objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Keine' }), { kind: '4m Strasse', surface: 'paved', width: 5, carried: false });
    assert.deepEqual(classifyRoad({ objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Bruecke' }), { kind: '6m Strasse', surface: 'paved', width: 7, carried: true });
    assert.equal(classifyRoad({ objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Tunnel' }), 'tunnel');
    assert.equal(classifyRoad({ objektart: 'Faehre', belagsart: null, kunstbaute: null }), 'other');
    assert.equal(roadSurface('Natur', 3.4), 'track');
    assert.equal(roadSurface('Natur', 1.2), 'path');
    assert.equal(roadSurface('k_W', 5), 'paved');
  });

  it('clips a line to a rectangle and marks the cut ends', () => {
    const pieces = clipPolyline([E - 50, N + 50, 400, E + 50, N + 50, 410, E + 50, N + 150, 420], rect);
    assert.equal(pieces.length, 1);
    assert.deepEqual(pieces[0]!.points, [E, N + 50, 405, E + 50, N + 50, 410, E + 50, N + 100, 415]);
    assert.equal(pieces[0]!.cutStart, true);
    assert.equal(pieces[0]!.cutEnd, true);
    const inside = clipPolyline([E + 10, N + 10, 0, E + 20, N + 10, 0], rect);
    assert.deepEqual(inside.map((p) => [p.cutStart, p.cutEnd]), [[false, false]]);
    assert.deepEqual(clipPolyline([E - 10, N - 10, 0, E - 5, N - 10, 0], rect), []);
  });

  it('builds a straight ribbon of the class width with round caps, on the terrain', () => {
    const { mesh, length } = roadMesh([road([[E + 20, N + 50, 0], [E + 80, N + 50, 0]])], rect, flat, origin, { lift: 0.05 });
    assert.equal(length.get('4m Strasse'), 60);
    // 60 m × 5 m plus two half discs of 4 segments (an inscribed half octagon each)
    const caps = 2 * 4 * 0.5 * 2.5 * 2.5 * Math.sin(Math.PI / 4);
    assert.ok(Math.abs(area(mesh) - (60 * 5 + caps)) < 1e-6, `area ${area(mesh)}`);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      assert.ok(Math.abs(mesh.positions[i + 2]! + 50) <= 2.5 + 1e-9, 'within half the width of the axis');
      assert.ok(Math.abs(mesh.positions[i + 1]! - (500 + 0.05 + 0.004 * 5 + 0.01)) < 1e-9, 'on the terrain plus the lift');
    }
    assert.equal(mesh.colors.length, mesh.positions.length);
  });

  it('mitres bends without spikes and covers sharp ones with a disc', () => {
    const line = road([[E + 20, N + 20, 0], [E + 50, N + 20, 0], [E + 50, N + 50, 0], [E + 20, N + 52, 0]]);
    const { mesh } = roadMesh([line], rect, flat, origin);
    area(mesh);
    // no vertex further from the axis than the mitre limit (twice the half width)
    const axis = [[20, 20], [50, 20], [50, 50], [20, 52]];
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i]!;
      const y = -mesh.positions[i + 2]!;
      let best = Infinity;
      for (let k = 0; k + 1 < axis.length; k++) {
        const [ax, ay] = axis[k]!;
        const [bx, by] = axis[k + 1]!;
        const t = Math.max(0, Math.min(1, ((x - ax!) * (bx! - ax!) + (y - ay!) * (by! - ay!)) / ((bx! - ax!) ** 2 + (by! - ay!) ** 2)));
        best = Math.min(best, Math.hypot(x - ax! - t * (bx! - ax!), y - ay! - t * (by! - ay!)));
      }
      assert.ok(best <= 5 + 1e-9, `vertex ${i / 3} is ${best} m from the axis`);
    }
  });

  it('follows bumpy terrain within the tolerance and is never buried', () => {
    const lift = 0.06;
    const tolerance = 0.04;
    const { mesh } = roadMesh([road([[E + 5, N + 30, 0], [E + 95, N + 70, 0]], { width: 2.2, surface: 'path', kind: '2m Weg' })], rect, bumpy, origin, { lift, tolerance, capSegments: 4 });
    const P = mesh.positions;
    let worst = 0;
    for (let t = 0; t < mesh.indices.length; t += 3) {
      for (const w of [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]]) {
        const p = [0, 1, 2].map((k) => w.reduce((s, wi, j) => s + wi * P[mesh.indices[t + j]! * 3 + k]!, 0));
        const terrain = bumpy.heightAt(p[0]! + E, N - p[2]!);
        worst = Math.min(worst, p[1]! - terrain);
      }
    }
    assert.ok(worst > lift - tolerance * 2, `ribbon dips to ${worst.toFixed(3)} m against the terrain`);
  });

  it('carries bridges at the line height and leaves no gap at a chunk edge', () => {
    const bridge = roadMesh([road([[E + 20, N + 50, 530], [E + 80, N + 50, 530]], { carried: true })], rect, flat, origin, { lift: 0 });
    const ys = new Set<number>();
    for (let i = 1; i < bridge.mesh.positions.length; i += 3) ys.add(Math.round(bridge.mesh.positions[i]! * 1000) / 1000);
    const deck = 530 + 0.004 * 5 + 0.01;
    assert.deepEqual([...ys].sort(), [deck - 0.8, deck].map((v) => Math.round(v * 1000) / 1000), 'the deck, and the foot of its side faces');

    const west = { ...rect, maxE: E + 50 };
    const east = { ...rect, minE: E + 50 };
    const line = road([[E + 20, N + 40, 0], [E + 80, N + 60, 0]]);
    const vertices = (r: typeof rect) => {
      const { mesh } = roadMesh([line], r, new TerrainPosts(r, 4, gridOf(() => 500)), origin);
      const out = new Set<string>();
      for (let i = 0; i < mesh.positions.length; i += 3) out.add(mesh.positions.slice(i, i + 3).map((v) => v.toFixed(6)).join(' '));
      return out;
    };
    const w = vertices(west);
    const shared = [...vertices(east)].filter((v) => w.has(v));
    assert.equal(shared.length, 2, 'the two halves meet in the same left and right edge points');
    const ends = (r: typeof rect) => clipPolyline(line.points, r).map((p) => [p.cutStart, p.cutEnd]);
    assert.deepEqual(ends(west), [[false, true]], 'a round cap only at the line end');
    assert.deepEqual(ends(east), [[true, false]]);
  });

  describe('GeoPackage', () => {
    let dir: string;
    before(async () => {
      dir = await mkdtemp(path.join(tmpdir(), 'vt-roads-'));
    });
    after(() => rm(dir, { recursive: true, force: true }));

    it('reads the lines that meet a rectangle, without names, and counts the ones left out', () => {
      const file = path.join(dir, 'roads.gpkg');
      writeRoadsGpkg(file, [
        { objektart: '4m Strasse', points: [[E + 10, N + 10, 500], [E + 90, N + 10, 501]] },
        { objektart: '1m Weg', belagsart: 'Natur', points: [[E + 10, N + 20, 500], [E + 20, N + 30, 500]] },
        { objektart: '4m Strasse', kunstbaute: 'Tunnel', points: [[E + 10, N + 40, 480], [E + 90, N + 40, 480]] },
        { objektart: 'Faehre', points: [[E + 10, N + 60, 400], [E + 90, N + 60, 400]] },
        { objektart: '4m Strasse', points: [[E + 500, N + 500, 500], [E + 600, N + 500, 500]] },
      ]);
      const read = readRoads(file, rect);
      assert.equal(read.features, 4);
      assert.deepEqual(read.skipped, { tunnel: 1, other: 1 });
      assert.deepEqual(
        read.lines.map((l) => [l.kind, l.surface, l.width]),
        [
          ['4m Strasse', 'paved', 5],
          ['1m Weg', 'path', 1.2],
        ],
      );
      assert.deepEqual(read.lines[0]!.points, [E + 10, N + 10, 500, E + 90, N + 10, 501]);
      assert.equal(Object.keys(read.lines[0]!).includes('name'), false);
    });

    it('extracts the GeoPackage from its zip once', async () => {
      const zip = path.join(dir, 'tlm.gpkg.zip');
      await writeFile(zip, zipSync({ 'inner/TLM.gpkg': new TextEncoder().encode('sqlite bytes') }));
      const file = await extractFirstEntry(zip);
      assert.equal(file, path.join(dir, 'TLM.gpkg'));
      assert.equal(await readFile(file, 'utf8'), 'sqlite bytes');
      const first = (await stat(file)).mtimeMs;
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(await extractFirstEntry(zip), file);
      assert.equal((await stat(file)).mtimeMs, first, 'not extracted again');
    });
  });
});

describe('road centrelines', () => {
  it('clips to the square, converts to the world frame and drops 2D lines from the carried ones', () => {
    const lines = [
      road([[E - 50, N + 50, 500], [E + 50, N + 50, 502]]),
      road([[E + 10, N + 10, 530], [E + 20, N + 10, 530]], { carried: true }),
      road([[E + 30, N + 30, Number.NaN], [E + 40, N + 30, Number.NaN]], { carried: true }),
      road([[E + 60, N + 60, 500], [E + 60.2, N + 60, 500]]),
    ];
    const { file, length } = roadCentrelines(lines, rect, origin);
    assert.equal(file.format, 'village-twin-road-lines');
    assert.equal(file.lines.length, 3, 'the 20 cm piece is left out');
    assert.deepEqual(file.lines[0]!.points, [0, 501, -50, 50, 502, -50]);
    assert.equal(file.lines[1]!.carried, true);
    assert.equal(file.lines[2]!.carried, false);
    assert.equal(length, 70);
  });
});
