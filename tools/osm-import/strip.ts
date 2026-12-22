/**
 * The strip of open data beyond the Swiss border: which 1 km cells it holds,
 * what of the OpenStreetMap data lies outside the country, and the joined
 * GeoPackage (swissTLM3D inside, OpenStreetMap outside) that a block across
 * the border is built from.
 *
 * Terrain and imagery are chosen per cell: a cell with a swisstopo file keeps
 * it. Most of these files are full squares, also where the border runs
 * through one; the holes of the others are filled (`filledHeights`).
 * Lines, areas, buildings and addresses are cut at the border itself.
 */
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { fromArrayBuffer } from 'geotiff';
import { withMargin } from '../blocks/select.ts';
import { CELL_SIZE, GRID_EXTENT } from '../lib/blocks.ts';
import type { MultiPolygon, Polygon, Rect } from '../lib/geometry.ts';
import { parseGpkg } from '../map/geopackage.ts';
import { Mosaic } from '../map/world/mosaic.ts';
import { polygonCells } from '../map/world/national.ts';
import type { Row, Tables } from './features.ts';
import type { RasterTile } from '../map/sources.ts';
import { geometryBlob, heightTiff, insertRows } from './package.ts';

type P = readonly [number, number];
type Edge = readonly [number, number, number, number];

/** Width of the strip, km, unless another one is asked for. */
export const STRIP_WIDTH = 3;

/** Length of a line in plan, m. */
const lengthOf = (l: readonly number[]): number => l.reduce((s, v, i) => (i > 2 && i % 3 === 0 ? s + Math.hypot(v - l[i - 3]!, l[i + 1]! - l[i - 2]!) : s), 0);

const keyOf = (e: number, n: number): string => `${Math.floor(e / CELL_SIZE)},${Math.floor(n / CELL_SIZE)}`;

/** The outline of the country, with its edges indexed so that single points and lines are tested fast. */
export class Border {
  /** The country's cells, also those the border runs through. */
  readonly cells: ReadonlySet<string>;
  /** Edges by the 1 km row they pass (for the even–odd test) and by the cell their box meets (for crossings). */
  private readonly rows = new Map<number, Edge[]>();
  private readonly near = new Map<string, Edge[]>();
  /** The side of the cells without an edge, once asked for. */
  private readonly whole = new Map<string, boolean>();

  constructor(outline: MultiPolygon) {
    const put = <K>(map: Map<K, Edge[]>, key: K, edge: Edge): void => {
      const list = map.get(key);
      if (list) list.push(edge);
      else map.set(key, [edge]);
    };
    for (const ring of outline.flat())
      for (let i = 0; i + 1 < ring.length; i++) {
        const edge: Edge = [...ring[i]!, ...ring[i + 1]!];
        const [e0, e1] = [Math.min(edge[0], edge[2]), Math.max(edge[0], edge[2])].map((v) => Math.floor(v / CELL_SIZE)) as [number, number];
        const [n0, n1] = [Math.min(edge[1], edge[3]), Math.max(edge[1], edge[3])].map((v) => Math.floor(v / CELL_SIZE)) as [number, number];
        for (let n = n0; n <= n1; n++) {
          put(this.rows, n, edge);
          for (let e = e0; e <= e1; e++) put(this.near, `${e},${n}`, edge);
        }
      }
    // (polygonCells samples the edges, so it can miss a corner they cut)
    this.cells = new Set([...polygonCells(outline), ...this.near.keys()]);
  }

  /** Whether a point lies in the country. */
  inside(p: P): boolean {
    const key = keyOf(...p);
    if (this.near.has(key)) return this.test(p);
    // no border near: the whole cell lies on one side
    let side = this.whole.get(key);
    if (side === undefined) this.whole.set(key, (side = this.test(p)));
    return side;
  }

  private test([e, n]: P): boolean {
    let odd = false;
    for (const [ae, an, be, bn] of this.rows.get(Math.floor(n / CELL_SIZE)) ?? []) if (an > n !== bn > n && e < ((be - ae) * (n - an)) / (bn - an) + ae) odd = !odd;
    return odd;
  }

