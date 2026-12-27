/**
 * The full-screen map's drawing: the map tiles of a world package
 * (`map/<level>/<x>_<y>.json`, see tools/map/world/nav-format.ts) loaded
 * on demand and painted with the 2D canvas into cached square bitmaps
 * ("cells") per zoom step, so panning only copies bitmaps and zooming
 * between two steps scales them. The level of detail follows the zoom:
 * the overview tiles far out, the close tiles (buildings, every path) near.
 */
import { deltaDecode, MAP_AREA_CLASSES, MAP_LINE_CLASSES, MAP_TILE_FORMAT, type MapAreaClass, type MapLineClass, type MapManifest, type MapTileFile } from '../../tools/map/world/nav-format.ts';
import { isFormat } from '../../tools/lib/format-id.ts';
import { readJson, type TileSource } from './world-package.ts';

/** A decoded polyline or polygon ring set, world frame, with its box. */
export interface Shape {
  parts: Float32Array[];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface Tile {
  lines: Map<MapLineClass, Shape[]>;
  areas: Map<MapAreaClass, Shape[]>;
}

/** Background, land cover and road colours (a dark map, roads light, main roads warm). */
export const MAP_COLOURS = {
  land: '#26333b',
  casing: '#121a1f',
  route: '#c77dff',
  routeCasing: '#2a1140',
};
const AREA_STYLE: Readonly<Record<MapAreaClass, string>> = { rock: '#373e43', scrub: '#2c4537', forest: '#2a4936', water: '#2a5b86', building: '#4b5661' };

interface LineStyle {
  colour: string;
  /** Real width, m, and the least width on screen, CSS px. */
  metres: number;
  minPx: number;
  casing?: boolean;
  dash?: readonly number[];
  /** A see-through band under the line, wider than it: its colour, and its width on screen, CSS px. */
  band?: { colour: string; px: number };
}
/** The national border: a red dash-dot line over a pale band, on the map and the minimap; the dashes count in line widths. */
export const BORDER_STYLE = { colour: '#ff5a6e', metres: 0, minPx: 2, dash: [6, 2.5, 1.5, 2.5], band: { colour: 'rgba(255, 90, 110, 0.35)', px: 8 } } as const satisfies Omit<LineStyle, 'dash'> & { dash: readonly number[] };
const LINE_STYLE: Readonly<Record<MapLineClass, LineStyle>> = {
  stream: { colour: '#3b78a8', metres: 2, minPx: 0.7 },
  trail: { colour: '#8f8a78', metres: 1, minPx: 0.6, dash: [2, 2] },
  path: { colour: '#9aa483', metres: 2, minPx: 0.7, dash: [3, 1.5] },
  track: { colour: '#a68f68', metres: 3, minPx: 0.8 },
  tunnel: { colour: '#7d8a93', metres: 5, minPx: 1.1, dash: [4, 3] },
  minor: { colour: '#b4bcc2', metres: 3.5, minPx: 0.9, casing: true },
  road: { colour: '#d8dde0', metres: 5, minPx: 1.2, casing: true },
  main: { colour: '#f4f4f4', metres: 7, minPx: 1.6, casing: true },
  major: { colour: '#f6dc86', metres: 9, minPx: 2, casing: true },
  ramp: { colour: '#f3b467', metres: 6, minPx: 1.4, casing: true },
  expressway: { colour: '#f4bd66', metres: 9, minPx: 2.2, casing: true },
  motorway: { colour: '#f39f55', metres: 11, minPx: 2.6, casing: true },
  cable: { colour: '#d6d3ea', metres: 1, minPx: 0.8, dash: [2, 2] },
  railtunnel: { colour: '#878787', metres: 3, minPx: 1, dash: [3, 3] },
  rail: { colour: '#c9c9c9', metres: 3, minPx: 1.4 },
  border: BORDER_STYLE,
};
const ROAD_CLASSES = MAP_LINE_CLASSES.filter((c) => LINE_STYLE[c].casing);

/** Bitmap cells are this many device pixels square. */
const CELL_PX = 512;
/** At most this many cells are kept (about 1 MB each). */
const MAX_CELLS = 90;

/** What the map shows: centre (world x, z), metres per CSS pixel, the canvas in CSS pixels and its pixel ratio. */
export interface MapView {
  cx: number;
  cz: number;
  mpp: number;
  width: number;
  height: number;
  dpr: number;
}

/** The map tiles of a package, loaded on demand. */
export class MapData {
  readonly manifest: MapManifest;
  private readonly source: TileSource;
  private readonly exists: Set<string>[];
  private readonly tiles = new Map<string, Tile | null | Promise<void>>();
  /** Called when a tile has arrived (the map is drawn again). */
  onLoad: () => void = () => {};

