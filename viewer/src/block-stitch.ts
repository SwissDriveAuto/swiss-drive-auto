/**
 * Map blocks (`tools/blocks/README.md` "Map blocks") shown as one world package, so the viewer drives from block to block without knowing about
 * blocks. Shared by the local server (viewer/stitch.ts, a folder of built blocks) and the browser (published-world.ts,
 * blocks streamed from a published map). No Node APIs: files are block-relative paths and bytes are `Uint8Array`s.
 *
 * Every block is one root tile of the same 16 km grid; the stitched world takes the start block's origin and grid,
 * and each other block's root becomes the root at its offset (negative columns and rows west and north, as with a
 * national base). Requests are routed to the block that holds the tile, under the block's own tile numbers. Blocks
 * can be added to a stitch later (a neighbour opened while playing): the start block's frame and every tile number
 * already given stay as they are, so what is loaded stays valid.
 *
 * Files whose contents are in a block's world frame (building and road meshes, road lines, street objects, map and
 * address tiles, tunnel portals) are shifted to the start block's frame (`transformFile`); terrain, land cover and imagery are placed
 * by the grid and are used as they are. The road graph and the place index are merged (`mergeGraphs`, `mergePlaces`:
 * graph nodes at the same point are one). The result depends only on the set of blocks, not on the order they came in.
 */
import { mergeAttributions } from '../../tools/lib/credits.ts';
import type { AddressManifest } from '../../tools/map/world/address-format.ts';
import { EDGE_FIELDS, NAV_FORMAT, PLACES_FORMAT, type MapManifest, type NavGraphFile, type PlacesFile } from '../../tools/map/world/nav-format.ts';
import { WORLD_FORMAT, type OsmRecord, type SurveyRecord, type WorldLayer, type WorldLayerTile, type WorldManifest, type WorldTerrainTile } from '../../tools/map/world/types.ts';
import type { ObjectsFile } from '../../tools/map/world/objects-format.ts';
import type { RoadLinesFile } from '../../tools/map/types.ts';
import type { TunnelsFile } from '../../tools/map/tunnels.ts';

/** A built block as the stitch sees it: its id (`<E km>-<N km>` of its south-west corner) and world manifest. */
export interface BlockManifest {
  id: string;
  manifest: WorldManifest;
}

/** A block placed in the stitched world: its root column and row and the shift from its frame to the world's (m). */
export interface Placement extends BlockManifest {
  col: number;
  row: number;
  dx: number;
  dz: number;
}

/** How a file of a block is changed for the stitched world. */
export type Shift = 'glb' | 'road-lines' | 'objects' | 'corner' | 'tunnels';

/** What a path of the stitched package maps to: a block's file and how to shift it, or a merged file. */
export type StitchRoute =
  | { kind: 'file'; block: string; file: string; shift?: Shift; dx: number; dz: number }
  | { kind: 'graph' }
  | { kind: 'places' };

/** A block's file that goes into a merged one, with the shift of its block. */
export interface MergePart {
  block: string;
  file: string;
  dx: number;
  dz: number;
}

export interface StitchOptions {
  /** Whether a block has a file (map and address tiles are looked for in the blocks that may hold them); default: yes. */
  has?: (block: string, file: string) => boolean;
}

const LAYERS = ['buildings', 'buildingsFar', 'roads', 'roadLines', 'objects', 'walls'] as const;
const LAYER_SHIFT: Record<(typeof LAYERS)[number], Shift> = { buildings: 'glb', buildingsFar: 'glb', roads: 'glb', roadLines: 'road-lines', objects: 'objects', walls: 'glb' };
export const GRAPH_FILE = 'nav/graph.json';
export const PLACES_FILE = 'nav/places.json';
const BLOCK_FILE = /^blocks\/(\d{4}-\d{4})\/(.+)$/;

/** The area a package-wide layer file comes from, in the current world's frame. */
export function blockFileArea(m: WorldManifest, file: string): WorldManifest['area'] {
  const id = BLOCK_FILE.exec(file)?.[1];
  if (!id) return m.area;
  const minX = Number(id.slice(0, 4)) * 1000 - m.origin.e0;
  const maxZ = m.origin.n0 - Number(id.slice(5)) * 1000;
  const size = m.grid.rootSize;
  return { minX, maxX: minX + size, minZ: maxZ - size, maxZ };
}