  /** Whether the border has a corner in a cell (an enclave may lie wholly in one). */
  cornerIn(key: string): boolean {
    return (this.near.get(key) ?? []).some(([ae, an]) => keyOf(ae, an) === key);
  }

  /** The parts of a line ([E, N, H, …]) outside the country, cut where it crosses the border. */
  outside(line: readonly number[]): number[][] {
    return this.parts(line).filter((p) => !p.inside).map((p) => p.line);
  }

  /** The parts of a line in the country; it may leave it for up to `gap` m between two of them (a road that winds along the border). */
  within(line: readonly number[], gap = 0): number[][] {
    const out: number[][] = [];
    let away: number[] | undefined;
    for (const p of this.parts(line)) {
      if (!p.inside) away = p.line;
      else {
        const last = out.at(-1);
        if (last && away && lengthOf(away) <= gap) last.push(...away.slice(3), ...p.line.slice(3));
        else out.push(p.line);
        away = undefined;
      }
    }
    return out;
  }

  /** A line in its parts on either side of the border, in order. */
  private parts(line: readonly number[]): { inside: boolean; line: number[] }[] {
    const out: { inside: boolean; line: number[] }[] = [];
    for (let i = 0; i + 5 < line.length; i += 3) {
      const [ae, an, ah, be, bn, bh] = line.slice(i, i + 6) as [number, number, number, number, number, number];
      const at = (t: number): [number, number, number] => (t === 0 ? [ae, an, ah] : t === 1 ? [be, bn, bh] : [ae + (be - ae) * t, an + (bn - an) * t, ah + (bh - ah) * t]);
      const cuts = [0, ...this.crossings(ae, an, be, bn), 1];
      for (let k = 0; k + 1 < cuts.length; k++) {
        const [t0, t1] = [cuts[k]!, cuts[k + 1]!];
        const mid = at((t0 + t1) / 2);
        const inside = this.inside([mid[0], mid[1]]);
        const last = out.at(-1);
        if (last?.inside === inside) last.line.push(...at(t1));
        else out.push({ inside, line: [...at(t0), ...at(t1)] });
      }
    }
    return out;
  }

  /** Where the segment a–b crosses the border, as shares of its length, in order. */
  private crossings(ae: number, an: number, be: number, bn: number): number[] {
    const edges = new Set<Edge>();
    for (let e = Math.floor(Math.min(ae, be) / CELL_SIZE); e * CELL_SIZE <= Math.max(ae, be); e++)
      for (let n = Math.floor(Math.min(an, bn) / CELL_SIZE); n * CELL_SIZE <= Math.max(an, bn); n++) for (const x of this.near.get(`${e},${n}`) ?? []) edges.add(x);
    const out = new Set<number>();
    for (const [ce, cn, de, dn] of edges) {
      const d = (be - ae) * (dn - cn) - (bn - an) * (de - ce);
      if (d === 0) continue;
      const t = ((ce - ae) * (dn - cn) - (cn - an) * (de - ce)) / d;
      const u = ((ce - ae) * (bn - an) - (cn - an) * (be - ae)) / d;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) out.add(t);
    }
    return [...out].sort((a, b) => a - b);
  }
}

/**
 * The cells of the strip ("e,n" keys in km): those within `width` km of the
 * country (counted in cells, also diagonally), and the country's own cells
 * that the border runs through, as a part of each lies outside. Only cells
 * of the block grid, and of `within` when it is given.
 */
export function stripCells(border: Border, width: number, within?: ReadonlySet<string>): string[] {
  if (!(Number.isInteger(width) && width > 0)) throw new Error('--width is a whole number of kilometres');
  const own = [...border.cells];
  const edge = own.filter((c) => {
    const [e, n] = c.split(',').map(Number) as [number, number];
    for (let de = -1; de <= 1; de++) for (let dn = -1; dn <= 1; dn++) if (!border.cells.has(`${e + de},${n + dn}`)) return true;
    return !allInside(border, e, n);
  });
  const x = GRID_EXTENT;
  const onGrid = (c: string): boolean => {
    const [e, n] = c.split(',').map((v) => Number(v) * CELL_SIZE) as [number, number];
    return e >= x.minE && n >= x.minN && e + CELL_SIZE <= x.maxE && n + CELL_SIZE <= x.maxN;
  };
  const across = new Set(edge.filter((c) => !allInside(border, ...(c.split(',').map(Number) as [number, number]))));
  return withMargin(edge, width).filter((c) => (across.has(c) || !border.cells.has(c)) && onGrid(c) && (!within || within.has(c)));
}

