/**
 * The ground layer of a world package: land cover from swissTLM3D painted
 * into a small image per terrain tile (format in ground-format.ts).
 *
 * The classes are painted into a grid of samples four times finer than the
 * image (polygons filled by scanline, lines drawn as strips of their width),
 * later classes over earlier ones; each image pixel then holds the share of
 * each surface among its 16 samples, so thin roads and streams fade instead
 * of breaking up in the coarse tiles. Order (later wins): ground around
 * buildings, pavements of town streets (../pavements.ts), paved yards of the survey, special areas, wetland, forest, scree and rock, snow and ice,
 * water areas, squares, pedestrian areas and parking of OpenStreetMap where the survey has no data (not over water), paved runways, aprons and platforms, road areas, pavements and traffic islands of the survey (survey-cover.ts; not over water),
 * streams, tracks and paths, paved roads.
 */
import { pad, pointsBox, rectsOverlap, type Polygon, type Rect } from '../../lib/geometry.ts';
import { pointInPolygon } from '../../house/geometry.ts';
import { featuresInRect, parseGpkg } from '../geopackage.ts';
import { goreAreas, mergeConnectors } from '../road-connectors.ts';
import { SHIFT_REACH, shiftCarriageways } from '../road-shift.ts';
import { laySlipLanes, SLIP_REACH } from '../slip-lanes.ts';
import { centreStreets } from '../street-shift.ts';
import { isStreet, partsOf, PAVEMENT_REACH, pavementAreas, ringsOf, stretchesOf, TOWN, type BuiltShare, type StreetAttributes } from '../pavements.ts';
import { centredRows, roadRowsInRect } from '../road-rows.ts';
import { classifyRoad, ROAD_COLUMNS, sourceOf, type RoadAttributes, type RoadLine } from '../roads.ts';
import { ROAD_SHOULDERS } from '../types.ts';
import type { MappedArea, RoadAttributes as OsmAttributes } from '../../osm-additions/format.ts';
import type { CoverKind, RoadWidth } from '../../survey/format.ts';
import { islandClass, MOTORWAY_AREA_REACH, roadPlaces, yardClass, type NearRoad, type SurveyCover } from './survey-cover.ts';
import { CLEARANCE_MAX, CLEARANCE_MAX_PIXEL, DIRECTIONS, encodeClearance, GROUND_CHANNELS, GROUND_CLASS_IDS, GROUND_CLASSES, type GroundClass, type GroundTile } from './ground-format.ts';
import { FROM_WALL, rowsAt, type PlotMap } from './vineyards.ts';

/** swissTLM3D land cover (`tlm_bb_bodenbedeckung.objektart`) to ground classes; anything else stays grass. */
export const LAND_COVER: Readonly<Record<string, GroundClass>> = {
  Wald: 'forest',
  'Wald offen': 'openForest',
  Gebueschwald: 'shrubForest',
  Gehoelzflaeche: 'copse',
  Fels: 'rock',
  'Fels locker': 'sparseRock',
  Felsbloecke: 'boulders',
  'Felsbloecke locker': 'sparseBoulders',
  Lockergestein: 'scree',
  'Lockergestein locker': 'sparseScree',
  Gletscher: 'snow',
  'Schneefeld Toteis': 'snow',
  'Stehende Gewaesser': 'water',
  Fliessgewaesser: 'water',
  Feuchtgebiet: 'wetland',
};

/** Areas (`tlm_areale_*`) with a hard or bare surface, painted before the land cover. */
export const AREAS: Readonly<Record<string, Readonly<Record<string, GroundClass>>>> = {
  tlm_areale_verkehrsareal: {
    'Oeffentliches Parkplatzareal': 'asphalt',
    'Privates Parkplatzareal': 'asphalt',
    'Privates Fahrareal': 'asphalt',
    Rastplatzareal: 'asphalt',
    Verkehrsflaeche: 'asphalt',
    Gleisareal: 'gravel',
  },
  tlm_areale_nutzungsareal: { Abbauareal: 'scree', Deponieareal: 'gravel' },
};

/**
 * Paved traffic structures (`tlm_bauten_verkehrsbaute_ply`), painted after the land cover, so a copse,
 * wetland or forest polygon reaching over their edge does not put grass or trees on the pavement: the
 * paved runways (Hartbelagpiste), taxiways and aprons (Rollfeld Hartbelag) of airports, without the slabs of
 * a pavement, and the railway platforms (Perron). The airport areas themselves (Flughafenareal and the like) stay grass, as they hold
 * the lawns between the runways, and so do grass runways and taxiways.
 */
export const PAVED_STRUCTURES: Readonly<Record<string, Readonly<Record<string, GroundClass>>>> = {
  tlm_bauten_verkehrsbaute_ply: { Hartbelagpiste: 'tarmac', 'Rollfeld Hartbelag': 'tarmac', Perron: 'asphalt' },
};

/** Paint order of the land-cover classes (later over earlier). */
const COVER_ORDER: readonly GroundClass[] = ['wetland', 'copse', 'shrubForest', 'openForest', 'forest', 'sparseScree', 'scree', 'sparseBoulders', 'boulders', 'sparseRock', 'rock', 'snow', 'water'];

/** Ground around a building: its plan rectangle widened by this much, m. */
export const BUILDING_MARGIN = 3;
/** Streams (lines) are drawn this wide, m, */
export const STREAM_WIDTH = 1.6;
/** but at least so many pixels of the image: the viewer draws near water where its share is over a half, and a narrower line falls below that wherever it lies on two pixels. */
const STREAM_PIXELS = 1.25;
/** The coarsest image in which streams are widened, m per pixel: in a coarser one, seen from more than about 500 m, they fade out. */
const STREAM_FINE = 4;
/** Samples per image pixel side. */
const SUPERSAMPLE = 4;

