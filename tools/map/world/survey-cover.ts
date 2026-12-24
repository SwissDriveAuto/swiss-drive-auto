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
    // (in an order that is the same in every tile and cut: areas of two files can overlap at the edge of a canton)
    areas: (rect) =>
      (featuresInRect(file, 'cover', ['kind'], rect) as { kind: CoverKind; geom: Uint8Array }[])
        .sort((a, b) => Buffer.compare(a.geom, b.geom))
        .flatMap(({ kind, geom }) => parseGpkg(geom).polygons.map((polygon) => ({ kind, polygon }))),
    covered: (e, n) => isCovered(coverage, e, n),
    built,
  };
}

/** A traffic island up to this size is of stone, a larger one is grass, m². */
export const STONE_ISLAND = 100;
/** A road decides about the areas of the survey up to this far from its line, m. */
export const ROAD_AREA_REACH = 15;

export const islandClass = (p: Polygon): 'gravel' | 'grass' => (p.reduce((s, r, i) => s + (i ? -1 : 1) * Math.abs(signedArea(r)), 0) > STONE_ISLAND ? 'grass' : 'gravel');

/** A yard is asphalt in a town, gravel elsewhere. The whole yard gets one answer, from the middle of its box, so that no line runs through it. */
export function yardClass(p: Polygon, built: BuiltShare): 'gravel' | 'asphalt' {
  let [e0, n0, e1, n1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [e, n] of p[0]!) [e0, n0, e1, n1] = [Math.min(e0, e), Math.min(n0, n), Math.max(e1, e), Math.max(n1, n)];
  return built((e0 + e1) / 2, (n0 + n1) / 2) < TOWN ? 'gravel' : 'asphalt';
}

/** The same for the paved ground beside a motorway: from its line over five lanes and as far again beside them, m. */
export const MOTORWAY_AREA_REACH = 25;

const CELL = 16;
/** What the survey shows this near to the edge of a bridge, m, is the bridge's (its pavement, its real width), unless a paved road on the ground is as near. */
const BRIDGE_BESIDE = 4;

/** A drawn road near the ground tile: its line (flat E, N, H) and half its width. */
export interface NearRoad {
  points: readonly number[];
  half: number;
  /** `above`: a paved road on a bridge or a deck. The others lie on the ground. */
  kind: 'paved' | 'unpaved' | 'above';
  /** A carriageway or a ramp of a motorway. */
  motorway?: boolean;
}

export interface RoadPlaces {
  /** Whether the area of a road in the survey is asphalt here. */
  asphalt: (e: number, n: number) => boolean;
  /** Whether the paved ground here is that of a motorway: it is the paved road on the ground whose edge is nearest. */
  tarmac: (e: number, n: number) => boolean;
  /** Whether a pavement of the survey here is that of a bridge: not on the ground. */
  above: (e: number, n: number) => boolean;
}

/**
 * What the areas of the survey are at a place, by the drawn roads around it.
 * The area of a road takes the surface of the road on the ground whose edge
 * is nearest; where none is near, it is asphalt in a town (squares). What
 * belongs to a bridge is not on the ground.
 */
export function roadPlaces(roads: Iterable<NearRoad>, built: BuiltShare): RoadPlaces {
  type Piece = readonly [ae: number, an: number, be: number, bn: number, half: number, kind: NearRoad['kind'], motorway: boolean];
  const cells = new Map<string, Piece[]>();
  const reachOf = (motorway: boolean): number => (motorway ? MOTORWAY_AREA_REACH : ROAD_AREA_REACH);
  for (const { points: l, half, kind, motorway = false } of roads) {
    const reach = reachOf(motorway);
    for (let i = 0; i + 5 < l.length; i += 3) {
      const s: Piece = [l[i]!, l[i + 1]!, l[i + 3]!, l[i + 4]!, half, kind, motorway];
      for (let x = Math.floor((Math.min(s[0], s[2]) - reach) / CELL); x <= Math.floor((Math.max(s[0], s[2]) + reach) / CELL); x++)
        for (let y = Math.floor((Math.min(s[1], s[3]) - reach) / CELL); y <= Math.floor((Math.max(s[1], s[3]) + reach) / CELL); y++) {
          const list = cells.get(`${x},${y}`);
          if (list) list.push(s);
          else cells.set(`${x},${y}`, [s]);
        }
    }
  }
  /** The distance to the nearest edge of each kind whose line is near, m; negative on the road. */
  const nearest = (e: number, n: number): Record<NearRoad['kind'] | 'motorway', number> => {
    const out = { paved: Infinity, unpaved: Infinity, above: Infinity, motorway: Infinity };
    for (const [ae, an, be, bn, half, kind, motorway] of cells.get(`${Math.floor(e / CELL)},${Math.floor(n / CELL)}`) ?? []) {
      const [de, dn] = [be - ae, bn - an];
      const l2 = de * de + dn * dn;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((e - ae) * de + (n - an) * dn) / l2)) : 0;
      const d = Math.hypot(e - ae - t * de, n - an - t * dn);
      if (d > reachOf(motorway)) continue;
      out[kind] = Math.min(out[kind], d - half);
      if (motorway && kind === 'paved') out.motorway = Math.min(out.motorway, d - half);
    }
    return out;
  };
  const town = new Map<string, boolean>();
  const inTown = (e: number, n: number): boolean => {
    const key = `${Math.floor(e / 100)},${Math.floor(n / 100)}`;
    let t = town.get(key);
    if (t === undefined) town.set(key, (t = built(e, n) >= TOWN));
    return t;
  };
  const ofBridge = ({ paved, above }: ReturnType<typeof nearest>): boolean => above <= BRIDGE_BESIDE && paved > BRIDGE_BESIDE;
  return {
    asphalt: (e, n) => {
      const near = nearest(e, n);
      if (ofBridge(near)) return false;
      return near.paved < Infinity || near.unpaved < Infinity ? near.paved <= near.unpaved : inTown(e, n);
    },
    tarmac: (e, n) => {
      const near = nearest(e, n);
      return near.motorway < Infinity && near.motorway <= Math.min(near.paved, near.unpaved) && !ofBridge(near);
    },
    above: (e, n) => ofBridge(nearest(e, n)),
  };
}