/** Why a block cannot join a stitch with `start` ('' when it can). */
export function incompatibility(start: WorldManifest, b: WorldManifest): string {
  if (frameOf(start) !== frameOf(b)) return 'another coordinate system';
  const ga = start.grid;
  const gb = b.grid;
  if (ga.rootSize !== gb.rootSize || ga.levels !== gb.levels || start.posts !== b.posts || start.version !== b.version) return 'another grid, tile size or format version';
  if ((ga.originE - gb.originE) % ga.rootSize !== 0 || (ga.originN - gb.originN) % ga.rootSize !== 0) return 'not on the same block grid';
  if ((gb.cols ?? 1) !== 1 || (gb.rows ?? 1) !== 1 || (gb.x0 ?? 0) !== 0 || (gb.y0 ?? 0) !== 0) return 'not a single block';
  if (start.terrain.files !== b.terrain.files) return 'another terrain file layout';
  return '';
}

/** The coordinate system of a manifest's numbers: LV95 when it names none (packages from before the local frames). */
function frameOf(m: WorldManifest): string {
  const c = m.crs as WorldManifest['crs'] | undefined;
  if (!c || c.horizontal === 'EPSG:2056') return 'EPSG:2056';
  const p = c.projection;
  return `${c.horizontal} ${c.vertical} ${p.kind} ${p.lat0} ${p.lon0} ${p.e0} ${p.n0} ${p.k0 ?? 1}`;
}

const remap = (x: number, y: number, level: number, p: Placement): [number, number] => [x + p.col * 2 ** level, y + p.row * 2 ** level];
const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * One world over blocks, in the frame of the start block. Blocks that do not fit the start block's grid are left out
 * and named in `skipped` (with the reason in `skippedWhy`).
 */
export class Stitch {
  readonly start: string;
  readonly skipped: string[] = [];
  readonly skippedWhy = new Map<string, string>();
  private readonly startManifest: WorldManifest;
  /** Placed blocks, by id order. */
  private placed: Placement[] = [];
  private readonly byRoot = new Map<string, Placement>();
  private readonly has: (block: string, file: string) => boolean;
  private merged: WorldManifest | undefined;

  /** A stitch of `blocks` in the frame of block `startId` (default: the first). */
  constructor(blocks: readonly BlockManifest[], startId?: string, opts: StitchOptions = {}) {
    const first = blocks.find((b) => b.id === startId) ?? blocks[0];
    if (!first) throw new Error('no built blocks to show');
    this.start = first.id;
    this.startManifest = first.manifest;
    this.has = opts.has ?? (() => true);
    for (const b of blocks) this.place(b);
  }

  /** Adds a block (a neighbour opened later); false when it was left out (another grid) or is there already. */
  add(block: BlockManifest): boolean {
    if (this.placed.some((p) => p.id === block.id) || this.skippedWhy.has(block.id)) return false;
    if (!this.place(block)) return false;
    // merged before the block is kept: a manifest that cannot be merged leaves the world as it was
    try {
      this.merged = this.merge();
    } catch (err) {
      const p = this.placed.find((q) => q.id === block.id)!;
      this.placed = this.placed.filter((q) => q !== p);
      this.byRoot.delete(`${p.col},${p.row}`);
      this.merged = undefined;
      this.skipped.push(block.id);
      this.skippedWhy.set(block.id, `its manifest cannot be merged (${err instanceof Error ? err.message : String(err)})`);
      return false;
    }
    return true;
  }

  private place(b: BlockManifest): boolean {
    const s = this.startManifest;
    const why = b.id === this.start ? '' : incompatibility(s, b.manifest);
    if (why) {
      this.skipped.push(b.id);
      this.skippedWhy.set(b.id, why);
      return false;
    }
    const m = b.manifest;
    const size = s.grid.rootSize;
    const p: Placement = { ...b, col: (m.grid.originE - s.grid.originE) / size, row: (s.grid.originN - m.grid.originN) / size, dx: m.origin.e0 - s.origin.e0, dz: s.origin.n0 - m.origin.n0 };
    if (this.byRoot.has(`${p.col},${p.row}`)) {
      // two blocks on one root (a folder with a copy): the first one stays
      this.skipped.push(b.id);
      this.skippedWhy.set(b.id, `the same place as block ${this.byRoot.get(`${p.col},${p.row}`)!.id}`);
      return false;
    }
    this.placed = [...this.placed, p].sort(byId);
    this.byRoot.set(`${p.col},${p.row}`, p);
    return true;
  }

