/**
 * Buildings that a build would leave out without a word: swisstopo has no CityGML file of them, or their sheet was never
 * downloaded. The building outlines of swissTLM3D say where buildings stand.
 */
import { boundingRect, type MultiPolygon, rectsOverlap, type Rect } from '../../lib/geometry.ts';
import { sheetNumber, sheetRect, sheetsAround, sheetsIn } from '../../lib/map-sheets.ts';
import { inPolygon } from '../churches.ts';
import { featuresInRect, parseGpkg } from '../geopackage.ts';
import { isDxf } from '../building-sheets.ts';
import type { SourceFile } from '../sources.ts';

/**
 * From this many outlines on a sheet without a file stops a build. Fewer are only named: the outlines can be newer than
 * the sheets, so a hut in the mountains may have no sheet at all.
 */
export const LEAST_OUTLINES = 10;

export interface MissingSheet {
  sheet: string;
  /** The building outlines in it; undefined without swissTLM3D. */
  outlines?: number;
  /** The file that is there in a format that the build does not read. */
  unread?: string;
}

/** The middles of the building outlines in a rectangle. */
function outlinesIn(gpkg: string, rect: Rect): [number, number][] {
  return featuresInRect(gpkg, 'tlm_bauten_gebaeude_footprint', [], rect, 'geom', { optional: true }).flatMap((f) => {
    if (!(f.geom instanceof Uint8Array)) return [];
    return parseGpkg(f.geom).polygons.map((p): [number, number] => {
      const box = boundingRect([p]);
      return [(box.minE + box.maxE) / 2, (box.minN + box.maxN) / 2];
    });
  });
}

/**
 * The sheets under `cells` (the ground that a build makes buildings for) with buildings, but without a file that can be
 * read. Only what stands in both a cell and the sheet counts. `nation` gives the outline of the country, asked for only
 * when it is needed: swissTLM3D has some buildings beyond the border, for which swisstopo has no sheet. Without it
 * they count too.
 */
export async function missingSheets(cells: readonly Rect[], read: readonly SourceFile[], unread: readonly SourceFile[], gpkg: string | undefined, nation?: () => Promise<MultiPolygon>): Promise<MissingSheet[]> {
  const numbers = (files: readonly SourceFile[]) => new Map(files.flatMap((f) => { const s = sheetNumber(f.entry.item); return s ? [[s, f.entry.asset] as const] : []; }));
  const there = numbers(read);
  const other = numbers(unread);
  const inside = ([e, n]: [number, number], r: Rect): boolean => e >= r.minE && e < r.maxE && n >= r.minN && n < r.maxN;
  let country: MultiPolygon | undefined;
  const out: MissingSheet[] = [];
  for (const sheet of [...new Set(cells.flatMap(sheetsIn))].sort()) {
    if (there.has(sheet)) continue;
    const r = sheetRect(sheet)!;
    const file = other.get(sheet);
    const found = { sheet, ...(file ? { unread: file } : {}) };
    if (!gpkg) {
      if (file) out.push(found);
      continue;
    }
    const under = cells.filter((c) => rectsOverlap(c, r));
    let outlines = outlinesIn(gpkg, r).filter((p) => inside(p, r) && under.some((c) => inside(p, c)));
    if (outlines.length && nation) {
      country ??= await nation();
      outlines = outlines.filter((p) => country!.some((polygon) => inPolygon(p, polygon)));
    }
    if (outlines.length) out.push({ ...found, outlines: outlines.length });
  }
  return out;
}

/**
 * The CityGML sheets under `cells` that may have only a part of their buildings: swisstopo publishes them by area, not
 * by sheet, so a sheet beside one without CityGML can end in its middle. The download takes the DXF of these too, and
 * notes which they are; for the files of an older version the sheets around tell it.
 */
export function partSheets(cells: readonly Rect[], read: readonly SourceFile[], missing: readonly MissingSheet[]): string[] {
  const numbers = (dxf: boolean) => new Set(read.filter((f) => isDxf(f.entry.asset) === dxf).flatMap((f) => sheetNumber(f.entry.item) ?? []));
  const [gml, dxf] = [numbers(false), numbers(true)];
  const without = new Set([...dxf, ...missing.map((m) => m.sheet)].filter((s) => !gml.has(s)));
  const noted = new Map(read.filter((f) => !isDxf(f.entry.asset)).map((f) => [sheetNumber(f.entry.item), f.entry.partOfSheet]));
  return [...new Set(cells.flatMap(sheetsIn))].filter((s) => gml.has(s) && !dxf.has(s) && (noted.get(s) ?? sheetsAround(s).some((o) => without.has(o)))).sort();
}

/** Whether a missing sheet is a reason to stop. */
export const isLarge = (m: MissingSheet): boolean => (m.outlines ?? Infinity) >= LEAST_OUTLINES;

/** Sheets named in a message. */
const NAMED = 6;

/** One line about some missing sheets, those with the most buildings first. */
export function missingLine(missing: readonly MissingSheet[]): string {
  const about = (n: number): string => `${n} building${n === 1 ? '' : 's'}`;
  const name = (m: MissingSheet): string => `${m.sheet} (${[...(m.outlines !== undefined ? [about(m.outlines)] : []), m.unread ? `only as ${m.unread}, which the build cannot read` : 'not downloaded'].join(', ')})`;
  const most = [...missing].sort((a, b) => (b.outlines ?? 0) - (a.outlines ?? 0));
  const all = missing.reduce((s, m) => s + (m.outlines ?? 0), 0);
  return `the buildings of ${missing.length} map sheet${missing.length === 1 ? '' : 's'} are missing${all ? `, about ${about(all)}` : ''}: ${most.slice(0, NAMED).map(name).join('; ')}${most.length > NAMED ? ` and ${most.length - NAMED} more` : ''}`;
}
