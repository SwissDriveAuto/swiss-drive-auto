/**
 * The parks and playgrounds (tools/osm-additions/parks.ts) on the drawn map: the soft ground of the playgrounds, the
 * paths of the parks that swissTLM3D does not have, the flower beds, and the playground equipment. The lawn of the parks
 * is in the ground layer (ground.ts). See tools/map/README.md, "Parks and playgrounds".
 *
 * Nothing lies or stands on a drawn road or path, in a building or in water: the ground is cut there, and a piece of
 * equipment moves a little or is left out. **Made up** is only what a playground without any mapped equipment gets: a few
 * usual pieces, chosen from its number in OpenStreetMap, so that everybody has the same ones.
 */
import { pointInPolygon } from '../../house/geometry.ts';
import { boxOf, left, plus, ringOf, type Box, type V } from '../../lib/box.ts';
import { chances } from '../../lib/chances.ts';
import { middleOfPiece, pieceArea, PieceIndex, stripOf, trianglesOf, type Piece } from '../../lib/convex.ts';
import { boundingRect, pad, signedArea, type Polygon, type Rect } from '../../lib/geometry.ts';
import { distance, type P } from '../../lib/polyline.ts';
import type { MappedFlowerBed, MappedParkPath, MappedPlayground, MappedPlayItem } from '../../osm-additions/format.ts';
import type { NetLine } from '../road-network.ts';
import { PLAY_SIZES, swingWidth, type MapObject, type ParkSurface, type PlayItem } from './objects-format.ts';

/** What is read around a tile, m: more than a playground, so that two tiles find the same. */
export const PARK_REACH = 150;
/** The pieces of ground in a square of this side are one object, m. */
const SQUARE = 125;
/** A long path is cut into pieces of at most this, m. */
const LONGEST = 40;
/** Between a road and what lies or stands beside it, m. */
const ROAD_CLEAR = 0.3;
/** Drawn width of a stream, m (ground.ts). */
const STREAM = 1.6;
/** A playground whose ground nobody has mapped is soft all over up to this size; a larger one is a lawn with soft ground under its equipment, m² (seen on aerial images of some 25 of them). */
const ALL_SOFT = 250;
/** The soft ground around a piece of equipment, m. */
const FALL = 1.3;
/** The ground of a playground that is mapped as a point and has no equipment: its radius, m. */
const POINT_RADIUS = 4.5;
/** A mapped piece of equipment moves at most this far to a free place, m. */
const MOVES = 3;
/** Made-up equipment keeps this off the edge, and this off everything else, m. */
const EDGE = 0.4;
const APART = 1;
/** The pieces for a playground without equipment, and how many by its size, m². */
const USUAL: readonly PlayItem[] = ['slide', 'swing', 'spring-rider', 'sandpit'];
const COUNTS = [[60, 1], [250, 2], [600, 3], [Infinity, 4]] as const;
/** Equipment that has soft ground under it, where the playground has none all over. */
const SOFT_UNDER: ReadonlySet<PlayItem> = new Set(['swing', 'basket-swing', 'slide', 'play-tower', 'climbing-pyramid', 'seesaw', 'roundabout', 'spring-rider'] as const);

/** `null`: a lawn. */
const SURFACES: Readonly<Record<string, ParkSurface | null>> = {
  woodchips: 'chips', bark: 'chips', bark_mulch: 'chips', mulch: 'chips', wood: 'chips',
  tartan: 'rubber', rubber: 'rubber', rubbercrumb: 'rubber', synthetic: 'rubber', plastic: 'rubber', soft: 'rubber', acrylic: 'rubber', artificial_turf: 'rubber',
  sand: 'sand',
  gravel: 'gravel', fine_gravel: 'gravel', pebblestone: 'gravel', compacted: 'gravel', ground: 'gravel', dirt: 'gravel', earth: 'gravel', unpaved: 'gravel', rock: 'gravel',
  asphalt: 'asphalt', concrete: 'asphalt', paved: 'asphalt', 'concrete:plates': 'slabs', 'concrete:lanes': 'slabs',
  paving_stones: 'slabs', sett: 'slabs', cobblestone: 'slabs', unhewn_cobblestone: 'slabs', stepping_stones: 'slabs', grass_paver: 'slabs', bricks: 'slabs',
  grass: null,
};

