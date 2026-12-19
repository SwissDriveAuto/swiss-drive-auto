/**
 * The name of a destination chosen on the map, from the same address layer
 * as the location line (location.ts): the address of the building at the
 * point ("Street 12, 1234 Locality"), else what the location line says there
 * (the street with the nearest number on it, the street and the locality, a
 * road's number, the nearest address, the locality), else a neutral "Point on
 * the map" — never coordinates. A place found by search keeps its own name,
 * with the locality added when it does not name one. The address tiles load
 * on demand: `resolvePlaceLabel` waits for them.
 */
import { addressText, describeLocation, type AddressTile, type AddressTiles } from './location.ts';
import { t } from './locale.ts';

/** The address of the building clicked: the nearest within this, m. */
export const POINT_ADDRESS_REACH = 30;
/** Tiles are read within this of the point, m (the location line's street number reach). */
const READ_RADIUS = 100;
/** The label of a point with nothing named near it, in the active language. */
export const pointFallback = (): string => t('map.point');

/** A clicked point: the address there, else the location line there, else `fallback`. */
export function pointLabel(tiles: readonly AddressTile[], x: number, z: number, fallback: string = pointFallback()): string {
  const address = addressText(tiles, x, z, POINT_ADDRESS_REACH);
  if (address) return address;
  return describeLocation(tiles, { x, z, driving: false, aboveGround: 0 }).text || fallback;
}

/** The locality (settlement) at the point, '' when none. */
export function localityAt(tiles: readonly AddressTile[], x: number, z: number): string {
  // high above the ground the location line names only the locality
  return describeLocation(tiles, { x, z, driving: false, aboveGround: Infinity }).text;
}

/** A race is named after the settlement nearest its start within this, m (race-naming.ts). */
export const TOWN_REACH = 1500;

/** The distance from (x, z) to the edge of a ring (x, z pairs). */
function ringDistance(ring: ArrayLike<number>, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[j]!;
    const az = ring[j + 1]!;
    const lx = ring[i]! - ax;
    const lz = ring[i + 1]! - az;
    const l2 = lx * lx + lz * lz;
    const f = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * lx + (z - az) * lz) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + lx * f - x, az + lz * f - z));
  }
  return best;
}

/** The town at the point (the settlement it is in), else the nearest settlement within `reach` m; '' when none. */
export function townNear(tiles: readonly AddressTile[], x: number, z: number, reach = TOWN_REACH): string {
  const inside = localityAt(tiles, x, z);
  if (inside) return inside;
  let best = reach;
  let name = '';
  for (const tile of tiles)
    for (const l of tile.localities) {
      const d = ringDistance(l.ring, x, z);
      if (d < best) {
        best = d;
        name = tile.names[l.name] ?? '';
      }
    }
  return name;
}

/** A named place (search, a race start): its name, with the locality when the name does not hold it already. */
export function namedLabel(name: string, locality: string): string {
  // compared without case, accents, spaces and punctuation ("Testville (XY)" holds "Testville XY")
  const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
  if (!locality || fold(name).includes(fold(locality))) return name;
  return `${name}, ${locality}`;
}

export type LabelKind = { point: string } | { named: string };

/** Resolves a destination's label once the address tiles there have loaded (`point`: the fallback when nothing is found; `named`: the place's own name). */
export async function resolvePlaceLabel(tiles: Pick<AddressTiles, 'load'>, x: number, z: number, kind: LabelKind): Promise<string> {
  const near = await tiles.load(x, z, READ_RADIUS);
  return 'named' in kind ? namedLabel(kind.named, localityAt(near, x, z)) : pointLabel(near, x, z, kind.point);
}
