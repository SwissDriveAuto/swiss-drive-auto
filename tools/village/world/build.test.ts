/**
 * A small world package built from the synthetic fixture (fictional
 * coordinates): levels, no-data tiles, buildings, roads across tile edges,
 * and the incremental rebuild.
 */
import assert from 'node:assert/strict';
import { readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { readGlbInfo } from '../../house/gltf.ts';
import { readSwisstopoFiles } from '../sources.ts';
import { FIXTURE_CENTRE, fixtureHeight, writeFixture, type Fixture } from '../test-helpers.ts';
import type { RoadLinesFile } from '../types.ts';
import { buildWorld, type WorldBuildOptions } from './build.ts';
import { tileFile } from './quadtree.ts';
import { TILE_FLAG_EMPTY, TILE_FLAG_PARTLY_EMPTY, TILE_FLAG_REFINABLE, type WorldManifest } from './types.ts';

const c = FIXTURE_CENTRE;
// the fixture's data covers 2 km × 2 km; the area reaches 250 m beyond it on every side
const area = { minE: c.e - 1250, minN: c.n - 1250, maxE: c.e + 1250, maxN: c.n + 1250 };
const shape = { leafSize: 250, levels: 4, posts: 10, texture: 32, rootTexture: 32, emptyTexture: 8, roadsFitSpacing: 30, layerSize: 500, farSize: 1000 };

describe('world build', () => {
  let fx: Fixture;
  let out: string;
  let opts: WorldBuildOptions;
  let manifest: WorldManifest;

  before(async () => {
    fx = await writeFixture();
    out = path.join(fx.dataDir, 'world');
    const files = await readSwisstopoFiles(fx.swisstopoDir, { minE: area.minE - 1000, minN: area.minN - 1000, maxE: area.maxE + 1000, maxN: area.maxN + 1000 });
    opts = { files, origin: { e0: c.e, n0: c.n }, area, out, shape, jobs: 2, inProcess: true, now: new Date('2020-01-02T00:00:00Z') };
    const res = await buildWorld(opts);
    assert.deepEqual(res.run.failed, []);
    manifest = res.manifest;
  });
  after(() => rm(fx.dataDir, { recursive: true, force: true }));

  it('writes a manifest with the grid, the levels and every tile', async () => {
    const onDisk = JSON.parse(await readFile(path.join(out, 'manifest.json'), 'utf8')) as WorldManifest;
    assert.deepEqual(onDisk, manifest);
    assert.equal(manifest.format, 'village-twin-world');
    assert.deepEqual(manifest.origin, { e0: c.e, n0: c.n });
    assert.equal(manifest.levels.length, 4);
    assert.deepEqual(
      manifest.levels.map((l) => l.spacing),
      [manifest.grid.rootSize / 10, manifest.grid.rootSize / 20, manifest.grid.rootSize / 40, manifest.grid.rootSize / 80],
    );
    for (const p of manifest.progress) assert.equal(p.built, p.planned, `level ${p.level} complete`);
    for (const [level, x, y] of manifest.terrain.tiles) {
      const info = readGlbInfo(new Uint8Array(await readFile(path.join(out, tileFile(manifest.terrain.files, { level, x, y })))));
      assert.ok(info.triangles > 0);
    }
    assert.equal(manifest.attribution, '© swisstopo');
  });

  it('flags refinable tiles and the children they have', () => {
    const roots = manifest.terrain.tiles.filter((t) => t[0] === 0);
    assert.ok(roots.length >= 1);
    for (const r of roots) {
      assert.ok(r[5] & TILE_FLAG_REFINABLE);
      assert.equal(r[5] & 15, 15, 'all four children built');
    }
    const leaves = manifest.terrain.tiles.filter((t) => t[0] === 3);
    assert.ok(leaves.every((t) => (t[5] & (TILE_FLAG_REFINABLE | 15)) === 0));
  });

  it('marks tiles beyond the data and gives them heights from the fill field', () => {
    const partly = manifest.terrain.tiles.filter((t) => t[5] & TILE_FLAG_PARTLY_EMPTY);
    assert.ok(partly.length > 0, 'the area reaches beyond the data');
    const empty = manifest.terrain.tiles.filter((t) => t[5] & TILE_FLAG_EMPTY);
    assert.ok(empty.length > 0, 'some leaves lie wholly beyond the data');
    for (const t of manifest.terrain.tiles) {
      assert.ok(Number.isFinite(t[3]) && Number.isFinite(t[4]), 'no-data posts are filled');
      // the fixture is a plane rising to the north-east: filled heights stay near it
      assert.ok(t[3] > fixtureHeight(area.minE, area.minN) - 60 && t[4] < fixtureHeight(area.maxE, area.maxN) + 60, JSON.stringify(t));
    }
  });

  it('builds detailed and far building tiles with the building index', async () => {
    assert.ok(manifest.buildings && manifest.buildingsFar);
    assert.equal(manifest.totals.buildings, 3, 'A, B and C (900 m east) lie in the area');
    const glbs = await Promise.all(manifest.buildings.tiles.map((t) => readFile(path.join(out, tileFile(manifest.buildings!.files, { x: t[0], y: t[1] })))));
    const extras = glbs.map((g) => JSON.parse(new TextDecoder().decode(new Uint8Array(g).subarray(20, 20 + new DataView(g.buffer, g.byteOffset).getUint32(12, true)))) as { nodes: { extras?: { buildings?: { id: string; egid?: number }[] } }[] });
    const all = extras.flatMap((j) => j.nodes.flatMap((n) => n.extras?.buildings ?? []));
    assert.deepEqual(all.map((b) => b.id).sort(), ['A', 'B', 'C']);
    assert.equal(all.find((b) => b.id === 'A')!.egid, 9000001);
    assert.ok(manifest.buildingsFar.tiles.every((t) => t[5] === t[4] * 10), 'ten triangles per far box');
  });

  it('builds the map layer: map tiles, the road graph and the places', async () => {
    const map = manifest.map!;
    assert.ok(map, 'manifest.map');
    assert.deepEqual(map.levels.map((l) => l.size), [8000, 2000, 1000]);
    assert.ok(map.levels.every((l) => l.tiles.length > 0));
    // the fixture's drawn roads (the ferry is not a road; the tunnel is part of the graph)
    assert.equal(map.counts.edges, 5);
    const graph = JSON.parse(await readFile(path.join(out, map.graph), 'utf8')) as { format: string; edges: number[] };
    assert.equal(graph.format, 'village-twin-nav');
    const l = map.levels[2]!;
    const [x, y] = l.tiles[0]!;
    const tile = JSON.parse(await readFile(path.join(out, l.files.replace('{x}', String(x)).replace('{y}', String(y))), 'utf8')) as { lines: Record<string, unknown> };
    assert.ok(Object.keys(tile.lines).length > 0);
  });

  it('cuts the road centrelines at tile edges with matching ends', async () => {
    assert.ok(manifest.roadLines && manifest.roads);
    const files = await Promise.all(manifest.roadLines.tiles.map(async (t) => JSON.parse(await readFile(path.join(out, tileFile(manifest.roadLines!.files, { x: t[0], y: t[1] })), 'utf8')) as RoadLinesFile));
    // the 4 m road runs across the centre from west to east, cut at the tile edges (x = 0 at the centre)
    const pieces = files.flatMap((f) => f.lines.filter((l) => l.kind === '4m Strasse' && !l.carried && l.points.length >= 6));
    const ends = (p: number[]) => [p.slice(0, 3), p.slice(-3)] as const;
    const atSeam = pieces.flatMap((p) => ends(p.points)).filter((e) => Math.abs(e[0]!) < 0.01);
    assert.equal(atSeam.length, 2, 'one piece ends and the next starts at the seam');
    assert.ok(Math.abs(atSeam[0]![1]! - atSeam[1]![1]!) < 0.01 && Math.abs(atSeam[0]![2]! - atSeam[1]![2]!) < 0.01, 'same point, same height');
    // the ends at the seam are not capped (the road goes on)
    for (const p of pieces) {
      const [first, last] = ends(p.points);
      if (Math.abs(first[0]!) < 0.01) assert.equal(p.caps?.[0], false);
      if (Math.abs(last[0]!) < 0.01) assert.equal(p.caps?.[1], false);
    }
  });

  it('skips everything on a second run and rebuilds only what is missing', async () => {
    const again = await buildWorld(opts);
    assert.equal(again.run.built, 0);
    assert.ok(again.run.skipped > 20);
    const leaf = manifest.terrain.tiles.find((t) => t[0] === 3)!;
    const file = path.join(out, tileFile(manifest.terrain.files, { level: leaf[0], x: leaf[1], y: leaf[2] }));
    await rm(file);
    const third = await buildWorld(opts);
    assert.equal(third.run.built, 1);
    assert.ok((await stat(file)).size > 0);
    assert.deepEqual(third.manifest.terrain.tiles, manifest.terrain.tiles);
  });

  it('builds only a sub-area and only some levels when asked', async () => {
    const sub = await buildWorld({ ...opts, out: path.join(fx.dataDir, 'world-part'), only: { minE: c.e - 100, minN: c.n - 100, maxE: c.e + 100, maxN: c.n + 100 }, levels: [0, 1, 2, 3], layers: ['terrain'] });
    const leaves = sub.manifest.terrain.tiles.filter((t) => t[0] === 3);
    assert.equal(leaves.length, 4, 'the four leaves around the centre');
    assert.equal(sub.manifest.buildings, undefined);
    const roots = sub.manifest.terrain.tiles.filter((t) => t[0] === 0);
    assert.ok(roots.length >= 1);
    // a parent whose children are not all built cannot be refined
    const parents = sub.manifest.terrain.tiles.filter((t) => t[0] === 2);
    assert.ok(parents.every((t) => !(t[5] & TILE_FLAG_REFINABLE)));
  });
});
