/**
 * Building map blocks: each block is a world package of exactly one root
 * tile (16 km), in its own folder `<map dir>/<block id>`, with the origin at
 * the block's centre (small coordinates inside the block; the viewer places
 * blocks by their origins). The block's region of detail is the 1 km cells
 * selected so far: `block.json` keeps them, and a later build only adds
 * cells. The aerial imagery tiles are an extra: without `aerial` the
 * `imagery` layer is left out, while the buildings still take their roof
 * colours from whatever imagery is downloaded.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { blockRect, BLOCK_SIZE, type Block } from '../lib/blocks.ts';
import type { Rect } from '../lib/geometry.ts';
import { readSwisstopoFiles, type AdditionsFile, type SwisstopoFiles } from '../map/sources.ts';
import { buildWorld, LAYERS, type Layer, type WorldBuildOptions } from '../map/world/build.ts';
import { replacedExtracts, surveyCutOf } from '../survey/cut.ts';
import type { CutFile } from '../survey/format.ts';
import { readManifest } from '../swisstopo-download/manifest.ts';
import type { WorldManifest } from '../map/world/types.ts';
import { layerWarnings, previewLines } from './layers.ts';
import { mergeCells, type SelectedBlock } from './select.ts';

export const BLOCK_FORMAT = 'your-map-block';
export const BLOCK_FILE = 'block.json';

/** What a block folder holds besides the world package: its id, its cells and its extras. */
export interface BlockState {
  format: typeof BLOCK_FORMAT;
  version: 1;
  id: string;
  /** The 1 km cells built ("e,n" in km). */
  cells: string[];
  /** Whether the aerial imagery tiles are built (the Y key). */
  aerial: boolean;
  /** When the last build of the block finished, ISO time. */
  built?: string;
  /** Size of the package after that build, bytes. */
  bytes?: number;
}

/** The world origin of a block: its centre, LV95 m. */
export function blockOrigin(b: Block): { e0: number; n0: number } {
  return { e0: b.e + BLOCK_SIZE / 2, n0: b.n + BLOCK_SIZE / 2 };
}

/** The layers of a block build: all of them, without the aerial imagery tiles unless asked for. */
export function blockLayers(aerial: boolean): Layer[] {
  return LAYERS.filter((l) => aerial || l !== 'imagery');
}

/** The swisstopo files a block build reads: its square plus a margin for the roads and the terrain edges. */
export const BLOCK_FILES_MARGIN = 2000;

export function filesRect(b: Block): Rect {
  const r = blockRect(b);
  return { minE: r.minE - BLOCK_FILES_MARGIN, minN: r.minN - BLOCK_FILES_MARGIN, maxE: r.maxE + BLOCK_FILES_MARGIN, maxN: r.maxN + BLOCK_FILES_MARGIN };
}

/** The world build options of one block. `layers`: only these, in a block that is built already; its manifest keeps its sources. */
export function blockBuildOptions(o: { block: Block; cells: string[]; files: SwisstopoFiles; mapDir: string; aerial: boolean; layers?: Layer[]; survey?: CutFile; walls?: boolean; osm?: boolean; allowMissingBuildings?: boolean; jobs?: number; dryRun?: boolean; log?: (line: string) => void }): WorldBuildOptions {
  return {
    files: o.files,
    origin: blockOrigin(o.block),
    area: blockRect(o.block),
    region: o.cells,
    out: path.join(o.mapDir, o.block.id),
    ...(o.layers ? { layers: o.layers, keepSources: true } : { layers: blockLayers(o.aerial) }),
    ...(o.survey ? { survey: o.survey } : {}),
    ...(o.walls ? { walls: true } : {}),
    ...(o.osm ? { osm: true } : {}),
    ...(o.allowMissingBuildings ? { allowMissingBuildings: true } : {}),
    ...(o.jobs !== undefined ? { jobs: o.jobs } : {}),
    ...(o.dryRun ? { dryRun: true } : {}),
    ...(o.log ? { log: o.log } : {}),
  };
}

export async function readBlockState(dir: string): Promise<BlockState | undefined> {
  try {
    const s = JSON.parse(await readFile(path.join(dir, BLOCK_FILE), 'utf8')) as BlockState;
    return s.format === BLOCK_FORMAT ? s : undefined;
  } catch {
    return undefined;
  }
}