/** Why something is not on the map. */
type NotThere = 'on-road' | 'in-building' | 'in-water';
export interface ParkCounts {
  /** m of paths, and m² of soft ground. */
  paths: number;
  soft: number;
  beds: number;
  /** Mapped equipment, and made-up pieces on how many playgrounds. */
  items: number;
  guessed: number;
  guessedOn: number;
  left: Partial<Record<NotThere, number>>;
}

export interface ParkSources {
  /** The tile, whose west and south edges belong to it. */
  rect: Rect;
  origin: { e0: number; n0: number };
  paths: readonly MappedParkPath[];
  beds: readonly MappedFlowerBed[];
  playgrounds: readonly MappedPlayground[];
  items: readonly MappedPlayItem[];
  /** The drawn roads and paths near them. */
  lines: readonly NetLine[];
  buildings: readonly Polygon[];
  water: readonly Polygon[];
  streams: readonly (readonly P[])[];
  /** Pitches and running tracks. */
  courts: readonly Polygon[];
  /** Trees, benches, fountains and the like. */
  standing: readonly P[];
}

const cm = (v: number): number => Math.round(v * 100) / 100;
/** The mapped number as a start for `chances`. */
const seedOf = (osm: string): number => Number(osm.slice(1)) % 4294967296;

const isOn = (polygons: readonly Polygon[], p: P): boolean => polygons.some(([outer, ...holes]) => pointInPolygon([...p], outer!) && !holes.some((h) => pointInPolygon([...p], h)));
const areaOf = (polygons: readonly Polygon[]): number => polygons.reduce((sum, [outer, ...holes]) => sum + Math.abs(signedArea(outer!)) - holes.reduce((s, h) => s + Math.abs(signedArea(h)), 0), 0);
const dirOf = (degrees: number): V => [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
/** The rectangle of a piece of equipment, `more` m larger on each side. */
const footprint = (at: P, dir: V, [w, l]: readonly [number, number], more = 0): Piece => ringOf({ at, dir, half: [l / 2 + more, w / 2 + more] }).slice(0, -1);
/** The same with its corners cut. */
const patchOf = (at: P, dir: V, [w, l]: readonly [number, number]): Piece => {
  const [a, b] = [l / 2 + FALL, w / 2 + FALL];
  const c = Math.min(a, b) * 0.45;
  return ([[a - c, -b], [a, c - b], [a, b - c], [a - c, b], [c - a, b], [-a, b - c], [-a, c - b], [c - a, -b]] as const).map(([s, t]) => [...plus(at, dir, s, left(dir), t)] as [number, number]);
};

/** The size of a piece of equipment, across and along it. */
function sizeOf({ item, length, width, seats }: MappedPlayItem): readonly [number, number] {
  const [w, l] = PLAY_SIZES[item];
  if (item === 'swing') return [width ? Math.max(swingWidth(1), Math.min(swingWidth(6), width)) : swingWidth(seats ?? 2), l];
  // (only what is made in any size: the others have their own)
  if (item === 'sandpit') return [width ?? w, length ?? l];
  return item === 'slide' || item === 'balance-beam' ? [w, length ? Math.max(1.5, length) : l] : [w, l];
}

/** What each tile has: that whose place is in it. */
export function placeParks(src: ParkSources): { objects: MapObject[]; counts: ParkCounts } {
  const { rect, origin } = src;
  const inside = ([e, n]: P): boolean => e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN;
  const counts: ParkCounts = { paths: 0, soft: 0, beds: 0, items: 0, guessed: 0, guessedOn: 0, left: {} };
  if (![src.paths, src.beds, src.playgrounds, src.items].some((l) => l.length)) return { objects: [], counts };
  const reach = pad(rect, PARK_REACH);
  const strips = (pts: readonly P[], half: number): Piece[] => pts.slice(1).flatMap((b, i) => (distance(pts[i]!, b) > 1e-3 ? [stripOf(pts[i]!, b, half, half / 2)] : []));
  const roads = new PieceIndex(src.lines.filter((l) => !l.tunnel && !l.carried).flatMap((l) => strips(l.pts.map((p): P => [p[0], p[1]]), l.hw + ROAD_CLEAR)), reach);
  const buildings = new PieceIndex(src.buildings.flatMap(trianglesOf), reach);
  const water = new PieceIndex([...src.water.flatMap(trianglesOf), ...src.streams.flatMap((l) => strips(l, STREAM / 2))], reach);
  const off = [roads, buildings, water];
  const cut = (pieces: readonly Piece[], by: readonly PieceIndex[]): Piece[] => by.reduce((rest, index) => rest.flatMap((p) => index.cut(p)), [...pieces]);

  const at = ([e, n]: P): { x: number; z: number } => ({ x: cm(e - origin.e0), z: cm(origin.n0 - n) });
  /** The pieces of ground from a place, along the axes of the world. */
  const flat = (pieces: readonly Piece[], [e0, n0]: P): number[][] => pieces.map((p) => p.flatMap(([e, n]) => [cm(e - e0), cm(n0 - n)]));

  // ---- the ground: what comes first stays, and nothing lies on anything of another sort
  const laid = new Map<ParkSurface | 'bed', PieceIndex>();
  const squares = new Map<string, Map<string, { surface: ParkSurface; guessed: boolean; pieces: Piece[] }>>();
  const lay = (surface: ParkSurface | 'bed', guessed: boolean, pieces: readonly Piece[]): Piece[] => {
    const rest = cut(pieces, [...off, ...[...laid].flatMap(([s, index]) => (s === surface ? [] : [index]))]);
    let own = laid.get(surface);
    if (!own) laid.set(surface, (own = new PieceIndex()));
    for (const p of rest) {
      own.add(p);
      const middle = middleOfPiece(p);
      if (surface === 'bed' || !inside(middle)) continue;
      const square = middle.map((v) => Math.floor(v / SQUARE)).join(' ');
      let sorts = squares.get(square);
      if (!sorts) squares.set(square, (sorts = new Map()));
      const key = `${surface} ${guessed}`;
      const sort = sorts.get(key) ?? { surface, guessed, pieces: [] };
      sort.pieces.push(p);
      sorts.set(key, sort);
    }
    return rest;
  };
  const trodden = new PieceIndex();
  for (const { surface: tag, width, line } of src.paths) {
    const surface = tag === null ? 'gravel' : (SURFACES[tag] ?? 'gravel');
    const pieces = line.slice(1).flatMap((b, i) => {
      const a = line[i]!;
      const n = Math.max(1, Math.ceil(distance(a, b) / LONGEST));
      const on = (k: number): P => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      // (the ends reach over each other a little, so that no gap stays in a bend)
      return distance(a, b) > 0.01 ? Array.from({ length: n }, (_, k) => stripOf(on(k), on(k + 1), width / 2, width / 4)) : [];
    });
    for (const p of lay(surface, tag === null, pieces)) {
      trodden.add(p);
      if (inside(middleOfPiece(p))) counts.paths += pieceArea(p) / width;
    }
  }
  const objects: MapObject[] = [];
  for (const { osm, polygons } of src.beds) {
    const pieces = lay('bed', false, polygons.flatMap(trianglesOf));
    if (!pieces.length) continue;
    const r = boundingRect([...polygons]);
    const middle: P = [(r.minE + r.maxE) / 2, (r.minN + r.maxN) / 2];
    if (!inside(middle)) continue;
    counts.beds++;
    objects.push({ kind: 'flower-bed', osm, ...at(middle), pieces: flat(pieces, middle) });
  }
  const beds = laid.get('bed') ?? new PieceIndex();

  // ---- the playgrounds, the smallest first: one in another has its own ground
  interface Ground { playground: MappedPlayground; surface: ParkSurface | null; guessed: boolean; whole: boolean; dir: V; area: number }
  const grounds = src.playgrounds.map((playground): Ground => {
    const { surface: tag, polygons } = playground;
    const known = tag === null ? undefined : SURFACES[tag];
    const area = polygons.length ? areaOf(polygons) : 0;
    const whole = known !== null && polygons.length > 0 && (known !== undefined || area <= ALL_SOFT);
    return { playground, surface: known === undefined ? 'chips' : known, guessed: known === undefined, whole, dir: (polygons.length && boxOf(polygons[0]![0]!)?.dir) || dirOf(seedOf(playground.osm) % 180), area };
  }).sort((a, b) => a.area - b.area || (a.playground.osm < b.playground.osm ? -1 : 1));
  for (const g of grounds) if (g.whole) for (const p of lay(g.surface!, g.guessed, g.playground.polygons.flatMap(trianglesOf))) if (inside(middleOfPiece(p))) counts.soft += pieceArea(p);
  const soften = (place: P, dir: V, size: readonly [number, number], g: Ground | undefined): void => {
    if (g && (g.whole || g.surface === null)) return;
    for (const p of lay(g?.surface ?? 'chips', g?.guessed ?? true, [patchOf(place, dir, size)])) if (inside(middleOfPiece(p))) counts.soft += pieceArea(p);
  };

  // ---- the mapped equipment
  const stands = new PieceIndex();
  const push = (item: PlayItem, place: P, dir: V, more: Partial<MapObject>): void => {
    objects.push({ kind: 'play-item', ...at(place), heading: Math.round((((Math.atan2(dir[0], dir[1]) + 2 * Math.PI) % (2 * Math.PI)) * 1000)) / 1000, item, ...more });
  };
  /** What a piece stands on; undefined: nothing. */
  const blocked = (p: Piece): NotThere | undefined => (roads.meets(p) || trodden.meets(p) ? 'on-road' : buildings.meets(p) ? 'in-building' : water.meets(p) ? 'in-water' : undefined);
  for (const mapped of [...src.items].sort((a, b) => PLAY_SIZES[b.item][0] * PLAY_SIZES[b.item][1] - PLAY_SIZES[a.item][0] * PLAY_SIZES[a.item][1] || seedOf(a.osm) - seedOf(b.osm))) {
    const { item, osm, seats, length, width } = mapped;
    const place: P = [mapped.e, mapped.n];
    const ground = grounds.find((g) => (g.playground.at ? distance(g.playground.at, place) < 25 : isOn(g.playground.polygons, place)));
    const dir = mapped.direction === null ? (ground?.dir ?? dirOf(0)) : dirOf(mapped.direction);
    const size = sizeOf(mapped);
    const why = blocked(footprint(place, dir, size));
    const tries: P[] = [place, ...[0.5, 1, 1.5, 2, 2.5, MOVES].flatMap((r) => Array.from({ length: 12 }, (_, k): P => [...plus(place, dirOf(k * 30), r)] as [number, number]))];
    const free = tries.filter((p) => !blocked(footprint(p, dir, size)));
    // (two that are mapped close to each other: apart if there is room)
    const found = free.find((p) => !stands.meets(footprint(p, dir, size, 0.2))) ?? free[0];
    if (!found) {
      if (inside(place)) counts.left[why!] = (counts.left[why!] ?? 0) + 1;
      continue;
    }
    stands.add(footprint(found, dir, size));
    if (SOFT_UNDER.has(item)) soften(found, dir, size, ground);
    if (!inside(place)) continue;
    counts.items++;
    push(item, found, dir, { osm, ...(length || width || item === 'swing' ? { width: cm(size[0]), length: cm(size[1]) } : {}), ...(seats ? { seats } : {}) });
  }

  // ---- a few usual pieces where none is mapped
  const trees = src.standing;
  const courts = new PieceIndex(src.courts.flatMap(trianglesOf));
  for (const g of grounds) {
    const { playground: { osm, items, polygons, at: point }, area } = g;
    if (items) continue;
    const middle: P = point ?? ((): P => {
      const r = boundingRect(polygons);
      return [(r.minE + r.maxE) / 2, (r.minN + r.maxN) / 2];
    })();
    const chance = chances(seedOf(osm));
    const next = (): number => chance.next().value;
    const dir = g.dir;
    const round = Array.from({ length: 10 }, (_, k): [number, number] => [...plus(middle, dirOf(k * 36), POINT_RADIUS)] as [number, number]);
    const outline: Polygon[] = point ? [[[...round, round[0]!]]] : polygons;
    // (a point in a street or on a house says too little)
    if (point && (off.some((o) => o.meets(footprint(middle, dir, [1, 1]))) || cut([round], off).reduce((s, p) => s + pieceArea(p), 0) < pieceArea(round) / 2)) continue;
    if (point && g.surface) for (const p of lay(g.surface, true, [round])) if (inside(middleOfPiece(p))) counts.soft += pieceArea(p);
    const ground = point ? { ...g, whole: true } : g;
    // the first is a slide or a swing, where there is room
    const first = Math.floor(next() * 2);
    const order = [USUAL[first]!, ...[...USUAL.filter((_, i) => i !== first)].map((item) => ({ item, by: next() })).sort((a, b) => a.by - b.by).map(({ item }) => item)];
    const wanted = COUNTS.find(([most]) => (point ? 60 : area) <= most)![1];
    const box: Box = point ? { at: middle, dir, half: [POINT_RADIUS, POINT_RADIUS] } : (boxOf(polygons[0]![0]!) ?? { at: middle, dir, half: [1, 1] });
    let stood = 0;
    for (const item of order) {
      if (stood >= wanted) break;
      const size = PLAY_SIZES[item];
      for (let k = 0; k < 40; k++) {
        const place: P = plus(box.at, box.dir, (2 * next() - 1) * box.half[0], left(box.dir), (2 * next() - 1) * box.half[1]);
        const turned: V = next() < 0.5 ? dir : left(dir);
        const foot = footprint(place, turned, size, EDGE);
        const wide = footprint(place, turned, size, APART);
        const edge = foot.flatMap((c, i): P[] => [c, [(c[0] + foot[(i + 1) % 4]![0]) / 2, (c[1] + foot[(i + 1) % 4]![1]) / 2]]);
        if (!edge.every((p) => isOn(outline, p)) || blocked(foot) || stands.meets(wide) || beds.meets(foot) || courts.meets(foot)) continue;
        const reach = Math.hypot(...size) / 2 + APART;
        if (trees.some((t) => distance(t, place) < reach)) continue;
        stands.add(foot);
        if (SOFT_UNDER.has(item)) soften(place, turned, size, ground);
        stood++;
        if (inside(middle)) {
          counts.guessed++;
          push(item, place, turned, {});
        }
        break;
      }
    }
    if (stood && inside(middle)) counts.guessedOn++;
  }

  for (const [square, sorts] of [...squares].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const middle = square.split(' ').map((v) => (Number(v) + 0.5) * SQUARE) as [number, number];
    objects.unshift({ kind: 'park-ground', ...at(middle), grounds: [...sorts.values()].map(({ surface, guessed, pieces }) => ({ surface, pieces: flat(pieces, middle), ...(guessed ? { guessed: true as const } : {}) })) });
  }
  return { objects, counts };
}

const WHY: Readonly<Record<NotThere, string>> = { 'on-road': 'on a road or a path', 'in-building': 'in a building', 'in-water': 'in water' };

/** The counts of several tiles in words, for the build log. */
export function parksLine(list: readonly ParkCounts[]): string | undefined {
  const sum = (f: (c: ParkCounts) => number): number => Math.round(list.reduce((s, c) => s + f(c), 0));
  const why = (Object.keys(WHY) as NotThere[]).map((k) => [k, sum((c) => c.left[k] ?? 0)] as const).filter(([, n]) => n);
  const n = { paths: sum((c) => c.paths), soft: sum((c) => c.soft), beds: sum((c) => c.beds), items: sum((c) => c.items), guessed: sum((c) => c.guessed), on: sum((c) => c.guessedOn) };
  if (!Object.values(n).some(Boolean) && !why.length) return undefined;
  return `objects: ${n.paths} m of paths in parks, ${n.beds} flower beds, ${n.soft} m² of soft ground on playgrounds, ${n.items} pieces of equipment as mapped and ${n.guessed} made-up ones on ${n.on} playgrounds without any${why.length ? `; left out: ${why.map(([k, c]) => `${c} ${WHY[k]}`).join(', ')}` : ''}`;
}
