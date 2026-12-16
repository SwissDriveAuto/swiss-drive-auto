/**
 * Serves a folder of map blocks (spec v0.34, `data/ch/<id>/`) as one world
 * package, so the viewer drives from block to block without knowing about
 * blocks. Every block is one root tile of the same 16 km grid; the stitched
 * world takes the start block's origin and grid, and each other block's
 * root becomes the root at its offset (negative columns and rows west and
 * north, as with a national base). Requests are routed to the block that
 * holds the tile, under the block's own tile numbers.
 *
 * Files whose contents are in a block's world frame (building and road
 * meshes, road lines, map and address tiles, tunnel portals) are shifted to
 * the start block's frame as they are served; terrain, land cover and
 * imagery are placed by the grid and are served as they are. The road graph
 * and the place index are merged (graph nodes at the same point are one).
 * Nothing in the block folders is changed.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { AddressManifest } from '../tools/village/world/address-format.ts';
import { EDGE_FIELDS, NAV_FORMAT, PLACES_FORMAT, type MapManifest, type NavGraphFile, type PlacesFile } from '../tools/village/world/nav-format.ts';
import { WORLD_FORMAT, type WorldLayer, type WorldLayerTile, type WorldManifest, type WorldTerrainTile } from '../tools/village/world/types.ts';
import type { RoadLinesFile } from '../tools/village/types.ts';
import type { TunnelsFile } from '../tools/village/tunnels.ts';

/** A built block as the stitch sees it. */
export interface StitchBlock {
  id: string;
  dir: string;
  manifest: WorldManifest;
}

/** A block placed in the stitched world: its root column and row and the shift from its frame to the world's. */
interface Placed extends StitchBlock {
  col: number;
  row: number;
  dx: number;
  dz: number;
}

/** What a request maps to: a block's file and how to shift it, or a merged file. */
export type Route =
  | { kind: 'file'; file: string; shift?: Shift; dx: number; dz: number }
  | { kind: 'graph' }
  | { kind: 'places' };

type Shift = 'glb' | 'road-lines' | 'corner' | 'tunnels';

const LAYERS = ['buildings', 'buildingsFar', 'roads', 'roadLines'] as const;
const LAYER_SHIFT: Record<(typeof LAYERS)[number], Shift> = { buildings: 'glb', buildingsFar: 'glb', roads: 'glb', roadLines: 'road-lines' };
const GRAPH = 'nav/graph.json';
const PLACES = 'nav/places.json';

/** The built blocks in `dir`: subfolders with a block.json and a world manifest. */
export function readBlocks(dir: string): StitchBlock[] {
  if (!existsSync(dir)) return [];
  const out: StitchBlock[] = [];
  for (const id of readdirSync(dir).sort()) {
    const sub = path.join(dir, id);
    if (!/^\d{4}-\d{4}$/.test(id) || !existsSync(path.join(sub, 'block.json')) || !existsSync(path.join(sub, 'manifest.json'))) continue;
    try {
      out.push({ id, dir: sub, manifest: JSON.parse(readFileSync(path.join(sub, 'manifest.json'), 'utf8')) as WorldManifest });
    } catch {
      // a block being written: left out until it is readable
    }
  }
  return out;
}

/** Whether `dir` is a folder of blocks rather than one package. */
export const isBlocksFolder = (dir: string): boolean => !existsSync(path.join(dir, 'manifest.json')) && readBlocks(dir).length > 0;

/** Whether two manifests share the grid geometry a stitch needs. */
function compatible(a: WorldManifest, b: WorldManifest): boolean {
  const ga = a.grid;
  const gb = b.grid;
  if (ga.rootSize !== gb.rootSize || ga.levels !== gb.levels || a.posts !== b.posts || a.version !== b.version) return false;
  if ((ga.originE - gb.originE) % ga.rootSize !== 0 || (ga.originN - gb.originN) % ga.rootSize !== 0) return false;
  if ((gb.cols ?? 1) !== 1 || (gb.rows ?? 1) !== 1 || (gb.x0 ?? 0) !== 0 || (gb.y0 ?? 0) !== 0) return false;
  return a.terrain.files === b.terrain.files;
}

const remap = (x: number, y: number, level: number, p: Placed): [number, number] => [x + p.col * 2 ** level, y + p.row * 2 ** level];

/**
 * One world over `blocks`, in the frame of block `startId` (default: the
 * first). Blocks that do not fit the start block's grid are left out and
 * named in `skipped`.
 */
