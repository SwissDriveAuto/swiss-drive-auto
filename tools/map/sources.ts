/**
 * Finds the downloaded swisstopo files (tools/swisstopo-download) that the
 * map build needs, from `<data-dir>/swisstopo/manifest.json`.
 */
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { rectsOverlap, type Rect } from '../lib/geometry.ts';
import { sheetNumber } from '../lib/map-sheets.ts';
import { readManifest, type ManifestEntry, type OpenDataInfo } from '../swisstopo-download/manifest.ts';
import { ADDRESSES_COLLECTION, BOUNDARIES_COLLECTION, BUILDINGS_2_COLLECTION, BUILDINGS_COLLECTION, DHM25_COLLECTION, IMAGERY_COLLECTION, ROADS_COLLECTION, TERRAIN_COLLECTION } from '../swisstopo-download/profiles.ts';

/** The OpenStreetMap additions (tools/osm-additions). */
export const ADDITIONS_COLLECTION = 'org.openstreetmap.additions';
export { ADDRESSES_COLLECTION, BOUNDARIES_COLLECTION, BUILDINGS_2_COLLECTION, BUILDINGS_COLLECTION, DHM25_COLLECTION, IMAGERY_COLLECTION, ROADS_COLLECTION, TERRAIN_COLLECTION };

/** A 1 km raster tile (swissALTI3D or SWISSIMAGE) on disk. */
export interface RasterTile {
  entry: ManifestEntry;
  file: string;
  /** The 1 km cell, LV95. */
  rect: Rect;
  /** Ground sample distance of the full-resolution image, m. */
  gsd: number;
}

/** A national (not tiled) file on disk: a zipped sheet of swissBUILDINGS3D (CityGML or DXF), or the zipped swissTLM3D GeoPackage. */
export interface SourceFile {
  entry: ManifestEntry;
  file: string;
}

/** The OpenStreetMap additions of a map block, or of a whole area made by tools/osm-import. */
export interface AdditionsFile extends SourceFile {
  rect: Rect;
  /** SHA-256 of the contents of each table. */
  tables: Readonly<Record<string, string>>;
}

const TILE_RE = /_(\d{4})-(\d{4})_(\d+(?:\.\d+)?)_2056/;

/** The 1 km cell and resolution encoded in a swisstopo raster file name, e.g. `…_2600-1200_0.5_2056_5728.tif`. */
export function parseTileName(name: string): { rect: Rect; gsd: number } | undefined {
  const m = TILE_RE.exec(name);
  if (!m) return undefined;
  const e = Number(m[1]) * 1000;
  const n = Number(m[2]) * 1000;
  return { rect: { minE: e, minN: n, maxE: e + 1000, maxN: n + 1000 }, gsd: Number(m[3]) };
}

export interface SwisstopoFiles {
  terrain: RasterTile[];
  imagery: RasterTile[];
  buildings: SourceFile[];
  /** Building files in a format that the build does not read. */
  buildingsUnread: SourceFile[];
  /** The swissTLM3D GeoPackage (zipped), newest release first; empty when not downloaded. */
  roads: SourceFile[];
  /** The official directory of building addresses (zipped CSV), newest release first; empty when not downloaded. */
  addresses: SourceFile[];
  /** swissBOUNDARIES3D (zipped GeoPackage), newest release first; empty when not downloaded. */
  boundaries: SourceFile[];
  /** The national heights (DHM25, zipped ASCII grid) for the national base; empty when not downloaded. */
  heightsNational: SourceFile[];
  /** What OpenStreetMap adds (tools/osm-additions), of the areas that overlap; read only by a build that asks for it. */
  additions: AdditionsFile[];
  /** Set when the files come from other open data than swisstopo's. */
  open?: OpenDataInfo;
}

/** What a source file's contents are known by: its checksum, else its name, size and date. Part of the keys of the build jobs that read it. */
export const fingerprint = (f: { entry: { sha256?: string; size: number; itemDate: string }; file: string }): string => f.entry.sha256 ?? `${path.basename(f.file)}:${f.entry.size}:${f.entry.itemDate}`;

/** The swissTLM3D releases, newest first: a build reads the first one. */
export const roadEntries = (entries: readonly ManifestEntry[]): ManifestEntry[] => entries.filter((e) => e.collection === ROADS_COLLECTION && e.path.endsWith('.gpkg.zip')).sort((a, b) => b.itemDate.localeCompare(a.itemDate));