/** The strip between two carriageways is looked for this far beside the edge of the left lane, m, */
const MEDIAN_REACH = 8;
/** at places this far apart along the road, m. */
const MEDIAN_STEP = 1;
/** Pixels of the image across which a strip keeps straight edges; a narrower one that runs at an angle breaks up into beads. */
const MEDIAN_PIXELS = 3;
/** The coarsest image in which strips are widened, m per pixel. */
const MEDIAN_FINE = 2.5;

const CLASS_INDEX = new Map(GROUND_CLASS_IDS.map((c, i) => [c, i]));
/** Classes under a closed canopy: a footpath through them stays mostly hidden. */
const FORESTED = new Set((['forest', 'shrubForest', 'copse'] as const).map((c) => CLASS_INDEX.get(c)!));
/** Unpaved roads narrower than this run under the trees where they cross a forest, m. */
const PATH_WIDTH = 3;

/** A grid of class samples over a rectangle (row 0 at the north), painted by polygons and lines. */
export class ClassRaster {
  readonly rect: Rect;
  readonly size: number;
  readonly step: number;
  readonly data: Uint8Array;
  private readonly rows: number[][];

  constructor(rect: Rect, size: number) {
    this.rect = rect;
    this.size = size;
    this.step = (rect.maxE - rect.minE) / size;
    this.data = new Uint8Array(size * size);
    this.rows = Array.from({ length: size }, () => []);
  }

  /** Fills a polygon (outer ring and holes, flat [E, N, …], even–odd) with `cls`; over forest with `underTrees` when given; not where `skip` says so. */
  fillPolygon(rings: readonly (readonly number[])[], cls: GroundClass, underTrees?: GroundClass, skip?: (e: number, n: number) => boolean): void {
    const value = CLASS_INDEX.get(cls)!;
    const under = underTrees ? CLASS_INDEX.get(underTrees)! : value;
    const { rect, step, size, rows } = this;
    let r0 = size;
    let r1 = -1;
    for (const ring of rings) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        // sample space: column and row of sample centres
        const x0 = (ring[i * 2]! - rect.minE) / step - 0.5;
        const y0 = (rect.maxN - ring[i * 2 + 1]!) / step - 0.5;
        const x1 = (ring[j * 2]! - rect.minE) / step - 0.5;
        const y1 = (rect.maxN - ring[j * 2 + 1]!) / step - 0.5;
        if (y0 === y1) continue;
        const lo = Math.max(0, Math.ceil(Math.min(y0, y1)));
        const hi = Math.min(size - 1, Math.ceil(Math.max(y0, y1)) - 1);
        const k = (x1 - x0) / (y1 - y0);
        for (let r = lo; r <= hi; r++) rows[r]!.push(x0 + (r - y0) * k);
        if (lo <= hi) {
          r0 = Math.min(r0, lo);
          r1 = Math.max(r1, hi);
        }
      }
    }
    for (let r = r0; r <= r1; r++) {
      const xs = rows[r]!;
      if (xs.length < 2) {
        xs.length = 0;
        continue;
      }
      xs.sort((a, b) => a - b);
      const base = r * size;
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const c0 = Math.max(0, Math.ceil(xs[i]!));
        const c1 = Math.min(size - 1, Math.ceil(xs[i + 1]!) - 1);
        if (c1 < c0) continue;
        if (skip) {
          const n = rect.maxN - (r + 0.5) * step;
          for (let c = c0; c <= c1; c++) if (!skip(rect.minE + (c + 0.5) * step, n)) this.data[base + c] = value;
        } else if (under === value) this.data.fill(value, base + c0, base + c1 + 1);
        else for (let c = base + c0; c <= base + c1; c++) this.data[c] = FORESTED.has(this.data[c]!) ? under : value;
      }
      xs.length = 0;
    }
  }

  /** The class at a place inside the grid. */
  classAt(e: number, n: number): GroundClass {
    return GROUND_CLASS_IDS[this.data[Math.floor((this.rect.maxN - n) / this.step) * this.size + Math.floor((e - this.rect.minE) / this.step)]!]!;
  }

  /** Draws a polyline (flat, `stride` numbers per point, E and N first) as strips `width` wide, each segment lengthened by half the width at both ends so joints are covered. */
  strokeLine(points: readonly number[], stride: number, width: number, cls: GroundClass, underTrees?: GroundClass, skip?: (e: number, n: number) => boolean): void {
    const h = width / 2;
    const n = points.length / stride;
    for (let i = 0; i + 1 < n; i++) {
      const ae = points[i * stride]!;
      const an = points[i * stride + 1]!;
      const be = points[(i + 1) * stride]!;
      const bn = points[(i + 1) * stride + 1]!;
      const l = Math.hypot(be - ae, bn - an);
      if (l < 1e-6) continue;
      const ue = ((be - ae) / l) * h;
      const un = ((bn - an) / l) * h;
      // corners: back-left, front-left, front-right, back-right
      this.fillPolygon([[ae - ue - un, an - un + ue, be + ue - un, bn + un + ue, be + ue + un, bn + un - ue, ae - ue + un, an - un - ue]], cls, underTrees, skip);
    }
  }

  /** Per pixel of `size / factor`, the share of its samples that are grass, or a wood's floor, in one of these polygons; undefined for none. */
  lawn(polygons: readonly Polygon[], factor: number): Uint8Array | undefined {
    const mown = new ClassRaster(this.rect, this.size);
    for (const p of polygons) mown.fillPolygon(flatRings(p), 'asphalt');
    const out = this.size / factor;
    const lawn = new Uint8Array(out * out);
    const grass = CLASS_INDEX.get('grass')!;
    const count = new Uint16Array(out * out);
    for (let k = 0; k < this.data.length; k++) if (mown.data[k] && (this.data[k] === grass || FORESTED.has(this.data[k]!))) count[Math.floor(Math.floor(k / this.size) / factor) * out + Math.floor((k % this.size) / factor)]!++;
    for (let i = 0; i < lawn.length; i++) lawn[i] = Math.round((count[i]! / factor ** 2) * 255);
    return lawn.some(Boolean) ? lawn : undefined;
  }

  /**
   * Per pixel of `size / factor`, the share of its samples that are grass in one of these vineyards and not marked in
   * `off`, then the direction of the rows that most of them have (ground-format.ts); undefined for none.
   */
  vines(maps: readonly PlotMap[], off: ClassRaster, factor: number): Uint8Array | undefined {
    const out = this.size / factor;
    const vines = new Uint8Array(2 * out * out);
    const grass = CLASS_INDEX.get('grass')!;
    const count = new Uint8Array(DIRECTIONS);
    const { rect, step } = this;
    const side = step * factor;
    const boxes = maps.map((m) => ({ m, x0: (m.minE - rect.minE) / side - 1, x1: (m.minE + m.cols - rect.minE) / side, y0: (rect.maxN - m.maxN) / side - 1, y1: (rect.maxN - m.maxN + m.rows) / side }));
    for (let py = 0; py < out; py++)
      for (let px = 0; px < out; px++) {
        const here = boxes.filter((b) => px >= b.x0 && px <= b.x1 && py >= b.y0 && py <= b.y1);
        if (!here.length) continue;
        let [all, most, best] = [0, 0, 0];
        for (let sy = 0; sy < factor; sy++)
          for (let sx = 0; sx < factor; sx++) {
            const [r, c] = [py * factor + sy, px * factor + sx];
            const k = r * this.size + c;
            if (this.data[k] !== grass || off.data[k]) continue;
            let q: number | undefined;
            for (const { m } of here) if ((q = rowsAt(m, rect.minE + (c + 0.5) * step, rect.maxN - (r + 0.5) * step)) !== undefined) break;
            if (q === undefined) continue;
            all++;
            if (++count[q]! > most) [most, best] = [count[q]!, q];
          }
        count.fill(0);
        vines[py * out + px] = Math.round((all / factor ** 2) * 255);
        vines[out * out + py * out + px] = best;
      }
    return vines.some(Boolean) ? vines : undefined;
  }

  /** The image: per pixel of `size / factor`, the share of each channel among its samples, as planes A and B. */
  shares(factor: number): { a: Uint8Array; b: Uint8Array } {
    const out = this.size / factor;
    const a = new Uint8Array(out * out * 4);
    const b = new Uint8Array(out * out * 4);
    const table = GROUND_CLASS_IDS.map((c) => GROUND_CHANNELS.map((ch) => ((GROUND_CLASSES[c] as Partial<Record<string, number>>)[ch] ?? 0) * 255));
    const sum = new Float64Array(8);
    const n = factor * factor;
    for (let py = 0; py < out; py++)
      for (let px = 0; px < out; px++) {
        sum.fill(0);
        for (let sy = 0; sy < factor; sy++) {
          const row = (py * factor + sy) * this.size + px * factor;
          for (let sx = 0; sx < factor; sx++) {
            const w = table[this.data[row + sx]!]!;
            for (let k = 0; k < 8; k++) sum[k]! += w[k]!;
          }
        }
        const o = (py * out + px) * 4;
        for (let k = 0; k < 4; k++) {
          a[o + k] = Math.round(sum[k]! / n);
          b[o + k] = Math.round(sum[k + 4]! / n);
        }
      }
    return { a, b };
  }
}

