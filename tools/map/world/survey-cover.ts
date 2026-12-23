/**
 * What the cadastral survey says of the ground (the tables `cover` and
 * `coverage` of a block's cut, tools/survey), as the ground layer paints it:
 * paved yards, road areas, pavements and traffic islands. See
 * tools/map/README.md, "Pavements, islands and yards".
 */
import { signedArea, type Polygon, type Rect } from '../../lib/geometry.ts';
import { isCovered, readCoverage, type CoverKind } from '../../survey/format.ts';
import { featuresInRect, parseGpkg } from '../geopackage.ts';
import { TOWN, type BuiltShare } from '../pavements.ts';

export interface CoverArea {
  kind: CoverKind;
  polygon: Polygon;
}

/** The survey for the ground layer. */
export interface SurveyCover {
  /** The areas whose box meets a rectangle. */
  areas: (rect: Rect) => CoverArea[];
  /** Whether the survey decides at a place. */
  covered: (e: number, n: number) => boolean;
  /** The built-over share of the land (../pavements.ts). */
  built: BuiltShare;
}

export function surveyCover(file: string, built: BuiltShare): SurveyCover {
  const coverage = readCoverage(file);
  return {
    areas: (rect) => featuresInRect(file, 'cover', ['kind'], rect).flatMap((r) => parseGpkg(r.geom as Uint8Array).polygons.map((polygon) => ({ kind: r.kind as CoverKind, polygon }))),
    covered: (e, n) => isCovered(coverage, e, n),
    built,
  };
}

/** A traffic island up to this size is of stone, a larger one is grass, m². */
export const STONE_ISLAND = 100;
/** An area of a road counts this far from the line of a paved road, m: beyond, it is a farm or a forest track, as its own line draws it. */
export const ROAD_AREA_REACH = 15;

export const islandClass = (p: Polygon): 'gravel' | 'grass' => (p.reduce((s, r, i) => s + (i ? -1 : 1) * Math.abs(signedArea(r)), 0) > STONE_ISLAND ? 'grass' : 'gravel');

/** A yard is asphalt in a town, gravel elsewhere. The whole yard gets one answer, from the middle of its box, so that no line runs through it. */
export function yardClass(p: Polygon, built: BuiltShare): 'gravel' | 'asphalt' {
  let [e0, n0, e1, n1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [e, n] of p[0]!) [e0, n0, e1, n1] = [Math.min(e0, e), Math.min(n0, n), Math.max(e1, e), Math.max(n1, n)];
  return built((e0 + e1) / 2, (n0 + n1) / 2) < TOWN ? 'gravel' : 'asphalt';
}

const CELL = 16;

/**
 * Where the area of a road in the survey is asphalt: near the line of a paved
 * road, and everywhere in a town (squares). `lines`: the paved roads on the
 * ground, flat E, N, H.
 */
export function pavedRoadArea(lines: Iterable<readonly number[]>, built: BuiltShare): (e: number, n: number) => boolean {
  const cells = new Map<string, number[][]>();
  for (const l of lines)
    for (let i = 0; i + 5 < l.length; i += 3) {
      const s = [l[i]!, l[i + 1]!, l[i + 3]!, l[i + 4]!];
      for (let x = Math.floor((Math.min(s[0]!, s[2]!) - ROAD_AREA_REACH) / CELL); x <= Math.floor((Math.max(s[0]!, s[2]!) + ROAD_AREA_REACH) / CELL); x++)
        for (let y = Math.floor((Math.min(s[1]!, s[3]!) - ROAD_AREA_REACH) / CELL); y <= Math.floor((Math.max(s[1]!, s[3]!) + ROAD_AREA_REACH) / CELL); y++) {
          const list = cells.get(`${x},${y}`);
          if (list) list.push(s);
          else cells.set(`${x},${y}`, [s]);
        }
    }
  const town = new Map<string, boolean>();
  return (e, n) => {
    const near = cells.get(`${Math.floor(e / CELL)},${Math.floor(n / CELL)}`);
    if (near)
      for (const [ae, an, be, bn] of near as [number, number, number, number][]) {
        const [de, dn] = [be - ae, bn - an];
        const l2 = de * de + dn * dn;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((e - ae) * de + (n - an) * dn) / l2)) : 0;
        if (Math.hypot(e - ae - t * de, n - an - t * dn) <= ROAD_AREA_REACH) return true;
      }
    const key = `${Math.floor(e / 100)},${Math.floor(n / 100)}`;
    let t = town.get(key);
    if (t === undefined) town.set(key, (t = built(e, n) >= TOWN));
    return t;
  };
}
