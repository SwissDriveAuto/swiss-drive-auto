/**
 * The region of detail of a world package: a canton's outline from
 * swissBOUNDARIES3D (or simply the area's square). The build refines terrain
 * and plans building and road tiles only where the region is; the rest of the
 * area's square stays coarse. Tested per 1 km cell (a mask made once), which
 * is cheap enough for every tile, road line and building of a canton.
 */
import { DatabaseSync } from 'node:sqlite';
import { boundingRect, polygonIntersectsRect, type MultiPolygon, type Rect } from '../../lib/geometry.ts';
import { parseGpkg } from '../geopackage.ts';

/** Canton codes and their numbers in the Federal Statistical Office's order (`kantonsnummer` in swissBOUNDARIES3D). */
export const CANTONS: Readonly<Record<string, number>> = {
  ZH: 1, BE: 2, LU: 3, UR: 4, SZ: 5, OW: 6, NW: 7, GL: 8, ZG: 9, FR: 10, SO: 11, BS: 12, BL: 13,
  SH: 14, AR: 15, AI: 16, SG: 17, GR: 18, AG: 19, TG: 20, TI: 21, VD: 22, VS: 23, NE: 24, GE: 25, JU: 26,
};

/** The outline of a canton (by its two-letter code) from an extracted swissBOUNDARIES3D GeoPackage, LV95. */
export function cantonOutline(gpkg: string, code: string): { name: string; polygon: MultiPolygon; rect: Rect } {
  const number = CANTONS[code.toUpperCase()];
  if (number === undefined) throw new Error(`unknown canton code ${code} (use one of ${Object.keys(CANTONS).join(', ')})`);
  const db = new DatabaseSync(gpkg, { readOnly: true });
  try {
    const rows = db.prepare('SELECT name, geom FROM tlm_kantonsgebiet WHERE kantonsnummer = ?').all(number) as { name: string; geom: Uint8Array }[];
    const polygon: MultiPolygon = rows.flatMap((r) => parseGpkg(r.geom).polygons);
    if (!polygon.length) throw new Error(`canton ${code} not found in ${gpkg}`);
    return { name: rows[0]!.name, polygon, rect: boundingRect(polygon) };
  } finally {
    db.close();
  }
}

const key = (e: number, n: number) => `${e},${n}`;

/** The 1 km cells (keys "e,n" in km of their south-west corner) that share area with the polygon. */
export function regionCells(polygon: MultiPolygon): string[] {
  const r = boundingRect(polygon);
  const out: string[] = [];
  for (let e = Math.floor(r.minE / 1000); e < Math.ceil(r.maxE / 1000); e++)
    for (let n = Math.floor(r.minN / 1000); n < Math.ceil(r.maxN / 1000); n++)
      if (polygonIntersectsRect(polygon, { minE: e * 1000, minN: n * 1000, maxE: e * 1000 + 1000, maxN: n * 1000 + 1000 })) out.push(key(e, n));
  return out;
}

/** Whether a rectangle meets one of the region's 1 km cells (always true without a region). */
export function regionTest(cells: readonly string[] | undefined): (r: Rect) => boolean {
  if (!cells) return () => true;
  const set = new Set(cells);
  return (r) => {
    for (let e = Math.floor(r.minE / 1000); e < Math.ceil(r.maxE / 1000); e++)
      for (let n = Math.floor(r.minN / 1000); n < Math.ceil(r.maxN / 1000); n++) if (set.has(key(e, n))) return true;
    return false;
  };
}