/**
 * Widens the narrow unpaved strip left of each divided carriageway (the bank or the green between the two) to
 * `least` m around its middle, over the edges of the paving. Where there is no such strip, nothing changes.
 */
export function widenMedians(raster: ClassRaster, roads: Iterable<{ points: readonly number[]; width: number }>, least: number): void {
  const { rect } = raster;
  const inside = (e: number, n: number): boolean => e >= rect.minE && e < rect.maxE && n > rect.minN && n <= rect.maxN;
  const strips: { ring: number[]; cls: GroundClass }[] = [];
  for (const { points, width } of roads) {
    let before: { a: [number, number]; b: [number, number]; cls: GroundClass } | undefined;
    for (let i = 0; i + 5 < points.length; i += 3) {
      const [ae, an, be, bn] = [points[i]!, points[i + 1]!, points[i + 3]!, points[i + 4]!];
      const l = Math.hypot(be - ae, bn - an);
      if (l < 1e-6) continue;
      const [le, ln] = [-(bn - an) / l, (be - ae) / l];
      const steps = Math.max(1, Math.round(l / MEDIAN_STEP));
      for (let k = 0; k < steps; k++) {
        const [e, n] = [ae + ((be - ae) * k) / steps, an + ((bn - an) * k) / steps];
        // from the paving at the edge of the lane over the strip to the next paving
        let from: number | undefined;
        let to: number | undefined;
        for (let u = width / 2 - raster.step; u <= width / 2 + MEDIAN_REACH; u += raster.step) {
          const [pe, pn] = [e + le * u, n + ln * u];
          if (!inside(pe, pn)) break;
          const cls = raster.classAt(pe, pn);
          const paved = cls === 'asphalt' || cls === 'gravel' || cls === 'tarmac';
          if (from === undefined && !paved) from = u;
          else if (from !== undefined && paved) {
            to = u;
            break;
          }
        }
        if (from === undefined || to === undefined || to - from >= least) {
          before = undefined;
          continue;
        }
        const mid = (from + to - raster.step) / 2;
        const at = (u: number): [number, number] => [e + le * u, n + ln * u];
        const now = { a: at(mid - least / 2), b: at(mid + least / 2), cls: raster.classAt(...at(mid)) };
        if (before && now.cls !== 'water') strips.push({ ring: [...before.a, ...now.a, ...now.b, ...before.b], cls: now.cls });
        before = now;
      }
    }
  }
  for (const { ring, cls } of strips) raster.fillPolygon([ring], cls);
}

