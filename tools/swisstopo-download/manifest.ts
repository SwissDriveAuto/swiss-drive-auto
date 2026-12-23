import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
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
  /** In a folder with files of both (OpenDataInfo.mixed): made from open data (`all`), or joined from swisstopo's and open data (`part`). */
  open?: 'all' | 'part';
  /** A canton's file of the cadastral survey (tools/survey). */
  survey?: SurveyExtract;
  /** A block's cut of the cadastral survey (tools/survey): what it was made from. */
  cut?: SurveyCut;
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

/**
 * Writes the manifest through a temporary file of this process and a rename.
 * A rename that reports a missing source counts as done when that temporary
 * file is gone and the manifest is there: an NFS client can retry a rename
 * the server already did and report ENOENT for it (seen on NFS 4.2), and
 * its cache may still show the old manifest for a moment, so the contents
 * are not compared. No other process uses this temporary name.
 */
export async function writeManifest(dir: string, manifest: Manifest): Promise<void> {
  const file = path.join(dir, MANIFEST_NAME);
  const tmp = `${file}.${process.pid}.tmp`;
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(tmp, text);
  try {
    await rename(tmp, file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    // the client's attribute cache may still show the temporary file: look again for a while
    for (let i = 0; i < 10; i++) {
      const gone = await stat(tmp).then(() => false, () => true);
      const there = await stat(file).then((s) => s.isFile(), () => false);
      if (gone && there) return;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw err;
  }
}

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
  };
}

/** The previous manifest, kept by every write: the base when the manifest itself seems to be missing. */
export const BACKUP_NAME = 'manifest.json.bak';

/** Merges entries into the existing manifest by path (newer wins) and writes it atomically. */
export async function updateManifest(dir: string, files: readonly PlannedFile[], source: string, now = new Date()): Promise<Manifest> {
  return updateEntries(dir, files.map(toEntry), source, now);
}

/** updateManifest for entries as they are (e.g. from reindex.ts). */
export async function updateEntries(dir: string, entries: readonly ManifestEntry[], source: string, now = new Date()): Promise<Manifest> {
  const existing = (await readManifest(dir)) ?? (await readManifest(dir, 4, 500, BACKUP_NAME));
  if (existing) await writeFile(path.join(dir, BACKUP_NAME), `${JSON.stringify(existing, null, 2)}\n`);
  const byPath = new Map((existing?.entries ?? []).map((e) => [e.path, e]));
  for (const entry of entries) {
    // a file without a published checksum keeps the one recorded when it was downloaded and verified
    const old = byPath.get(entry.path);
    if (!entry.sha256 && old?.sha256 && old.size === entry.size) entry.sha256 = old.sha256;
    byPath.set(entry.path, entry);
  }
  const manifest: Manifest = {
    source,
    updated: now.toISOString(),
    entries: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)),
  };
  await writeManifest(dir, manifest);
  return manifest;
}

/**
 * Records entries, each in place of the one of the same collection and item. The rest of the manifest stays as it is:
 * it is read again here, as what comes before (a download, a cut) takes minutes and another tool may have written it.
 */
export async function replaceEntries(dir: string, entries: readonly ManifestEntry[], source: string, now = new Date()): Promise<void> {
  const existing = (await readManifest(dir)) ?? (await readManifest(dir, 4, 500, BACKUP_NAME));
  if (existing) await writeFile(path.join(dir, BACKUP_NAME), `${JSON.stringify(existing, null, 2)}\n`);
  const keyOf = (e: ManifestEntry): string => `${e.collection} ${e.item}`;
  const replaced = new Set(entries.map(keyOf));
  const kept = (existing?.entries ?? []).filter((e) => !replaced.has(keyOf(e)));
  await writeManifest(dir, { ...(existing ?? { source }), updated: now.toISOString(), entries: [...kept, ...entries].sort((a, b) => a.path.localeCompare(b.path)) });
}
