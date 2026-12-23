import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sanitizeManifest } from '../tools/blocks/publish.ts';
import { legacyFormatId } from '../tools/lib/format-id.ts';
import { WORLD_FORMAT, type WorldManifest } from '../tools/map/world/types.ts';
import { StitchedWorld } from './stitch.ts';
import { stampDiffers } from './src/race-model.ts';
import { packageStamp } from './src/races.ts';

test('a race made on a published block gets the stamp of one made on the same block served locally', () => {
  // a fictional block as the build writes it (old format id, as blocks built before the renames)
  const raw = {
    format: legacyFormatId(WORLD_FORMAT),
    version: 2,
    generator: 'test build',
    created: '2026-01-02T03:04:05.000Z',
    origin: { e0: 2600000, n0: 1208000 },
    crs: { horizontal: 'EPSG:2056', vertical: 'LN02', frame: 'x = E - E0' },
    area: { minX: -8000, maxX: 8000, minZ: -8000, maxZ: 8000 },
    grid: { originE: 2592000, originN: 1216000, rootSize: 16000, cols: 1, rows: 1, levels: 1 },
    levels: [],
    posts: 4,
    terrain: { files: 'terrain/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 400, 900, 0]] },
    address: { files: 'nav/address/{x}_{y}.json', size: 1000, originX: -8000, originZ: -8000, tiles: [[0, 0]], counts: { addresses: 1, roads: 0, exits: 0, localities: 0 } },
    totals: { terrainTiles: 1, terrainTriangles: 0, buildings: 0, buildingTriangles: 0, roadTriangles: 0, textureBytes: 0, bytes: 0 },
    progress: [{ level: 0, planned: 1, built: 1 }],
    sources: [
      { dataset: 'swissALTI3D', collection: 'ch.swisstopo.swissalti3d', dates: ['2019', '2020'], tiles: 2 },
      { dataset: 'swissTLM3D', collection: 'ch.swisstopo.swisstlm3d', dates: ['2026'], tiles: 1 },
    ],
    attribution: '© swisstopo',
  } as unknown as WorldManifest;
  const local = new StitchedWorld([{ id: '2592-1200', dir: '/nonexistent', manifest: raw }]).manifest;
  const published = sanitizeManifest(raw, ['terrain']).manifest;
  assert.deepEqual(packageStamp(published), packageStamp(local));
  assert.equal(packageStamp(published).format, WORLD_FORMAT);

  // a block across the border: the credits are published in their full form, the datasets keep their names
  const mixed = { ...raw, sources: [...raw.sources, { dataset: 'Copernicus DEM GLO-30', collection: 'open-data', dates: ['2021'], tiles: 1 }], attribution: '© swisstopo; ESA WorldCover 2021 © ESA WorldCover project (CC BY 4.0)' };
  const sent = sanitizeManifest(mixed, ['terrain']).manifest;
  assert.notEqual(sent.attribution, mixed.attribution);
  const made = packageStamp(new StitchedWorld([{ id: '2592-1200', dir: '/nonexistent', manifest: mixed }]).manifest);
  assert.equal(stampDiffers(made, packageStamp(sent)), '');
  assert.deepEqual(packageStamp(sent), made);

  // the cadastral survey is not in the sources: a race made before it, or with an older extract, is not marked
  const surveyed = { ...raw, survey: { ground: [{ canton: 'TI', date: '2026-01-02' }] } };
  const withSurvey = sanitizeManifest(surveyed, ['terrain', 'ground']).manifest;
  assert.ok(withSurvey.survey);
  assert.equal(stampDiffers(packageStamp(published), packageStamp(withSurvey)), '');
});

test('a published block has the race build of the same block served locally', () => {
  const raceBuild = [{ id: '2592-1200', area: { minE: 2592000, minN: 1200000, maxE: 2608000, maxN: 1216000 }, groups: { terrain: 'aaaa0001', ground: 'aaaa0002' } }];
  const raw = { format: WORLD_FORMAT, version: 2, origin: { e0: 2600000, n0: 1208000 }, grid: { originE: 2592000, originN: 1216000 }, terrain: { files: 'terrain/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 400, 900, 0]] }, ground: { files: 'ground/{level}/{x}_{y}.bin', size: 4, tiles: 1 }, raceBuild };
  assert.deepEqual(sanitizeManifest(raw, ['terrain', 'ground']).manifest.raceBuild, raceBuild);
  assert.deepEqual(sanitizeManifest(raw, ['terrain']).manifest.raceBuild, [{ ...raceBuild[0]!, groups: { terrain: 'aaaa0001' } }]);
});