  /** The blocks shown, with their root column and row and shift. */
  get blocks(): readonly Placement[] {
    return this.placed;
  }

  /** The block placed at a root column and row. */
  blockAt(col: number, row: number): Placement | undefined {
    return this.byRoot.get(`${col},${row}`);
  }

  /** The stitched world's manifest (made again after `add`). */
  get manifest(): WorldManifest {
    return (this.merged ??= this.merge());
  }

  private merge(): WorldManifest {
    const s = this.startManifest;
    const P = this.placed;
    const cols = P.map((p) => p.col);
    const rows = P.map((p) => p.row);
    const sum = (f: (m: WorldManifest) => number) => P.reduce((a, p) => a + f(p.manifest), 0);
    const m: WorldManifest = {
      ...s,
      format: WORLD_FORMAT,
      created: P.map((p) => p.manifest.created).sort().at(-1)!,
      area: {
        minX: Math.min(...P.map((p) => p.manifest.area.minX + p.dx)),
        maxX: Math.max(...P.map((p) => p.manifest.area.maxX + p.dx)),
        minZ: Math.min(...P.map((p) => p.manifest.area.minZ + p.dz)),
        maxZ: Math.max(...P.map((p) => p.manifest.area.maxZ + p.dz)),
      },
      grid: { ...s.grid, x0: Math.min(0, ...cols), y0: Math.min(0, ...rows), cols: Math.max(...cols) + 1, rows: Math.max(...rows) + 1 },
      terrain: {
        files: s.terrain.files,
        tiles: P.flatMap((p) => p.manifest.terrain.tiles.map((t): WorldTerrainTile => [t[0], ...remap(t[1], t[2], t[0], p), t[3], t[4], t[5]])),
      },
      totals: {
        terrainTiles: sum((x) => x.totals.terrainTiles),
        terrainTriangles: sum((x) => x.totals.terrainTriangles),
        buildings: sum((x) => x.totals.buildings),
        buildingTriangles: sum((x) => x.totals.buildingTriangles),
        roadTriangles: sum((x) => x.totals.roadTriangles),
        textureBytes: sum((x) => x.totals.textureBytes),
        bytes: sum((x) => x.totals.bytes),
      },
      progress: s.progress.map((l) => ({
        level: l.level,
        planned: P.reduce((a, p) => a + (p.manifest.progress.find((q) => q.level === l.level)?.planned ?? 0), 0),
        built: P.reduce((a, p) => a + (p.manifest.progress.find((q) => q.level === l.level)?.built ?? 0), 0),
      })),
      sources: mergeSources(P.map((p) => p.manifest)),
      attribution: mergeAttributions(P.map((p) => p.manifest.attribution)),
    };
    const survey = mergeSurvey(P.map((p) => p.manifest));
    if (survey) m.survey = survey;
    else delete m.survey;
    const osm = mergeOsm(P.map((p) => p.manifest));
    if (osm) m.osm = osm;
    else delete m.osm;
    for (const key of LAYERS) {
      const layers = P.filter((p) => p.manifest[key]);
      if (!layers.length) {
        delete m[key];
        continue;
      }
      const l0 = layers[0]!.manifest[key]!;
      m[key] = { level: l0.level, files: l0.files, tiles: layers.flatMap((p) => p.manifest[key]!.tiles.map((t): WorldLayerTile => [...remap(t[0], t[1], l0.level, p), t[2], t[3], t[4], t[5]])) } satisfies WorldLayer;
    }
    const withImagery = P.filter((p) => p.manifest.imagery);
    if (withImagery.length) {
      const i0 = withImagery[0]!.manifest.imagery!;
      const set = (k: 'low' | 'high') => ({
        levels: [...new Set(withImagery.flatMap((p) => p.manifest.imagery!.sets[k].levels))].sort((a, b) => a - b),
        tiles: withImagery.reduce((a, p) => a + p.manifest.imagery!.sets[k].tiles, 0),
        bytes: withImagery.reduce((a, p) => a + p.manifest.imagery!.sets[k].bytes, 0),
      });
      m.imagery = { files: i0.files, sets: { low: set('low'), high: set('high') } };
    } else delete m.imagery;
    const withGround = P.filter((p) => p.manifest.ground);
    if (withGround.length) m.ground = { ...withGround[0]!.manifest.ground!, tiles: withGround.reduce((a, p) => a + p.manifest.ground!.tiles, 0) };
    else delete m.ground;
    const withTunnels = P.filter((p) => p.manifest.tunnels);
    if (withTunnels.length) {
      m.tunnels = {
        files: withTunnels.flatMap((p) => p.manifest.tunnels!.files.map((f) => `blocks/${p.id}/${f}`)),
        portals: withTunnels.reduce((a, p) => a + p.manifest.tunnels!.portals, 0),
        lines: withTunnels.reduce((a, p) => a + p.manifest.tunnels!.lines, 0),
        length: withTunnels.reduce((a, p) => a + p.manifest.tunnels!.length, 0),
      };
    } else delete m.tunnels;
    const withRails = P.filter((p) => p.manifest.rails);
    if (withRails.length) {
      const total = (k: 'paths' | 'length' | 'tunnel' | 'stations') => withRails.reduce((a, p) => a + p.manifest.rails![k], 0);
      m.rails = { files: withRails.flatMap((p) => p.manifest.rails!.files.map((f) => `blocks/${p.id}/${f}`)), paths: total('paths'), length: total('length'), tunnel: total('tunnel'), stations: total('stations') };
    } else delete m.rails;
    const raceBuild = P.flatMap((p) => p.manifest.raceBuild ?? []);
    if (raceBuild.length) m.raceBuild = raceBuild;
    else delete m.raceBuild;
    const address = this.mergeAddress();
    if (address) m.address = address;
    else delete m.address;
    const map = this.mergeMap();
    if (map) m.map = map;
    else delete m.map;
    return m;
  }