  constructor(manifest: MapManifest, source: TileSource) {
    this.manifest = manifest;
    this.source = source;
    this.exists = manifest.levels.map((l) => new Set(l.tiles.map(([x, y]) => `${x}_${y}`)));
  }

  /** The level to draw at `mpp` metres per CSS pixel. */
  levelFor(mpp: number): number {
    const levels = this.manifest.levels;
    for (let i = 0; i < levels.length; i++) if (mpp >= levels[i]!.minMetresPerPixel) return i;
    return levels.length - 1;
  }

  /**
   * What covers a world rectangle at `level`: per level, the tiles drawn and
   * the squares they are clipped to. Where `level` has no tile (outside the
   * region of detail of a package with a national base) the nearest coarser
   * level that has one stands in. `undefined` while a tile is loading.
   */
  coverIn(level: number, minX: number, minZ: number, maxX: number, maxZ: number): Map<number, { tiles: Tile[]; clips: [number, number, number, number][] }> | undefined {
    const levels = this.manifest.levels;
    const l = levels[level]!;
    const out = new Map<number, { tiles: Tile[]; clips: [number, number, number, number][]; keys: Set<string> }>();
    let pending = false;
    const x0 = Math.floor((minX - this.manifest.originX) / l.size);
    const x1 = Math.floor((maxX - this.manifest.originX) / l.size);
    const z0 = Math.floor((minZ - this.manifest.originZ) / l.size);
    const z1 = Math.floor((maxZ - this.manifest.originZ) / l.size);
    for (let y = z0; y <= z1; y++)
      for (let x = x0; x <= x1; x++) {
        const sx = this.manifest.originX + x * l.size;
        const sz = this.manifest.originZ + y * l.size;
        const cx = sx + l.size / 2;
        const cz = sz + l.size / 2;
        for (let k = level; k >= 0; k--) {
          const lk = levels[k]!;
          const tx = Math.floor((cx - this.manifest.originX) / lk.size);
          const ty = Math.floor((cz - this.manifest.originZ) / lk.size);
          if (!this.exists[k]!.has(`${tx}_${ty}`)) continue;
          const t = this.tile(k, tx, ty);
          if (t === undefined) pending = true;
          else if (t) {
            let g = out.get(k);
            if (!g) out.set(k, (g = { tiles: [], clips: [], keys: new Set() }));
            if (!g.keys.has(`${tx}_${ty}`)) {
              g.keys.add(`${tx}_${ty}`);
              g.tiles.push(t);
            }
            g.clips.push([sx, sz, sx + l.size, sz + l.size]);
          }
          break;
        }
      }
    return pending ? undefined : out;
  }

