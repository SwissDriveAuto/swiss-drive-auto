/**
 * Buildings that a build would leave out without a word: swisstopo has no CityGML file of them, or their sheet was never
 * downloaded. The building outlines of swissTLM3D say where buildings stand.
 */
import { boundingRect, type Rect } from '../../lib/geometry.ts';
import { sheetNumber, sheetRect, sheetsAround, sheetsIn } from '../../lib/map-sheets.ts';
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
 * The sheets under `cells` (the 1 km cells that a build makes buildings for) with buildings, but without a file that can
 * be read. Only cells that lie whole in a sheet count: one at the edge can hold nothing but buildings of another country,
 * for which swisstopo has no sheet.
 */
export function missingSheets(cells: readonly Rect[], read: readonly SourceFile[], unread: readonly SourceFile[], gpkg: string | undefined): MissingSheet[] {
  const numbers = (files: readonly SourceFile[]) => new Map(files.flatMap((f) => { const s = sheetNumber(f.entry.item); return s ? [[s, f.entry.asset] as const] : []; }));
  const there = numbers(read);
  const other = numbers(unread);
  return [...new Set(cells.flatMap(sheetsIn))].sort().flatMap((sheet) => {
    if (there.has(sheet)) return [];
    const r = sheetRect(sheet)!;
    const whole = cells.filter((c) => c.minE >= r.minE && c.maxE <= r.maxE && c.minN >= r.minN && c.maxN <= r.maxN);
    const file = other.get(sheet);
    const found = { sheet, ...(file ? { unread: file } : {}) };
    if (!gpkg) return file ? [found] : [];
    const outlines = whole.length ? outlinesIn(gpkg, r).filter(([e, n]) => whole.some((c) => e >= c.minE && e < c.maxE && n >= c.minN && n < c.maxN)).length : 0;
    return outlines ? [{ ...found, outlines }] : [];
  });
}

/**
 * The CityGML sheets under `cells` that may have only a part of their buildings: swisstopo publishes them by area, not
 * by sheet, so a sheet beside one without CityGML can end in its middle. The download takes the DXF of these too.
 */
export function partSheets(cells: readonly Rect[], read: readonly SourceFile[], missing: readonly MissingSheet[]): string[] {
  const numbers = (dxf: boolean) => new Set(read.filter((f) => isDxf(f.entry.asset) === dxf).flatMap((f) => sheetNumber(f.entry.item) ?? []));
  const [gml, dxf] = [numbers(false), numbers(true)];
  const without = new Set([...dxf, ...missing.map((m) => m.sheet)].filter((s) => !gml.has(s)));
  return [...new Set(cells.flatMap(sheetsIn))].filter((s) => gml.has(s) && !dxf.has(s) && sheetsAround(s).some((o) => without.has(o))).sort();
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