  /**
   * The tile grid of the address or map layer: the start block's own (if the start block has none, the first block
   * with the layer's grid moved to the start block by whole tiles of `tile` metres), so a tile keeps its number when
   * blocks are added; each other block's tiles move by whole tiles (negative numbers west and north of it).
   */
  private gridOrigin(get: (m: WorldManifest) => { originX: number; originZ: number } | undefined, tile: number): { originX: number; originZ: number } | undefined {
    const p = this.placed.find((q) => q.id === this.start && get(q.manifest)) ?? this.placed.find((q) => get(q.manifest));
    if (!p) return undefined;
    const g = get(p.manifest)!;
    // a start block without the layer: the other block's grid moved by whole (largest) tiles to the start block, so the
    // numbers do not depend on which blocks have the layer or joined first
    const back = (d: number) => d - Math.round(d / tile) * tile;
    return { originX: g.originX + back(p.dx), originZ: g.originZ + back(p.dz) };
  }

  private mergeAddress(): AddressManifest | undefined {
    const o = this.gridOrigin((m) => m.address, this.placed.find((p) => p.manifest.address)?.manifest.address?.size ?? 1);
    if (!o) return undefined;
    const P = this.placed.filter((p) => p.manifest.address);
    const a0 = P[0]!.manifest.address!;
    const tiles: [number, number][] = [];
    const counts = { addresses: 0, roads: 0, exits: 0, localities: 0 };
    for (const p of P) {
      const a = p.manifest.address!;
      const ox = (a.originX + p.dx - o.originX) / a.size;
      const oz = (a.originZ + p.dz - o.originZ) / a.size;
      for (const [x, y] of a.tiles) tiles.push([x + ox, y + oz]);
      for (const k of Object.keys(counts) as (keyof typeof counts)[]) counts[k] += a.counts[k];
    }
    return { files: a0.files, size: a0.size, ...o, tiles, counts };
  }

