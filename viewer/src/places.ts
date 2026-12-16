/**
 * Place search for the map (pure, no DOM): the place index of a world
 * package (`nav/places.json`: settlements, public transport stops and
 * streets) searched by name, accent- and case-insensitive, by prefix of the
 * name or of a word in it, else anywhere in the name.
 */
import { foldName, PLACE_KINDS, PLACES_FORMAT, type PlaceKind, type PlacesFile } from '../../tools/village/world/nav-format.ts';
import { isFormat } from '../../tools/lib/format-id.ts';

export interface PlaceHit {
  name: string;
  kind: PlaceKind;
  x: number;
  z: number;
  rank: number;
  area?: string;
}

/** Kinds first in the results when the match is equally good. */
const KIND_ORDER: Readonly<Record<PlaceKind, number>> = { town: 0, station: 1, locality: 2, pier: 3, lift: 4, stop: 5, street: 6 };
export const KIND_LABELS: Readonly<Record<PlaceKind, string>> = { town: 'place', locality: 'locality', station: 'station', stop: 'stop', pier: 'boat pier', lift: 'cable car', street: 'street' };

export function checkPlaces(json: unknown): PlacesFile {
  const p = json as Partial<PlacesFile> | undefined;
  if (!p || !isFormat(p.format, PLACES_FORMAT) || p.version !== 1 || !Array.isArray(p.places)) throw new Error(`not a ${PLACES_FORMAT} file`);
  return p as PlacesFile;
}

export class PlaceIndex {
  readonly places: PlaceHit[];
  private readonly folded: string[];

  constructor(file: PlacesFile) {
    this.places = file.places.map(([name, kind, x, z, rank, area]) => ({ name, kind: PLACE_KINDS[kind] ?? 'stop', x, z, rank, ...(area ? { area } : {}) }));
    this.folded = this.places.map((p) => foldName(p.name));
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