/** The manifest of the block's package, if it has one. */
const readPackage = async (dir: string): Promise<WorldManifest | undefined> => (JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8').catch(() => 'null')) as WorldManifest | null) ?? undefined;

/** A warning when a block and a neighbour were cut from OpenStreetMap extracts of different days: what was moved over their edge in between is in both, or in none. */
export function dateWarnings(block: Block, additions: readonly AdditionsFile[]): string[] {
  const { e, n } = block;
  const day = (a: AdditionsFile): string => a.entry.itemDate.slice(0, 10);
  const nameOf = (a: AdditionsFile): string => `${a.rect.minE / 1000}-${a.rect.minN / 1000}`;
  const own = additions.find((a) => a.rect.minE === e && a.rect.minN === n);
  const others = own ? additions.filter((a) => day(a) !== day(own)).map((a) => `${nameOf(a)} (${day(a)})`).sort() : [];
  return own && others.length ? [`warning: block ${block.id} was cut from the OpenStreetMap extract of ${day(own)}, beside it ${others.join(', ')}: an object near the edge can be there twice or not at all; cut neighbouring blocks from the same extract`] : [];
}

/** Builds the selected blocks one after the other; returns the ids that failed. `survey`: with the road widths and the areas of the cadastral survey, where a block has a cut of it. `layers`: only these, in blocks that are built already, with the cells that each has. */
export async function buildBlocks(selected: readonly SelectedBlock[], o: { swisstopoDir: string; mapDir: string; aerial?: boolean; layers?: Layer[]; survey?: boolean; osm?: boolean; allowMissingBuildings?: boolean; jobs?: number; dryRun?: boolean; log: (line: string) => void }): Promise<string[]> {
  const failed: string[] = [];
  const entries = o.survey ? ((await readManifest(o.swisstopoDir))?.entries ?? []) : [];
  for (const [i, s] of selected.entries()) {
    const dir = path.join(o.mapDir, s.block.id);
    const before = await readBlockState(dir);
    if (o.layers && !before) {
      o.log(`block ${s.block.id} (${i + 1}/${selected.length}): not built yet, skipped (--layers is for built blocks: build it once without --layers)`);
      failed.push(s.block.id);
      continue;
    }
    // the layers that stay have the cells of the earlier build
    const cells = o.layers && before ? before.cells : mergeCells(before?.cells, s.cells);
    const aerial = o.layers?.includes('imagery') || (o.aerial ?? before?.aerial ?? false);
    o.log(`block ${s.block.id} (${i + 1}/${selected.length}): ${cells.length} cells${before ? ` (${before.cells.length} built before)` : ''}, aerial imagery ${aerial ? 'on' : 'off'}${o.layers ? `, only the layers ${o.layers.join(', ')}` : ''}`);
    const files = await readSwisstopoFiles(o.swisstopoDir, filesRect(s.block));
    if (files.terrain.length === 0) {
      o.log(`block ${s.block.id}: no terrain downloaded, skipped (npm run blocks -- download first)`);
      failed.push(s.block.id);
      continue;
    }
    if (o.osm && files.additions.every((a) => a.rect.minE !== s.block.e || a.rect.minN !== s.block.n)) {
      o.log(`block ${s.block.id}: no OpenStreetMap additions, skipped (npm run blocks -- osm-cut first, or build without --osm)`);
      failed.push(s.block.id);
      continue;
    }
    if (o.osm) for (const line of dateWarnings(s.block, files.additions)) o.log(line);
    const built = await readPackage(dir);
    if (!o.layers && !o.survey && built?.survey) o.log(`block ${s.block.id}: it was built with --survey; this build gives its roads the width of their class again, and its towns the pavements of the rule`);
    const cut = surveyCutOf(entries, s.block.id);
    if (o.survey && !cut?.cut) o.log(`block ${s.block.id}: no cut of the survey (npm run blocks -- survey-cut), so its roads get the width of their class, its towns the pavements of the rule, and only the large walls of swissTLM3D`);
    const replaced = cut?.cut ? replacedExtracts(entries, cut.cut) : [];
    if (replaced.length) o.log(`block ${s.block.id}: its cut was made from another survey file of ${replaced.join(', ')} than the one on disk; to use that one, cut again (npm run blocks -- survey-cut), also the blocks beside it`);
    const survey = cut?.cut ? { file: path.join(o.swisstopoDir, cut.path), cut: cut.cut } : undefined;
    if (o.layers && built) for (const line of layerWarnings(o.layers, built, { survey: !!survey, osm: !!o.osm })) o.log(`block ${s.block.id}: warning: ${line}`);
    const res = await buildWorld(blockBuildOptions({ block: s.block, cells, files, mapDir: o.mapDir, aerial, ...(o.layers ? { layers: o.layers } : {}), ...(survey ? { survey } : {}), ...(o.survey || o.layers?.includes('walls') ? { walls: true } : {}), ...(o.osm ? { osm: true } : {}), ...(o.allowMissingBuildings ? { allowMissingBuildings: true } : {}), ...(o.jobs !== undefined ? { jobs: o.jobs } : {}), ...(o.dryRun ? { dryRun: true } : {}), log: o.log }));
    if (o.dryRun) {
      for (const line of previewLines(res.preview ?? {})) o.log(line);
      continue;
    }
    if (res.run.failed.length || res.run.left > 0) {
      failed.push(s.block.id);
      continue;
    }
    await mkdir(dir, { recursive: true });
    const state: BlockState = { format: BLOCK_FORMAT, version: 1, id: s.block.id, cells, aerial, built: new Date().toISOString(), bytes: res.manifest.totals.bytes };
    await writeFile(path.join(dir, BLOCK_FILE), JSON.stringify(state, null, 1) + '\n');
  }
  return failed;
}
