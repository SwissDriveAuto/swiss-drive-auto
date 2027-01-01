/**
 * Frees disk space in the swisstopo download folder: keeps the tiles an area
 * of interest needs for a rebuild (listed in a keep list) and removes the
 * rest, together with their manifest entries so a later download fetches
 * them again. `planPrune` only reads; `applyPrune` deletes. See README.md.
 */
import { existsSync, readdirSync } from 'node:fs';
import { readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { blockRect, CELL_SIZE, GRID_EXTENT, parseBlockId } from '../lib/blocks.ts';
import { formatBytes, table } from '../lib/format.ts';
import { rectsOverlap, type Rect } from '../lib/geometry.ts';
import { sheetEnvelope } from '../map/building-sheets.ts';
import { parseTileName } from '../map/sources.ts';
import { BACKUP_NAME, changeManifest, MANIFEST_NAME, readManifest, type Manifest, type ManifestEntry } from './manifest.ts';

export const KEEP_FORMAT = 'your-map-swisstopo-keep';
export const KEEP_VERSION = 1;

/** Datasets stored as tiles or map sheets: kept only where a keep group needs them. */
export const TILE_DATASETS = ['terrain-2m', 'terrain-0.5m', 'imagery-2m', 'imagery-0.1m', 'buildings'] as const;
/** National single files: always kept unless named with `drop`. */
export const NATIONAL_DATASETS = ['roads', 'addresses', 'heights-national', 'boundaries'] as const;
/** The margin a build reads around the cells it builds (tools/map/world/build.ts reads rasters and roads 100 m beyond), m. */
export const PRUNE_MARGIN_M = 100;

export interface KeepGroup {
  /** Block ids: the whole 16 km block (a block's coarse terrain spans all of it, also where only some cells were built). */
  blocks?: string[];
  /** 1 km cells as "E,N" in km, e.g. "2600,1200". */
  cells?: string[];
  datasets: string[];
}

export interface KeepList {
  format: typeof KEEP_FORMAT;
  version: typeof KEEP_VERSION;
  keep: KeepGroup[];
}

const CELL_RE = /^(\d{4}),(\d{4})$/;

/** True when a rectangle lies inside the national grid: catches swapped E and N. */
const onGrid = (r: Rect): boolean => r.minE >= GRID_EXTENT.minE && r.maxE <= GRID_EXTENT.maxE && r.minN >= GRID_EXTENT.minN && r.maxN <= GRID_EXTENT.maxN;

/** Checks a parsed keep list; throws with every problem found. */
export function checkKeepList(value: unknown): KeepList {
  const problems: string[] = [];
  const v = value as Partial<KeepList> | null;
  if (!v || typeof v !== 'object') throw new Error('the keep list is not a JSON object');
  if (v.format !== KEEP_FORMAT) problems.push(`format must be "${KEEP_FORMAT}"`);
  if (v.version !== KEEP_VERSION) problems.push(`version must be ${KEEP_VERSION}`);
  if (!Array.isArray(v.keep) || !v.keep.length) problems.push('"keep" must be a non-empty list');
  else
    v.keep.forEach((g, i) => {
      const at = `keep[${i}]`;
      const blocks = g.blocks ?? [];
      const cells = g.cells ?? [];
      if (!Array.isArray(blocks) || !Array.isArray(cells) || blocks.length + cells.length === 0) problems.push(`${at}: needs "blocks" or "cells"`);
      else {
        for (const b of blocks)
          try {
            if (typeof b !== 'string') throw new Error(`not a block id: ${String(b)}`);
            if (!onGrid(blockRect(parseBlockId(b)))) throw new Error(`block outside Switzerland's grid: ${b}`);
          } catch (err) {
            problems.push(`${at}: ${err instanceof Error ? err.message : String(err)}`);
          }
        for (const c of cells)
          if (typeof c !== 'string' || !CELL_RE.test(c)) problems.push(`${at}: not a cell "E,N" in km: ${String(c)}`);
          else if (!onGrid(cellRect(c))) problems.push(`${at}: cell outside Switzerland's grid (E and N swapped?): ${c}`);
      }
      if (!Array.isArray(g.datasets) || !g.datasets.length) problems.push(`${at}: needs "datasets"`);
      else for (const d of g.datasets) if (!(TILE_DATASETS as readonly string[]).includes(d)) problems.push(`${at}: unknown dataset ${String(d)} (one of ${TILE_DATASETS.join(', ')})`);
    });
  if (problems.length) throw new Error(`invalid keep list:\n  ${problems.join('\n  ')}`);
  return v as KeepList;
}

export async function readKeepList(file: string): Promise<KeepList> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new Error(`no keep list at ${file}: write one (see tools/swisstopo-download/README.md, "Freeing disk space")`);
  }
  return checkKeepList(JSON.parse(text));
}

