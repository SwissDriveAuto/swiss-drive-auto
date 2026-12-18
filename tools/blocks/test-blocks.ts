/**
 * Test support, not production code: a synthetic map that spans the corner of
 * four map blocks, for streaming and stitching tests. The fictional fixture
 * of `tools/map/test-helpers.ts` is moved by 7 km east and 1 km south, so its
 * four 1 km cells are E 2607-2608 km × N 1199-1200 km: one cell in each of
 * the blocks 2592-1184, 2592-1200, 2608-1184 and 2608-1200, which meet at
 * E 2608 km / N 1200 km. Its main road crosses both boundary lines; each cell
 * has a fictional settlement and station (`writePlacesGpkg`).
 */
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseBlockId } from '../lib/blocks.ts';
import { writeFixture, type FixtureOffset } from '../map/test-helpers.ts';
import { createLocalStore } from '../storage/local.ts';
import { buildBlocks } from './build.ts';
import { publishBlocks, type BlockResult } from './publish.ts';

export const CORNER_OFFSET: FixtureOffset = { e: 7000, n: -1000 };
/** The four blocks and their one 1 km cell ("e,n" in km), west to east, south to north. */
export const CORNER_BLOCKS: readonly { id: string; cell: string }[] = [
  { id: '2592-1184', cell: '2607,1199' },
  { id: '2592-1200', cell: '2607,1200' },
  { id: '2608-1184', cell: '2608,1199' },
  { id: '2608-1200', cell: '2608,1200' },
];

export interface CornerBlocks {
  blocks: string[];
  /** The folder of built blocks: `<outDir>/ch`. */
  mapDir: string;
  /** The folder store, when published: `<outDir>/published`. */
  publishedDir?: string;
  /** What `publishBlocks` returned per block, when published. */
  published?: BlockResult[];
}

/** Builds the four corner blocks into `<outDir>/ch` and, with `publish`, publishes them into `<outDir>/published`. */
export async function buildCornerBlocks(outDir: string, opts: { publish?: boolean; jobs?: number; log?: (line: string) => void } = {}): Promise<CornerBlocks> {
  const log = opts.log ?? (() => {});
  const fx = await writeFixture({ offset: CORNER_OFFSET, places: true });
  try {
    const mapDir = path.join(outDir, 'ch');
    await mkdir(mapDir, { recursive: true });
    const selected = CORNER_BLOCKS.map((b) => ({ block: parseBlockId(b.id), cells: [b.cell] }));
    const failed = await buildBlocks(selected, { swisstopoDir: fx.swisstopoDir, mapDir, aerial: false, jobs: opts.jobs ?? 2, log });
    if (failed.length) throw new Error(`build failed: ${failed.join(', ')}`);
    const blocks = CORNER_BLOCKS.map((b) => b.id);
    if (!opts.publish) return { blocks, mapDir };
    const publishedDir = path.join(outDir, 'published');
    const store = createLocalStore({ dir: publishedDir, secret: 'synthetic', urlPrefix: '/' });
    const res = await publishBlocks({ mapDir, blocks, store, publicCache: true, log });
    return { blocks, mapDir, publishedDir, published: res.blocks };
  } finally {
    await rm(fx.dataDir, { recursive: true, force: true });
  }
}
