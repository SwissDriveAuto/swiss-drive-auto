/**
 * The rule for the pavements of a town: where no data says what lies beside
 * the streets, a paved street has a pavement on both sides where enough of
 * the land around it is built over. The map build paints them into the ground
 * layer (world/ground.ts), the OpenStreetMap import writes them as areas
 * (tools/osm-import/roads.ts). See tools/map/README.md, "Pavements".
 */
import { signedArea, strips, type Polygon, type Rect } from '../lib/geometry.ts';

/** The width of a pavement, m. */
export const PAVEMENT = 2.2;
/** From this share of the land built over, it is a town. */
export const TOWN = 0.07;

const STREETS = new Set(['10m Strasse', '8m Strasse', '6m Strasse', '4m Strasse']);

/** The attributes of a road that the rule reads. */
export interface StreetAttributes {
  objektart: string | null;
  belagsart?: string | null;
  kunstbaute?: string | null;
  verkehrsbeschraenkung?: string | null;
}

/** Whether a road is a street that can have pavements: a paved one from 4 m on, open to all, on no bridge and in no tunnel; no motorway, ramp, access road or square. */
export const isStreet = (a: StreetAttributes): boolean => STREETS.has(a.objektart ?? '') && a.belagsart === 'Hart' && a.kunstbaute === 'Keine' && a.verkehrsbeschraenkung === 'Keine';

/** The share of the land around a point (about 150 m) that is built over. */
export type BuiltShare = (e: number, n: number) => number;

/** The built-over land is counted in squares of this size, m; the share is that of the 3 × 3 squares around a point. */
const CELL = 100;
const cellKey = (e: number, n: number): string => `${Math.floor(e / CELL)},${Math.floor(n / CELL)}`;

/** Adds the outlines to their squares: each whole to the one of its first point, so it counts once. */
function addOutlines(built: Map<string, number>, outlines: Iterable<Polygon>, only: (e: number, n: number) => boolean = () => true): void {
  for (const p of outlines) {
    const [e, n] = p[0]![0]!;
    if (!only(e, n)) continue;
    built.set(cellKey(e, n), (built.get(cellKey(e, n)) ?? 0) + Math.abs(signedArea(p[0]!)) - p.slice(1).reduce((s, h) => s + Math.abs(signedArea(h)), 0));
  }
}

const shareOf = (built: (e: number, n: number) => number, e: number, n: number): number => {
  let sum = 0;
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) sum += built(e + x * CELL, n + y * CELL);
  return sum / (9 * CELL * CELL);
};

/** The built-over share from all building outlines of an area. */
export function builtShare(outlines: Iterable<Polygon>): BuiltShare {
  const built = new Map<string, number>();
  addOutlines(built, outlines);
  return (e, n) => shareOf((x, y) => built.get(cellKey(x, y)) ?? 0, e, n);
}

/** The outlines are read in squares of this size, m. */
const READ = 1000;

/**
 * The same, from outlines read where they are asked for: `read` gives those
 * whose box meets a rectangle. The answer does not depend on what was asked
 * before, so all tiles and blocks get the same one.
 */
export function builtShareFrom(read: (rect: Rect) => Iterable<Polygon>): BuiltShare {
  const built = new Map<string, number>();
  const seen = new Set<string>();
  const at = (e: number, n: number): number => {
    const [x, y] = [Math.floor(e / READ), Math.floor(n / READ)];
    if (!seen.has(`${x},${y}`)) {
      seen.add(`${x},${y}`);
      addOutlines(built, read({ minE: x * READ, minN: y * READ, maxE: (x + 1) * READ, maxN: (y + 1) * READ }), (pe, pn) => Math.floor(pe / READ) === x && Math.floor(pn / READ) === y);
    }
    return built.get(cellKey(e, n)) ?? 0;
  };
  return (e, n) => shareOf(at, e, n);
}

/**
 * The pavements along a street (flat E, N, H), drawn `width` wide: per
 * segment in built-over land one area that reaches under the street, so it
 * starts at the street's edge. `rightOnly`: none to the left of the line.
 */
export function pavementAreas(line: readonly number[], width: number, built: BuiltShare, rightOnly = false): Polygon[] {
  const out: Polygon[] = [];
  for (let i = 0; i + 5 < line.length; i += 3) {
    const [a, b]: [number, number][] = [[line[i]!, line[i + 1]!], [line[i + 3]!, line[i + 4]!]];
    if (built((a![0] + b![0]) / 2, (a![1] + b![1]) / 2) < TOWN) continue;
    out.push(...strips([a!, b!], width + 2 * PAVEMENT, rightOnly));
  }
  return out;
}