const pad = (r: Rect, m: number): Rect => ({ minE: r.minE - m, minN: r.minN - m, maxE: r.maxE + m, maxN: r.maxN + m });

/**
 * The rectangles a group keeps, with the build margin: each block whole and
 * each cell. A block is kept whole even when only some of its cells were
 * built: its root and coarse terrain tiles span the whole block and read every
 * raster there, so a rebuild without them would differ.
 */
export function groupRects(group: KeepGroup): Rect[] {
  const rects = [...(group.blocks ?? []).map((id) => blockRect(parseBlockId(id))), ...(group.cells ?? []).map(cellRect)];
  return rects.map((r) => pad(r, PRUNE_MARGIN_M));
}

function cellRect(cell: string): Rect {
  const [e, n] = cell.split(',').map(Number) as [number, number];
  return { minE: e * 1000, minN: n * 1000, maxE: e * 1000 + CELL_SIZE, maxN: n * 1000 + CELL_SIZE };
}

export interface PrunePlan {
  kept: ManifestEntry[];
  removed: ManifestEntry[];
  /** Files in the folder that the manifest does not list (listed, never deleted). */
  unknown: string[];
}

export interface PruneOptions {
  swisstopoDir: string;
  keep: KeepList;
  /** National datasets to remove as well. */
  drop?: readonly string[];
}

/** Sorts every manifest entry into kept or removed; reads and deletes nothing. */
export async function planPrune(opts: PruneOptions): Promise<PrunePlan> {
  const manifest = await readManifest(opts.swisstopoDir);
  if (!manifest) throw new Error(`no ${MANIFEST_NAME} in ${opts.swisstopoDir}: nothing to prune`);
  for (const d of opts.drop ?? []) if (!(NATIONAL_DATASETS as readonly string[]).includes(d)) throw new Error(`--drop: unknown national dataset ${d} (one of ${NATIONAL_DATASETS.join(', ')})`);

  const perDataset = new Map<string, Rect[]>();
  for (const g of opts.keep.keep) {
    const rects = groupRects(g);
    for (const d of g.datasets) perDataset.set(d, [...(perDataset.get(d) ?? []), ...rects]);
  }

  const kept: ManifestEntry[] = [];
  const removed: ManifestEntry[] = [];
  for (const e of manifest.entries) {
    if (!safeRelative(e.path)) throw new Error(`manifest path outside the folder: ${e.path}`);
    let keep: boolean;
    if ((NATIONAL_DATASETS as readonly string[]).includes(e.dataset)) keep = !(opts.drop ?? []).includes(e.dataset);
    else if (!(TILE_DATASETS as readonly string[]).includes(e.dataset)) keep = true; // not a dataset this tool knows: never remove
    else keep = await needed(e, perDataset.get(e.dataset) ?? [], opts.swisstopoDir);
    (keep ? kept : removed).push(e);
  }
  return { kept, removed, unknown: unknownFiles(opts.swisstopoDir, manifest) };
}

const safeRelative = (p: string): boolean => !path.isAbsolute(p) && !p.split(/[\\/]/).includes('..');

async function needed(e: ManifestEntry, rects: Rect[], dir: string): Promise<boolean> {
  if (!rects.length) return false;
  if (e.dataset === 'buildings') {
    // a map sheet: kept when its extent touches a kept cell; a sheet whose extent cannot be read is kept
    const env = await sheetEnvelope(path.join(dir, e.path)).catch(() => undefined);
    return !env || rects.some((r) => rectsOverlap(env, r));
  }
  const t = parseTileName(e.asset);
  return !t || rects.some((r) => rectsOverlap(t.rect, r));
}

