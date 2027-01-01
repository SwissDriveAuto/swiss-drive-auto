/**
 * The building files of a map, whatever their format: CityGML (citygml.ts), and DXF where swisstopo has no CityGML
 * (dxf-buildings.ts). Both kinds give the same bodies. Where both have a building, that of CityGML stays.
 */
import path from 'node:path';
import { pad, rectsOverlap, type Polygon, type Rect } from '../lib/geometry.ts';
import { inPolygon, planOf } from './churches.ts';
import { buildingRect, readBuildings, readEnvelope, type CityBuilding } from './citygml.ts';
import { readDxfBuildings, readDxfEnvelope } from './dxf-buildings.ts';

export const isDxf = (file: string): boolean => /\.dxf(\.zip)?$/.test(file);

/** The name of a sheet in the jobs and files of a build. */
export const sheetName = (file: string): string => path.basename(file).replace(/\.(citygml|dxf)\.zip$|\.zip$|\.gml$/, '');

/** The extent of the buildings in a file, or undefined when it does not say it. */
export const sheetEnvelope = (file: string): Promise<Rect | undefined> => (isDxf(file) ? readDxfEnvelope : readEnvelope)(file);

/** The buildings of a file whose middle lies in `area`. With `wanted`, one whose first point does not pass is skipped. */
export const sheetBuildings = (file: string, area: Rect, margin?: number, wanted?: (p: [number, number]) => boolean): AsyncGenerator<CityBuilding> =>
  isDxf(file) ? readDxfBuildings(file, area, wanted) : readBuildings(file, area, margin, wanted);

/** Side of the squares that buildings are looked up by, m. */
const SQUARE = 50;
/** The plan of a building is looked at in this many points along its longer side, at most this far apart, m. */
const POINTS = 12;
const APART = 1;
/** A building is there already when others cover this much of it: twins cover nearly all, neighbours share a wall or a strip. */
const SAME = 0.5;

/** Which buildings stand on a place: by the plan of their roofs. */
export class BuildingPlans {
  private readonly squares = new Map<string, { b: CityBuilding; rect: Rect; plan: Polygon[] }[]>();

  constructor(buildings: Iterable<CityBuilding>) {
    for (const b of buildings) {
      const rect = buildingRect(b);
      const entry = { b, rect, plan: planOf(b, 'roof') };
      for (let x = Math.floor(rect.minE / SQUARE); x * SQUARE <= rect.maxE; x++)
        for (let y = Math.floor(rect.minN / SQUARE); y * SQUARE <= rect.maxN; y++) {
          const k = `${x},${y}`;
          const list = this.squares.get(k);
          if (list) list.push(entry);
          else this.squares.set(k, [entry]);
        }
    }
  }

  at(e: number, n: number): CityBuilding | undefined {
    return this.squares.get(`${Math.floor(e / SQUARE)},${Math.floor(n / SQUARE)}`)?.find(({ rect: r, plan }) => e >= r.minE && e <= r.maxE && n >= r.minN && n <= r.maxN && plan.some((p) => inPolygon([e, n], p)))?.b;
  }

  /** Whether a building of these stands where `b` does. */
  has(b: CityBuilding): boolean {
    const r = buildingRect(b);
    const plan = planOf(b, 'roof');
    const step = Math.min(APART, Math.max(r.maxE - r.minE, r.maxN - r.minN) / POINTS);
    let all = 0;
    let covered = 0;
    for (let e = r.minE + step / 2; e < r.maxE; e += step)
      for (let n = r.minN + step / 2; n < r.maxN; n += step) {
        if (!plan.some((p) => inPolygon([e, n], p))) continue;
        all++;
        if (this.at(e, n)) covered++;
      }
    return all > 0 && covered / all >= SAME;
  }
}

/**
 * How far beyond the edge of an area the buildings of CityGML are looked at, m. CityGML can have a row of houses as one
 * body, so its middle can lie far from that of the same house in a DXF file.
 */
export const BESIDE = 500;

/** Whether ground of a sheet lies beyond an area or close to its edge. */
export const reachesOut = (env: Rect, area: Rect): boolean => rectsOverlap(env, pad(area, BESIDE)) && !(env.minE - BESIDE >= area.minE && env.minN - BESIDE >= area.minN && env.maxE + BESIDE <= area.maxE && env.maxN + BESIDE <= area.maxN);

/** The buildings of CityGML files that stand near the edge of an area, but belong to the area beside it. */
export async function buildingsBeside(files: readonly string[], area: Rect): Promise<CityBuilding[]> {
  const out: CityBuilding[] = [];
  for (const file of files)
    for await (const b of readBuildings(file, pad(area, BESIDE))) {
      const r = buildingRect(b);
      const [e, n] = [(r.minE + r.maxE) / 2, (r.minN + r.maxN) / 2];
      if (!(e >= area.minE && e < area.maxE && n >= area.minN && n < area.maxN) && rectsOverlap(pad(r, OVER_EDGE), area)) out.push(b);
    }
  return out;
}

/** How far the buildings of two sheets can reach over each other's edge, m. */
const OVER_EDGE = 50;

/** The CityGML sheets that can have buildings of a DXF sheet: the same sheet, which CityGML has only in part at the edge of its area, and those beside it. */
export const sheetsOver = <T extends { file: string; env?: Rect }>(sheet: T, sheets: readonly T[]): T[] =>
  isDxf(sheet.file) ? sheets.filter((s) => !isDxf(s.file) && (!s.env || !sheet.env || rectsOverlap(pad(s.env, OVER_EDGE), sheet.env))) : [];
