/**
 * The formats of a published map (tools/blocks/README.md, "Publishing"): a
 * block index per revision and the static catalog. Browser-safe (no Node
 * imports): streaming clients read these types.
 *
 * Object layout in the store:
 *
 *   files/<aa>/<sha256>.<ext>          each file once, by its content (aa: first two hex chars)
 *   indexes/<block>/<revision>.json    one index per block revision (yourmap-block-index)
 *   catalog.json                       the active revision of each block (yourmap-catalog), written last
 */
import { formatId, isFormat } from '../lib/format-id.ts';

export const BLOCK_INDEX_FORMAT = formatId('block-index');
export const BLOCK_INDEX_VERSION = 1;
export const CATALOG_FORMAT = formatId('catalog');
export const CATALOG_VERSION = 1;
export const CATALOG_KEY = 'catalog.json';

/** A published file: its content hash, size in bytes and content type. */
export interface IndexedFile {
  sha256: string;
  size: number;
  type: string;
}

/** A source file behind the layers of a share-alike licence, in the store under `fileKey(sha256, name)`. */
export interface SourceDataFile extends IndexedFile {
  /** The name to offer it under, e.g. "2592-1200-0123456789ab.gpkg". */
  name: string;
}

/** A share-alike licence that covers whole layers of a block. */
export interface LayerLicence {
  /** SPDX id, e.g. "ODbL-1.0". */
  licence: string;
  /** The licence's text. */
  url: string;
  /** The published layers under it as a whole (package layers, e.g. "roads"). */
  layers: string[];
  /** The open tools that made these layers from the source data (ODbL 4.6: the method of the changes). */
  tools: string;
  /**
   * The files with OpenStreetMap data that these layers were made from (ODbL 4.6): a host offers them for download,
   * free of charge. Absent in indexes published before it existed.
   */
  data?: SourceDataFile[];
}

/** Credits a client must show with the map, and the source datasets they cover. */
export interface Credits {
  /** The text to show on screen, e.g. "© swisstopo". */
  attribution: string;
  /** The source datasets of the block, as in the world manifest's `sources`. */
  datasets: { dataset: string; collection: string; dates: string[] }[];
  /** Where the datasets' terms of use are. */
  terms: string[];
  /** The layers under a share-alike licence (those with OpenStreetMap data); absent when no published layer is. */
  licences?: LayerLicence[];
}

/** `indexes/<block>/<revision>.json`: everything a client needs to stream one block revision. */
export interface BlockIndex {
  format: typeof BLOCK_INDEX_FORMAT;
  version: typeof BLOCK_INDEX_VERSION;
  /** Block id: its south-west corner in km, e.g. "2592-1200". */
  block: string;
  revision: string;
  /** The block grid (LV95, m): side of a block and of a cell, and this block's south-west corner. */
  grid: { crs: 'EPSG:2056'; blockSize: number; cellSize: number; e: number; n: number };
  /** The block's world origin (its centre, LV95 m): the frame of its world-frame files. */
  origin: { e0: number; n0: number };
  /** The 1 km cells built, as "E,N" of their south-west corner in km. */
  coverage: string[];
  /** `version` of the world manifest (2: terrain heights and a separate imagery layer). */
  worldFormatVersion: number;
  credits: Credits;
  /** The sanitized world manifest, itself a file in `files/`. */
  manifest: IndexedFile;
  /** Package-relative path → file. The manifest's patterns resolve to these paths. */
  files: Record<string, IndexedFile>;
}

export interface CatalogBlock {
  /** The revision clients stream; absent while no revision of the block was activated. */
  active?: string;
  /** Every revision published, oldest first. */
  revisions: string[];
  /** SHA-256 of the active revision's index file. */
  indexSha256?: string;
}

/** `catalog.json`: the published blocks. Written after every file and index it names is verified. */
export interface Catalog {
  format: typeof CATALOG_FORMAT;
  version: typeof CATALOG_VERSION;
  updated: string;
  blocks: Record<string, CatalogBlock>;
  /**
   * The place overview of the active blocks (`files/<aa>/<sha256>.json`, a places file with an LV95 `origin`, see
   * place-overview.ts): their settlements, stations, piers and cable cars, so a client can search the whole map before
   * it opens the blocks. Absent in a catalog written before it existed.
   */
  places?: IndexedFile;
}

/** Key of a file's object: `files/<aa>/<sha256>.<ext>`. */
export function fileKey(sha256: string, path: string): string {
  const dot = path.lastIndexOf('.');
  return `files/${sha256.slice(0, 2)}/${sha256}${dot > path.lastIndexOf('/') ? path.slice(dot).toLowerCase() : ''}`;
}

/** Key of a block revision's index. */
export const indexKey = (block: string, revision: string): string => `indexes/${block}/${revision}.json`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SHA = /^[0-9a-f]{64}$/;

function checkFile(f: unknown, what: string): IndexedFile {
  if (!isObject(f) || typeof f.sha256 !== 'string' || !SHA.test(f.sha256) || typeof f.size !== 'number' || typeof f.type !== 'string') throw new Error(`${what}: not a file entry`);
  return f as unknown as IndexedFile;
}

/** Checks a block index (format, version, file entries); throws with a reason. */
export function checkBlockIndex(doc: unknown): BlockIndex {
  if (!isObject(doc) || !isFormat(doc.format, BLOCK_INDEX_FORMAT)) throw new Error('block index: wrong format');
  if (doc.version !== BLOCK_INDEX_VERSION) throw new Error(`block index: unsupported version ${String(doc.version)}`);
  if (typeof doc.block !== 'string' || typeof doc.revision !== 'string' || !isObject(doc.files)) throw new Error('block index: "block", "revision" or "files" is missing');
  checkFile(doc.manifest, 'block index manifest');
  for (const [p, f] of Object.entries(doc.files)) checkFile(f, `block index file ${p}`);
  return doc as unknown as BlockIndex;
}

/** Checks a catalog; throws with a reason. */
export function checkCatalog(doc: unknown): Catalog {
  if (!isObject(doc) || !isFormat(doc.format, CATALOG_FORMAT)) throw new Error('catalog: wrong format');
  if (doc.version !== CATALOG_VERSION) throw new Error(`catalog: unsupported version ${String(doc.version)}`);
  if (!isObject(doc.blocks)) throw new Error('catalog: "blocks" is missing');
  for (const [id, b] of Object.entries(doc.blocks)) {
    if (!isObject(b) || !Array.isArray(b.revisions) || (b.active !== undefined && !b.revisions.includes(b.active))) throw new Error(`catalog: block ${id} is malformed`);
  }
  if (doc.places !== undefined) checkFile(doc.places, 'catalog places');
  return doc as unknown as Catalog;
}
