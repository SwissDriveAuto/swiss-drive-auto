/**
 * Cuts one OpenStreetMap extract per 16 km block out of a larger one, with
 * osmium-tool, and records each cut with its checksum in the manifest of the
 * data folder's source files. A build that reads a block's cut then sees
 * whether it changed, whatever happened to the other blocks.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { filesRect } from '../blocks/build.ts';
import type { Block } from '../lib/blocks.ts';
import { LV95 } from '../lib/crs.ts';
import { BACKUP_NAME, readManifest, writeManifest, type Manifest, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { extractDate } from './pbf.ts';
import { frameBbox } from './rasters.ts';

export const EXTRACT_COLLECTION = 'org.openstreetmap.extract';
/** Blocks cut in one run of osmium: it keeps the ids of every extract in memory. */
const BATCH = 10;

const itemOf = (block: string): string => `osm_${block}`;

/** Runs osmium with these arguments (replaceable in tests). */
export type Osmium = (args: string[]) => Promise<void>;

const osmium: Osmium = async (args) => {
  try {
    await promisify(execFile)('osmium', args, { maxBuffer: 1 << 26 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('the cut needs osmium-tool (https://osmcode.org/osmium-tool/): install it with dnf, apt or brew');
    throw new Error(`osmium: ${(err as { stderr?: string }).stderr?.trim() || (err as Error).message}`);
  }
};

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** The recorded cut of a block, or undefined. */
export const cutOf = (manifest: Manifest | undefined, block: string): ManifestEntry | undefined => manifest?.entries.find((e) => e.collection === EXTRACT_COLLECTION && e.item === itemOf(block));

/**
 * Cuts the blocks out of `osm` into the source folder `dir` and records them
 * in its manifest, whose other entries stay. A file is named after its
 * contents, so a new cut never replaces the file of an older one.
 */
export async function cutBlocks(osm: string, blocks: readonly Block[], dir: string, log: (line: string) => void = () => {}, run: Osmium = osmium): Promise<ManifestEntry[]> {
  await stat(osm);
  const before = await readManifest(dir);
  // (an empty folder of this tool alone: an earlier cut that failed)
  if (!before && (await readdir(dir).catch((): string[] => [])).some((n) => n !== EXTRACT_COLLECTION)) throw new Error(`${dir} holds files but no manifest: name a new folder with --out, e.g. data/osm-<name>`);
  const target = path.join(dir, EXTRACT_COLLECTION);
  await mkdir(target, { recursive: true });
  // in the same folder, so a finished cut is only renamed
  const tmp = await mkdtemp(path.join(target, 'cut-'));
  const entries: ManifestEntry[] = [];
  try {
    const date = await extractDate(osm);
    for (let i = 0; i < blocks.length; i += BATCH) {
      const batch = blocks.slice(i, i + BATCH);
      const config = path.join(tmp, 'extracts.json');
      await writeFile(config, JSON.stringify({ directory: tmp, extracts: batch.map((b) => ({ output: `${b.id}.osm.pbf`, bbox: frameBbox(LV95, filesRect(b)) })) }));
      // osmium leaves the date of the large extract out of the cut, so a cut whose data did not change keeps its checksum; the manifest has the date
      // smart: whole ways, and every way of a lake, a forest or a municipality that reaches into the box
      await run(['extract', '--config', config, '--strategy', 'smart', '-S', 'types=multipolygon,boundary', '--overwrite', '--no-progress', osm]);
      for (const b of batch) {
        const cut = path.join(tmp, `${b.id}.osm.pbf`);
        const [sum, { size }] = [await sha256(cut), await stat(cut)];
        const asset = `${itemOf(b.id)}_${sum.slice(0, 12)}.osm.pbf`;
        await rename(cut, path.join(target, asset));
        entries.push({ dataset: 'openstreetmap', collection: EXTRACT_COLLECTION, item: itemOf(b.id), itemDate: date ?? new Date().toISOString(), asset, size, sha256: sum, path: `${EXTRACT_COLLECTION}/${asset}`, href: '' });
        log(`cut ${b.id}: ${(size / 1e6).toFixed(1)} MB${cutOf(before, b.id)?.sha256 === sum ? ', unchanged' : ''}`);
      }
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  // read again: the cuts take minutes, and a download may have added files meanwhile
  const now = await readManifest(dir);
  if (now) await writeFile(path.join(dir, BACKUP_NAME), `${JSON.stringify(now, null, 2)}\n`);
  const items = new Set(entries.map((e) => e.item));
  const kept = (now?.entries ?? []).filter((e) => !(e.collection === EXTRACT_COLLECTION && items.has(e.item)));
  await writeManifest(dir, { ...(now ?? { source: 'osm-import' }), updated: new Date().toISOString(), entries: [...kept, ...entries].sort((a, b) => a.path.localeCompare(b.path)) });
  return entries;
}
