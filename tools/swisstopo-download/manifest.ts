import { mkdir, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { withLock, writeAtomic, type LockOptions } from '../lib/lock.ts';
import type { LocalFrame } from '../lib/tmerc.ts';
import type { PlannedFile } from './plan.ts';

export interface ManifestEntry {
  dataset: string;
  collection: string;
  item: string;
  /** Dataset date of the item, as published in STAC. */
  itemDate: string;
  asset: string;
  size: number;
  sha256?: string;
  /** Relative to the manifest's folder. */
  path: string;
  href: string;
  /** A CityGML sheet of buildings: whether it can have only a part of its buildings, so that the DXF file of the same sheet is needed too. Once true, it stays true while the file is the same. Unknown in entries of older versions and of `--reindex`. */
  partOfSheet?: boolean;
  /** In a folder with files of both (OpenDataInfo.mixed): made from open data (`all`), or joined from swisstopo's and open data (`part`). */
  open?: 'all' | 'part';
  /** A canton's file of the cadastral survey (tools/survey). */
  survey?: SurveyExtract;
  /** A block's cut of the cadastral survey (tools/survey): what it was made from. */
  cut?: SurveyCut;
  /** The OpenStreetMap additions of an area (tools/osm-additions). */
  additions?: OsmAdditions;
}

/** What the file of OpenStreetMap additions leaves out. */
export interface OsmAdditions {
  /** Version of the tool. */
  version: number;
  /** The area it is made for: min E, min N, max E, max N. */
  rect: [number, number, number, number];
  /** SHA-256 of the contents of each table: what the build jobs that read the table depend on. */
  tables: Record<string, string>;
}

/** A canton's file of the cadastral survey, as the platform gave it. */
export interface SurveyExtract {
  canton: string;
  /** The platform's checksum of the zip file. */
  md5: string;
  /** Day of the download, YYYY-MM-DD. */
  downloaded: string;
  /** The canton's terms page, as the platform names it. */
  terms: string;
}

/** What the file of a cut leaves out, so that the file changes only with the data of its block. */
export interface SurveyCut {
  /** Version of the cut tool. */
  version: number;
  /** The canton files that gave the rows: the day of the extract, the SHA-256 of the zip file and the canton's terms page. */
  cantons: { canton: string; date: string; sha256: string; terms: string }[];
  /** SHA-256 of the contents of each table: what the build jobs that read the table depend on. */
  tables: Record<string, string>;
  /** The road widths: the fingerprint of the swissTLM3D release whose lines were measured, and the cantons whose survey gave a width. */
  widths?: { roads: string; cantons: string[] };
}

/** Says that the files are not swisstopo's but made from other open data in the same formats (tools/osm-import). */
export interface OpenDataInfo {
  /** The metric frame of the files' coordinates, with EGM2008 heights; none: LV95 with LN02 heights, like swisstopo's files. */
  frame?: LocalFrame;
  /** The credit the viewer shows. */
  attribution: string;
  /** Per collection, the name of the dataset really used. */
  datasets: Record<string, string>;
  /** The folder also lists swisstopo's own files (a strip across the border); the entries say which are open data. */
  mixed?: boolean;
}

export interface Manifest {
  source: string;
  updated: string;
  open?: OpenDataInfo;
  entries: ManifestEntry[];
}

export const MANIFEST_NAME = 'manifest.json';

/**
 * The manifest, or undefined when there is none yet. A manifest that is
 * there but cannot be read or parsed is read again a few times (a network
 * file system may show a file half-replaced for a moment) and then is an
 * error: it is never taken for an empty one, or the next write would drop
 * every entry it held.
 */
export async function readManifest(dir: string, retries = 4, waitMs = 500, name = MANIFEST_NAME): Promise<Manifest | undefined> {
  const file = path.join(dir, name);
  for (let attempt = 0; ; attempt++) {
    try {
      const m = JSON.parse(await readFile(file, 'utf8')) as Manifest;
      if (!Array.isArray(m.entries)) throw new Error('no entries');
      return m;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      if (attempt >= retries) throw new Error(`cannot read ${file}: ${err instanceof Error ? err.message : String(err)}; not overwriting it`);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

/** Writes the manifest in one step. What changes a manifest that is there goes through `changeManifest`. */
export async function writeManifest(dir: string, manifest: Manifest): Promise<void> {
  await writeAtomic(path.join(dir, MANIFEST_NAME), textOf(manifest));
}

const textOf = (manifest: Manifest): string => `${JSON.stringify(manifest, null, 2)}\n`;

export function toEntry(f: PlannedFile): ManifestEntry {
  return {
    dataset: f.dataset,
    collection: f.collection,
    item: f.item,
    itemDate: f.itemDate,
    asset: f.asset,
    size: f.size,
    sha256: f.sha256,
    path: f.relPath,
    href: f.href,
    ...(f.partOfSheet !== undefined ? { partOfSheet: f.partOfSheet } : {}),
  };
}

/** The previous manifest, kept by every write: the base when the manifest itself seems to be missing. */
export const BACKUP_NAME = 'manifest.json.bak';

async function locked<T>(dir: string, fn: () => Promise<T>, lock?: LockOptions): Promise<T> {
  await mkdir(dir, { recursive: true });
  return withLock(path.join(dir, `${MANIFEST_NAME}.lock`), `the manifest in ${dir}`, fn, lock);
}

/**
 * The manifest, for a rebuild from the files on disk: one that cannot be read is set aside (never deleted). Read again
 * under the lock, as another process may have repaired it since.
 */
export async function readOrSetAside(dir: string, log: (line: string) => void, retries?: number, waitMs?: number): Promise<Manifest | undefined> {
  return locked(dir, async () => {
    try {
      return await readManifest(dir, retries, waitMs);
    } catch (err) {
      const aside = `${MANIFEST_NAME}.unreadable-${Date.now()}`;
      await rename(path.join(dir, MANIFEST_NAME), path.join(dir, aside));
      log(`${err instanceof Error ? err.message : String(err)}; set aside as ${aside}, rebuilding from the files on disk`);
      return undefined;
    }
  });
}

/**
 * Changes the manifest: reads it, lets `change` make the new one and writes it, the previous one kept as the backup.
 * One process at a time (`manifest.json.lock`), so no writer drops the entries of another. Only for the change itself:
 * downloads and cuts are done before. When only the backup is left it is the base, and stays untouched.
 */
export async function changeManifest(dir: string, change: (existing: Manifest | undefined) => Manifest | Promise<Manifest>, lock?: LockOptions): Promise<Manifest> {
  return locked(
    dir,
    async () => {
      const current = await readManifest(dir);
      const manifest = await change(current ?? (await readManifest(dir, 4, 500, BACKUP_NAME)));
      if (current) await writeAtomic(path.join(dir, BACKUP_NAME), textOf(current));
      await writeManifest(dir, manifest);
      return manifest;
    },
    lock,
  );
}

const byPathOrder = (entries: Iterable<ManifestEntry>): ManifestEntry[] => [...entries].sort((a, b) => a.path.localeCompare(b.path));

/** Merges entries into the existing manifest by path (newer wins) and writes it atomically. */
export async function updateManifest(dir: string, files: readonly PlannedFile[], source: string, now = new Date()): Promise<Manifest> {
  return updateEntries(dir, files.map(toEntry), source, now);
}

/** updateManifest for entries as they are (e.g. from reindex.ts). */
export async function updateEntries(dir: string, entries: readonly ManifestEntry[], source: string, now = new Date()): Promise<Manifest> {
  return changeManifest(dir, (existing) => {
    const byPath = new Map((existing?.entries ?? []).map((e) => [e.path, e]));
    for (const entry of entries) {
      // a file without a published checksum keeps the one recorded when it was downloaded and verified
      const old = byPath.get(entry.path);
      if (!entry.sha256 && old?.sha256 && old.size === entry.size) entry.sha256 = old.sha256;
      // a file that had only a part of its sheet has no more of it when the file of the sheet beside it is published
      if (old?.partOfSheet && old.size === entry.size && (!old.sha256 || !entry.sha256 || old.sha256 === entry.sha256)) entry.partOfSheet = true;
      byPath.set(entry.path, entry);
    }
    return { source, updated: now.toISOString(), entries: byPathOrder(byPath.values()) };
  });
}

/**
 * Records entries, each in place of the one of the same collection and item. The rest of the manifest stays as it is.
 * `choose` picks them by what the manifest says now: another tool may have changed it since they were made.
 */
export async function replaceEntries(dir: string, choose: readonly ManifestEntry[] | ((current: readonly ManifestEntry[]) => readonly ManifestEntry[]), source: string, now = new Date()): Promise<void> {
  const keyOf = (e: ManifestEntry): string => `${e.collection} ${e.item}`;
  await changeManifest(dir, (existing) => {
    const current = existing?.entries ?? [];
    const entries = typeof choose === 'function' ? choose(current) : choose;
    const replaced = new Set(entries.map(keyOf));
    return { ...(existing ?? { source }), updated: now.toISOString(), entries: byPathOrder([...current.filter((e) => !replaced.has(keyOf(e))), ...entries]) };
  });
}
