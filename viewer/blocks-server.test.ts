import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { ManifestEntry } from '../tools/swisstopo-download/manifest.ts';
import { builtBlocks, downloadsByBlock, jobArgs } from './blocks-server.ts';

const entry = (dataset: string, asset: string, size: number, itemDate = '2024-01-01T00:00:00Z'): ManifestEntry => ({ dataset, collection: 'c', item: 'i', itemDate, asset, size, path: asset, href: 'https://example.invalid/' + asset });

test('downloads are counted per block and kind from the 1 km tile names', () => {
  const d = downloadsByBlock([
    entry('terrain-2m', 'swissalti3d_2022_2600-1200_2_2056_5728.tif', 1000),
    entry('terrain-2m', 'swissalti3d_2022_2607-1215_2_2056_5728.tif', 1000),
    entry('imagery-2m', 'swissimage-dop10_2021_2600-1200_2_2056.tif', 100, '2021-01-01T00:00:00Z'),
    entry('imagery-0.1m', 'swissimage-dop10_2021_2600-1200_0.1_2056.tif', 50000, '2021-01-01T00:00:00Z'),
    entry('terrain-2m', 'swissalti3d_2022_2608-1200_2_2056_5728.tif', 1000),
    entry('roads', 'swisstlm3d_2026-02_2056_5728.gpkg.zip', 5e9),
  ]);
  assert.deepEqual(Object.keys(d).sort(), ['2592-1200', '2608-1200']);
  assert.deepEqual(d['2592-1200']!.tiles, { terrain: 2, imagery: 1, imageryHigh: 1, terrainFine: 0 });
  assert.equal(d['2592-1200']!.bytes.imageryHigh, 50000);
  assert.deepEqual(d['2592-1200']!.years, ['2021', '2024']);
});

test('jobArgs checks the request and builds the command line', () => {
  assert.deepEqual(jobArgs({ command: 'download', blocks: ['2592-1200', '2608-1200'] }), ['download', '--blocks', '2592-1200,2608-1200', '--yes', '--imagery', 'low']);
  assert.deepEqual(jobArgs({ command: 'download', blocks: ['2592-1200'], imagery: 'high' }).slice(-2), ['--imagery', 'high']);
  assert.deepEqual(jobArgs({ command: 'build', blocks: ['2592-1200'], aerial: true }), ['build', '--blocks', '2592-1200', '--yes', '--aerial']);
  assert.throws(() => jobArgs({ command: 'delete', blocks: ['2592-1200'] }), /download or build/);
  assert.throws(() => jobArgs({ command: 'build', blocks: [] }), /1 to 300/);
  assert.throws(() => jobArgs({ command: 'build', blocks: ['2592-1200; rm -rf /'] }), /not a block id/);
  assert.throws(() => jobArgs({ command: 'download', blocks: ['2592-1200'], imagery: 'huge' }), /low, high or none/);
});

test('builtBlocks reads block.json of the block folders only', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'blocks-'));
  try {
    mkdirSync(path.join(dir, '2592-1200'));
    writeFileSync(path.join(dir, '2592-1200', 'block.json'), JSON.stringify({ format: 'your-map-block', version: 1, id: '2592-1200', cells: ['2592,1200'], aerial: false }));
    mkdirSync(path.join(dir, 'base'));
    mkdirSync(path.join(dir, '2608-1200'));
    assert.deepEqual(Object.keys(builtBlocks(dir)), ['2592-1200']);
    assert.deepEqual(builtBlocks(path.join(dir, 'missing')), {});
    // a map folder that links to the blocks of another one; a link to nothing is skipped
    mkdirSync(path.join(dir, 'linked'));
    symlinkSync(path.join(dir, '2592-1200'), path.join(dir, 'linked', '2592-1200'));
    symlinkSync(path.join(dir, 'gone'), path.join(dir, 'linked', '2624-1200'));
    assert.deepEqual(Object.keys(builtBlocks(path.join(dir, 'linked'))), ['2592-1200']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