  /** The outline (world [x, z]) of the mapped building under (x, z) on the finest level's loaded tile, if any (the race designer's removal tool). */
  buildingAt(x: number, z: number): [number, number][] | undefined {
    const level = this.manifest.levels.length - 1;
    const l = this.manifest.levels[level]!;
    const t = this.tile(level, Math.floor((x - this.manifest.originX) / l.size), Math.floor((z - this.manifest.originZ) / l.size));
    for (const s of t?.areas.get('building') ?? []) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      // even-odd over the outer ring and its holes
      let inside = false;
      for (const ring of s.parts)
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          const xi = ring[i]!;
          const zi = ring[i + 1]!;
          const xj = ring[j]!;
          const zj = ring[j + 1]!;
          if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
        }
      if (inside) return Array.from({ length: s.parts[0]!.length / 2 }, (_, i) => [s.parts[0]![i * 2]!, s.parts[0]![i * 2 + 1]!]);
    }
    return undefined;
  }

  /** The walls, `[ax, az, bx, bz]` in the world, of the mapped buildings whose box is at most `reach` m from (x, z), from the finest level: its tiles are read when they are not there. */
  async wallsNear(x: number, z: number, reach: number): Promise<[number, number, number, number][]> {
    const level = this.manifest.levels.length - 1;
    const { size } = this.manifest.levels[level]!;
    const { originX, originZ } = this.manifest;
    const tiles: [x: number, y: number][] = [];
    for (let ty = Math.floor((z - reach - originZ) / size); ty <= Math.floor((z + reach - originZ) / size); ty++)
      for (let tx = Math.floor((x - reach - originX) / size); tx <= Math.floor((x + reach - originX) / size); tx++) tiles.push([tx, ty]);
    await Promise.all(tiles.map(([tx, ty]) => this.tile(level, tx, ty) === undefined && this.tiles.get(`${level}/${tx}_${ty}`)));
    const out: [number, number, number, number][] = [];
    for (const [tx, ty] of tiles) {
      const [west, north] = [originX + tx * size, originZ + ty * size];
      // (a building over the side of a tile is cut a little outside of it: that cut is no wall, and the next tile has the real ones)
      const outside = (a: number, b: number, from: number): boolean => Math.max(a, b) < from || Math.min(a, b) > from + size;
      for (const s of this.tile(level, tx, ty)?.areas.get('building') ?? []) {
        if (s.minX > x + reach || s.maxX < x - reach || s.minZ > z + reach || s.maxZ < z - reach) continue;
        for (const ring of s.parts)
          for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
            const [ax, az, bx, bz] = [ring[j]!, ring[j + 1]!, ring[i]!, ring[i + 1]!];
            if (!outside(ax, bx, west) && !outside(az, bz, north)) out.push([ax, az, bx, bz]);
          }
      }
    }
    return out;
  }

  private tile(level: number, x: number, y: number): Tile | null | undefined {
    if (!this.exists[level]!.has(`${x}_${y}`)) return null;
    const key = `${level}/${x}_${y}`;
    const t = this.tiles.get(key);
    if (t === undefined) {
      const file = this.manifest.levels[level]!.files.replace('{x}', String(x)).replace('{y}', String(y));
      this.tiles.set(
        key,
        readJson(this.source, file)
          .then((json: unknown) => {
            this.tiles.set(key, decodeTile(json as MapTileFile));
          })
          .catch((err: unknown) => {
            console.warn('[map] tile', key, err);
            this.tiles.set(key, null);
          })
          .finally(() => this.onLoad()),
      );
      return undefined;
    }
    return t instanceof Promise ? undefined : t;
  }
}

