import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { zipSync } from 'fflate';
import { parseGpkgLines } from './geopackage.ts';
import { classifyRoad, clipPolyline, coverBuried, markingStyle, roadSurface, type RoadLine } from './roads.ts';
import { plannedRoads, readRoads } from './road-rows.ts';
import { gpkgLine, writeRoadsGpkg } from './test-helpers.ts';
import { extractFirstEntry } from './zip.ts';

const E = 2600000;
const N = 1200000;
const rect = { minE: E, minN: N, maxE: E + 100, maxN: N + 100 };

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
    assert.deepEqual(classifyRoad({ objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Keine' }), { kind: '4m Strasse', surface: 'paved', width: 5, carried: false, markings: 'none', axisOffset: 0 });
    assert.deepEqual(classifyRoad({ objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Bruecke' }), { kind: '6m Strasse', surface: 'paved', width: 7, carried: true, markings: 'centre-dashed-edges', axisOffset: 0 });
    const motorway = classifyRoad({ objektart: 'Autobahn', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Wahr' });
    assert.ok(typeof motorway !== 'string');
    assert.equal(motorway.markings, 'motorway');
    assert.equal(motorway.axisOffset, 5, 'the carriageway lies to the right of its line');
    const offset = (over: object) => (classifyRoad({ objektart: 'Autostrasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Wahr', ...over }) as { axisOffset: number }).axisOffset;
    assert.equal(offset({}), 4, 'an expressway carriageway too');
    assert.equal(offset({ richtungsgetrennt: 'Falsch' }), 0, 'a two-way one is drawn on its line');
    assert.equal(offset({ kreisel: 'Wahr' }), 0, 'and so is a roundabout');
    assert.equal(classifyRoad({ objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Tunnel' }), 'tunnel');
    assert.equal(classifyRoad({ objektart: 'Faehre', belagsart: null, kunstbaute: null }), 'other');
    assert.equal(roadSurface('Natur', 3.4), 'track');
    assert.equal(roadSurface('Natur', 1.2), 'path');
    assert.equal(roadSurface('k_W', 5), 'paved');
  });

  it('paints markings by class: none on narrow roads, tracks, paths and roundabouts', () => {
    const style = (objektart: string, more: { belagsart?: string; richtungsgetrennt?: string; kreisel?: string; verkehrsbedeutung?: string } = {}) => {
      const c = classifyRoad({ objektart, belagsart: more.belagsart ?? 'Hart', kunstbaute: 'Keine', ...more });
      assert.ok(typeof c !== 'string');
      return c.markings;
    };
    assert.equal(style('Autobahn', { richtungsgetrennt: 'Wahr' }), 'motorway');
    assert.equal(style('Autostrasse'), 'centre-solid-edges');
    assert.equal(style('10m Strasse'), 'centre-dashed-edges');
    assert.equal(style('6m Strasse'), 'centre-dashed-edges');
    assert.equal(style('6m Strasse', { richtungsgetrennt: 'Wahr' }), 'lanes-edges', 'one carriageway: a lane line, no centre line');
    assert.equal(style('6m Strasse', { kreisel: 'Wahr' }), 'none', 'roundabouts have no centre line');
    assert.equal(style('4m Strasse', { verkehrsbedeutung: 'Verbindungsstrasse' }), 'centre-dashed');
    assert.equal(style('4m Strasse'), 'none', 'a residential street without traffic importance');
    assert.equal(style('Einfahrt'), 'edges');
    for (const narrow of ['3m Strasse', '2m Weg', '1m Weg', 'Zufahrt']) assert.equal(style(narrow, { verkehrsbedeutung: 'Durchgangsstrasse' }), 'none', narrow);
    assert.equal(style('6m Strasse', { belagsart: 'Natur' }), 'none', 'no paint on a gravel road');
    assert.equal(markingStyle({ objektart: '8m Strasse', belagsart: 'Hart', kunstbaute: null }, 'track', 9), 'none');
  });

  it('gives motorway access roads a carriageway width and markings, other access roads neither', () => {
    const access = (more: object) => {
      const c = classifyRoad({ objektart: 'Zufahrt', belagsart: 'Hart', kunstbaute: 'Keine', verkehrsbedeutung: 'Hochleistungsstrasse', ...more });
      assert.ok(typeof c !== 'string');
      return [c.width, c.markings];
    };
    assert.deepEqual(access({ richtungsgetrennt: 'Falsch' }), [9, 'centre-dashed-edges']);
    assert.deepEqual(access({ richtungsgetrennt: 'Wahr' }), [7, 'edges']);
    assert.deepEqual(access({ richtungsgetrennt: 'Wahr', kreisel: 'Wahr' }), [7, 'none']);
    assert.deepEqual(access({ verkehrsbedeutung: 'k_W' }), [4, 'none'], 'a service road of an OpenStreetMap import');
    assert.deepEqual(access({ objektart: 'Dienstzufahrt' }), [4, 'none']);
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
      assert.deepEqual(read.portals, [[E + 10, N + 40], [E + 90, N + 40]], 'the tunnel ends');
      assert.equal(Object.keys(read.lines[0]!).includes('name'), false);
    });

    it('leaves out the roads that are not open yet', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'roads-'));
    try {
      const file = path.join(dir, 'roads.gpkg');
      writeRoadsGpkg(file, [
        { objektart: '4m Strasse', points: [[E + 10, N + 10, 500], [E + 90, N + 10, 501]] },
        { objektart: 'Autostrasse', kunstbaute: 'Tunnel', opens: '2030-12-31', uuid: '{PLANNED}', points: [[E + 10, N + 40, 480], [E + 90, N + 40, 480]] },
      ]);
      assert.deepEqual(readRoads(file, rect, { tunnels: true }).lines.map((l) => l.kind), ['4m Strasse']);
      assert.deepEqual(plannedRoads(file, rect), ['{PLANNED}'], 'the jobs know which');
      assert.deepEqual(plannedRoads(file, { minE: E + 500, minN: N, maxE: E + 600, maxN: N + 100 }), [], 'and the ones elsewhere have nothing to do again');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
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

    it('does not take the file of another release for that of a zip with the same name inside', async () => {
      const sub = path.join(dir, 'releases');
      await mkdir(sub);
      const [old, now] = [path.join(sub, 'borders_2026-01.gpkg.zip'), path.join(sub, 'borders_2027-01.gpkg.zip')];
      await writeFile(old, zipSync({ 'BORDERS.gpkg': new TextEncoder().encode('release 2026') }));
      await writeFile(now, zipSync({ 'BORDERS.gpkg': new TextEncoder().encode('release 2027') }));
      const first = await extractFirstEntry(old);
      const second = await extractFirstEntry(now);
      assert.equal(await readFile(second, 'utf8'), 'release 2027');
      assert.match(path.basename(second), /^BORDERS-[0-9a-f]{8}\.gpkg$/);
      // each keeps its own, and nothing is extracted again
      const made = (await stat(second)).mtimeMs;
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual([await extractFirstEntry(old), await extractFirstEntry(now)], [first, second]);
      assert.equal(await readFile(first, 'utf8'), 'release 2026');
      assert.equal((await stat(second)).mtimeMs, made);
    });
  });
});

describe('galleries and underpasses under the terrain', () => {
  const road = (kunstbaute: string, z: [number, number]): RoadLine => {
    const c = classifyRoad({ objektart: '4m Strasse', belagsart: 'Hart', kunstbaute }, { tunnels: true });
    assert.equal(typeof c, 'object');
    return { ...(c as Omit<RoadLine, 'points'>), points: [0, 0, z[0], 50, 0, z[1]] };
  };
  // an embankment 15 m high in the middle of a 50 m line at 100 m
  const hump = (e: number) => 100 + 15 * Math.max(0, 1 - Math.abs(e - 25) / 10);

  it('marks galleries and underpasses only where tunnels are built', () => {
    assert.equal((classifyRoad({ objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Galerie' }, { tunnels: true }) as RoadLine).covered, 'gallery');
    assert.equal((classifyRoad({ objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Unterfuehrung' }, { tunnels: true }) as RoadLine).covered, 'underpass');
    assert.equal((classifyRoad({ objektart: '4m Strasse', belagsart: 'Hart', kunstbaute: 'Galerie' }) as RoadLine).covered, undefined);
  });

  it('makes a tunnel line of one the ground covers by more than 3 m, and leaves a shallow one open', () => {
    const buried = road('Unterfuehrung', [100, 101]);
    const shallow = road('Unterfuehrung', [100, 101]);
    const open = road('Keine', [100, 101]);
    assert.deepEqual(coverBuried([buried, open], hump), { galleries: 0, underpasses: 1 });
    assert.equal(buried.tunnel, true);
    assert.equal(open.tunnel, undefined);
    assert.deepEqual(coverBuried([shallow], (e) => 100 + 2 * Math.max(0, 1 - Math.abs(e - 25) / 10)), { galleries: 0, underpasses: 0 });
    assert.equal(shallow.tunnel, undefined);
    assert.deepEqual(coverBuried([road('Galerie', [100, 101])], () => Number.NaN), { galleries: 0, underpasses: 0 }, 'no heights: unchanged');
  });
});