function unknownFiles(dir: string, manifest: Manifest): string[] {
  const known = new Set(manifest.entries.map((e) => e.path));
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const d of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) walk(r);
      else if (r !== MANIFEST_NAME && !known.has(r)) out.push(r);
    }
  };
  if (existsSync(dir)) walk('');
  return out.sort();
}

/** Why pruning must not run now, or undefined: a download in progress leaves `.part` files. */
export function pruneBlocker(plan: PrunePlan): string | undefined {
  const part = plan.unknown.find((f) => f.endsWith('.part'));
  return part ? `a download seems to be running or was interrupted (${part}): finish or clean it up first` : undefined;
}

/**
 * Deletes the removed files, then writes the manifest without the entries of
 * the files that are gone (the previous one kept as .bak). Files first: a
 * deletion that fails leaves its entry in the manifest (a listed file that is
 * missing is downloaded again), never a file on disk the manifest forgot.
 * Every target must resolve inside the folder: a linked subfolder is refused.
 */
export async function applyPrune(swisstopoDir: string, plan: PrunePlan, now = new Date()): Promise<{ failed: { path: string; error: string }[] }> {
  if (!(await readManifest(swisstopoDir))) throw new Error('manifest vanished');
  const root = await realpath(swisstopoDir);
  const targets = new Set(plan.removed.map((e) => e.path));
  const gone = new Set<string>();
  const failed: { path: string; error: string }[] = [];
  for (const p of targets) {
    const file = path.join(swisstopoDir, p);
    try {
      const parent = await realpath(path.dirname(file)).catch(() => undefined);
      if (parent === undefined) {
        gone.add(p); // its folder is gone, so is the file
        continue;
      }
      if (parent !== root && !parent.startsWith(root + path.sep)) throw new Error(`its folder resolves outside ${swisstopoDir} (a link?): not removed`);
      await rm(path.join(parent, path.basename(file)), { force: true });
      gone.add(p);
    } catch (err) {
      failed.push({ path: p, error: err instanceof Error ? err.message : String(err) });
    }
  }
  // read again: a download may have added entries meanwhile, also for a file that is back
  await changeManifest(swisstopoDir, (current) => {
    if (!current) throw new Error('manifest vanished');
    return { ...current, updated: now.toISOString(), entries: current.entries.filter((e) => !gone.has(e.path) || existsSync(path.join(swisstopoDir, e.path))) };
  });
  return { failed };
}

export interface PruneCommand extends PruneOptions {
  yes: boolean;
}

/** The `--prune` command: a summary per dataset, and with `yes` the deletion. Returns the exit code. */
export async function pruneCommand(opts: PruneCommand, log: (line: string) => void): Promise<number> {
  let plan: PrunePlan;
  try {
    plan = await planPrune(opts);
  } catch (err) {
    log(err instanceof Error ? err.message : String(err));
    return 2;
  }
  const sum = (es: readonly ManifestEntry[]) => es.reduce((s, e) => s + e.size, 0);
  const datasets = [...new Set([...plan.kept, ...plan.removed].map((e) => e.dataset))].sort();
  const rows = datasets.map((d) => {
    const k = plan.kept.filter((e) => e.dataset === d);
    const r = plan.removed.filter((e) => e.dataset === d);
    return [d, String(k.length), formatBytes(sum(k)), String(r.length), formatBytes(sum(r))];
  });
  log(table(['dataset', 'kept', 'size', 'removed', 'freed'], rows));
  log(`Total: keeping ${plan.kept.length} files (${formatBytes(sum(plan.kept))}), removing ${plan.removed.length} files (${formatBytes(sum(plan.removed))}).`);
  if (plan.unknown.length) {
    log(`Not in the manifest, left alone (${plan.unknown.length}):`);
    for (const f of plan.unknown) log(`  ${f}`);
  }
  const blocker = pruneBlocker(plan);
  if (blocker) {
    log(blocker);
    return 2;
  }
  if (!opts.yes) {
    log('Nothing removed: run again with --yes.');
    return 0;
  }
  const { failed } = await applyPrune(opts.swisstopoDir, plan);
  log(`Removed ${plan.removed.length - failed.length} files and their manifest entries (previous manifest: ${BACKUP_NAME}).`);
  if (failed.length) {
    log(`Not removed, still in the manifest (${failed.length}):`);
    for (const f of failed) log(`  ${f.path}: ${f.error}`);
    return 1;
  }
  return 0;
}