/** A building's plan rectangle (LV95 corners), as in the far-box cache. */
export interface PlanRect {
  /** Four corners, flat [E, N, …]. */
  c: number[];
}

/** Widens a rectangle given by its four corners by `m` on every side. */
/** A polygon's rings as flat [E, N, E, N, …] lists (ClassRaster's form). */
const flatRings = (p: Polygon): number[][] => p.map((r) => r.flat());

export function widenRect(c: readonly number[], m: number): number[] {
  const ce = (c[0]! + c[2]! + c[4]! + c[6]!) / 4;
  const cn = (c[1]! + c[3]! + c[5]! + c[7]!) / 4;
  const out: number[] = [];
  for (let k = 0; k < 4; k++) {
    const e = c[k * 2]!;
    const n = c[k * 2 + 1]!;
    // along both edges that meet at this corner
    const pe = c[((k + 3) % 4) * 2]!;
    const pn = c[((k + 3) % 4) * 2 + 1]!;
    const ne = c[((k + 1) % 4) * 2]!;
    const nn = c[((k + 1) % 4) * 2 + 1]!;
    const l1 = Math.hypot(e - pe, n - pn) || 1;
    const l2 = Math.hypot(e - ne, n - nn) || 1;
    let de = ((e - pe) / l1 + (e - ne) / l2) * m;
    let dn = ((n - pn) / l1 + (n - nn) / l2) * m;
    if (!Number.isFinite(de + dn) || (de === 0 && dn === 0)) {
      const d = Math.hypot(e - ce, n - cn) || 1;
      de = ((e - ce) / d) * m * Math.SQRT2;
      dn = ((n - cn) / d) * m * Math.SQRT2;
    }
    out.push(e + de, n + dn);
  }
  return out;
}

export interface GroundSources {
  /** The swissTLM3D GeoPackage (unzipped), if any. */
  gpkg?: string;
  /** Plan rectangles of the buildings near the tile. */
  buildings: readonly PlanRect[];
  /** How much of the land around a place is built over (../pavements.ts). With it the ground around the houses of a town is paved; elsewhere, and without it, it is gravel. */
  built?: BuiltShare;
  /** The widths measured in the cadastral survey (tools/survey), by the `uuid` of the lines. */
  widths?: ReadonlyMap<string, RoadWidth>;
  /** What OpenStreetMap says about the lanes and widths of the roads, by the same `uuid`. */
  lanes?: ReadonlyMap<string, OsmAttributes>;
  /** Pavements by the rule (../pavements.ts), where no other source says what lies beside the streets; without it, none. */
  pavements?: {
    built: BuiltShare;
    /** The roads on bridges and decks near the tile, as the road network draws them: also where the data marks no bridge. */
    decks?: readonly (readonly (readonly [number, number])[])[];
    /** Whether another source decides at a place: the rule paints nothing there. */
    decided?: (e: number, n: number) => boolean;
  };
  /** The areas of the cadastral survey; where it has data, it decides what lies beside the streets, and around the buildings. */
  survey?: SurveyCover;
  /** The areas of OpenStreetMap: they count where the survey does not decide, before the rule for pavements. */
  areas?: readonly MappedArea[];
  /** The ground of the public parks: its grass is a lawn. */
  parks?: readonly Polygon[];
  /** The plots of the vineyards in it. */
  vineyards?: readonly PlotMap[];
  /** The walls of the cadastral survey (e, n, …): no vine stands on them. */
  walls?: readonly (readonly number[])[];
  /** Read the single trees too (the finest tiles). */
  trees: boolean;
}

export interface GroundStats {
  polygons: number;
  /** Areas of OpenStreetMap. */
  osm?: number;
  lines: number;
  buildings: number;
  trees: number;
  /** Single trees moved off a road or path, and dropped (in the middle of one). */
  nudged: number;
  dropped: number;
}

/** Vines keep this far from a building and from the shoulder of a road or a path, m. */
export const VINES_OFF = 1;
/** Roads narrower than this are paths: trees keep only their trunk off them (the canopy may close over a footpath), m. */
export const NARROW_PATH = 2;

/** A drawn road or path for the clearance: its line (flat E, N, H, already moved to the carriageway) and half-widths. */
export interface ClearLine {
  points: readonly number[];
  /** Half the carriageway, m. */
  hw: number;
  /** Half the drawn width with the shoulders, m. */
  ext: number;
  narrow: boolean;
}

/** An area that counts as road for the clearance; `counts`: only where it says so. */
export interface ClearArea {
  polygon: Polygon;
  counts?: (e: number, n: number) => boolean;
}

/** Distance from (e, n) to segment a–b. */
function segmentDistance(e: number, n: number, ae: number, an: number, be: number, bn: number): { d: number; t: number } {
  const de = be - ae;
  const dn = bn - an;
  const l2 = de * de + dn * dn;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((e - ae) * de + (n - an) * dn) / l2)) : 0;
  return { d: Math.hypot(e - ae - t * de, n - an - t * dn), t };
}

/**
 * The clearance plane of a tile (ground-format.ts): per pixel centre the
 * distance to the edge of the nearest wide road (with its shoulders) or
 * building plan rectangle, and to the edge of the nearest narrow path;
 * negative inside. The road areas and the islands of the survey count as wide
 * roads. Each line segment and rectangle updates only the pixels within the
 * stored range of it.
 */