function shapeOf(parts: Float32Array[]): Shape {
  const s: Shape = { parts, minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  for (const p of parts)
    for (let i = 0; i < p.length; i += 2) {
      s.minX = Math.min(s.minX, p[i]!);
      s.maxX = Math.max(s.maxX, p[i]!);
      s.minZ = Math.min(s.minZ, p[i + 1]!);
      s.maxZ = Math.max(s.maxZ, p[i + 1]!);
    }
  return s;
}

export function decodeTile(t: MapTileFile): Tile {
  if (!isFormat(t.format, MAP_TILE_FORMAT)) throw new Error(`not a ${MAP_TILE_FORMAT} file`);
  const offset = [t.x0, t.z0];
  const decode = (d: number[]) => deltaDecode(d, 2, t.q, offset, new Float32Array(d.length)) as Float32Array;
  const tile: Tile = { lines: new Map(), areas: new Map() };
  for (const c of MAP_LINE_CLASSES) {
    const list = t.lines[c];
    if (list) tile.lines.set(c, list.map((l) => shapeOf([decode(l)])));
  }
  for (const c of MAP_AREA_CLASSES) {
    const list = t.areas[c];
    if (list) tile.areas.set(c, list.map((poly) => shapeOf(poly.map(decode))));
  }
  return tile;
}

interface Cell {
  canvas: HTMLCanvasElement;
  used: number;
}

/** Paints the map into cached cells and draws them for a view. */
export class MapPainter {
  private readonly data: MapData;
  private readonly cells = new Map<string, Cell>();
  private frame = 0;

  constructor(data: MapData) {
    this.data = data;
  }

  /** Bitmap step for a view: cells are painted at 2^step metres per device pixel, a little finer than shown. */
  static step(view: MapView): number {
    return Math.max(-5, Math.min(10, Math.floor(Math.log2(view.mpp / view.dpr) + 1e-9)));
  }

  /**
   * Draws the map for `view` on `ctx` (device pixels). Missing cells are
   * painted within `budgetMs`; where a cell is not ready, a coarser one is
   * stretched over it. Returns whether everything was drawn at full detail.
   */
  draw(ctx: CanvasRenderingContext2D, view: MapView, budgetMs = 10): boolean {
    this.frame++;
    const t0 = performance.now();
    const s = MapPainter.step(view);
    const p = 2 ** s;
    const cellM = CELL_PX * p;
    const dmpp = view.mpp / view.dpr;
    const W = view.width * view.dpr;
    const H = view.height * view.dpr;
    const minX = view.cx - (W / 2) * dmpp;
    const minZ = view.cz - (H / 2) * dmpp;
    const maxX = view.cx + (W / 2) * dmpp;
    const maxZ = view.cz + (H / 2) * dmpp;
    ctx.fillStyle = MAP_COLOURS.land;
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    let complete = true;
    for (let iz = Math.floor(minZ / cellM); iz * cellM < maxZ; iz++)
      for (let ix = Math.floor(minX / cellM); ix * cellM < maxX; ix++) {
        const dx = (ix * cellM - minX) / dmpp;
        const dz = (iz * cellM - minZ) / dmpp;
        const size = cellM / dmpp;
        let cell = this.cells.get(`${s}:${ix}:${iz}`);
        if (!cell && performance.now() - t0 < budgetMs) cell = this.paint(s, ix, iz, view.dpr);
        if (cell) {
          cell.used = this.frame;
          ctx.drawImage(cell.canvas, dx, dz, size + 0.5, size + 0.5);
          continue;
        }
        complete = false;
        // a coarser cell stretched over the gap meanwhile
        for (let up = 1; up <= 4; up++) {
          const k = 2 ** up;
          const c = this.cells.get(`${s + up}:${Math.floor(ix / k)}:${Math.floor(iz / k)}`);
          if (!c) continue;
          c.used = this.frame;
          const part = CELL_PX / k;
          ctx.drawImage(c.canvas, (((ix % k) + k) % k) * part, (((iz % k) + k) % k) * part, part, part, dx, dz, size + 0.5, size + 0.5);
          break;
        }
      }
    this.evict();
    return complete;
  }

  /** Paints one cell, or returns undefined while its tiles are loading. */
  private paint(s: number, ix: number, iz: number, dpr: number): Cell | undefined {
    const p = 2 ** s;
    const cellM = CELL_PX * p;
    const x0 = ix * cellM;
    const z0 = iz * cellM;
    const mpp = p * dpr;
    const cover = this.data.coverIn(this.data.levelFor(mpp), x0, z0, x0 + cellM, z0 + cellM);
    if (!cover) return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = CELL_PX;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = MAP_COLOURS.land;
    ctx.fillRect(0, 0, CELL_PX, CELL_PX);
    ctx.setTransform(1 / p, 0, 0, 1 / p, -x0 / p, -z0 / p);
    // a line beside the cell may reach into it by half its width
    const reach = BORDER_STYLE.band.px * p * dpr;
    const inCell = (sh: Shape) => sh.maxX >= x0 - reach && sh.minX <= x0 + cellM + reach && sh.maxZ >= z0 - reach && sh.minZ <= z0 + cellM + reach;
    // coarser stand-ins first, each clipped to the squares it covers
    for (const level of [...cover.keys()].sort((a, b) => a - b)) {
      const g = cover.get(level)!;
      const whole = g.clips.length === 1 && g.clips[0]![0] <= x0 && g.clips[0]![1] <= z0 && g.clips[0]![2] >= x0 + cellM && g.clips[0]![3] >= z0 + cellM;
      ctx.save();
      if (cover.size > 1 || !whole) {
        ctx.beginPath();
        for (const [a, b, c, d] of g.clips) ctx.rect(a, b, c - a, d - b);
        ctx.clip();
      }
      drawTiles(ctx, g.tiles, inCell, mpp, p, dpr);
      ctx.restore();
    }
    const cell = { canvas, used: this.frame };
    this.cells.set(`${s}:${ix}:${iz}`, cell);
    return cell;
  }

  private evict(): void {
    if (this.cells.size <= MAX_CELLS) return;
    const old = [...this.cells.entries()].filter(([, c]) => c.used < this.frame).sort((a, b) => a[1].used - b[1].used);
    for (const [k, c] of old.slice(0, this.cells.size - MAX_CELLS)) {
      c.canvas.width = c.canvas.height = 0;
      this.cells.delete(k);
    }
  }
}

/** Draws the areas and lines of `present` (the context set to world units). */
function drawTiles(ctx: CanvasRenderingContext2D, present: readonly Tile[], inCell: (sh: Shape) => boolean, mpp: number, p: number, dpr: number): void {
  // one path per class: areas filled, lines stroked
  for (const c of MAP_AREA_CLASSES) {
    ctx.beginPath();
    let any = false;
    for (const t of present)
      for (const sh of t.areas.get(c) ?? []) {
        if (!inCell(sh)) continue;
        any = true;
        for (const ring of sh.parts) {
          ctx.moveTo(ring[0]!, ring[1]!);
          for (let i = 2; i < ring.length; i += 2) ctx.lineTo(ring[i]!, ring[i + 1]!);
          ctx.closePath();
        }
      }
    if (!any) continue;
    ctx.fillStyle = AREA_STYLE[c];
    ctx.fill('evenodd');
    // an edge in the same colour closes the hairline seams where tiles cut an area
    ctx.strokeStyle = c === 'building' && mpp < 1 ? '#5d6975' : AREA_STYLE[c];
    ctx.lineWidth = (c === 'building' ? 0.6 : 0.8) * p;
    ctx.stroke();
  }
  const pathOf = (c: MapLineClass): Path2D | undefined => {
    const path = new Path2D();
    let any = false;
    for (const t of present)
      for (const sh of t.lines.get(c) ?? []) {
        if (!inCell(sh)) continue;
        any = true;
        const l = sh.parts[0]!;
        path.moveTo(l[0]!, l[1]!);
        for (let i = 2; i < l.length; i += 2) path.lineTo(l[i]!, l[i + 1]!);
      }
    return any ? path : undefined;
  };
  const paths = new Map<MapLineClass, Path2D>();
  for (const c of MAP_LINE_CLASSES) {
    const path = pathOf(c);
    if (path) paths.set(c, path);
  }
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // the cell is shown at 1 to 2 times its own scale: widths for the middle of that range (in the cell's pixels, CSS)
  const widthPx = (st: LineStyle) => Math.max(st.minPx, st.metres / (mpp * Math.SQRT2)) * Math.SQRT2;
  // casings of all roads first, then the roads, so junctions join
  if (mpp < 8) {
    ctx.strokeStyle = MAP_COLOURS.casing;
    for (const c of ROAD_CLASSES) {
      const path = paths.get(c);
      if (!path) continue;
      ctx.lineWidth = (widthPx(LINE_STYLE[c]) + 1.6) * p * dpr;
      ctx.stroke(path);
    }
  }
  for (const c of MAP_LINE_CLASSES) {
    const path = paths.get(c);
    if (!path) continue;
    const st = LINE_STYLE[c];
    if (st.band) {
      ctx.setLineDash([]);
      ctx.lineCap = 'butt';
      ctx.strokeStyle = st.band.colour;
      ctx.lineWidth = st.band.px * p * dpr;
      ctx.stroke(path);
    }
    ctx.strokeStyle = st.colour;
    ctx.lineWidth = widthPx(st) * p * dpr;
    ctx.setLineDash(st.dash ? st.dash.map((d) => d * widthPx(st) * p * dpr) : []);
    ctx.lineCap = st.dash ? 'butt' : 'round';
    ctx.stroke(path);
    if (c === 'rail' && mpp < 6) {
      // a railway: dark ties over the light line
      ctx.strokeStyle = '#3a3f44';
      ctx.lineWidth = widthPx(st) * 0.5 * p * dpr;
      ctx.setLineDash([4 * p * dpr, 4 * p * dpr]);
      ctx.stroke(path);
    }
  }
  ctx.setLineDash([]);
}