  private mergeMap(): MapManifest | undefined {
    const o = this.gridOrigin((m) => m.map, Math.max(1, ...(this.placed.find((p) => p.manifest.map)?.manifest.map?.levels.map((l) => l.size) ?? [])));
    if (!o) return undefined;
    const P = this.placed.filter((p) => p.manifest.map);
    const m0 = P[0]!.manifest.map!;
    const levels = m0.levels.map((l, i) => ({
      ...l,
      tiles: P.flatMap((p) => {
        const ml = p.manifest.map!.levels[i];
        if (!ml) return [];
        const ox = (p.manifest.map!.originX + p.dx - o.originX) / l.size;
        const oz = (p.manifest.map!.originZ + p.dz - o.originZ) / l.size;
        return ml.tiles.map(([x, y]): [number, number] => [x + ox, y + oz]);
      }),
    }));
    const counts = { nodes: 0, edges: 0, places: {} as MapManifest['counts']['places'] };
    for (const p of P) {
      counts.nodes += p.manifest.map!.counts.nodes;
      counts.edges += p.manifest.map!.counts.edges;
      for (const [k, n] of Object.entries(p.manifest.map!.counts.places)) counts.places[k as keyof typeof counts.places] = (counts.places[k as keyof typeof counts.places] ?? 0) + (n ?? 0);
    }
    const border = P.flatMap((p) => (p.manifest.map!.border ?? []).map((f) => `blocks/${p.id}/${f}`));
    return { ...o, levels, graph: GRAPH_FILE, places: PLACES_FILE, ...(border.length ? { border } : {}), counts };
  }

  /** The block file behind a path of the stitched package, or undefined. */
  route(rel: string): StitchRoute | undefined {
    const m = this.manifest;
    if (rel === GRAPH_FILE && m.map) return { kind: 'graph' };
    if (rel === PLACES_FILE && m.map) return { kind: 'places' };
    const direct = BLOCK_FILE.exec(rel);
    if (direct) {
      const p = this.placed.find((q) => q.id === direct[1]);
      if (!p) return undefined;
      const file = direct[2]!;
      const shift: Shift | undefined = file.endsWith('tunnels.json') ? 'tunnels' : p.manifest.map?.border?.includes(file) || p.manifest.rails?.files.includes(file) ? 'corner' : undefined;
      return { kind: 'file', block: p.id, file, ...(shift ? { shift } : {}), dx: p.dx, dz: p.dz };
    }
    // terrain, land cover, imagery: placed by the grid, used as they are
    for (const pattern of [m.terrain.files, m.ground?.files, m.imagery?.files]) {
      const t = pattern && match(pattern, rel);
      if (t && t.level !== undefined) return this.tileRoute(pattern, t, t.level);
    }
    for (const key of LAYERS) {
      const l = m[key];
      const t = l && match(l.files, rel);
      if (t) return this.tileRoute(l.files, t, l.level, LAYER_SHIFT[key]);
    }
    for (const [i, level] of (m.map?.levels ?? []).entries()) {
      const t = match(level.files, rel);
      if (t) return this.gridRoute(t, m.map!, level.size, (b) => (b.map?.levels[i] ? { originX: b.map.originX, originZ: b.map.originZ, files: b.map.levels[i]!.files } : undefined));
    }
    if (m.address) {
      const t = match(m.address.files, rel);
      if (t) return this.gridRoute(t, m.address, m.address.size, (b) => b.address);
    }
    return undefined;
  }

  private tileRoute(pattern: string, t: Matched, level: number, shift?: Shift): StitchRoute | undefined {
    const n = 2 ** level;
    const p = this.byRoot.get(`${Math.floor(t.x / n)},${Math.floor(t.y / n)}`);
    if (!p) return undefined;
    return { kind: 'file', block: p.id, file: fill(pattern, { ...t, x: t.x - p.col * n, y: t.y - p.row * n }), ...(shift ? { shift } : {}), dx: p.dx, dz: p.dz };
  }