export function clearanceField(rect: Rect, size: number, lines: readonly ClearLine[], buildings: readonly PlanRect[], areas: readonly ClearArea[] = []): Uint8Array {
  const step = (rect.maxE - rect.minE) / size;
  const field = [new Float32Array(size * size).fill(CLEARANCE_MAX), new Float32Array(size * size).fill(CLEARANCE_MAX)];
  /** Pixels whose centres lie in [e0, e1] × [n0, n1]. */
  const each = (e0: number, n0: number, e1: number, n1: number, f: (k: number, e: number, n: number) => void) => {
    const c0 = Math.max(0, Math.ceil((e0 - rect.minE) / step - 0.5));
    const c1 = Math.min(size - 1, Math.floor((e1 - rect.minE) / step - 0.5));
    const r0 = Math.max(0, Math.ceil((rect.maxN - n1) / step - 0.5));
    const r1 = Math.min(size - 1, Math.floor((rect.maxN - n0) / step - 0.5));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) f(r * size + c, rect.minE + (c + 0.5) * step, rect.maxN - (r + 0.5) * step);
  };
  for (const l of lines) {
    const out = field[l.narrow ? 1 : 0]!;
    const reach = l.ext + CLEARANCE_MAX;
    const p = l.points;
    for (let i = 0; i + 5 < p.length; i += 3) {
      const ae = p[i]!;
      const an = p[i + 1]!;
      const be = p[i + 3]!;
      const bn = p[i + 4]!;
      each(Math.min(ae, be) - reach, Math.min(an, bn) - reach, Math.max(ae, be) + reach, Math.max(an, bn) + reach, (k, e, n) => {
        const d = segmentDistance(e, n, ae, an, be, bn).d - l.ext;
        if (d < out[k]!) out[k] = d;
      });
    }
  }
  const roads = field[0]!;
  for (const b of buildings) {
    const c = b.c;
    const es = [c[0]!, c[2]!, c[4]!, c[6]!];
    const ns = [c[1]!, c[3]!, c[5]!, c[7]!];
    each(Math.min(...es) - CLEARANCE_MAX, Math.min(...ns) - CLEARANCE_MAX, Math.max(...es) + CLEARANCE_MAX, Math.max(...ns) + CLEARANCE_MAX, (k, e, n) => {
      let d = Infinity;
      let pos = 0;
      let neg = 0;
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        d = Math.min(d, segmentDistance(e, n, es[i]!, ns[i]!, es[j]!, ns[j]!).d);
        const cross = (es[j]! - es[i]!) * (n - ns[i]!) - (ns[j]! - ns[i]!) * (e - es[i]!);
        if (cross > 0) pos++;
        else if (cross < 0) neg++;
      }
      // inside the convex rectangle (either winding): negative
      if (pos === 0 || neg === 0) d = -d;
      if (d < roads[k]!) roads[k] = d;
    });
  }
  for (const { polygon, counts } of areas) {
    for (const ring of polygon)
      for (let i = 0; i + 1 < ring.length; i++) {
        const [[ae, an], [be, bn]] = [ring[i]!, ring[i + 1]!];
        // in pieces, as only a part of a long edge may count
        const n = Math.max(1, Math.ceil(Math.hypot(be - ae, bn - an) / 10));
        for (let k = 0; k < n; k++) {
          const at = (t: number): [number, number] => [ae + ((be - ae) * t) / n, an + ((bn - an) * t) / n];
          const [[pe, pn], [qe, qn]] = [at(k), at(k + 1)];
          if (Math.max(pe, qe) < rect.minE - CLEARANCE_MAX || Math.min(pe, qe) > rect.maxE + CLEARANCE_MAX || Math.max(pn, qn) < rect.minN - CLEARANCE_MAX || Math.min(pn, qn) > rect.maxN + CLEARANCE_MAX || (counts && !counts((pe + qe) / 2, (pn + qn) / 2))) continue;
          each(Math.min(pe, qe) - CLEARANCE_MAX, Math.min(pn, qn) - CLEARANCE_MAX, Math.max(pe, qe) + CLEARANCE_MAX, Math.max(pn, qn) + CLEARANCE_MAX, (p, e, m) => {
            const d = segmentDistance(e, m, pe, pn, qe, qn).d;
            if (d < roads[p]!) roads[p] = d;
          });
        }
      }
  }
  // inside an area: as deep as its nearest edge (an edge between two areas counts too: there it is 0)
  if (areas.length) {
    const inside = new ClassRaster(rect, size);
    for (const { polygon, counts } of areas) inside.fillPolygon(flatRings(polygon), 'asphalt', undefined, counts && ((e, n) => !counts(e, n)));
    for (let k = 0; k < size * size; k++) if (inside.data[k] && roads[k]! > 0) roads[k] = -roads[k]!;
  }
  const outBytes = new Uint8Array(size * size * 2);
  for (let k = 0; k < size * size; k++) {
    outBytes[k * 2] = encodeClearance(field[0]![k]!);
    outBytes[k * 2 + 1] = encodeClearance(field[1]![k]!);
  }
  return outBytes;
}

/** A mapped tree's trunk is in a carriageway when its centre is closer than this to the edge, m. */
const TRUNK = 0.4;
/** A tree in a carriageway is moved this far beyond its edge… */
const NUDGE_CLEAR = 0.6;
/** …unless that takes more than this (it stands in the middle of the road: dropped), m. */
const NUDGE_MAX = 2;

/**
 * Keeps a mapped single tree out of the carriageways (they are real trees,
 * so only one whose trunk stands on a road or path moves): the position, moved
 * to just beyond the nearest edge, or undefined when that is too far or lands
 * on another road.
 */