export class StitchedWorld {
  readonly manifest: WorldManifest;
  readonly start: string;
  readonly skipped: string[] = [];
  private readonly placed: Placed[] = [];
  private readonly byRoot = new Map<string, Placed>();
  private graph?: NavGraphFile;
  private places?: PlacesFile;

  constructor(blocks: readonly StitchBlock[], startId?: string) {
    const first = blocks.find((b) => b.id === startId) ?? blocks[0];
    if (!first) throw new Error('no built blocks to show');
    this.start = first.id;
    const s = first.manifest;
    const size = s.grid.rootSize;
    for (const b of blocks) {
      if (b !== first && !compatible(s, b.manifest)) {
        this.skipped.push(b.id);
        continue;
      }
      const m = b.manifest;
      const p: Placed = { ...b, col: (m.grid.originE - s.grid.originE) / size, row: (s.grid.originN - m.grid.originN) / size, dx: m.origin.e0 - s.origin.e0, dz: s.origin.n0 - m.origin.n0 };
      this.placed.push(p);
      this.byRoot.set(`${p.col},${p.row}`, p);
    }
    this.manifest = this.merge(s);
  }

  /** The blocks shown, with their root column and row. */
  get blocks(): { id: string; col: number; row: number }[] {
    return this.placed.map((p) => ({ id: p.id, col: p.col, row: p.row }));
  }

