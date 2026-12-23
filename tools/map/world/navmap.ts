/**
 * The map and navigation layer of a world package (nav-format.ts): the
 * routable road graph, the place index for search and the vector tiles of
 * the full-screen map, built from the swissTLM3D GeoPackage.
 *
 * The pure parts (classifying, simplifying, clipping, the graph, the tiles)
 * are separate from the GeoPackage reading at the end, so tests use invented
 * features.
 */
import { DatabaseSync } from 'node:sqlite';
import type { Polygon, Rect, Ring } from '../../lib/geometry.ts';
import { featuresInRect, parseGpkg, type Polyline3 } from '../geopackage.ts';
import { CONNECTOR_REACH, mergeConnectors, type MergeLine } from '../road-connectors.ts';
import { roadRowsInRect } from '../road-rows.ts';
import type { RoadWidth } from '../../survey/format.ts';
import { clipPolyline, isConnector, isMotorwayAccess, roadSurface, roadWidth } from '../roads.ts';
import type { Origin } from '../terrain.ts';
import {
  deltaEncode,
  MAP_TILE_FORMAT,
  NAV_CLASSES,
  NAV_FLAG,
  NAV_FORMAT,
  PLACE_KINDS,
  PLACES_FORMAT,
  type MapAreaClass,
  type MapLineClass,
  type MapTileFile,
  type NavClass,
  type NavGraphFile,
  type Place,
  type PlaceKind,
  type PlacesFile,
} from './nav-format.ts';

// ------------------------------------------------------------------ classifying

/** The swissTLM3D road attributes the layer reads. */
export interface NavRoadAttributes {
  objektart: string;
  belagsart?: string | null;
  kunstbaute?: string | null;
  richtungsgetrennt?: string | null;
  kreisel?: string | null;
  befahrbarkeit?: string | null;
  verkehrsbeschraenkung?: string | null;
  verkehrsbedeutung?: string | null;
}

const CLASS_OF: Readonly<Record<string, NavClass>> = {
  Autobahn: 'motorway',
  Autostrasse: 'expressway',
  Einfahrt: 'ramp',
  Ausfahrt: 'ramp',
  '10m Strasse': 'road10',
  '8m Strasse': 'road8',
  '6m Strasse': 'road6',
  '4m Strasse': 'road4',
  Verbindung: 'link',
  '3m Strasse': 'road3',
  Zufahrt: 'access',
  Dienstzufahrt: 'access',
  Platz: 'square',
  Raststaette: 'square',
  '2m Weg': 'path2',
  '2m Wegfragment': 'path1',
  '1m Weg': 'path1',
  '1m Wegfragment': 'path1',
  'Markierte Spur': 'trail',
};
const MOTOR_ONLY = new Set<NavClass>(['motorway', 'expressway', 'ramp']);
const NO_CARS = new Set<NavClass>(['path2', 'path1', 'trail']);
const CARRIED = new Set(['Bruecke', 'Bruecke mit Galerie', 'Bruecke mit Treppe', 'Gedeckte Bruecke', 'Steg', 'Staudamm', 'Staumauer, Wehr']);
const CLOSED = new Set(['Allgemeines Fahrverbot', 'Gesperrt']);

/**
 * The graph class and flags of a road line, or undefined when it is not part
 * of the graph (via ferratas, ferries, car trains). Cars may use road classes
 * unless the line is marked not drivable, closed or a stair; one-way for cars
 * are separated carriageways (motorways, ramps, dual roads) and roundabouts,
 * both digitised in the direction of travel. Walkers may use everything but
 * motorways, expressways and their ramps. A motorway access road counts as a
 * 6 m road, not as a ramp: some are named streets, open to walkers.
 */
export function classifyNavRoad(a: NavRoadAttributes): { cls: NavClass; flags: number } | undefined {
  const cls = isMotorwayAccess(a) ? 'road6' : CLASS_OF[a.objektart];
  if (!cls) return undefined;
  let flags = 0;
  const stairs = !!a.kunstbaute && a.kunstbaute.includes('Treppe') && !a.kunstbaute.startsWith('Bruecke');
  if (!NO_CARS.has(cls) && a.befahrbarkeit !== 'Falsch' && !CLOSED.has(a.verkehrsbeschraenkung ?? '') && !stairs) flags |= NAV_FLAG.car;
  if (flags & NAV_FLAG.car && (a.richtungsgetrennt === 'Wahr' || a.kreisel === 'Wahr')) flags |= NAV_FLAG.oneway;
  if (a.kreisel === 'Wahr') flags |= NAV_FLAG.roundabout;
  if (!MOTOR_ONLY.has(cls)) flags |= NAV_FLAG.foot;
  if (a.kunstbaute === 'Tunnel') flags |= NAV_FLAG.tunnel;
  if (a.kunstbaute && CARRIED.has(a.kunstbaute)) flags |= NAV_FLAG.bridge;
  return { cls, flags };
}