export function nudgeTree(e: number, n: number, lines: readonly ClearLine[]): [number, number] | undefined {
  const nearest = (pe: number, pn: number) => {
    let best = { gap: Infinity, ae: 0, an: 0, be: 0, bn: 0, t: 0, hw: 0 };
    for (const l of lines) {
      const p = l.points;
      for (let i = 0; i + 5 < p.length; i += 3) {
        const s = segmentDistance(pe, pn, p[i]!, p[i + 1]!, p[i + 3]!, p[i + 4]!);
        if (s.d - l.hw < best.gap) best = { gap: s.d - l.hw, ae: p[i]!, an: p[i + 1]!, be: p[i + 3]!, bn: p[i + 4]!, t: s.t, hw: l.hw };
      }
    }
    return best;
  };
  const b = nearest(e, n);
  if (b.gap >= TRUNK) return [e, n];
  const ce = b.ae + (b.be - b.ae) * b.t;
  const cn = b.an + (b.bn - b.an) * b.t;
  let ue = e - ce;
  let un = n - cn;
  let l = Math.hypot(ue, un);
  if (l < 1e-6) {
    // on the centreline: to the segment's right
    const se = b.be - b.ae;
    const sn = b.bn - b.an;
    const sl = Math.hypot(se, sn) || 1;
    ue = sn / sl;
    un = -se / sl;
    l = 1;
  } else {
    ue /= l;
    un /= l;
  }
  const want = b.hw + NUDGE_CLEAR;
  if (want - l > NUDGE_MAX) return undefined;
  const out: [number, number] = [ce + ue * want, cn + un * want];
  return nearest(out[0], out[1]).gap >= TRUNK ? out : undefined;
}