/** Whether the build can read the buildings of a file. */
const isBuildingFile = (e: ManifestEntry): boolean => (e.collection === BUILDINGS_COLLECTION && e.path.endsWith('.citygml.zip')) || (e.collection === BUILDINGS_2_COLLECTION && e.path.endsWith('.dxf.zip'));

/**
 * The building files without the DXF files that no build needs: older editions of a sheet (the numbers of its buildings
 * come from their shape, so one that changed would stand there twice), and a sheet that CityGML has as a whole now. The
 * newest CityGML file of the sheet says so; what an older version downloaded does not say it, and then both are read.
 */
function neededBuildings(entries: readonly ManifestEntry[]): ManifestEntry[] {
  const newest = new Map<string, ManifestEntry>();
  const keyOf = (e: ManifestEntry, collection = e.collection): string => `${collection} ${sheetNumber(e.item) ?? e.item}`;
  for (const e of entries) if (!newest.has(keyOf(e)) || e.itemDate > newest.get(keyOf(e))!.itemDate) newest.set(keyOf(e), e);
  return entries.filter((e) => e.collection !== BUILDINGS_2_COLLECTION || (newest.get(keyOf(e)) === e && newest.get(keyOf(e, BUILDINGS_COLLECTION))?.partOfSheet !== false));
}

/** Lists the raster tiles that overlap `area`, every building file (their extent is read from the files) and the swissTLM3D releases. */
export function selectFiles(entries: readonly ManifestEntry[], swisstopoDir: string, area: Rect): SwisstopoFiles {
  const fileOf = (entry: ManifestEntry): string => (path.isAbsolute(entry.path) ? entry.path : path.join(swisstopoDir, entry.path));
  const raster = (collection: string): RasterTile[] =>
    entries.flatMap((entry) => {
      if (entry.collection !== collection || !entry.path.endsWith('.tif')) return [];
      const tile = parseTileName(entry.asset);
      if (!tile || !rectsOverlap(tile.rect, area)) return [];
      return [{ entry, file: fileOf(entry), ...tile }];
    });
  return {
    terrain: raster(TERRAIN_COLLECTION),
    imagery: raster(IMAGERY_COLLECTION),
    buildings: neededBuildings(entries.filter(isBuildingFile)).map((entry) => ({ entry, file: fileOf(entry) })),
    buildingsUnread: entries.filter((e) => e.dataset === 'buildings' && !isBuildingFile(e)).map((entry) => ({ entry, file: fileOf(entry) })),
    roads: roadEntries(entries).map((entry) => ({ entry, file: fileOf(entry) })),
    addresses: entries
      .filter((e) => e.collection === ADDRESSES_COLLECTION && e.path.endsWith('.csv.zip'))
      .sort((a, b) => b.itemDate.localeCompare(a.itemDate))
      .map((entry) => ({ entry, file: fileOf(entry) })),
    boundaries: entries
      .filter((e) => e.collection === BOUNDARIES_COLLECTION && e.path.endsWith('.gpkg.zip'))
      .sort((a, b) => b.itemDate.localeCompare(a.itemDate))
      .map((entry) => ({ entry, file: fileOf(entry) })),
    heightsNational: entries
      .filter((e) => e.collection === DHM25_COLLECTION && e.path.endsWith('.zip'))
      .sort((a, b) => b.itemDate.localeCompare(a.itemDate))
      .map((entry) => ({ entry, file: fileOf(entry) })),
    additions: entries.flatMap((entry) => {
      if (entry.collection !== ADDITIONS_COLLECTION || !entry.additions) return [];
      const [minE, minN, maxE, maxN] = entry.additions.rect;
      const rect = { minE, minN, maxE, maxN };
      return rectsOverlap(rect, area) ? [{ entry, file: fileOf(entry), rect, tables: entry.additions.tables }] : [];
    }),
  };
}

export async function readSwisstopoFiles(swisstopoDir: string, area: Rect): Promise<SwisstopoFiles> {
  const manifest = await readManifest(swisstopoDir);
  if (!manifest) throw new Error(`no swisstopo manifest in ${swisstopoDir}; run npm run swisstopo:download first`);
  // the files of a strip across the border lie partly in another folder: by a path from the real one, or on another drive an absolute one
  const dir = manifest.open?.mixed ? await realpath(swisstopoDir) : swisstopoDir;
  const files = selectFiles(manifest.entries, dir, area);
  return { ...files, ...(manifest.open ? { open: manifest.open } : {}) };
}

/** Year of a STAC dataset date (`2024-01-01T00:00:00Z` → `2024`). */
export const datasetYear = (itemDate: string): string => itemDate.slice(0, 4);