  /** A map or address tile: the block whose own tile grid holds it (the first whose area has the tile's centre and that has the file). */
  private gridRoute(t: Matched, grid: { originX: number; originZ: number }, size: number, own: (m: WorldManifest) => { originX: number; originZ: number; files: string } | undefined): StitchRoute | undefined {
    const cx = grid.originX + (t.x + 0.5) * size;
    const cz = grid.originZ + (t.y + 0.5) * size;
    for (const p of this.placed) {
      const g = own(p.manifest);
      const r = p.manifest.area;
      const lx = cx - p.dx;
      const lz = cz - p.dz;
      if (!g || lx < r.minX || lx > r.maxX || lz < r.minZ || lz > r.maxZ) continue;
      const file = fill(g.files, { x: Math.floor((lx - g.originX) / size), y: Math.floor((lz - g.originZ) / size) });
      if (this.has(p.id, file)) return { kind: 'file', block: p.id, file, shift: 'corner', dx: p.dx, dz: p.dz };
    }
    return undefined;
  }

  /** The blocks' road graphs (`graph`) or place indexes (`places`) that make the merged one, by block id. */
  navParts(key: 'graph' | 'places'): MergePart[] {
    return this.placed.flatMap((p) => {
      const file = p.manifest.map?.[key];
      return file ? [{ block: p.id, file, dx: p.dx, dz: p.dz }] : [];
    });
  }
}

interface Matched {
  level?: number;
  set?: string;
  x: number;
  y: number;
}

/** Matches a file pattern such as `terrain/{level}/{x}_{y}.bin` against a path. */
export function match(pattern: string, rel: string): Matched | undefined {
  const names: string[] = [];
  const re = new RegExp(
    `^${pattern
      .split(/(\{level\}|\{set\}|\{x\}|\{y\})/)
      .map((part) => {
        if (part === '{level}') return names.push('level'), '(\\d+)';
        if (part === '{set}') return names.push('set'), '([a-z]+)';
        if (part === '{x}') return names.push('x'), '(-?\\d+)';
        if (part === '{y}') return names.push('y'), '(-?\\d+)';
        return part.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
      })
      .join('')}$`,
  );
  const m = re.exec(rel);
  if (!m) return undefined;
  const out: Matched = { x: 0, y: 0 };
  names.forEach((n, i) => {
    if (n === 'set') out.set = m[i + 1]!;
    else out[n as 'level' | 'x' | 'y'] = Number(m[i + 1]);
  });
  return out;
}

const fill = (pattern: string, t: Matched): string =>
  pattern
    .replace('{level}', String(t.level ?? ''))
    .replace('{set}', t.set ?? '')
    .replace('{x}', String(t.x))
    .replace('{y}', String(t.y));

/** The cadastral survey of every block: per layer each canton and date once, in a fixed order. */
function mergeSurvey(ms: readonly WorldManifest[]): SurveyRecord | undefined {
  const layers = [...new Set(ms.flatMap((m) => Object.keys(m.survey ?? {})))].sort();
  if (!layers.length) return undefined;
  return Object.fromEntries(
    layers.map((layer) => {
      const by = new Map(ms.flatMap((m) => m.survey?.[layer] ?? []).map((e) => [`${e.canton} ${e.date}`, e]));
      return [layer, [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, e]) => ({ ...e }))];
    }),
  );
}

/** The OpenStreetMap data added to every block: per layer the days of the extracts, each once. */
function mergeOsm(ms: readonly WorldManifest[]): OsmRecord | undefined {
  const layers = [...new Set(ms.flatMap((m) => Object.keys(m.osm ?? {})))].sort();
  return layers.length ? Object.fromEntries(layers.map((layer) => [layer, [...new Set(ms.flatMap((m) => m.osm?.[layer] ?? []))].sort()])) : undefined;
}

function mergeSources(ms: readonly WorldManifest[]): WorldManifest['sources'] {
  const by = new Map<string, WorldManifest['sources'][number]>();
  for (const m of ms) {
    for (const s of m.sources) {
      // the datasets of other open data share one collection
      const key = `${s.collection} ${s.dataset}`;
      const o = by.get(key);
      if (!o) by.set(key, { ...s, dates: [...s.dates] });
      else {
        o.tiles += s.tiles;
        o.dates = [...new Set([...o.dates, ...s.dates])].sort();
      }
    }
  }
  return [...by.values()];
}

// ------------------------------------------------------------------ shifts

const utf8 = new TextEncoder();
const fromUtf8 = (b: Uint8Array): string => new TextDecoder().decode(b);

