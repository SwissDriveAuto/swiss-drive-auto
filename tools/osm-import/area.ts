/**
 * The ground an import covers: a square in a frame of its own, or 1 km cells
 * of the Swiss grid (LV95) on the same blocks as the swisstopo maps.
 */
import { blockCells, blockOfCell, CELL_SIZE, GRID_EXTENT, parseBlockId, type Block } from '../lib/blocks.ts';
import { withMargin } from '../blocks/select.ts';
import { LV95, tmercConverter, type Converter } from '../lib/crs.ts';
import { boundingRect, type Rect } from '../lib/geometry.ts';

/** Where the square's centre lies in the local frame: far from the Swiss coordinates, whole kilometres of four digits. */
const ORIGIN = { e0: 5_500_000, n0: 5_200_000 };

/**
 * Added to the EGM2008 heights of GLO-30 to come near LN02, m: the mean over
 * Switzerland of the difference between the geoid models of the two (the
 * PROJ grids us_nga_egm08_25 and ch_swisstopo_chgeo2004_ETRS89_LN02). The
 * difference runs from −0.7 m in the Alps to +0.8 m in the south.
 */
export const LN02_OFFSET = 0.24;

export interface ImportArea {
  crs: Converter;
  /** The rectangle round the cells. */
  rect: Rect;
  /** `rect` with one ring of cells more, so the tiles at the edge have heights on both sides. */
  wide: Rect;
  /** The 1 km cells imported, west to east, then south to north. */
  cells: Rect[];
  /** The cells that get heights and imagery: `cells` and the ring round them. */
  ring: Rect[];
  /** Added to the EGM2008 heights, m. */
  lift: number;
  /** The contents of area.json, which the build commands read. */
  file: { aoi: { center_lv95_e: number; center_lv95_n: number; size_m: number }; cells?: string[] };
}

const cellRect = (key: string): Rect => {
  const [e, n] = key.split(',').map((v) => Number(v) * CELL_SIZE) as [number, number];
  return { minE: e, minN: n, maxE: e + CELL_SIZE, maxN: n + CELL_SIZE };
};

const cellRects = (keys: readonly string[]): Rect[] => keys.map(cellRect).sort((a, b) => a.minE - b.minE || a.minN - b.minN);

function areaOf(crs: Converter, keys: readonly string[], lift: number, file: ImportArea['file']): ImportArea {
  const cells = cellRects(keys);
  const rect = boundsOf(cells);
  const wide = { minE: rect.minE - CELL_SIZE, minN: rect.minN - CELL_SIZE, maxE: rect.maxE + CELL_SIZE, maxN: rect.maxN + CELL_SIZE };
  return { crs, rect, wide, cells, ring: cellRects(withMargin(keys, 1)), lift, file };
}

const boundsOf = (rects: readonly Rect[]): Rect => boundingRect(rects.map((r) => [[[r.minE, r.minN], [r.maxE, r.maxN]]]));

/** A square of `size` km (rounded up to an even number) round a point, in a transverse Mercator centred on it. */
export function squareArea(lat: number, lon: number, size: number): ImportArea {
  const half = Math.ceil(size / 2);
  if (!(half > 0 && Number.isFinite(half))) throw new Error('--size is a number of kilometres');
  const keys: string[] = [];
  const [e0, n0] = [ORIGIN.e0 / CELL_SIZE, ORIGIN.n0 / CELL_SIZE];
  for (let e = e0 - half; e < e0 + half; e++) for (let n = n0 - half; n < n0 + half; n++) keys.push(`${e},${n}`);
  return areaOf(tmercConverter({ kind: 'tmerc', lat0: lat, lon0: lon, ...ORIGIN }), keys, 0, { aoi: { center_lv95_e: ORIGIN.e0, center_lv95_n: ORIGIN.n0, size_m: half * 2 * CELL_SIZE } });
}

/** Cells of the Swiss grid ("e,n" keys in km), with heights near LN02. */
export function lv95Area(keys: readonly string[]): ImportArea {
  if (!keys.length) throw new Error('no cells given');
  const r = boundsOf(cellRects(keys));
  const size = Math.max(r.maxE - r.minE, r.maxN - r.minN);
  return areaOf(LV95, keys, LN02_OFFSET, { aoi: { center_lv95_e: (r.minE + r.maxE) / 2, center_lv95_n: (r.minN + r.maxN) / 2, size_m: size }, cells: [...keys] });
}

/** The cell keys ("e,n" in km, sorted) named by `--cells`, `--box` and `--blocks`, together. */
export function parseCells(v: { cells?: string | undefined; box?: string | undefined; blocks?: string | undefined }): string[] {
  const list = (s: string | undefined): string[] => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const out = new Set<string>();
  for (const c of list(v.cells)) {
    const m = /^(\d{4})-(\d{4})$/.exec(c);
    if (!m) throw new Error(`not a cell: ${c} (expected EEEE-NNNN, the south-west corner of the 1 km cell in km)`);
    out.add(`${Number(m[1])},${Number(m[2])}`);
  }
  if (v.box !== undefined) {
    const b = v.box.split(',').map((x) => (x.trim() ? Number(x) : NaN));
    if (b.length !== 4 || !b.every(Number.isFinite) || b[0]! >= b[2]! || b[1]! >= b[3]!) throw new Error('--box is minE,minN,maxE,maxN in LV95 metres');
    const [minE, minN, maxE, maxN] = b as [number, number, number, number];
    // checked before the loop, so numbers of another grid do not run for ever
    checkExtent({ minE, minN, maxE, maxN }, `--box ${v.box}`);
    for (let e = Math.floor(minE / CELL_SIZE); e * CELL_SIZE < maxE; e++) for (let n = Math.floor(minN / CELL_SIZE); n * CELL_SIZE < maxN; n++) out.add(`${e},${n}`);
  }
  for (const id of list(v.blocks)) for (const c of blockCells(parseBlockId(id))) out.add(c);
  for (const c of out) checkExtent(cellRect(c), `the cell ${c.replace(',', '-')}`);
  return cellRects([...out]).map((r) => `${r.minE / CELL_SIZE},${r.minN / CELL_SIZE}`);
}

/** The formulas of LV95 hold in and near Switzerland only: the extent of the block grid. */
function checkExtent(r: Rect, what: string): void {
  const x = GRID_EXTENT;
  if (r.minE < x.minE || r.minN < x.minN || r.maxE > x.maxE || r.maxN > x.maxN) throw new Error(`${what} lies outside the Swiss block grid (E ${x.minE}–${x.maxE}, N ${x.minN}–${x.maxN})`);
}

/** The blocks that hold the cells, by id. */
export function blocksOfCells(keys: readonly string[]): Block[] {
  return [...new Map(keys.map((k) => blockOfCell(k)).map((b) => [b.id, b])).values()].sort((a, b) => a.id.localeCompare(b.id));
}
