import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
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
}

export interface Manifest {
  source: string;
  updated: string;
  entries: ManifestEntry[];
}

export const MANIFEST_NAME = 'manifest.json';

export async function readManifest(dir: string): Promise<Manifest | undefined> {
  try {
    return JSON.parse(await readFile(path.join(dir, MANIFEST_NAME), 'utf8')) as Manifest;
  } catch {
    return undefined;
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

/** Merges entries into the existing manifest by path (newer wins) and writes it atomically. */
export async function updateManifest(dir: string, files: readonly PlannedFile[], source: string, now = new Date()): Promise<Manifest> {
  const existing = await readManifest(dir);
  const byPath = new Map((existing?.entries ?? []).map((e) => [e.path, e]));
  for (const f of files) {
    const entry = toEntry(f);
    // a file without a published checksum keeps the one recorded when it was downloaded and verified
    const old = byPath.get(f.relPath);
    if (!entry.sha256 && old?.sha256 && old.size === entry.size) entry.sha256 = old.sha256;
    byPath.set(f.relPath, entry);
  }
  const manifest: Manifest = {
    source,
    updated: now.toISOString(),
    entries: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)),
  };
  const file = path.join(dir, MANIFEST_NAME);
  await writeFile(`${file}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
  await rename(`${file}.tmp`, file);
  return manifest;
}
