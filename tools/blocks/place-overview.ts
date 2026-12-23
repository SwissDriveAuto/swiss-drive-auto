/**
 * The place overview of a published map: the bigger places of every active
 * block (settlements, stations, boat piers, cable cars; no stops or streets)
 * in one small file the catalog names (`Catalog.places`), so a client can
 * search the whole map before it opens the blocks. Browser-safe: the
 * publisher writes it, the engine reads it.
 *
 * It is a places file (`nav/places.json`'s format) with an `origin`: x counts
 * east and z south from the north-west corner of the block grid, in metres,
 * and `blocks` names the revisions it was made from.
 */
import { GRID_EXTENT } from '../lib/blocks.ts';
import { PLACE_KINDS, PLACES_FORMAT, type Place, type PlaceKind, type PlacesFile } from '../map/world/nav-format.ts';

/** The kinds the overview keeps: what one looks for across the country (stops and streets only in the blocks' own index). */
export const OVERVIEW_PLACE_KINDS: readonly PlaceKind[] = ['town', 'locality', 'station', 'pier', 'lift'];

/** The overview's frame: the block grid's north-west corner, LV95 m. */
export const PLACE_OVERVIEW_ORIGIN = { e0: GRID_EXTENT.minE, n0: GRID_EXTENT.maxN } as const;

/** The path the overview is published as (its object key is `files/<aa>/<sha256>.json`). */
export const PLACE_OVERVIEW_PATH = 'places-overview.json';

export interface PlaceOverview extends PlacesFile {
  origin: { e0: number; n0: number };
  /** The block revisions it was made from, by block id. */
  blocks: Record<string, string>;
  /** Set when it holds places of a share-alike source (OpenStreetMap): the credits of all its blocks and the licence of this file. */
  attribution?: string;
  licences?: { licence: string; url: string }[];
}

/** One block's part: its place index and the LV95 origin of its frame (the block index's `origin`). */
export interface PlaceOverviewPart {
  block: string;
  revision: string;
  places: PlacesFile;
  origin: { e0: number; n0: number };
}

const KEEP = new Set(OVERVIEW_PLACE_KINDS.map((k) => PLACE_KINDS.indexOf(k)));

/** The overview of the blocks' places: the kinds it keeps, in its own frame, sorted by name; a place two blocks list (same name, kind and point) once. */
export function buildPlaceOverview(parts: readonly PlaceOverviewPart[]): PlaceOverview {
  const o = PLACE_OVERVIEW_ORIGIN;
  const seen = new Set<string>();
  const places: Place[] = [];
  const blocks: Record<string, string> = {};
  for (const part of [...parts].sort((a, b) => (a.block < b.block ? -1 : 1))) {
    blocks[part.block] = part.revision;
    const from = part.places.origin ?? part.origin;
    for (const pl of part.places.places) {
      if (!KEEP.has(pl[1])) continue;
      const moved: Place = [...pl];
      moved[2] = Math.round(pl[2] + from.e0 - o.e0);
      moved[3] = Math.round(pl[3] + o.n0 - from.n0);
      const key = `${moved[0]}|${moved[1]}|${moved[2]}|${moved[3]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      places.push(moved);
    }
  }
  places.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[2] - b[2] || a[3] - b[3]));
  return { format: PLACES_FORMAT, version: 1, origin: { ...o }, blocks, places };
}

/** A places file with an `origin` in another frame (a world's: x east and z south of `to`, LV95 m); the file's own origin is dropped. */
export function placesInFrame(file: PlacesFile, to: { e0: number; n0: number }): PlacesFile {
  const from = file.origin ?? to;
  const dx = from.e0 - to.e0;
  const dz = to.n0 - from.n0;
  return { format: PLACES_FORMAT, version: 1, places: file.places.map((pl): Place => {
    const moved: Place = [...pl];
    moved[2] = pl[2] + dx;
    moved[3] = pl[3] + dz;
    return moved;
  }) };
}