/** A block's file in the stitched world's frame: `bytes` as they are when there is nothing to shift. */
export function transformFile(shift: Shift | undefined, bytes: Uint8Array, dx: number, dz: number): Uint8Array {
  if (!shift || (dx === 0 && dz === 0)) return bytes;
  if (shift === 'glb') return shiftGlb(bytes, dx, dz);
  const json = JSON.parse(fromUtf8(bytes)) as unknown;
  if (shift === 'road-lines') shiftRoadLines(json as RoadLinesFile, dx, dz);
  else if (shift === 'objects') shiftObjects(json as ObjectsFile, dx, dz);
  else if (shift === 'tunnels') shiftTunnels(json as TunnelsFile, dx, dz);
  else {
    const c = json as { x0: number; z0: number };
    c.x0 += dx;
    c.z0 += dz;
  }
  return utf8.encode(JSON.stringify(json));
}

/** Moves every vertex position of a GLB (float VEC3, as tools/house/gltf.ts writes them) and the building groups' boxes in its extras. */
export function shiftGlb(glb: Uint8Array, dx: number, dz: number): Uint8Array {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (glb.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB');
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(fromUtf8(glb.subarray(20, 20 + jsonLength))) as {
    nodes?: { extras?: { groups?: { min: number[]; max: number[] }[] } }[];
    meshes?: { primitives: { attributes: { POSITION?: number } }[] }[];
    accessors: { bufferView: number; byteOffset?: number; count: number; componentType: number; type: string; min?: number[]; max?: number[] }[];
    bufferViews: { byteOffset?: number; byteStride?: number }[];
  };
  const binStart = 20 + jsonLength + 8;
  const rest = glb.slice(20 + jsonLength);
  const bin = new DataView(rest.buffer, rest.byteOffset + 8, rest.byteLength - 8);
  const done = new Set<number>();
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives) {
      const a = prim.attributes.POSITION;
      if (a === undefined || done.has(a)) continue;
      done.add(a);
      const acc = json.accessors[a]!;
      if (acc.componentType !== 5126 || acc.type !== 'VEC3') throw new Error('GLB positions are not float VEC3');
      const bv = json.bufferViews[acc.bufferView]!;
      const stride = bv.byteStride ?? 12;
      const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
      if (base + (acc.count - 1) * stride + 12 > glb.byteLength - binStart) throw new Error('GLB positions outside the binary chunk');
      for (let i = 0; i < acc.count; i++) {
        const o = base + i * stride;
        bin.setFloat32(o, bin.getFloat32(o, true) + dx, true);
        bin.setFloat32(o + 8, bin.getFloat32(o + 8, true) + dz, true);
      }
      if (acc.min && acc.max) {
        acc.min[0]! += dx;
        acc.max[0]! += dx;
        acc.min[2]! += dz;
        acc.max[2]! += dz;
      }
    }
  }
  for (const node of json.nodes ?? []) {
    for (const g of node.extras?.groups ?? []) {
      g.min[0]! += dx;
      g.max[0]! += dx;
      g.min[2]! += dz;
      g.max[2]! += dz;
    }
  }
  // the new JSON chunk, padded with spaces to 4 bytes
  let text = JSON.stringify(json);
  while (utf8.encode(text).byteLength % 4) text += ' ';
  const jsonBytes = utf8.encode(text);
  const out = new Uint8Array(20 + jsonBytes.byteLength + rest.byteLength);
  const head = new DataView(out.buffer);
  head.setUint32(0, 0x46546c67, true);
  head.setUint32(4, 2, true);
  head.setUint32(8, out.byteLength, true);
  head.setUint32(12, jsonBytes.byteLength, true);
  head.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  out.set(rest, 20 + jsonBytes.byteLength);
  return out;
}

export function shiftObjects(f: ObjectsFile, dx: number, dz: number): void {
  for (const o of f.objects) {
    o.x = Math.round((o.x + dx) * 100) / 100;
    o.z = Math.round((o.z + dz) * 100) / 100;
  }
}

export function shiftRoadLines(f: RoadLinesFile, dx: number, dz: number): void {
  const flat = (pts: number[]) => {
    for (let i = 0; i < pts.length; i += 3) {
      pts[i] = Math.round((pts[i]! + dx) * 100) / 100;
      pts[i + 2] = Math.round((pts[i + 2]! + dz) * 100) / 100;
    }
  };
  for (const l of f.lines) flat(l.points);
  for (const j of f.junctions ?? []) flat(j.points);
}

