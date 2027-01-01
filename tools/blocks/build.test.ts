import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { parseBlockId } from '../lib/blocks.ts';
import type { AdditionsFile, SwisstopoFiles } from '../map/sources.ts';
import { writeFixture } from '../map/test-helpers.ts';
import { gridFor } from '../map/world/quadtree.ts';
import { blockBuildOptions, blockLayers, blockOrigin, buildBlocks, dateWarnings, filesRect } from './build.ts';

const NO_FILES: SwisstopoFiles = { terrain: [], imagery: [], buildings: [], buildingsUnread: [], roads: [], addresses: [], boundaries: [], heightsNational: [], additions: [] };
const B = parseBlockId('2592-1200');

test('a block builds as one root tile of the world grid, origin at its centre', () => {
  const o = blockBuildOptions({ block: B, cells: ['2592,1200'], files: NO_FILES, mapDir: '/maps', aerial: false });
  assert.deepEqual(o.area, { minE: 2592000, minN: 1200000, maxE: 2608000, maxN: 1216000 });
  assert.deepEqual(o.origin, blockOrigin(B));
  assert.deepEqual(o.origin, { e0: 2600000, n0: 1208000 });
  assert.equal(o.out, '/maps/2592-1200');
  assert.deepEqual(o.region, ['2592,1200']);
  assert.equal(o.national, undefined, 'the national base is its own package');
  const g = gridFor(o.area, 500, 6);
  assert.deepEqual([g.originE, g.originN, g.rootSize, g.cols, g.rows], [2592000, 1216000, 16000, 1, 1]);
});

test('a build of some layers keeps the sources, and takes the survey and OpenStreetMap as a whole build does', () => {
  const survey = { file: 'cut.gpkg', cut: {} } as unknown as NonNullable<Parameters<typeof blockBuildOptions>[0]['survey']>;
  const o = blockBuildOptions({ block: B, cells: ['2592,1200'], files: NO_FILES, mapDir: '/maps', aerial: false, layers: ['roads', 'terrain'], survey, osm: true });
  assert.deepEqual([o.layers, o.keepSources, o.survey, o.osm], [['roads', 'terrain'], true, survey, true]);
  assert.equal(blockBuildOptions({ block: B, cells: [], files: NO_FILES, mapDir: '/maps', aerial: false }).keepSources, undefined);
});

test('the aerial imagery tiles are an extra', () => {
  assert.ok(!blockLayers(false).includes('imagery'));
  assert.ok(blockLayers(false).includes('buildings'));
  assert.ok(blockLayers(true).includes('imagery'));
});

test('a block reads the files of its square plus 2 km', () => {
  assert.deepEqual(filesRect(B), { minE: 2590000, minN: 1198000, maxE: 2610000, maxN: 1218000 });
});

test('--osm leaves out a block without its cut and goes on, also in a folder of open data', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const file = path.join(fx.swisstopoDir, 'manifest.json');
  await writeFile(file, JSON.stringify({ ...(JSON.parse(await readFile(file, 'utf8')) as object), open: { mixed: true, attribution: 'x', datasets: {} } }));
  const lines: string[] = [];
  const blocks = ['2592-1200', '2592-1184'].map((id) => ({ block: parseBlockId(id), cells: ['2600,1200'] }));
  const failed = await buildBlocks(blocks, { swisstopoDir: fx.swisstopoDir, mapDir: path.join(fx.dataDir, 'ch'), osm: true, log: (l) => void lines.push(l) });
  assert.deepEqual(failed, ['2592-1200', '2592-1184']);
  assert.equal(lines.filter((l) => /no OpenStreetMap additions, skipped/.test(l)).length, 2);
});

test('a build without --survey says what a block loses that has the survey, also in its ground alone', async (t) => {
  const fx = await writeFixture();
  t.after(() => rm(fx.dataDir, { recursive: true, force: true }));
  const mapDir = path.join(fx.dataDir, 'ch');
  const said = async (survey?: object): Promise<boolean> => {
    await mkdir(path.join(mapDir, B.id), { recursive: true });
    await writeFile(path.join(mapDir, B.id, 'manifest.json'), JSON.stringify({ survey }));
    const lines: string[] = [];
    await buildBlocks([{ block: B, cells: ['2600,1200'] }], { swisstopoDir: fx.swisstopoDir, mapDir, dryRun: true, log: (l) => void lines.push(l) }).catch(() => undefined);
    return lines.some((l) => /it was built with --survey/.test(l));
  };
  const of = [{ canton: 'TI', date: '2026-01-02' }];
  assert.deepEqual([await said(), await said({ roads: of }), await said({ ground: of })], [false, true, true]);
});

test('neighbours cut from extracts of different days are named', () => {
  const cut = (id: string, date: string): AdditionsFile => {
    const { e, n } = parseBlockId(id);
    return { entry: { itemDate: `${date}T01:00:00Z` } as AdditionsFile['entry'], file: '', rect: { minE: e, minN: n, maxE: e + 16000, maxN: n + 16000 }, tables: {} as AdditionsFile['tables'] };
  };
  const own = cut('2592-1200', '2026-02-03');
  assert.deepEqual(dateWarnings(B, [own, cut('2608-1200', '2026-02-03')]), []);
  assert.match(dateWarnings(B, [own, cut('2608-1200', '2026-02-05')])[0]!, /block 2592-1200 .* of 2026-02-03, beside it 2608-1200 \(2026-02-05\)/);
});