  private merge(s: WorldManifest): WorldManifest {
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
    };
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
    const address = this.mergeAddress();
    if (address) m.address = address;
    else delete m.address;
    const map = this.mergeMap();
    if (map) m.map = map;
    else delete m.map;
    return m;
  }

  /** Tile grids of the address and map layers: one origin for all, each block's tiles moved by whole tiles. */
  private gridOrigin(get: (m: WorldManifest) => { originX: number; originZ: number } | undefined): { originX: number; originZ: number } | undefined {
    const P = this.placed.filter((p) => get(p.manifest));
    if (!P.length) return undefined;
    return { originX: Math.min(...P.map((p) => get(p.manifest)!.originX + p.dx)), originZ: Math.min(...P.map((p) => get(p.manifest)!.originZ + p.dz)) };
  }

  private mergeAddress(): AddressManifest | undefined {
    const o = this.gridOrigin((m) => m.address);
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
    const o = this.gridOrigin((m) => m.map);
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
    return { ...o, levels, graph: GRAPH, places: PLACES, counts };
  }

  /** The block file behind a request path of the stitched package, or undefined. */
  route(rel: string): Route | undefined {
    if (rel === GRAPH && this.manifest.map) return { kind: 'graph' };
    if (rel === PLACES && this.manifest.map) return { kind: 'places' };
    const direct = /^blocks\/(\d{4}-\d{4})\/(.+)$/.exec(rel);
    if (direct) {
      const p = this.placed.find((q) => q.id === direct[1]);
      if (!p) return undefined;
      return { kind: 'file', file: path.join(p.dir, direct[2]!), shift: direct[2]!.endsWith('tunnels.json') ? 'tunnels' : undefined, dx: p.dx, dz: p.dz };
    }
    const m = this.manifest;
    // terrain, land cover, imagery: placed by the grid, served as they are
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

  private tileRoute(pattern: string, t: Matched, level: number, shift?: Shift): Route | undefined {
    const n = 2 ** level;
    const p = this.byRoot.get(`${Math.floor(t.x / n)},${Math.floor(t.y / n)}`);
    if (!p) return undefined;
    const local = fill(pattern, { ...t, x: t.x - p.col * n, y: t.y - p.row * n });
    return { kind: 'file', file: path.join(p.dir, local), shift, dx: p.dx, dz: p.dz };
  }

  /** A map or address tile: the block whose own tile grid holds it (the first whose area has the tile's centre and whose file exists). */
  private gridRoute(t: Matched, grid: { originX: number; originZ: number }, size: number, own: (m: WorldManifest) => { originX: number; originZ: number; files: string } | undefined): Route | undefined {
    const cx = grid.originX + (t.x + 0.5) * size;
    const cz = grid.originZ + (t.y + 0.5) * size;
    for (const p of this.placed) {
      const g = own(p.manifest);
      const r = p.manifest.area;
      const lx = cx - p.dx;
      const lz = cz - p.dz;
      if (!g || lx < r.minX || lx > r.maxX || lz < r.minZ || lz > r.maxZ) continue;
      const file = path.join(p.dir, fill(g.files, { x: Math.floor((lx - g.originX) / size), y: Math.floor((lz - g.originZ) / size) }));
      if (existsSync(file)) return { kind: 'file', file, shift: 'corner', dx: p.dx, dz: p.dz };
    }
    return undefined;
  }

  /** The bytes to serve for a route, shifted into the stitched frame. */
  read(route: Route): Buffer | undefined {
    if (route.kind === 'graph') return Buffer.from(JSON.stringify((this.graph ??= this.mergeGraph())));
    if (route.kind === 'places') return Buffer.from(JSON.stringify((this.places ??= this.mergePlaces())));
    if (!existsSync(route.file) || !statSync(route.file).isFile()) return undefined;
    const raw = readFileSync(route.file);
    if (!route.shift || (route.dx === 0 && route.dz === 0)) return raw;
    if (route.shift === 'glb') return shiftGlb(raw, route.dx, route.dz);
    const json = JSON.parse(raw.toString('utf8')) as unknown;
    if (route.shift === 'road-lines') shiftRoadLines(json as RoadLinesFile, route.dx, route.dz);
    else if (route.shift === 'tunnels') shiftTunnels(json as TunnelsFile, route.dx, route.dz);
    else {
      const c = json as { x0: number; z0: number };
      c.x0 += route.dx;
      c.z0 += route.dz;
    }
    return Buffer.from(JSON.stringify(json));
  }

  private navFile<T>(p: Placed, key: 'graph' | 'places'): T | undefined {
    const rel = p.manifest.map?.[key];
    const file = rel && path.join(p.dir, rel);
    return file && existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : undefined;
  }

  private mergeGraph(): NavGraphFile {
    const graphs = this.placed.map((p) => ({ p, g: this.navFile<NavGraphFile>(p, 'graph') })).filter((x) => x.g);
    return mergeGraphs(graphs.map(({ p, g }) => ({ graph: g!, dx: p.dx, dz: p.dz })));
  }

  private mergePlaces(): PlacesFile {
    const seen = new Set<string>();
    const places: PlacesFile['places'] = [];
    for (const p of this.placed) {
      const f = this.navFile<PlacesFile>(p, 'places');
      for (const pl of f?.places ?? []) {
        const moved: PlacesFile['places'][number] = [...pl];
        moved[2] = pl[2] + p.dx;
        moved[3] = pl[3] + p.dz;
        const key = `${moved[0]}|${moved[1]}|${moved[2]}|${moved[3]}`;
        if (seen.has(key)) continue;
        seen.add(key);
        places.push(moved);
      }
    }
    return { format: PLACES_FORMAT, version: 1, places };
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

function mergeSources(ms: readonly WorldManifest[]): WorldManifest['sources'] {
  const by = new Map<string, WorldManifest['sources'][number]>();
  for (const m of ms) {
    for (const s of m.sources) {
      const o = by.get(s.collection);
      if (!o) by.set(s.collection, { ...s, dates: [...s.dates] });
      else {
        o.tiles += s.tiles;
        o.dates = [...new Set([...o.dates, ...s.dates])].sort();
      }
    }
  }
  return [...by.values()];
}

// ------------------------------------------------------------------ shifts

/** Moves every vertex position of a GLB (float VEC3, as tools/house/gltf.ts writes them) and the building groups' boxes in its extras. */
export function shiftGlb(glb: Uint8Array, dx: number, dz: number): Buffer {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB');
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as {
    nodes?: { extras?: { groups?: { min: number[]; max: number[] }[] } }[];
    meshes?: { primitives: { attributes: { POSITION?: number } }[] }[];
    accessors: { bufferView: number; byteOffset?: number; count: number; componentType: number; type: string; min?: number[]; max?: number[] }[];
    bufferViews: { byteOffset?: number; byteStride?: number }[];
  };
  const binStart = 20 + jsonLength + 8;
  const out = Buffer.from(glb);
  const bin = new DataView(out.buffer, out.byteOffset + binStart, out.byteLength - binStart);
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
  while (Buffer.byteLength(text) % 4) text += ' ';
  const jsonBytes = Buffer.from(text);
  const rest = out.subarray(20 + jsonLength);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + jsonBytes.length + rest.length, 8);
  head.writeUInt32LE(jsonBytes.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, jsonBytes, rest]);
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
 * One road graph from several (positions in decimetres): each moved by its
 * shift, nodes at the same point merged (a road crossing a block edge ends at
 * the same swisstopo node in both blocks), an edge both blocks hold kept once.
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