/** Whether no border runs through one of the country's cells. */
function allInside(border: Border, e: number, n: number): boolean {
  if (border.cornerIn(`${e},${n}`)) return false;
  const r = [e * CELL_SIZE, n * CELL_SIZE, (e + 1) * CELL_SIZE, (n + 1) * CELL_SIZE] as const;
  if (![[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]].every((p) => border.inside([p[0]! + (p[0] === r[0] ? 1e-3 : -1e-3), p[1]! + (p[1] === r[1] ? 1e-3 : -1e-3)]))) return false;
  const sides = [[r[0], r[1], 0, r[2], r[1], 0], [r[2], r[1], 0, r[2], r[3], 0], [r[2], r[3], 0, r[0], r[3], 0], [r[0], r[3], 0, r[0], r[1], 0]];
  return sides.every((s) => !border.outside(s).length);
}

/** Share of a ring's corners that lie outside the country. */
const shareOutside = (border: Border, p: Polygon): number => {
  // without the closing point, which repeats the first
  const ring = (p[0] ?? []).slice(0, -1);
  return ring.length ? ring.filter((q) => !border.inside(q)).length / ring.length : 0;
};

/** Whether an area counts as outside: most of its corners are. */
export const mostlyOutside = (border: Border, p: Polygon): boolean => shareOutside(border, p) > 0.5;

const WATER = new Set(['Stehende Gewaesser', 'Fliessgewaesser']);

/**
 * The rows outside the country. Lines are cut at the border. An area is kept
 * whole when most of it lies outside; a lake or a river when any of it does,
 * as it is water on both sides.
 */
export function rowsOutside(tables: Tables, border: Border): Tables {
  const cut = (row: Row): Row[] => {
    if (row.line) return border.outside(row.line).map((line) => ({ ...row, line }));
    if (row.point) return border.inside(row.point) ? [] : [row];
    if (!row.polygons) return [row];
    const least = WATER.has(row.values.objektart ?? '') ? 0 : 0.5;
    const polygons = row.polygons.filter((p) => shareOutside(border, p) > least);
    return polygons.length ? [{ ...row, polygons }] : [];
  };
  return Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, rows.flatMap(cut)]));
}

/** The resolution the map build reads its finest terrain at, m. */
export const GROUND_GSD = 2;

/**
 * The ground as the map shows it: swisstopo's heights where a cell has a file
 * of them, also beyond the border, and the open data (`open`) elsewhere and in
 * their holes. Buildings and roads must stand on this one: the two sources
 * differ by several metres. Read by the map build's own reader (`Mosaic`) into
 * one lattice, holes filled pixel by pixel as in `filledHeights`, so heights
 * between two pixels agree too, also across the edge of a cell.
 */
export async function joinedGround(tiles: readonly RasterTile[], open: (e: number, n: number) => number): Promise<(e: number, n: number) => number> {
  const size = CELL_SIZE / GROUND_GSD;
  const cells = new Map<string, Float32Array>();
  const mosaic = new Mosaic(tiles, 'height');
  try {
    for (const { rect } of tiles) {
      const key = keyOf(rect.minE, rect.minN);
      if (cells.has(key)) continue;
      const { grid } = await mosaic.read(rect, GROUND_GSD);
      const heights = new Float32Array(size * size);
      for (let r = 0; r < size; r++)
        for (let c = 0; c < size; c++) {
          const [e, n] = [rect.minE + (c + 0.5) * GROUND_GSD, rect.minN + (r + 0.5) * GROUND_GSD];
          const v = grid.data[Math.floor((grid.maxN - n) / grid.res) * grid.width + Math.floor((e - grid.minE) / grid.res)]!;
          heights[r * size + c] = Number.isNaN(v) ? open(e, n) : v;
        }
      cells.set(key, heights);
    }
  } finally {
    await mosaic.closeAll();
  }
  /** The height of a pixel, counted from the origin of the grid. */
  const at = (c: number, r: number): number => {
    const [e, n] = [Math.floor(c / size), Math.floor(r / size)];
    return cells.get(`${e},${n}`)?.[(r - n * size) * size + c - e * size] ?? open((c + 0.5) * GROUND_GSD, (r + 0.5) * GROUND_GSD);
  };
  return (e, n) => {
    const [x, y] = [e / GROUND_GSD - 0.5, n / GROUND_GSD - 0.5];
    const [c, r] = [Math.floor(x), Math.floor(y)];
    // no file at any of the four pixels
    if (![0, 1].some((i) => [0, 1].some((j) => cells.has(`${Math.floor((c + i) / size)},${Math.floor((r + j) / size)}`)))) return open(e, n);
    const [tx, ty] = [x - c, y - r];
    return (at(c, r) * (1 - tx) + at(c + 1, r) * tx) * (1 - ty) + (at(c, r + 1) * (1 - tx) + at(c + 1, r + 1) * tx) * ty;
  };
}

