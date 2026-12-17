/**
 * Frees disk space in the swisstopo download folder: keeps the tiles an area
 * of interest needs for a rebuild (listed in a keep list) and removes the
 * rest, together with their manifest entries so a later download fetches
 * them again. `planPrune` only reads; `applyPrune` deletes. See README.md.
 */
import { existsSync, readdirSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { blockRect, CELL_SIZE, parseBlockId } from '../lib/blocks.ts';
import { formatBytes, table } from '../lib/format.ts';
import { rectsOverlap, type Rect } from '../lib/geometry.ts';
import { readEnvelope } from '../map/citygml.ts';
import { parseTileName } from '../map/sources.ts';
import { BACKUP_NAME, MANIFEST_NAME, readManifest, writeManifest, type Manifest, type ManifestEntry } from './manifest.ts';

export const KEEP_FORMAT = 'your-map-swisstopo-keep';
export const KEEP_VERSION = 1;

/** Datasets stored as tiles or map sheets: kept only where a keep group needs them. */
export const TILE_DATASETS = ['terrain-2m', 'terrain-0.5m', 'imagery-2m', 'imagery-0.1m', 'buildings'] as const;
/** National single files: always kept unless named with `drop`. */
export const NATIONAL_DATASETS = ['roads', 'addresses', 'heights-national', 'boundaries'] as const;
/** The margin a build reads around the cells it builds (tools/map/world/build.ts reads rasters and roads 100 m beyond), m. */
export const PRUNE_MARGIN_M = 100;

export interface KeepGroup {
  /** Block ids: the cells the block was built with (its `block.json`), else the whole block. */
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
            parseBlockId(String(b));
          } catch (err) {
            problems.push(`${at}: ${err instanceof Error ? err.message : String(err)}`);
          }
        for (const c of cells) if (!CELL_RE.test(String(c))) problems.push(`${at}: not a cell "E,N" in km: ${String(c)}`);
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

/** The rectangles a group keeps, with the build margin: the cells of its built blocks (the whole block when not built) and its cells. */
export async function groupRects(group: KeepGroup, mapDir: string): Promise<Rect[]> {
  const rects: Rect[] = [];
  for (const id of group.blocks ?? []) {
    const block = parseBlockId(id);
    const state = await readFile(path.join(mapDir, id, 'block.json'), 'utf8').then((t) => JSON.parse(t) as { cells?: string[] }, () => undefined);
    const cells = state?.cells?.filter((c) => CELL_RE.test(c));
    if (cells?.length) for (const c of cells) rects.push(cellRect(c));
    else rects.push(blockRect(block));
  }
  for (const c of group.cells ?? []) rects.push(cellRect(c));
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
  mapDir: string;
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
    const rects = await groupRects(g, opts.mapDir);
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
    const env = await readEnvelope(path.join(dir, e.path)).catch(() => undefined);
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

/** Writes the manifest without the removed entries (the previous one kept as .bak), then deletes their files. */
export async function applyPrune(swisstopoDir: string, plan: PrunePlan, now = new Date()): Promise<void> {
  const manifest = await readManifest(swisstopoDir);
  if (!manifest) throw new Error('manifest vanished');
  await writeFile(path.join(swisstopoDir, BACKUP_NAME), `${JSON.stringify(manifest, null, 2)}\n`);
  const gone = new Set(plan.removed.map((e) => e.path));
  await writeManifest(swisstopoDir, { ...manifest, updated: now.toISOString(), entries: manifest.entries.filter((e) => !gone.has(e.path)) });
  for (const p of gone) await rm(path.join(swisstopoDir, p), { force: true });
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
  await applyPrune(opts.swisstopoDir, plan);
  log(`Removed ${plan.removed.length} files and their manifest entries (previous manifest: ${BACKUP_NAME}).`);
  return 0;
}