/** How a road line is drawn on the map (by class and surface; tunnels apart), or undefined. */
export function mapRoadClass(a: NavRoadAttributes): MapLineClass | undefined {
  const c = classifyNavRoad(a);
  if (!c) return a.objektart === 'Klettersteig' ? 'trail' : undefined;
  if (c.flags & NAV_FLAG.tunnel) return NO_CARS.has(c.cls) ? undefined : 'tunnel';
  switch (c.cls) {
    case 'motorway':
      return 'motorway';
    case 'expressway':
      return 'expressway';
    case 'ramp':
      return 'ramp';
    case 'road10':
    case 'road8':
      return 'major';
    case 'road6':
      return 'main';
    case 'road4':
    case 'link':
      return a.belagsart === 'Natur' ? 'track' : 'road';
    case 'road3':
    case 'access':
    case 'square':
      return a.belagsart === 'Natur' ? 'track' : 'minor';
    case 'path2':
      return 'path';
    default:
      return 'trail';
  }
}

/** Land cover (`tlm_bb_bodenbedeckung` objektart) drawn on the map. */
export const AREA_OF: Readonly<Record<string, MapAreaClass>> = {
  'Stehende Gewaesser': 'water',
  Fliessgewaesser: 'water',
  Wald: 'forest',
  'Wald offen': 'scrub',
  Gebueschwald: 'scrub',
  Gehoelzflaeche: 'scrub',
  Fels: 'rock',
  'Fels locker': 'rock',
  Felsbloecke: 'rock',
  'Felsbloecke locker': 'rock',
  Lockergestein: 'rock',
  'Lockergestein locker': 'rock',
};

// ------------------------------------------------------------------ geometry

/** Douglas–Peucker on flat points of `dims` numbers each (the first two are the plan position); keeps the ends. */
export function simplify(points: readonly number[], dims: number, tolerance: number): number[] {
  const n = points.length / dims;
  if (n <= 2 || tolerance <= 0) return [...points];
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const t2 = tolerance * tolerance;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = points[a * dims]!;
    const ay = points[a * dims + 1]!;
    const dx = points[b * dims]! - ax;
    const dy = points[b * dims + 1]! - ay;
    const l2 = dx * dx + dy * dy;
    let best = -1;
    let bestD = t2;
    for (let i = a + 1; i < b; i++) {
      const px = points[i * dims]! - ax;
      const py = points[i * dims + 1]! - ay;
      let d: number;
      if (l2 === 0) d = px * px + py * py;
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / l2));
        const ex = px - t * dx;
        const ey = py - t * dy;
        d = ex * ex + ey * ey;
      }
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) for (let k = 0; k < dims; k++) out.push(points[i * dims + k]!);
  return out;
}

/** A closed ring simplified (split in two halves so both ends stay), or undefined when it collapses. */
export function simplifyRing(ring: Ring, tolerance: number): Ring | undefined {
  const pts = ring.length > 1 && ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1] ? ring.slice(0, -1) : ring;
  if (pts.length < 3) return undefined;
  const mid = Math.floor(pts.length / 2);
  const flat = (r: Ring) => r.flatMap((p) => [p[0], p[1]]);
  const a = simplify(flat([...pts.slice(0, mid + 1)]), 2, tolerance);
  const b = simplify(flat([...pts.slice(mid), pts[0]!]), 2, tolerance);
  const out: Ring = [];
  for (let i = 0; i < a.length - 2; i += 2) out.push([a[i]!, a[i + 1]!]);
  for (let i = 0; i < b.length - 2; i += 2) out.push([b[i]!, b[i + 1]!]);
  return out.length >= 3 && Math.abs(ringArea(out)) > tolerance * tolerance ? out : undefined;
}

/** Signed area of a ring (positive counter-clockwise in E, N). */
export function ringArea(ring: Ring): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j]![0] - ring[i]![0]) * (ring[j]![1] + ring[i]![1]);
  return a / 2;
}