/** Whether a cell, or one beside it, lies at least partly beyond the border: a bridge may land in the next cell. */
export function nearOutside(border: Border, e: number, n: number): boolean {
  return [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => !allInside(border, e + i, n + j)));
}

/**
 * A height tile with its holes filled from `ground`, as a new file; undefined
 * when it has none. Some swissALTI3D tiles end a little beyond the border.
 */
export async function filledHeights(tile: Pick<RasterTile, 'file' | 'rect'>, ground: (e: number, n: number) => number): Promise<{ bytes: Uint8Array; gsd: number; holes: number } | undefined> {
  const bytes = await readFile(tile.file);
  const image = await (await fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)).getImage();
  const data = (await image.readRasters({ interleave: true })) as unknown as Float32Array;
  const nodata = image.getGDALNoData();
  const size = image.getWidth();
  const isHole = (v: number): boolean => !(v > -1000) || v === nodata;
  const holes = data.reduce((n, v) => n + (isHole(v) ? 1 : 0), 0);
  if (!holes) return undefined;
  const { minE, minN, maxE, maxN } = tile.rect;
  const gsd = (maxE - minE) / size;
  if (data.length !== size * size || gsd * size !== maxN - minN) throw new Error(`${tile.file}: not a square height tile`);
  const height = (e: number, n: number): number => {
    const v = data[Math.floor((maxN - n) / gsd) * size + Math.floor((e - minE) / gsd)]!;
    return isHole(v) ? ground(e, n) : v;
  };
  return { bytes: heightTiff(minE, maxN, gsd, size, height, 2056), gsd, holes: holes / data.length };
}

/** The swissTLM3D tables the map build reads: those with a geometry, then the lists they point to. */
const SPATIAL = [
  'tlm_strassen_strasse', 'tlm_strassen_aus_einfahrt', 'tlm_namen_siedlungsname', 'tlm_namen_siedlungsname_zentrum', 'tlm_bb_bodenbedeckung', 'tlm_bb_einzelbaum',
  'tlm_areale_verkehrsareal', 'tlm_areale_nutzungsareal', 'tlm_bauten_verkehrsbaute_ply', 'tlm_bauten_gebaeude_footprint', 'tlm_gewaesser_fliessgewaesser',
  'tlm_oev_eisenbahn', 'tlm_oev_uebrige_bahn', 'tlm_oev_haltestelle',
];
const LISTS = ['tlm_strassen_strassenname', 'tlm_strassen_strassenroute'];
/** The lines OpenStreetMap has outside too: a Swiss one is cut at the border, and one that never enters the country left out. */
const LINES = ['tlm_strassen_strasse', 'tlm_gewaesser_fliessgewaesser', 'tlm_oev_eisenbahn', 'tlm_oev_uebrige_bahn'];

/** A Swiss line may leave the country for this far and come back, m: roads along the border stay whole. */
const EXCURSION = 50;

/**
 * Writes one GeoPackage of both sides: the swissTLM3D features (from `tlm`)
 * that meet one of `rects`, and the rows of `open`, which must lie outside
 * the country already (`rowsOutside`).
 */