/** The ground image of one tile (and its single trees), from swissTLM3D and the buildings. */
export function groundTile(rect: Rect, size: number, src: GroundSources): { tile: GroundTile; stats: GroundStats } {
  const raster = new ClassRaster(rect, size * SUPERSAMPLE);
  const stats: GroundStats = { polygons: 0, lines: 0, buildings: 0, trees: 0, nudged: 0, dropped: 0 };
  const withClearance = (rect.maxE - rect.minE) / size <= CLEARANCE_MAX_PIXEL;
  const clearLines: ClearLine[] = [];
  const clearAreas: ClearArea[] = [];
  const survey = src.survey;
  // a little margin: strips and polygons reaching in from outside
  const q: Rect = { minE: rect.minE - 20, minN: rect.minN - 20, maxE: rect.maxE + 20, maxN: rect.maxN + 20 };
  for (const b of src.buildings) {
    // the same test as for yards (survey-cover.ts)
    const town = src.built !== undefined && src.built((b.c[0]! + b.c[4]!) / 2, (b.c[1]! + b.c[5]!) / 2) >= TOWN;
    raster.fillPolygon([widenRect(b.c, BUILDING_MARGIN)], town ? 'asphalt' : 'gravel', undefined, survey?.covered);
    stats.buildings++;
  }
  const gpkg = src.gpkg;
  const trees: number[] = [];
  if (gpkg) {
    // tables missing from the GeoPackage give no rows
    const rows = (name: string, columns: string[], r: Rect) => featuresInRect(gpkg, name, columns, r, 'geom', { optional: true });
    const roadRows = (columns: string[], r: Rect) => roadRowsInRect(gpkg, columns, r, { optional: true, ...(src.widths ? { widths: src.widths } : {}) });
    const known = { ...(src.widths ? { widths: src.widths } : {}), ...(src.lanes ? { lanes: src.lanes } : {}) };
    const paintAreas = (tables: typeof AREAS) => {
      for (const [name, classes] of Object.entries(tables))
        for (const row of rows(name, ['objektart'], q)) {
          const cls = classes[row.objektart as string];
          if (!cls || !(row.geom instanceof Uint8Array)) continue;
          for (const p of parseGpkg(row.geom).polygons) {
            raster.fillPolygon(flatRings(p), cls);
            stats.polygons++;
          }
        }
    };
    if (src.pavements) {
      const { built, decks = [] } = src.pavements;
      const decided = src.pavements.decided ?? survey?.covered;
      const rowsIn = (r: Rect) => roadRows([...ROAD_COLUMNS, 'verkehrsbeschraenkung', 'uuid'], r);
      // (all that decides about a place in the tile, so the tile beside it finds the same)
      const streets = centredRows(rowsIn, pad(rect, PAVEMENT_REACH), known).map(({ row, lines }) => ({ a: row as unknown as RoadAttributes & StreetAttributes, lines }));
      // the line of one carriageway, or of a roundabout, has the other one, or the island, on its left
      const oneSided = (a: RoadAttributes): boolean => a.richtungsgetrennt === 'Wahr' || a.kreisel === 'Wahr';
      const key = (e: number, n: number): string => `${Math.round(e * 10)},${Math.round(n * 10)}`;
      const oneSidedEnds = new Set(streets.flatMap(({ a, lines }) => (oneSided(a) ? lines.flatMap((l) => [key(l[0]!, l[1]!), key(l[l.length - 3]!, l[l.length - 2]!)]) : [])));
      // the island of a roundabout, all of it: a street may meet the ring between its ends or at a small angle
      const ringLines = (rows: readonly Record<string, unknown>[]) => rows.flatMap((row) => (row.kreisel === 'Wahr' && row.geom instanceof Uint8Array ? parseGpkg(row.geom).lines : []));
      const islands = ringsOf(streets.flatMap(({ a, lines }) => (a.kreisel === 'Wahr' ? lines : [])), (e, n) => ringLines(rowsIn({ minE: e - 0.1, minN: n - 0.1, maxE: e + 0.1, maxN: n + 0.1 })));
      const skip = islands.length ? (e: number, n: number): boolean => !!decided?.(e, n) || islands.some((ring) => pointInPolygon([e, n], ring)) : decided;
      for (const { a, lines } of streets) {
        const c = isStreet(a) ? classifyRoad(a, known) : 'other';
        if (typeof c === 'string') continue;
        const how = oneSided(a) ? { rightOnly: true } : { stops: (e: number, n: number) => oneSidedEnds.has(key(e, n)) };
        for (const l of lines) for (const p of pavementAreas(l, c.width, built, { ...how, without: stretchesOf(l, decks) })) raster.fillPolygon(flatRings(p), 'asphalt', undefined, skip);
      }
    }
    // the clearance reaches further than the painting: what lies within its range
    const qc = withClearance ? pad(rect, 40) : q;
    const cover = survey?.areas(qc) ?? [];
    for (const { kind, polygon } of cover) if (kind === 'paved') raster.fillPolygon(flatRings(polygon), yardClass(polygon, survey!.built));
    paintAreas(AREAS);
    {
      const byClass = new Map<GroundClass, Polygon[]>();
      for (const row of rows('tlm_bb_bodenbedeckung', ['objektart'], q)) {
        const cls = LAND_COVER[row.objektart as string];
        if (!cls || !(row.geom instanceof Uint8Array)) continue;
        const list = byClass.get(cls) ?? [];
        list.push(...parseGpkg(row.geom).polygons);
        byClass.set(cls, list);
      }
      for (const cls of COVER_ORDER)
        for (const p of byClass.get(cls) ?? []) {
          raster.fillPolygon(flatRings(p), cls);
          stats.polygons++;
        }
    }
    if (src.areas) {
      const greens = src.areas.filter((a) => a.kind === 'green').flatMap((a) => a.polygons);
      const kept = (e: number, n: number): boolean => !!survey?.covered(e, n) || raster.classAt(e, n) === 'water' || greens.some((p) => pointInPolygon([e, n], p[0]!) && !p.slice(1).some((h) => pointInPolygon([e, n], h)));
      for (const { kind, gravel, polygons } of src.areas) {
        if (kind === 'green') continue;
        for (const p of polygons) raster.fillPolygon(flatRings(p), gravel ? 'gravel' : 'asphalt', undefined, kept);
        stats.osm = (stats.osm ?? 0) + 1;
      }
    }
    paintAreas(PAVED_STRUCTURES);
    // the roads as the road layer draws them: tunnels left out, bridges drawn, carriageways moved from their line to their middle
    let gores: [number, number][][] = [];
    const roadsNear = (r: Rect): RoadLine[] => {
      const linesIn = (of: Rect): RoadLine[] =>
        roadRows([...ROAD_COLUMNS, 'uuid'], of).flatMap((row) => {
          const c = row.geom instanceof Uint8Array ? classifyRoad(row as unknown as RoadAttributes, { tunnels: true, ...known }) : 'other';
          return typeof c === 'string' ? [] : parseGpkg(row.geom as Uint8Array).lines.map((points) => ({ ...c, ...sourceOf(row.uuid), points }));
        });
      let lines = linesIn(r);
      // where a carriageway lies depends on the roads it goes on in
      if (lines.some((l) => l.axisOffset !== 0 || l.leftEdge)) {
        const slips = src.lanes && lines.some((l) => l.markings === 'motorway');
        const { lines: laid } = laySlipLanes(linesIn(pad(r, SHIFT_REACH + (slips ? SLIP_REACH : 0))));
        const centred = centreStreets(laid);
        const shifted = shiftCarriageways(centred);
        // the ramps beside their gores, and the gores, which are no lines of the data
        const beside = laid.some((l) => l.gore) ? mergeConnectors(centred, shifted).tapers.filter((t) => t.gore) : [];
        gores = beside.flatMap((t) => goreAreas(t).map(({ corners }) => corners.map(({ p }) => p)));
        lines = [...shifted, ...beside.flatMap((t) => t.pieces)].filter((l) => rectsOverlap(pointsBox(l.points), r));
      }
      return lines.filter((l) => !l.tunnel);
    };
    let drawn: RoadLine[] | undefined;
    /** Whether a connector ties a road to a motorway: it is no road itself, so it has the ground of the one nearest to its middle. */
    let ofMotorway = (_: readonly number[]): boolean => false;
    if (survey && cover.length) {
      const near = roadsNear(pad(qc, MOTORWAY_AREA_REACH));
      drawn = near.filter((l) => rectsOverlap(pointsBox(l.points), qc));
      const decks = src.pavements?.decks ?? [];
      const places = roadPlaces(
        near.filter((l) => !l.connector).flatMap(({ points, width, surface, carried, motorway = false }) =>
          (carried ? [{ points, on: true }] : partsOf(points, stretchesOf(points, decks))).flatMap(({ points: part, on }): NearRoad[] => (on && surface !== 'paved' ? [] : [{ points: part, half: width / 2, kind: on ? 'above' : surface === 'paved' ? 'paved' : 'unpaved', motorway }])),
        ),
        survey.built,
      );
      ofMotorway = (p) => places.tarmac((p[0]! + p[p.length - 3]!) / 2, (p[1]! + p[p.length - 2]!) / 2);
      const water = (e: number, n: number): boolean => raster.classAt(e, n) === 'water';
      // (the survey has the runways and aprons of an airport as roads: they stay what they are)
      const airport = (e: number, n: number): boolean => raster.classAt(e, n) === 'tarmac';
      const paint = (wanted: CoverKind, cls: (p: Polygon) => GroundClass, not: (e: number, n: number) => boolean): void => {
        for (const { kind, polygon } of cover) if (kind === wanted) raster.fillPolygon(flatRings(polygon), cls(polygon), undefined, not);
      };
      paint('road', () => 'asphalt', (e, n) => !places.asphalt(e, n) || water(e, n) || airport(e, n));
      paint('pavement', () => 'asphalt', (e, n) => places.above(e, n) || water(e, n) || airport(e, n));
      // beside a motorway all of it is the asphalt of the road, also what counts as a yard or comes from swissTLM3D
      const slabs = (e: number, n: number): boolean => ['asphalt', 'gravel'].includes(raster.classAt(e, n)) && places.tarmac(e, n);
      for (const kind of ['road', 'pavement', 'paved'] as const) paint(kind, () => 'tarmac', (e, n) => !slabs(e, n));
      if (near.some((l) => l.motorway)) {
        const { minE, minN, maxE, maxN } = raster.rect;
        raster.fillPolygon([[minE, minN, maxE, minN, maxE, maxN, minE, maxN]], 'tarmac', undefined, (e, n) => raster.classAt(e, n) !== 'asphalt' || !places.tarmac(e, n));
      }
      paint('island', islandClass, water);
      if (withClearance) for (const { kind, polygon } of cover) if (kind === 'road' || kind === 'island') clearAreas.push(kind === 'road' ? { polygon, counts: places.asphalt } : { polygon });
    }
    const pixel = (rect.maxE - rect.minE) / size;
    const streamWidth = pixel <= STREAM_FINE ? Math.max(STREAM_WIDTH, STREAM_PIXELS * pixel) : STREAM_WIDTH;
    // (what is wider than the stream itself takes nothing from paving, yards and tracks beside it)
    const laidOut = (e: number, n: number): boolean => {
      const cls = raster.classAt(e, n);
      return cls === 'asphalt' || cls === 'gravel' || cls === 'tarmac';
    };
    for (const row of rows('tlm_gewaesser_fliessgewaesser', ['objektart', 'verlauf'], q)) {
        if (row.objektart !== 'Fliessgewaesser' || (row.verlauf !== 'Oberirdisch' && row.verlauf !== 'Wasserfall') || !(row.geom instanceof Uint8Array)) continue;
        for (const l of parseGpkg(row.geom).lines) {
          if (streamWidth > STREAM_WIDTH) raster.strokeLine(l, 3, streamWidth, 'water', undefined, laidOut);
          raster.strokeLine(l, 3, STREAM_WIDTH, 'water');
          stats.lines++;
        }
      }
    {
      const roads: { width: number; cls: GroundClass; points: number[] }[] = [];
      const divided: { points: number[]; width: number }[] = [];
      for (const { points, width, surface, leftEdge, carried, motorway, connector } of drawn ?? roadsNear(qc)) {
        if (leftEdge && !carried) divided.push({ points, width });
        roads.push({ width, cls: surface !== 'paved' ? 'gravel' : drawn && (motorway || (connector && ofMotorway(points))) ? 'tarmac' : 'asphalt', points });
        clearLines.push({ points, hw: width / 2, ext: width / 2 + ROAD_SHOULDERS[surface], narrow: width < NARROW_PATH });
      }
      // tracks and paths first, so paved roads win where they meet
      const last = ({ cls }: { cls: GroundClass }): number => Number(cls !== 'gravel');
      for (const r of roads.sort((a, b) => last(a) - last(b))) {
        raster.strokeLine(r.points, 3, r.width, r.cls, r.cls === 'gravel' && r.width < PATH_WIDTH ? 'forestPath' : undefined);
        stats.lines++;
      }
      for (const ring of gores) {
        raster.fillPolygon([ring.flat()], drawn ? 'tarmac' : 'asphalt');
        if (withClearance) clearAreas.push({ polygon: [ring] });
      }
      // (only what is seen from close by: in a coarser image the strip would cover the lanes)
      if (pixel <= MEDIAN_FINE) widenMedians(raster, divided, MEDIAN_PIXELS * pixel);
    }
    if (src.trees)
      for (const row of rows('tlm_bb_einzelbaum', [], rect)) {
        if (!(row.geom instanceof Uint8Array)) continue;
        for (let [e, n] of parseGpkg(row.geom).points) {
          if (e < rect.minE || e >= rect.maxE || n <= rect.minN || n > rect.maxN) continue;
          const at = nudgeTree(e, n, clearLines);
          if (!at) {
            stats.dropped++;
            continue;
          }
          if (at[0] !== e || at[1] !== n) stats.nudged++;
          [e, n] = at;
          if (e < rect.minE || e >= rect.maxE || n <= rect.minN || n > rect.maxN) continue;
          const side = rect.maxE - rect.minE;
          trees.push(Math.min(65535, Math.round(((e - rect.minE) / side) * 65536)), Math.min(65535, Math.round(((rect.maxN - n) / side) * 65536)));
        }
      }
  }
  stats.trees = trees.length / 2;
  const { a, b } = raster.shares(SUPERSAMPLE);
  const tile: GroundTile = { size, a, b, trees: Uint16Array.from(trees) };
  const lawn = src.parks?.length ? raster.lawn(src.parks, SUPERSAMPLE) : undefined;
  if (lawn) {
    tile.lawn = lawn;
    stats.osm = (stats.osm ?? 0) + 1;
  }
  if (src.vineyards?.length) {
    // no vine stands at a building or a wall, or beside what is drawn as a road or a path
    const off = new ClassRaster(rect, size * SUPERSAMPLE);
    for (const b of src.buildings) off.fillPolygon([widenRect(b.c, VINES_OFF)], 'asphalt');
    for (const l of clearLines) off.strokeLine(l.points, 3, 2 * (l.ext + VINES_OFF), 'asphalt');
    for (const w of src.walls ?? []) off.strokeLine(w, 2, 2 * FROM_WALL, 'asphalt');
    const vines = raster.vines(src.vineyards, off, SUPERSAMPLE);
    if (vines) tile.vines = vines;
  }
  if (withClearance) tile.clearance = clearanceField(rect, size, clearLines, src.buildings, clearAreas);
  return { tile, stats };
}
