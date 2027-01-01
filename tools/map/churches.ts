/**
 * Which buildings of swissBUILDINGS3D are churches and chapels, and where their towers stand (`tools/map/README.md`
 * "Layout", Churches): the building outlines of swissTLM3D name them, and a building is the one that an outline
 * covers. swissTLM3D cuts a church into parts (nave, choir, tower), where swissBUILDINGS3D has one body, so the parts
 * count together.
 */
import { pad, rectsOverlap, boundingRect, type Polygon, type Rect } from '../lib/geometry.ts';
import { pointInPolygon } from '../house/geometry.ts';
import { buildingRect, type CityBuilding, type SurfaceType } from './citygml.ts';
import { featuresInRect, parseGpkg } from './geopackage.ts';

/** The kinds of building outlines (`objektart`) that make a church. */
const KINDS = { 'Sakrales Gebaeude': 'church', Kapelle: 'chapel', 'Sakraler Turm': 'tower' } as const;

export interface ChurchOutline {
  kind: (typeof KINDS)[keyof typeof KINDS];
  polygon: Polygon;
  rect: Rect;
}

export interface Church {
  kind: 'church' | 'chapel';
  /** The outlines of its towers (outer rings, LV95). */
  towers: [number, number][][];
}

/**
 * The share of its ground plan that the outlines must cover to make a building a church. In four blocks of 16 km a
 * house beside a church shares 4 % at most, a church or chapel 58 % at least, so half lies far from both.
 */
export const CHURCH_SHARE = 0.5;
/** The plan is compared at points this far apart, m. */
const STEP = 0.25;

/** The outlines of churches, chapels and church towers in `rect`; none where the data has no building outlines. */
export function readChurchOutlines(gpkg: string, rect: Rect): ChurchOutline[] {
  return featuresInRect(gpkg, 'tlm_bauten_gebaeude_footprint', ['objektart'], rect, 'geom', { optional: true }).flatMap((row) => {
    const kind = KINDS[row.objektart as keyof typeof KINDS];
    if (!kind || !(row.geom instanceof Uint8Array)) return [];
    return parseGpkg(row.geom).polygons.map((polygon) => ({ kind, polygon, rect: boundingRect([polygon]) }));
  });
}

export const inPolygon = (p: [number, number], polygon: Polygon): boolean => pointInPolygon(p, polygon[0]!) && !polygon.slice(1).some((hole) => pointInPolygon(p, hole));

/** The surfaces of one type as polygons in the plan. */
export const planOf = (b: CityBuilding, type: SurfaceType): Polygon[] =>
  b.surfaces.filter((s) => s.type === type).flatMap((s) => s.polygons.map((rings) => rings.map((r) => Array.from({ length: r.length / 3 }, (_, i): [number, number] => [r[i * 3]!, r[i * 3 + 1]!]))));

/** The outlines that lie on the building's ground plan, and the church that it is, if any. */
export function churchOf(b: CityBuilding, outlines: readonly ChurchOutline[]): { church?: Church; on: ChurchOutline[] } {
  const box = buildingRect(b);
  const near = outlines.filter((o) => rectsOverlap(o.rect, box));
  if (!near.length) return { on: [] };
  // the ground plan is the walls'; a roof reaches beyond them
  const ground = planOf(b, 'ground');
  const plan = ground.length ? ground : planOf(b, 'roof');
  const shared = new Map<ChurchOutline, number>();
  let all = 0;
  let covered = 0;
  for (let e = box.minE + STEP / 2; e < box.maxE; e += STEP)
    for (let n = box.minN + STEP / 2; n < box.maxN; n += STEP) {
      if (!plan.some((p) => inPolygon([e, n], p))) continue;
      all++;
      const at = near.filter((o) => inPolygon([e, n], o.polygon));
      if (at.length) covered++;
      for (const o of at) shared.set(o, (shared.get(o) ?? 0) + 1);
    }
  if (!all || covered / all < CHURCH_SHARE) return { on: [] };
  const on = [...shared.keys()];
  const area = (kind: ChurchOutline['kind']) => on.reduce((s, o) => s + (o.kind === kind ? shared.get(o)! : 0), 0);
  return { church: { kind: area('chapel') > area('church') ? 'chapel' : 'church', towers: on.filter((o) => o.kind === 'tower').map((o) => o.polygon[0]!) }, on };
}

/** The outlines whose middle lies in `rect` (west and south edges included), to count each one once over all tiles. */
export const outlinesOf = (outlines: readonly ChurchOutline[], rect: Rect): ChurchOutline[] =>
  outlines.filter(({ rect: r }) => {
    const [e, n] = [(r.minE + r.maxE) / 2, (r.minN + r.maxN) / 2];
    return e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN;
  });

/** An outline's name in the counts: its box, in dm. */
export const outlineName = ({ kind, rect }: ChurchOutline): string => [kind, ...[rect.minE, rect.minN, rect.maxE, rect.maxN].map((v) => Math.round(v * 10))].join();

/** How far around a tile its buildings can reach, m: they belong to it by the middle of their box. */
export const churchRect = (tile: Rect): Rect => pad(tile, 100);