export function joinGeoPackage(file: string, tlm: string, rects: readonly Rect[], open: Tables, border: Border): { swiss: number; open: number; cut: number; left: number } {
  const db = new DatabaseSync(file);
  const stats = { swiss: 0, open: 0, cut: 0, left: 0 };
  try {
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF');
    db.prepare('ATTACH ? AS tlm').run(tlm);
    db.exec('BEGIN');
    const columns = (name: string): string[] => (db.prepare(`PRAGMA tlm.table_info("${name}")`).all() as { name: string }[]).map((c) => c.name);
    const create = (name: string, cols: readonly string[]): string => {
      // without types, so a value keeps the one it has in swissTLM3D
      db.exec(`CREATE TABLE main."${name}" (${cols.map((c) => (c === 'id' ? 'id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL' : `"${c}"`)).join(', ')})`);
      return cols.map((c) => `"${c}"`).join(', ');
    };
    for (const name of SPATIAL) {
      const cols = columns(name);
      if (!cols.length) continue;
      const list = create(name, cols);
      const index = `rtree_${name}_geom`;
      db.exec(`CREATE VIRTUAL TABLE main."${index}" USING rtree(id, minx, maxx, miny, maxy)`);
      const where = 'minx <= ? AND maxx >= ? AND miny <= ? AND maxy >= ?';
      for (const r of rects) {
        const box = [r.maxE, r.minE, r.maxN, r.minN];
        db.prepare(`INSERT OR IGNORE INTO main."${name}" (${list}) SELECT ${list} FROM tlm."${name}" WHERE id IN (SELECT id FROM tlm."${index}" WHERE ${where})`).run(...box);
        db.prepare(`INSERT OR IGNORE INTO main."${index}" SELECT id, minx, maxx, miny, maxy FROM tlm."${index}" WHERE ${where}`).run(...box);
      }
      if (LINES.includes(name)) {
        const rows = db.prepare(`SELECT id, geom FROM main."${name}"`).all() as { id: number; geom: Uint8Array }[];
        const rest = cols.filter((c) => c !== 'id' && c !== 'geom').map((c) => `"${c}"`).join(', ');
        const copy = db.prepare(`INSERT INTO main."${name}" (geom, ${rest}) SELECT ?, ${rest} FROM main."${name}" WHERE id = ?`);
        const place = db.prepare(`INSERT INTO main."${index}" VALUES (?, ?, ?, ?, ?)`);
        const drop = [name, index].map((t) => db.prepare(`DELETE FROM main."${t}" WHERE id = ?`));
        for (const { id, geom } of rows) {
          const lines = parseGpkg(geom).lines;
          const kept = lines.map((l) => border.within(l, EXCURSION));
          // wholly in the country (but for short excursions): as it is
          if (kept.every((k, i) => k.length === 1 && Math.abs(lengthOf(k[0]!) - lengthOf(lines[i]!)) < 0.01)) continue;
          for (const line of kept.flat()) {
            const g = geometryBlob({ values: {}, line })!;
            place.run(copy.run(g.blob, id).lastInsertRowid, ...g.box);
          }
          for (const d of drop) d.run(id);
          stats[kept.flat().length ? 'cut' : 'left']++;
        }
      }
      stats.swiss += (db.prepare(`SELECT count(*) AS n FROM main."${name}"`).get() as { n: number }).n;
    }
    // the names and route numbers of the roads copied
    for (const name of LISTS) {
      const link = `${name}_strasse`;
      if (!columns(name).length || !columns(link).length) continue;
      const linkCols = create(link, columns(link));
      db.exec(`INSERT INTO main."${link}" (${linkCols}) SELECT ${linkCols} FROM tlm."${link}" WHERE tlm_strasse_uuid IN (SELECT uuid FROM main.tlm_strassen_strasse)`);
      const cols = create(name, columns(name));
      db.exec(`INSERT INTO main."${name}" (${cols}) SELECT ${cols} FROM tlm."${name}" WHERE uuid IN (SELECT "${name.replace('strassen_', '')}_uuid" FROM main."${link}")`);
    }
    stats.open = insertRows(db, open);
    db.exec('COMMIT');
    db.exec('DETACH tlm');
  } finally {
    db.close();
  }
  return stats;
}
