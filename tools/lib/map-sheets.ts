/**
 * The sheets that swisstopo cuts swissBUILDINGS3D into: a sixteenth of a sheet of the national map 1:25 000 (17.5 × 12 km).
 * In `1264-43` the sheet of the map is 1264, its quarter 4 (1 north-west, 2 north-east, 3 south-west, 4 south-east) and
 * the quarter of that 3. The sheets of the map are numbered from 1000 in rows of 20, from the west and from the north.
 */
import type { Rect } from './geometry.ts';

const WIDTH = 4375;
const HEIGHT = 3000;
/** The north-west corner of sheet 1000-11, LV95. */
const WEST = 2480000;
const NORTH = 1302000;
/** Map sheets in a row of numbers. */
const ROW = 20;
/** The maps of the country end before this number. */
const LAST = 1400;

/** The number of a sheet in the name of a file or an item (`…_2024-05_1264-43_2056…`): the last part that looks like one. */
export const sheetNumber = (name: string): string | undefined => [...name.matchAll(/_(\d{4}-\d{2})(?=_|$)/g)].at(-1)?.[1];

/** Column and row of a sheet, counted in sheets from the west and from the north; undefined for what is no number of a sheet. */
function placeOf(sheet: string): [number, number] | undefined {
  const m = /^(\d{4})-([1-4])([1-4])$/.exec(sheet);
  if (!m || Number(m[1]) < 1000 || Number(m[1]) >= LAST) return undefined;
  const [map, quarter, part] = [Number(m[1]) - 1000, Number(m[2]) - 1, Number(m[3]) - 1];
  return [(map % ROW) * 4 + (quarter % 2) * 2 + (part % 2), Math.floor(map / ROW) * 4 + (quarter >> 1) * 2 + (part >> 1)];
}

function sheetAt(x: number, y: number): string | undefined {
  if (x < 0 || y < 0 || x >= ROW * 4) return undefined;
  const map = 1000 + (y >> 2) * ROW + (x >> 2);
  if (map >= LAST) return undefined;
  const digit = (shift: number): number => 1 + ((x >> shift) % 2) + 2 * ((y >> shift) % 2);
  return `${map}-${digit(1)}${digit(0)}`;
}

/** The ground a sheet covers, LV95. */
export function sheetRect(sheet: string): Rect | undefined {
  const at = placeOf(sheet);
  if (!at) return undefined;
  const [minE, maxN] = [WEST + at[0] * WIDTH, NORTH - at[1] * HEIGHT];
  return { minE, minN: maxN - HEIGHT, maxE: minE + WIDTH, maxN };
}

/** The sheets that share ground with a rectangle, from the north-west. */
export function sheetsIn(r: Rect): string[] {
  const out: string[] = [];
  for (let y = Math.floor((NORTH - r.maxN) / HEIGHT); NORTH - y * HEIGHT > r.minN; y++)
    for (let x = Math.floor((r.minE - WEST) / WIDTH); WEST + x * WIDTH < r.maxE; x++) {
      const sheet = sheetAt(x, y);
      if (sheet) out.push(sheet);
    }
  return out;
}

/** The up to eight sheets around a sheet. */
export function sheetsAround(sheet: string): string[] {
  const at = placeOf(sheet);
  if (!at) return [];
  return [-1, 0, 1].flatMap((dy) => [-1, 0, 1].flatMap((dx) => (dx || dy ? (sheetAt(at[0] + dx, at[1] + dy) ?? []) : [])));
}