/** Sutherland–Hodgman: the part of a ring inside a rectangle (degenerate edges may run along its sides; fine for filling). */
export function clipRing(ring: Ring, r: Rect): Ring {
  let pts = ring;
  const edges: [(p: [number, number]) => boolean, (a: [number, number], b: [number, number]) => [number, number]][] = [
    [(p) => p[0] >= r.minE, (a, b) => [r.minE, a[1] + ((b[1] - a[1]) * (r.minE - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= r.maxE, (a, b) => [r.maxE, a[1] + ((b[1] - a[1]) * (r.maxE - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= r.minN, (a, b) => [a[0] + ((b[0] - a[0]) * (r.minN - a[1])) / (b[1] - a[1]), r.minN]],
    [(p) => p[1] <= r.maxN, (a, b) => [a[0] + ((b[0] - a[0]) * (r.maxN - a[1])) / (b[1] - a[1]), r.maxN]],
  ];
  for (const [inside, cross] of edges) {
    if (!pts.length) break;
    const out: Ring = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i]!;
      const prev = pts[(i + pts.length - 1) % pts.length]!;
      const ci = inside(cur);
      const pi = inside(prev);
      if (ci) {
        if (!pi) out.push(cross(prev, cur));
        out.push(cur);
      } else if (pi) out.push(cross(prev, cur));
    }
    pts = out;
  }
  return pts;
}

const ringBox = (ring: Ring): Rect => {
  const r = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
  for (const p of ring) {
    r.minE = Math.min(r.minE, p[0]);
    r.maxE = Math.max(r.maxE, p[0]);
    r.minN = Math.min(r.minN, p[1]);
    r.maxN = Math.max(r.maxN, p[1]);
  }
  return r;
};
const lineBox = (pts: readonly number[], dims: number): Rect => {
  const r = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
  for (let i = 0; i < pts.length; i += dims) {
    r.minE = Math.min(r.minE, pts[i]!);
    r.maxE = Math.max(r.maxE, pts[i]!);
    r.minN = Math.min(r.minN, pts[i + 1]!);
    r.maxN = Math.max(r.maxN, pts[i + 1]!);
  }
  return r;
};
const overlaps = (a: Rect, b: Rect) => a.minE <= b.maxE && a.maxE >= b.minE && a.minN <= b.maxN && a.maxN >= b.minN;

// ------------------------------------------------------------------ graph

/** One road line for the graph: class, flags, street name, points (E, N, H). */
export interface GraphLine {
  cls: NavClass;
  flags: number;
  name?: string;
  /** The swissTLM3D uuid (to merge lines read twice). */
  id?: string;
  points: Polyline3;
}

/** Node positions are snapped to this grid, m (swissTLM3D lines meet exactly at their ends). */
const NODE_GRID = 0.05;
/** Edge geometry is simplified to this tolerance, m. */
const GRAPH_TOLERANCE = 1;

/**
 * The graph of road lines: a node where line ends meet (any number of lines),
 * an edge per line with its length on the ground and its simplified geometry,
 * in the world frame. Lines of fewer than two points or no length are left out.
 */
export function buildGraph(lines: readonly GraphLine[], origin: Origin): NavGraphFile {
  const nodeIds = new Map<string, number>();
  const nodes: number[] = [];
  const dm = (v: number) => Math.round(v * 10);
  const nodeAt = (e: number, n: number): number => {
    const k = `${Math.round(e / NODE_GRID)},${Math.round(n / NODE_GRID)}`;
    let id = nodeIds.get(k);
    if (id === undefined) {
      id = nodes.length / 2;
      nodes.push(dm(e - origin.e0), dm(origin.n0 - n));
      nodeIds.set(k, id);
    }
    return id;
  };
  const names: string[] = [];
  const nameIds = new Map<string, number>();
  const edges: number[] = [];
  const counts: number[] = [];
  const geom: number[] = [];
  for (const l of lines) {
    const p = l.points;
    const n = p.length / 3;
    if (n < 2) continue;
    let length = 0;
    for (let i = 1; i < n; i++) {
      const dz = p[i * 3 + 2]! - p[(i - 1) * 3 + 2]!;
      length += Math.hypot(p[i * 3]! - p[(i - 1) * 3]!, p[i * 3 + 1]! - p[(i - 1) * 3 + 1]!, Number.isFinite(dz) ? dz : 0);
    }
    if (length <= 0) continue;
    const from = nodeAt(p[0]!, p[1]!);
    const to = nodeAt(p[(n - 1) * 3]!, p[(n - 1) * 3 + 1]!);
    let name = -1;
    if (l.name) {
      name = nameIds.get(l.name) ?? -1;
      if (name < 0) {
        name = names.push(l.name) - 1;
        nameIds.set(l.name, name);
      }
    }
    edges.push(from, to, NAV_CLASSES.indexOf(l.cls), l.flags, name, Math.max(1, dm(length)));
    const s = simplify(p, 3, GRAPH_TOLERANCE);
    const pts: number[] = [];
    for (let i = 0; i < s.length; i += 3) pts.push(dm(s[i]! - origin.e0), dm(origin.n0 - s[i + 1]!), Number.isFinite(s[i + 2]!) ? dm(s[i + 2]!) : 0);
    counts.push(pts.length / 3);
    for (const v of deltaEncode(pts, 3)) geom.push(v);
  }
  return { format: NAV_FORMAT, version: 1, nodes, edges, counts, geom, names };
}

/** Sizes of the connected parts of a graph (ignoring directions), largest first, in edges. */
export function componentSizes(g: NavGraphFile, edgeFields = 6): number[] {
  const nn = g.nodes.length / 2;
  const parent = Int32Array.from({ length: nn }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  const ne = g.edges.length / edgeFields;
  for (let e = 0; e < ne; e++) {
    const a = find(g.edges[e * edgeFields]!);
    const b = find(g.edges[e * edgeFields + 1]!);
    if (a !== b) parent[a] = b;
  }
  const size = new Map<number, number>();
  for (let e = 0; e < ne; e++) {
    const r = find(g.edges[e * edgeFields]!);
    size.set(r, (size.get(r) ?? 0) + 1);
  }
  return [...size.values()].sort((a, b) => b - a);
}

// ------------------------------------------------------------------ places

/** A raw place before it is put in the world frame. */
export interface RawPlace {
  name: string;
  kind: PlaceKind;
  e: number;
  n: number;
  rank: number;
  area?: string;
  /** A part of a city district (`Quartierteil`): left out of the country's places. */
  district?: boolean;
}

/** The place index in the world frame, sorted by name; duplicates (same name, kind and area within 50 m) once. */
export function buildPlaces(raw: readonly RawPlace[], origin: Origin, area: Rect): PlacesFile {
  const places: Place[] = [];
  const seen = new Map<string, { e: number; n: number }[]>();
  for (const p of [...raw].sort((a, b) => a.name.localeCompare(b.name) || b.rank - a.rank)) {
    if (!p.name.trim() || p.e < area.minE || p.e > area.maxE || p.n < area.minN || p.n > area.maxN) continue;
    const k = `${p.kind}|${p.name}|${p.area ?? ''}`;
    const near = seen.get(k) ?? [];
    if (near.some((q) => Math.hypot(q.e - p.e, q.n - p.n) < 50)) continue;
    near.push({ e: p.e, n: p.n });
    seen.set(k, near);
    const place: Place = [p.name, PLACE_KINDS.indexOf(p.kind), Math.round(p.e - origin.e0), Math.round(origin.n0 - p.n), Math.round(p.rank)];
    if (p.area) place.push(p.area);
    places.push(place);
  }
  return { format: PLACES_FORMAT, version: 1, places };
}

/** Streets as places: per street, the middle of its longest line; its rank is its whole length. */
export function streetPlaces(lines: readonly { id: string; name: string; area?: string; points: Polyline3 }[]): RawPlace[] {
  const byId = new Map<string, { name: string; area?: string; total: number; best: number; at: [number, number] }>();
  for (const l of lines) {
    const p = l.points;
    let len = 0;
    const cum = [0];
    for (let i = 3; i < p.length; i += 3) cum.push((len += Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!)));
    // the point half way along
    let at: [number, number] = [p[0]!, p[1]!];
    for (let i = 1; i < cum.length; i++)
      if (cum[i]! >= len / 2) {
        const t = (len / 2 - cum[i - 1]!) / Math.max(1e-9, cum[i]! - cum[i - 1]!);
        at = [p[(i - 1) * 3]! + (p[i * 3]! - p[(i - 1) * 3]!) * t, p[(i - 1) * 3 + 1]! + (p[i * 3 + 1]! - p[(i - 1) * 3 + 1]!) * t];
        break;
      }
    const s = byId.get(l.id);
    if (!s) byId.set(l.id, { name: l.name, ...(l.area ? { area: l.area } : {}), total: len, best: len, at });
    else {
      s.total += len;
      if (len > s.best) {
        s.best = len;
        s.at = at;
      }
    }
  }
  return [...byId.values()].map((s) => ({ name: s.name, kind: 'street', e: s.at[0], n: s.at[1], rank: s.total, ...(s.area ? { area: s.area } : {}) }));
}

// ------------------------------------------------------------------ map tiles

/** A feature to draw: a polyline (flat E, N) or a polygon, with its class and the coarsest map level that shows it. */
export type MapFeature = { kind: 'line'; cls: MapLineClass; minLevel: number; points: number[] } | { kind: 'area'; cls: MapAreaClass; minLevel: number; polygon: Polygon };

/** One level of the map tiles as the build makes them. */
export interface MapLevelSpec {
  /** Tile side, m. */
  size: number;
  /** Coordinate unit, m. */
  quantum: number;
  /** Simplification tolerance, m. */
  tolerance: number;
  /** Areas smaller than this are left out, m². */
  minArea: number;
  minMetresPerPixel: number;
}

/** Overview (8 km tiles), the middle zoom (2 km) and the close zoom (1 km, with buildings and every path). */
export const MAP_LEVELS: readonly MapLevelSpec[] = [
  { size: 8000, quantum: 2, tolerance: 6, minArea: 30000, minMetresPerPixel: 12 },
  { size: 2000, quantum: 0.5, tolerance: 1.5, minArea: 1500, minMetresPerPixel: 2.5 },
  { size: 1000, quantum: 0.1, tolerance: 0.3, minArea: 0, minMetresPerPixel: 0 },
];

/** The coarsest level each line class is drawn at. */
export const LINE_MIN_LEVEL: Readonly<Record<MapLineClass, number>> = {
  motorway: 0,
  expressway: 0,
  ramp: 0,
  major: 0,
  main: 0,
  road: 0,
  rail: 0,
  railtunnel: 0,
  border: 0,
  tunnel: 1,
  minor: 1,
  track: 1,
  path: 1,
  cable: 1,
  stream: 2,
  trail: 2,
};
export const AREA_MIN_LEVEL: Readonly<Record<MapAreaClass, number>> = { water: 0, forest: 0, rock: 0, scrub: 1, building: 2 };

/**
 * The country overview of the national base (v0.22): 32 km tiles over the
 * whole country, for the map zoomed out further than the overview level;
 * where the package has no finer tiles (outside the region of detail) the
 * map draws it at every zoom. Only the classes in NATIONAL_MAP_CLASSES.
 */
export const NATIONAL_MAP_LEVEL: MapLevelSpec = { size: 32000, quantum: 8, tolerance: 20, minArea: 400000, minMetresPerPixel: 40 };
export const NATIONAL_MAP_CLASSES: ReadonlySet<string> = new Set<MapLineClass | MapAreaClass>(['motorway', 'expressway', 'ramp', 'major', 'main', 'rail', 'border', 'water', 'forest', 'rock']);
/** Where the country overview's tiles are, relative to the package. */
export const NATIONAL_MAP_FILES = 'map/n/{x}_{y}.json';
/** The national border alone, for the minimap (`MapManifest.border`). */
export const BORDER_FILE = 'nav/border.json';

/**
 * The map tiles of one block (a square of whole tiles of every level):
 * every feature simplified per level, clipped to each tile it meets (with a
 * small margin, so tiles drawn side by side leave no seam), quantised to the
 * level's unit relative to the tile's north-west corner and delta-encoded.
 * `grid` is the tile grid's north-west corner (LV95); tile (x, y) of a level
 * covers E originE + x·size …, N originN − y·size … downwards.
 */
export function buildMapTiles(features: readonly MapFeature[], block: Rect, grid: { originE: number; originN: number }, origin: Origin, levels: readonly MapLevelSpec[] = MAP_LEVELS): Map<string, { level: number; x: number; y: number; tile: MapTileFile }> {
  const out = new Map<string, { level: number; x: number; y: number; tile: MapTileFile }>();
  levels.forEach((lv, level) => {
    const x0 = Math.round((block.minE - grid.originE) / lv.size);
    const x1 = Math.round((block.maxE - grid.originE) / lv.size);
    const y0 = Math.round((grid.originN - block.maxN) / lv.size);
    const y1 = Math.round((grid.originN - block.minN) / lv.size);
    const pad = Math.max(4 * lv.quantum, 1);
    const tiles: { x: number; y: number; rect: Rect; padded: Rect; tile: MapTileFile }[] = [];
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const rect = { minE: grid.originE + x * lv.size, maxE: grid.originE + (x + 1) * lv.size, maxN: grid.originN - y * lv.size, minN: grid.originN - (y + 1) * lv.size };
        tiles.push({ x, y, rect, padded: { minE: rect.minE - pad, minN: rect.minN - pad, maxE: rect.maxE + pad, maxN: rect.maxN + pad }, tile: { format: MAP_TILE_FORMAT, version: 1, x0: rect.minE - origin.e0, z0: origin.n0 - rect.maxN, q: lv.quantum, lines: {}, areas: {} } });
      }
    const q = (v: number) => Math.round(v / lv.quantum);
    // tile-relative quantised coordinates: x east from the tile's west edge, z south from its north edge
    const encode = (t: (typeof tiles)[number], flat: readonly number[]): number[] => {
      const pts: number[] = [];
      for (let i = 0; i < flat.length; i += 2) {
        const px = q(flat[i]! - t.rect.minE);
        const pz = q(t.rect.maxN - flat[i + 1]!);
        // drop repeated points after quantising
        if (pts.length && pts[pts.length - 2] === px && pts[pts.length - 1] === pz) continue;
        pts.push(px, pz);
      }
      return deltaEncode(pts, 2);
    };
    for (const f of features) {
      if (f.minLevel > level) continue;
      if (f.kind === 'line') {
        const s = simplify(f.points, 2, lv.tolerance);
        if (s.length < 4) continue;
        const box = lineBox(s, 2);
        for (const t of tiles) {
          if (!overlaps(box, t.padded)) continue;
          for (const p2 of clipFlat(s, t.padded)) {
            const enc = encode(t, p2);
            if (enc.length >= 4) (t.tile.lines[f.cls] ??= []).push(enc);
          }
        }
      } else {
        const outer = f.polygon[0];
        if (!outer || Math.abs(ringArea(outer)) < lv.minArea) continue;
        const shell = simplifyRing(outer, lv.tolerance);
        if (!shell) continue;
        const holes = f.polygon
          .slice(1)
          .map((r) => simplifyRing(r, lv.tolerance))
          .filter((r): r is Ring => !!r && Math.abs(ringArea(r)) >= Math.max(lv.minArea / 4, lv.quantum * lv.quantum * 4));
        const rings = [shell, ...holes];
        const box = ringBox(shell);
        for (const t of tiles) {
          if (!overlaps(box, t.padded)) continue;
          const parts: number[][] = [];
          for (const r of rings) {
            const c = clipRing(r, t.padded);
            if (c.length < 3) continue;
            const enc = encode(t, c.flatMap((p) => [p[0], p[1]]));
            if (enc.length >= 6) parts.push(enc);
          }
          if (parts.length) (t.tile.areas[f.cls] ??= []).push(parts);
        }
      }
    }
    for (const t of tiles) {
      if (!Object.keys(t.tile.lines).length && !Object.keys(t.tile.areas).length) continue;
      out.set(`${level}/${t.x}_${t.y}`, { level, x: t.x, y: t.y, tile: t.tile });
    }
  });
  return out;
}

/** The pieces of a line of E, N pairs inside `rect`. */
function clipFlat(points: readonly number[], rect: Rect): number[][] {
  const flat3: number[] = [];
  for (let i = 0; i < points.length; i += 2) flat3.push(points[i]!, points[i + 1]!, 0);
  return clipPolyline(flat3, rect).map((piece) => piece.points.filter((_, i) => i % 3 < 2));
}

/** The pieces of the national border (`borderLines`) that may pass through `rect`, as features. */
export function borderFeatures(lines: readonly number[][], rect: Rect): MapFeature[] {
  return lines.filter((l) => overlaps(lineBox(l, 2), rect)).map((points) => ({ kind: 'line', cls: 'border', minLevel: LINE_MIN_LEVEL.border, points }));
}

/**
 * The national border in `rect` as one map tile with the detail of the middle
 * zoom, or undefined where it has none. The tile is the square from the
 * north-west corner of `rect` that holds it.
 */
export function borderTile(lines: readonly number[][], rect: Rect, origin: Origin): MapTileFile | undefined {
  const size = Math.max(rect.maxE - rect.minE, rect.maxN - rect.minN);
  const square = { minE: rect.minE, maxE: rect.minE + size, minN: rect.maxN - size, maxN: rect.maxN };
  // only what lies in `rect` itself; simplified before the cut, so neighbouring packages meet at their edge
  const inside = borderFeatures(lines, rect).flatMap((f) => (f.kind === 'line' ? clipFlat(simplify(f.points, 2, MAP_LEVELS[1]!.tolerance), rect).map((points) => ({ ...f, points })) : []));
  if (!inside.length) return undefined;
  const tiles = buildMapTiles(inside, square, { originE: square.minE, originN: square.maxN }, origin, [{ ...MAP_LEVELS[1]!, size }]);
  return tiles.get('0/0_0')?.tile;
}

// ------------------------------------------------------------------ reading the GeoPackage

export const ROADS = 'tlm_strassen_strasse';
/** Tables and attributes a GeoPackage does not have are left out (older releases, test files). */
export const OPTIONAL = { optional: true };
export const hasTables = (db: DatabaseSync, ...names: string[]) => names.every((n) => !!db.prepare('SELECT name FROM sqlite_master WHERE name = ?').get(n));

/** The road lines of the graph in `rect` with their street names. */
export function readGraphLines(gpkg: string, rect: Rect, widths?: ReadonlyMap<string, RoadWidth>): GraphLine[] {
  return graphLinesOf(roadRowsInRect(gpkg, GRAPH_COLUMNS, rect, { ...OPTIONAL, ...(widths ? { widths } : {}) }));
}

/** The columns `graphLinesOf` reads. */
export const GRAPH_COLUMNS = ['uuid', 'objektart', 'belagsart', 'kunstbaute', 'richtungsgetrennt', 'kreisel', 'befahrbarkeit', 'verkehrsbeschraenkung', 'verkehrsbedeutung', 'strassenname'] as const;

/** The graph lines of road rows (with `GRAPH_COLUMNS` and `geom`); `id` is the line's uuid, so lines read twice can be merged. */
export function graphLinesOf(rows: readonly Record<string, unknown>[]): GraphLine[] {
  const out: GraphLine[] = [];
  for (const row of rows) {
    const c = classifyNavRoad(row as unknown as NavRoadAttributes);
    if (!c || !(row.geom instanceof Uint8Array)) continue;
    const name = typeof row.strassenname === 'string' && row.strassenname.trim() ? row.strassenname.trim() : undefined;
    for (const points of parseGpkg(row.geom).lines) out.push({ ...c, ...(name ? { name } : {}), ...(typeof row.uuid === 'string' ? { id: row.uuid } : {}), points });
  }
  return out;
}

const SETTLEMENT_RANK: Readonly<Record<string, number>> = { '< 20': 0, '20 bis 49': 1, '50 bis 99': 2, '100 bis 999': 3, "1'000 bis 1'999": 4, "2'000 bis 9'999": 5, "10'000 bis 49'999": 6, "50'000 bis 99'999": 7, '>= 100000': 8 };
const STOP_KIND: Readonly<Record<string, PlaceKind>> = { 'Haltestelle Bahn': 'station', 'Haltestelle Bus': 'stop', 'Haltestelle Schiff': 'pier', 'Uebrige Bahnen': 'lift' };

/** Settlements, stops and streets in `rect` as raw places. */
/** The settlements and localities in `rect` (`tlm_namen_siedlungsname_zentrum`), ranked by their population class. */
export function readSettlements(gpkg: string, rect: Rect): RawPlace[] {
  const places: RawPlace[] = [];
  for (const row of featuresInRect(gpkg, 'tlm_namen_siedlungsname_zentrum', ['objektart', 'name', 'einwohnerkategorie'], rect, 'geom', OPTIONAL)) {
    if (typeof row.name !== 'string' || !(row.geom instanceof Uint8Array)) continue;
    const p = parseGpkg(row.geom).points[0];
    if (!p) continue;
    const kind: PlaceKind = row.objektart === 'Ort' || row.objektart === 'Ortsteil' ? 'town' : 'locality';
    places.push({ name: row.name, kind, e: p[0], n: p[1], rank: SETTLEMENT_RANK[String(row.einwohnerkategorie)] ?? 0, ...(row.objektart === 'Quartierteil' ? { district: true } : {}) });
  }
  return places;
}

/** The public transport stops in `rect` (`tlm_oev_haltestelle`): stations, stops, piers and lifts. */
export function readStops(gpkg: string, rect: Rect): RawPlace[] {
  const places: RawPlace[] = [];
  for (const row of featuresInRect(gpkg, 'tlm_oev_haltestelle', ['objektart', 'name'], rect, 'geom', OPTIONAL)) {
    if (typeof row.name !== 'string' || !(row.geom instanceof Uint8Array)) continue;
    const p = parseGpkg(row.geom).points[0];
    if (!p) continue;
    places.push({ name: row.name, kind: STOP_KIND[String(row.objektart)] ?? 'stop', e: p[0], n: p[1], rank: 0 });
  }
  return places;
}

export function readPlaces(gpkg: string, rect: Rect, widths?: ReadonlyMap<string, RoadWidth>): { places: RawPlace[]; counts: Partial<Record<PlaceKind, number>> } {
  const places: RawPlace[] = [...readSettlements(gpkg, rect), ...readStops(gpkg, rect)];
  places.push(...streetPlaces(readStreetLines(gpkg, rect, widths)));
  const counts: Partial<Record<PlaceKind, number>> = {};
  for (const p of places) counts[p.kind] = (counts[p.kind] ?? 0) + 1;
  return { places, counts };
}

/**
 * The street of each road line in `wanted` (by its uuid): the official street
 * (`tlm_strassen_strassenname`) with its name and municipality. The link
 * tables have no index, so they are read whole into maps (about a second)
 * instead of joined. Empty when the GeoPackage has no street tables.
 */
export function streetsOfLines(db: DatabaseSync, wanted: ReadonlySet<unknown>): Map<unknown, { id: string; name: string; area?: string }> {
  const out = new Map<unknown, { id: string; name: string; area?: string }>();
  if (!wanted.size || !hasTables(db, 'tlm_strassen_strassenname_strasse', 'tlm_strassen_strassenname')) return out;
  const streetOf = new Map<unknown, unknown>();
  for (const l of db.prepare('SELECT tlm_strasse_uuid AS a, tlm_strassenname_uuid AS b FROM tlm_strassen_strassenname_strasse').iterate() as Iterable<Record<string, unknown>>) if (wanted.has(l.a)) streetOf.set(l.a, l.b);
  const streets = new Set(streetOf.values());
  const names = new Map<unknown, { name: string; area?: string }>();
  for (const n of db.prepare('SELECT uuid, name, gdename FROM tlm_strassen_strassenname').iterate() as Iterable<Record<string, unknown>>)
    if (streets.has(n.uuid) && typeof n.name === 'string') names.set(n.uuid, { name: n.name, ...(typeof n.gdename === 'string' ? { area: n.gdename } : {}) });
  for (const [line, id] of streetOf) {
    const street = names.get(id);
    if (street && typeof id === 'string') out.set(line, { id, ...street });
  }
  return out;
}

/** The named road lines in `rect` with their street (official street name and municipality). */
function readStreetLines(gpkg: string, rect: Rect, widths?: ReadonlyMap<string, RoadWidth>): { id: string; name: string; area?: string; points: Polyline3 }[] {
  const db = new DatabaseSync(gpkg, { readOnly: true });
  try {
    if (!hasTables(db, ROADS, `rtree_${ROADS}_geom`, 'tlm_strassen_strassenname_strasse', 'tlm_strassen_strassenname')) return [];
    const rows = roadRowsInRect(gpkg, ['uuid', 'strassenname'], rect, { ...OPTIONAL, ...(widths ? { widths } : {}) }).filter((r) => r.strassenname !== null);
    const streets = streetsOfLines(db, new Set(rows.map((r) => r.uuid)));
    const out: { id: string; name: string; area?: string; points: Polyline3 }[] = [];
    for (const row of rows) {
      const street = streets.get(row.uuid);
      if (!street || !(row.geom instanceof Uint8Array)) continue;
      for (const points of parseGpkg(row.geom).lines) out.push({ ...street, points });
    }
    return out;
  } finally {
    db.close();
  }
}

/** The features drawn on the map in `rect`: land cover, buildings, roads, railways, cable cars, streams. */
export function readMapFeatures(gpkg: string, rect: Rect, widths?: ReadonlyMap<string, RoadWidth>): MapFeature[] {
  const out: MapFeature[] = [];
  const flat = (p: Polyline3): number[] => {
    const f: number[] = [];
    for (let i = 0; i < p.length; i += 3) f.push(p[i]!, p[i + 1]!);
    return f;
  };
  for (const row of featuresInRect(gpkg, 'tlm_bb_bodenbedeckung', ['objektart'], rect, 'geom', OPTIONAL)) {
    const cls = AREA_OF[String(row.objektart)];
    if (!cls || !(row.geom instanceof Uint8Array)) continue;
    for (const polygon of parseGpkg(row.geom).polygons) out.push({ kind: 'area', cls, minLevel: AREA_MIN_LEVEL[cls], polygon });
  }
  for (const row of featuresInRect(gpkg, 'tlm_bauten_gebaeude_footprint', [], rect, 'geom', OPTIONAL)) {
    if (!(row.geom instanceof Uint8Array)) continue;
    for (const polygon of parseGpkg(row.geom).polygons) out.push({ kind: 'area', cls: 'building', minLevel: AREA_MIN_LEVEL.building, polygon });
  }
  // the connectors are merged into the roads they join; with any, the roads around the rectangle are read too, so its tiles draw a ramp at the edge like the next ones do
  const roads: (MergeLine & { cls: MapLineClass; minLevel: number })[] = [];
  const reach = { minE: rect.minE - CONNECTOR_REACH, minN: rect.minN - CONNECTOR_REACH, maxE: rect.maxE + CONNECTOR_REACH, maxN: rect.maxN + CONNECTOR_REACH };
  const readRoadRows = (r: Rect) => roadRowsInRect(gpkg, ['objektart', 'belagsart', 'kunstbaute', 'richtungsgetrennt', 'kreisel', 'befahrbarkeit', 'verkehrsbeschraenkung', 'verkehrsbedeutung'], r, { ...OPTIONAL, ...(widths ? { widths } : {}) });
  const around = readRoadRows(reach);
  const merging = around.some((r) => isConnector(r as unknown as NavRoadAttributes));
  for (const row of merging ? around : readRoadRows(rect)) {
    const a = row as unknown as NavRoadAttributes;
    const cls = mapRoadClass(a);
    if (!cls || !(row.geom instanceof Uint8Array)) continue;
    // tunnels of minor roads only close up; of main roads from the overview
    const minLevel = cls === 'tunnel' ? (['Autobahn', 'Autostrasse', '10m Strasse', '8m Strasse', '6m Strasse'].includes(a.objektart) || isMotorwayAccess(a) ? 0 : 1) : LINE_MIN_LEVEL[cls];
    const width = roadWidth(a) ?? 0;
    const line = { cls, minLevel, width, surface: roadSurface(a.belagsart ?? null, width), carried: false, ...(a.kunstbaute === 'Tunnel' ? { tunnel: true } : {}), ...(isConnector(a) ? { connector: true } : {}) };
    for (const points of parseGpkg(row.geom).lines) roads.push({ ...line, points });
  }
  for (const r of mergeConnectors(roads, roads, false).lines) if (!merging || overlaps(lineBox(r.points, 3), rect)) out.push({ kind: 'line', cls: r.cls, minLevel: r.minLevel, points: flat(r.points) });
  for (const row of featuresInRect(gpkg, 'tlm_oev_eisenbahn', ['kunstbaute', 'ausser_betrieb'], rect, 'geom', OPTIONAL)) {
    if (row.ausser_betrieb === 'Wahr' || !(row.geom instanceof Uint8Array)) continue;
    const cls: MapLineClass = row.kunstbaute === 'Tunnel' ? 'railtunnel' : 'rail';
    for (const p of parseGpkg(row.geom).lines) out.push({ kind: 'line', cls, minLevel: LINE_MIN_LEVEL[cls], points: flat(p) });
  }
  for (const row of featuresInRect(gpkg, 'tlm_oev_uebrige_bahn', ['ausser_betrieb'], rect, 'geom', OPTIONAL)) {
    if (row.ausser_betrieb === 'Wahr' || !(row.geom instanceof Uint8Array)) continue;
    for (const p of parseGpkg(row.geom).lines) out.push({ kind: 'line', cls: 'cable', minLevel: LINE_MIN_LEVEL.cable, points: flat(p) });
  }
  for (const row of featuresInRect(gpkg, 'tlm_gewaesser_fliessgewaesser', ['objektart', 'name'], rect, 'geom', OPTIONAL)) {
    if (row.objektart !== 'Fliessgewaesser' || !(row.geom instanceof Uint8Array)) continue;
    // named streams from the middle zoom, the others close up
    const minLevel = typeof row.name === 'string' && row.name ? 1 : 2;
    for (const p of parseGpkg(row.geom).lines) out.push({ kind: 'line', cls: 'stream', minLevel, points: flat(p) });
  }
  return out;
}
