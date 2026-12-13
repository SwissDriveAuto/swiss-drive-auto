/**
 * The ground layer of a world package: land cover from swissTLM3D painted
 * into a small image per terrain tile (format in ground-format.ts).
 *
 * The classes are painted into a grid of samples four times finer than the
 * image (polygons filled by scanline, lines drawn as strips of their width),
 * later classes over earlier ones; each image pixel then holds the share of
 * each surface among its 16 samples, so thin roads and streams fade instead
 * of breaking up in the coarse tiles. Order (later wins): ground around
 * buildings, special areas, wetland, forest, scree and rock, snow and ice,
 * water areas, streams, tracks and paths, paved roads.
 */
import type { Polygon, Rect } from '../../lib/geometry.ts';
import { featuresInRect, parseGpkg } from '../geopackage.ts';
import { classifyRoad, type RoadAttributes } from '../roads.ts';
import { GROUND_CHANNELS, GROUND_CLASS_IDS, GROUND_CLASSES, type GroundClass, type GroundTile } from './ground-format.ts';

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

/** Areas (`tlm_areale_*`) with a hard or bare surface. */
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

/** Paint order of the land-cover classes (later over earlier). */
const COVER_ORDER: readonly GroundClass[] = ['wetland', 'copse', 'shrubForest', 'openForest', 'forest', 'sparseScree', 'scree', 'sparseBoulders', 'boulders', 'sparseRock', 'rock', 'snow', 'water'];

/** Ground around a building: its plan rectangle widened by this much, m. */
export const BUILDING_MARGIN = 3;
/** Streams (lines) are drawn this wide, m. */
export const STREAM_WIDTH = 1.6;
/** Samples per image pixel side. */
const SUPERSAMPLE = 4;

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

  /** Fills a polygon (outer ring and holes, flat [E, N, …], even–odd) with `cls`; over forest with `underTrees` when given. */
  fillPolygon(rings: readonly (readonly number[])[], cls: GroundClass, underTrees?: GroundClass): void {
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
        if (under === value) this.data.fill(value, base + c0, base + c1 + 1);
        else for (let c = base + c0; c <= base + c1; c++) this.data[c] = FORESTED.has(this.data[c]!) ? under : value;
      }
      xs.length = 0;
    }
  }

  /** Draws a polyline (flat, `stride` numbers per point, E and N first) as strips `width` wide, each segment lengthened by half the width at both ends so joints are covered. */
  strokeLine(points: readonly number[], stride: number, width: number, cls: GroundClass, underTrees?: GroundClass): void {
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
      this.fillPolygon([[ae - ue - un, an - un + ue, be + ue - un, bn + un + ue, be + ue + un, bn + un - ue, ae - ue + un, an - un - ue]], cls, underTrees);
    }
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
  /** Read the single trees too (the finest tiles). */
  trees: boolean;
}

export interface GroundStats {
  polygons: number;
  lines: number;
  buildings: number;
  trees: number;
}

/** The ground image of one tile (and its single trees), from swissTLM3D and the buildings. */
export function groundTile(rect: Rect, size: number, src: GroundSources): { tile: GroundTile; stats: GroundStats } {
  const raster = new ClassRaster(rect, size * SUPERSAMPLE);
  const stats: GroundStats = { polygons: 0, lines: 0, buildings: 0, trees: 0 };
  // a little margin: strips and polygons reaching in from outside
  const q: Rect = { minE: rect.minE - 20, minN: rect.minN - 20, maxE: rect.maxE + 20, maxN: rect.maxN + 20 };
  for (const b of src.buildings) {
    raster.fillPolygon([widenRect(b.c, BUILDING_MARGIN)], 'gravel');
    stats.buildings++;
  }
  const gpkg = src.gpkg;
  const trees: number[] = [];
  if (gpkg) {
    // tables missing from the GeoPackage give no rows
    const rows = (name: string, columns: string[], r: Rect) => featuresInRect(gpkg, name, columns, r, 'geom', { optional: true });
    for (const [name, classes] of Object.entries(AREAS)) {
      for (const row of rows(name, ['objektart'], q)) {
        const cls = classes[row.objektart as string];
        if (!cls || !(row.geom instanceof Uint8Array)) continue;
        for (const p of parseGpkg(row.geom).polygons) {
          raster.fillPolygon(flatRings(p), cls);
          stats.polygons++;
        }
      }
    }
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
    for (const row of rows('tlm_gewaesser_fliessgewaesser', ['objektart', 'verlauf'], q)) {
        if (row.objektart !== 'Fliessgewaesser' || (row.verlauf !== 'Oberirdisch' && row.verlauf !== 'Wasserfall') || !(row.geom instanceof Uint8Array)) continue;
        for (const l of parseGpkg(row.geom).lines) {
          raster.strokeLine(l, 3, STREAM_WIDTH, 'water');
          stats.lines++;
        }
      }
    {
      const roads: { width: number; cls: GroundClass; points: number[] }[] = [];
      for (const row of rows('tlm_strassen_strasse', ['objektart', 'belagsart', 'kunstbaute', 'richtungsgetrennt'], q)) {
        const c = classifyRoad(row as unknown as RoadAttributes);
        if (typeof c === 'string' || !(row.geom instanceof Uint8Array)) continue;
        for (const l of parseGpkg(row.geom).lines) roads.push({ width: c.width, cls: c.surface === 'paved' ? 'asphalt' : 'gravel', points: offsetLine(l, c.axisOffset) });
      }
      // tracks and paths first, so paved roads win where they meet
      for (const r of roads.sort((a, b) => (a.cls === b.cls ? 0 : a.cls === 'gravel' ? -1 : 1))) {
        raster.strokeLine(r.points, 3, r.width, r.cls, r.cls === 'gravel' && r.width < PATH_WIDTH ? 'forestPath' : undefined);
        stats.lines++;
      }
    }
    if (src.trees)
      for (const row of rows('tlm_bb_einzelbaum', [], rect)) {
        if (!(row.geom instanceof Uint8Array)) continue;
        for (const [e, n] of parseGpkg(row.geom).points) {
          if (e < rect.minE || e >= rect.maxE || n <= rect.minN || n > rect.maxN) continue;
          const side = rect.maxE - rect.minE;
          trees.push(Math.min(65535, Math.round(((e - rect.minE) / side) * 65536)), Math.min(65535, Math.round(((rect.maxN - n) / side) * 65536)));
        }
      }
  }
  stats.trees = trees.length / 2;
  const { a, b } = raster.shares(SUPERSAMPLE);
  return { tile: { size, a, b, trees: Uint16Array.from(trees) }, stats };
}

/** A polyline (flat E, N, H) moved `d` m to its right (a motorway carriageway drawn beside its line); unchanged when `d` is 0. */
export function offsetLine(points: readonly number[], d: number): number[] {
  if (d === 0) return [...points];
  const n = points.length / 3;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    const de = points[b * 3]! - points[a * 3]!;
    const dn = points[b * 3 + 1]! - points[a * 3 + 1]!;
    const l = Math.hypot(de, dn) || 1;
    // right of the direction of travel (E east, N north): (dn, −de)
    out.push(points[i * 3]! + (dn / l) * d, points[i * 3 + 1]! - (de / l) * d, points[i * 3 + 2]!);
  }
  return out;
}
