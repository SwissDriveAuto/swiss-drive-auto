/**
 * Place search for the map (pure, no DOM): the place index of a world
 * package (`nav/places.json`: settlements, public transport stops and
 * streets) searched by name, accent- and case-insensitive, by prefix of the
 * name or of a word in it, else anywhere in the name.
 */
import { foldName, PLACE_KINDS, PLACES_FORMAT, type PlaceKind, type PlacesFile } from '../../tools/map/world/nav-format.ts';
import { isFormat } from '../../tools/lib/format-id.ts';
import { t, type EngineKey } from './locale.ts';

export interface PlaceHit {
  name: string;
  kind: PlaceKind;
  x: number;
  z: number;
  rank: number;
  area?: string;
  /** From the map's place overview, in an area not loaded yet (choosing it teleports there, the area loads then). */
  far?: boolean;
  /** From the country's places, where the world has no map (nothing published there): found and shown, not reachable. */
  noMap?: boolean;
}

/** An overview place this close (m, each axis) to one of the same name and kind in the loaded index is that one (rounding). */
const SAME_PLACE = 2;
/** A country place this close (m, each axis) to one of the same name already listed is that one (other data, other points). */
const SAME_COUNTRY_PLACE = 1500;

/** The country's places (the engine's `ch-places.json`, in the world frame) and whether the world can reach a point. */
export interface CountryPlaces {
  file: PlacesFile;
  /** Whether the world has or can open a map at (x, z); without it, country places beyond the loaded index have no map. */
  reaches?(x: number, z: number): boolean;
}

/** A place with the area it is in, for a label. */
export const placeName = (p: Pick<PlaceHit, 'name' | 'area'>): string => (p.area ? `${p.name}, ${p.area}` : p.name);

/** Kinds first in the results when the match is equally good. */
const KIND_ORDER: Readonly<Record<PlaceKind, number>> = { town: 0, station: 1, locality: 2, pier: 3, lift: 4, stop: 5, street: 6 };
const KIND_KEYS: Readonly<Record<PlaceKind, EngineKey>> = { town: 'map.kind.town', locality: 'map.kind.locality', station: 'map.kind.station', stop: 'map.kind.stop', pier: 'map.kind.pier', lift: 'map.kind.lift', street: 'map.kind.street' };
/** What a place is, as the search results say it ("station", "cable car"), in the active language. */
export const kindLabel = (kind: PlaceKind): string => t(KIND_KEYS[kind]);

export function checkPlaces(json: unknown): PlacesFile {
  const p = json as Partial<PlacesFile> | undefined;
  if (!p || !isFormat(p.format, PLACES_FORMAT) || p.version !== 1 || !Array.isArray(p.places)) throw new Error(`not a ${PLACES_FORMAT} file`);
  return p as PlacesFile;
}

export class PlaceIndex {
  readonly places: PlaceHit[];
  private readonly folded: string[];

  /**
   * The loaded area's index, and optionally the map's place overview (in the same frame): its places the loaded index
   * does not list (same name and kind within `SAME_PLACE` m) are added as `far`.
   */
  constructor(file: PlacesFile, overview?: PlacesFile, country?: CountryPlaces) {
    const hit = ([name, kind, x, z, rank, area]: PlacesFile['places'][number], far: boolean, noMap = false): PlaceHit => ({ name, kind: PLACE_KINDS[kind] ?? 'stop', x, z, rank, ...(area ? { area } : {}), ...(far ? { far } : {}), ...(noMap ? { noMap } : {}) });
    this.places = file.places.map((p) => hit(p, false));
    if (overview) {
      const near = new Map<string, { x: number; z: number }[]>();
      for (const p of file.places) {
        const k = `${p[0]}|${p[1]}`;
        const l = near.get(k);
        if (l) l.push({ x: p[2], z: p[3] });
        else near.set(k, [{ x: p[2], z: p[3] }]);
      }
      for (const p of overview.places) {
        if (near.get(`${p[0]}|${p[1]}`)?.some((q) => Math.abs(q.x - p[2]) <= SAME_PLACE && Math.abs(q.z - p[3]) <= SAME_PLACE)) continue;
        this.places.push(hit(p, true));
      }
    }
    if (country) {
      // by name only: the country's towns are municipalities, a block may list the same place as a locality
      const named = new Map<string, { x: number; z: number }[]>();
      for (const p of this.places) {
        const l = named.get(p.name);
        if (l) l.push(p);
        else named.set(p.name, [{ x: p.x, z: p.z }]);
      }
      for (const p of country.file.places) {
        if (named.get(p[0])?.some((q) => Math.abs(q.x - p[2]) <= SAME_COUNTRY_PLACE && Math.abs(q.z - p[3]) <= SAME_COUNTRY_PLACE)) continue;
        const reach = !!country.reaches?.(p[2], p[3]);
        this.places.push(hit(p, reach, !reach));
      }
    }
    this.folded = this.places.map((p) => foldName(p.name));
  }

  /** The place with exactly this name (case, accents and punctuation do not matter) nearest to `near`; one without a map only when all of them have none. */
  named(name: string, near: { x: number; z: number }): PlaceHit | undefined {
    const q = foldName(name);
    if (!q) return undefined;
    const order = (p: PlaceHit): number => (p.noMap ? 1e9 : 0) + Math.hypot(p.x - near.x, p.z - near.z);
    return this.places.filter((_, i) => this.folded[i] === q).reduce<PlaceHit | undefined>((best, p) => (best && order(best) <= order(p) ? best : p), undefined);
  }

  /**
   * Places whose name matches `query`: the whole name first, then names that
   * start with it, then a word that starts with it, then the rest that
   * contain it; equal matches by kind (places, stations, …, streets), size
   * and closeness to `near`.
   */
  search(query: string, limit = 10, near?: { x: number; z: number }): PlaceHit[] {
    const q = foldName(query);
    if (!q) return [];
    const scored: { p: PlaceHit; score: number }[] = [];
    this.folded.forEach((name, i) => {
      const at = name.indexOf(q);
      if (at < 0) return;
      const quality = name === q ? 0 : at === 0 ? 1 : name[at - 1] === ' ' ? 2 : 3;
      const p = this.places[i]!;
      const dist = near ? Math.hypot(p.x - near.x, p.z - near.z) : 0;
      scored.push({ p, score: quality * 1e9 + KIND_ORDER[p.kind] * 1e8 - Math.min(p.kind === 'street' ? p.rank / 100 : p.rank, 9) * 1e7 + dist });
    });
    scored.sort((a, b) => a.score - b.score);
    return scored.slice(0, limit).map((s) => s.p);
  }
}