export function shiftTunnels(f: TunnelsFile, dx: number, dz: number): void {
  for (const p of f.portals) {
    p.x += dx;
    p.z += dz;
    for (const b of p.openings) {
      b[0] += dx;
      b[1] += dz;
    }
  }
}

/**
 * One road graph from several (positions in decimetres): each moved by its shift, nodes at the same point merged (a
 * road crossing a block edge ends at the same swisstopo node in both blocks), an edge both blocks hold kept once.
 */
export function mergeGraphs(parts: readonly { graph: NavGraphFile; dx: number; dz: number }[]): NavGraphFile {
  const out: NavGraphFile = { format: NAV_FORMAT, version: 1, nodes: [], edges: [], counts: [], geom: [], names: [] };
  const nodeAt = new Map<string, number>();
  const nameAt = new Map<string, number>();
  const edgeKeys = new Set<string>();
  for (const { graph: g, dx, dz } of parts) {
    const ddx = Math.round(dx * 10);
    const ddz = Math.round(dz * 10);
    const nodeMap: number[] = [];
    for (let i = 0; i < g.nodes.length / 2; i++) {
      const x = g.nodes[2 * i]! + ddx;
      const z = g.nodes[2 * i + 1]! + ddz;
      const key = `${x},${z}`;
      let k = nodeAt.get(key);
      if (k === undefined) {
        k = out.nodes.length / 2;
        out.nodes.push(x, z);
        nodeAt.set(key, k);
      }
      nodeMap.push(k);
    }
    let g0 = 0;
    for (let e = 0; e < g.counts.length; e++) {
      const f = g.edges.slice(e * EDGE_FIELDS, (e + 1) * EDGE_FIELDS);
      const n = g.counts[e]!;
      const geom = g.geom.slice(g0, g0 + n * 3);
      g0 += n * 3;
      const from = nodeMap[f[0]!]!;
      const to = nodeMap[f[1]!]!;
      if (geom.length) {
        geom[0]! += ddx;
        geom[1]! += ddz;
      }
      const key = `${from},${to},${f[2]},${f[5]},${geom.join(',')}`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      let name = f[4]!;
      if (name >= 0) {
        const s = g.names[name]!;
        name = nameAt.get(s) ?? -1;
        if (name < 0) {
          name = out.names.length;
          out.names.push(s);
          nameAt.set(s, name);
        }
      }
      out.edges.push(from, to, f[2]!, f[3]!, name, f[5]!);
      out.counts.push(n);
      out.geom.push(...geom);
    }
  }
  return out;
}

/** One place index from several: each moved by its shift, a place both blocks list (same name, kind and point) kept once. */
export function mergePlaces(parts: readonly { places: PlacesFile | undefined; dx: number; dz: number }[]): PlacesFile {
  const seen = new Set<string>();
  const places: PlacesFile['places'] = [];
  for (const { places: f, dx, dz } of parts) {
    for (const pl of f?.places ?? []) {
      const moved: PlacesFile['places'][number] = [...pl];
      moved[2] = pl[2] + dx;
      moved[3] = pl[3] + dz;
      const key = `${moved[0]}|${moved[1]}|${moved[2]}|${moved[3]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      places.push(moved);
    }
  }
  return { format: PLACES_FORMAT, version: 1, places };
}

/** The merged file of the parts' JSON (`graph` or `places`), as bytes; `read` gives a part's bytes (undefined: the block has none). */
export function mergeNavFiles(kind: 'graph' | 'places', parts: readonly { bytes: Uint8Array | undefined; dx: number; dz: number }[]): Uint8Array {
  if (kind === 'graph')
    return utf8.encode(JSON.stringify(mergeGraphs(parts.flatMap((p) => (p.bytes ? [{ graph: JSON.parse(fromUtf8(p.bytes)) as NavGraphFile, dx: p.dx, dz: p.dz }] : [])))));
  return utf8.encode(JSON.stringify(mergePlaces(parts.map((p) => ({ places: p.bytes ? (JSON.parse(fromUtf8(p.bytes)) as PlacesFile) : undefined, dx: p.dx, dz: p.dz })))));
}
