/**
 * OpenStreetMap buildings as volumes with walls and roofs, written as CityGML
 * like swissBUILDINGS3D. The outline is mapped; the height is the mapped one
 * or the storeys where there are any, else an estimate from the kind and size
 * of the building (always the same for the same building). Roof shapes follow
 * `roof:shape`, else small and low buildings get a pitched roof.
 */
import { signedArea, type Polygon } from '../lib/geometry.ts';
import type { FacadeMaterial } from '../map/facade-style.ts';
import { hash32 } from '../map/colours.ts';
import { builtShare } from '../map/pavements.ts';
import { evenRoof } from './even-roof.ts';
import { inRing, type LocalMap } from './features.ts';
import { LOOKS_HEIGHT, type BuildingTags } from './looks.ts';
import { footprint, HEADROOM, isRoof, posts, withoutLanes, type Lane, type Passage } from './passages.ts';
import type { Tags } from './pbf.ts';

type P2 = [number, number];
type P3 = [number, number, number];

export interface BuildingModel {
  id: string;
  walls: P3[][];
  /** How many of the walls, from the first, stand on the ground (the others stand on the roof). */
  standing?: number;
  /** Polygons: the outer ring, then holes. */
  roofs: P3[][][];
  roofColour?: string;
  wallColour?: string;
  facade?: FacadeMaterial;
  /** The storeys of a representative building (`isGrand`): its facade has tall windows, pilasters and a cornice. */
  grand?: number;
  /** Height of the ground floor, m. */
  floor?: number;
}

const STOREY = 3;
const number = (v: string | undefined): number | undefined => {
  const n = Number.parseFloat(v ?? '');
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Storeys of a tag value; "P+4" (ground floor and four) counts five, "P" one. */
export function storeys(v: string | undefined): number | undefined {
  const m = /^P(?:\s*\+\s*(\d+))?/i.exec(v ?? '');
  return m ? 1 + Number(m[1] ?? 0) : number(v);
}

const HALLS = new Set(['industrial', 'warehouse', 'hangar', 'supermarket', 'retail', 'sports_hall', 'sports_centre', 'stadium', 'transportation', 'manufacture']);
const HOMES = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'hut', 'villa']);
const SHEDS = new Set(['garage', 'garages', 'shed', 'carport', 'kiosk', 'service', 'barn', 'stable', 'sty', 'cowshed', 'farm_auxiliary', 'greenhouse', 'construction']);
const SACRED = new Set(['church', 'chapel', 'cathedral', 'monastery', 'synagogue', 'temple']);
const isSacred = (t: Tags): boolean => SACRED.has(t.building ?? '') || t.amenity === 'place_of_worship' || isBellTower(t);
/** The clock tower of a town: named so, or an old tower without a type (those of a fortress or a water works have one). */
const isClockTower = (t: Tags): boolean =>
  t.building === 'clock_tower' || ((!!t.building || t.man_made === 'tower') && (t['tower:type'] === 'clock' || (t.historic === 'tower' && !t['tower:type'] && (t.man_made ?? 'tower') === 'tower')));
/** Bell and clock towers, also those that are not mapped as a building. */
const isBellTower = (t: Tags): boolean => t.building === 'bell_tower' || t.building === 'campanile' || (t.man_made === 'tower' && t['tower:type'] === 'bell_tower') || isClockTower(t);
/** Whether an area of the map is a building. */
export const isBuilding = (t: Tags): boolean => !!t.building || isBellTower(t);
/** The kind of the building's outline in the words of swissTLM3D: by it the map build gives churches, chapels and bell towers their look (`tools/map/churches.ts`). */
export function outlineKind(t: Tags): string {
  if (isBellTower(t)) return 'Sakraler Turm';
  if (t.religion && t.religion !== 'christian') return 'Gebaeude';
  if (t.building === 'chapel') return 'Kapelle';
  return t.building === 'church' || t.building === 'cathedral' || (t.amenity === 'place_of_worship' && t.religion === 'christian') ? 'Sakrales Gebaeude' : 'Gebaeude';
}

const PALACES = new Set(['palace', 'manor', 'stately']);
const OLD = new Set(['yes', 'building', 'heritage', 'monument']);
/** The word for a palace in the names of many languages, on its own or at the end of a word. */
const PALACE_NAME = /(palat|palatul|palace|palais|palast|palazzo|palác|pałac|palača|palota|palotája|palacio|palácio|paleis)(?![\p{L}])/iu;
/** From this year on a public building is taken for a modern one. */
const MODERN_YEAR = 1940;
const yearOf = (t: Tags): number | undefined => {
  const y = /\b(1\d{3}|20\d{2})\b/.exec(t.start_date ?? t.year_of_construction ?? '');
  return y ? Number(y[1]) : undefined;
};

/**
 * Whether a building is a representative one of old times (a palace, a town hall, a theatre, a listed town house), by
 * what the map says about it. `urban` as in `urbanity`: outside the closed streets a town hall is mostly a plain house.
 */
export function isGrand(t: Tags, area: number, urban: number): boolean {
  const kind = t.building ?? 'yes';
  if (area < 150 || isSacred(t) || SHEDS.has(kind) || HALLS.has(kind) || kind === 'roof' || kind === 'ruins') return false;
  const year = yearOf(t);
  if ((year ?? 0) >= MODERN_YEAR || (storeys(t['building:levels']) ?? 0) > 6) return false;
  if (PALACES.has(kind)) return true;
  // (a castle can be a fortress: only one that says it is a palace)
  if (kind === 'castle' || t.historic === 'castle' || t.castle_type) return PALACES.has(t.castle_type ?? '');
  if (PALACES.has(t.historic ?? '')) return true;
  if (urban <= 0.4) return false;
  // a small listed house can be anything, also one of timber
  if (area >= 300 && (OLD.has(t.historic ?? '') || t.heritage)) return true;
  if (area >= 400 && ['townhall', 'theatre', 'courthouse'].includes(t.amenity ?? '')) return true;
  return PALACE_NAME.test(t.name ?? '') || (year !== undefined && !!t.architect);
}

/** The storey height of a representative building, and what its base and its cornice add, m. */
const GRAND_STOREY = 4.3;
const GRAND_MORE = 1;
const grandStoreys = (t: Tags, eave: number): number => Math.max(1, Math.round(storeys(t['building:levels']) ?? (eave - GRAND_MORE) / GRAND_STOREY));

/** A tag that only `buildings` gives, never the map: the storeys that a block of flats without mapped ones likely has. */
const LIKELY_STOREYS = 'yourmap:likely_storeys';
/** How far away a block of flats can tell another its storeys, m. */
const ALIKE_WITHIN = 250;

/** The middle of an outline and the sides of the rectangle along its longest edge, m. */
function block(r: readonly P2[]): { e: number; n: number; long: number; short: number } {
  let [most, de, dn] = [0, 1, 0];
  r.forEach(([e, n], i) => {
    const [e1, n1] = r[(i + 1) % r.length]!;
    const l = Math.hypot(e1 - e, n1 - n);
    if (l > most) [most, de, dn] = [l, (e1 - e) / l, (n1 - n) / l];
  });
  const range = (v: number[]): [number, number] => [Math.min(...v), Math.max(...v)];
  const [a0, a1] = range(r.map(([e, n]) => e * de + n * dn));
  const [b0, b1] = range(r.map(([e, n]) => n * de - e * dn));
  const [a, b] = [(a0 + a1) / 2, (b0 + b1) / 2];
  return { e: a * de - b * dn, n: a * dn + b * de, long: Math.max(a1 - a0, b1 - b0), short: Math.min(a1 - a0, b1 - b0) };
}

/**
 * The storeys of a block of flats without mapped ones: those of the block nearby that is most like it in its plan. An
 * estate repeats a few designs, so this is right far more often than one number for all. (In a town with 1,134 mapped
 * blocks, each guessed from the others: 4 % are wrong by three storeys and more, instead of 21 % with "four".)
 */
export function likelyStoreys(blocks: Iterable<{ tags: Tags; outline: readonly P2[] }>): (outline: readonly P2[]) => number | undefined {
  const cells = new Map<string, (ReturnType<typeof block> & { storeys: number })[]>();
  const cell = (v: number): number => Math.floor(v / ALIKE_WITHIN);
  for (const { tags, outline } of blocks) {
    const known = tags.building === 'apartments' ? storeys(tags['building:levels']) : undefined;
    if (!known) continue;
    const b = block(outline);
    const key = `${cell(b.e)},${cell(b.n)}`;
    cells.set(key, [...(cells.get(key) ?? []), { ...b, storeys: known }]);
  }
  return (outline) => {
    const b = block(outline);
    let [least, found]: [number, number | undefined] = [Infinity, undefined];
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (const o of cells.get(`${cell(b.e) + x},${cell(b.n) + y}`) ?? []) {
          const far = Math.hypot(o.e - b.e, o.n - b.n) / ALIKE_WITHIN;
          const unlike = far + 3 * Math.abs(Math.log(o.long / b.long)) + 4.5 * Math.abs(Math.log(o.short / b.short));
          if (far <= 1 && unlike < least) [least, found] = [unlike, o.storeys];
        }
    return found;
  };
}

/** The height of the eaves over the ground, m, and whether it is an estimate. `urban`: 0 between gardens … 1 in closed streets (see `urbanity`). */
export function eaveHeight(t: BuildingTags, area: number, seed: number, urban = 0): { eave: number; estimated: boolean } {
  const kind = t.building === 'yes' || !t.building ? (t.amenity === 'place_of_worship' ? 'church' : 'yes') : t.building;
  const levels = storeys(t['building:levels']);
  const height = number(t.height);
  if (height && t[LOOKS_HEIGHT]) return { eave: height, estimated: false };
  // a height under two metres and a half per storey is a storey count in the wrong field
  if (height && height >= 2.5 && !(levels && height < levels * 2.5) && !(kind === 'apartments' && height <= 10)) return { eave: height, estimated: false };
  if (isGrand(t, area, urban)) return { eave: (levels ?? (area < 250 ? 2 : 3)) * GRAND_STOREY + GRAND_MORE, estimated: !levels };
  const count = levels ?? (kind === 'apartments' && height ? height : undefined);
  if (count) return { eave: count * STOREY + 0.6, estimated: false };
  const r = (seed % 1000) / 1000;
  // five times as high as wide
  if (isBellTower(t)) return { eave: Math.min(40, Math.max(12, 5 * Math.sqrt(area))), estimated: true };
  const of = (storeysHere: number): { eave: number; estimated: boolean } => ({ eave: storeysHere * STOREY + 0.6, estimated: true });
  if (SACRED.has(kind)) return { eave: kind === 'chapel' || area < 120 ? 5 : 10, estimated: true };
  if (kind === 'greenhouse') return { eave: 3.2, estimated: true };
  if (SHEDS.has(kind)) return { eave: 2.6, estimated: true };
  if (HALLS.has(kind)) return { eave: area > 2500 ? 9 : area > 400 ? 7 : 4.5, estimated: true };
  if (kind === 'apartments') return of(storeys(t[LIKELY_STOREYS]) ?? 4);
  // closed streets: town houses of two and three storeys, sheds in the yards
  if (urban > 0.4 && area >= 90 && (kind === 'yes' || kind === 'residential' || HOMES.has(kind))) return of(r < 0.2 * (1.6 - urban) ? 1 : r < 0.72 ? 2 : 3);
  if (HOMES.has(kind)) return area < 45 ? { eave: 2.5, estimated: true } : of(area > 110 && r < 0.4 ? 2 : 1);
  if (['school', 'university', 'hospital', 'public', 'civic', 'commercial', 'office', 'hotel', 'government', 'dormitory'].includes(kind)) return of(area < 250 ? 2 : 3);
  if (kind === 'kindergarten') return of(2);
  // "yes": sheds, houses, town houses and halls by size
  if (area < 45) return { eave: 2.5, estimated: true };
  if (area < 250) return of(r < 0.3 ? 2 : 1);
  if (area < 1500 || urban > 0.4) return of(2);
  return { eave: 7, estimated: true };
}

const PITCHED = new Set(['gabled', 'hipped', 'half-hipped', 'pyramidal', 'gambrel', 'mansard', 'round', 'saltbox']);

export function isPitched(t: Tags, area: number, eave: number, urban = 0): boolean {
  if (t['roof:shape']) return PITCHED.has(t['roof:shape']);
  const kind = t.building ?? 'yes';
  if (SACRED.has(kind) || isBellTower(t)) return true;
  if (HALLS.has(kind) || kind === 'roof' || kind === 'garages' || kind === 'construction') return false;
  if (isGrand(t, area, urban)) return true;
  return eave <= 3 * STOREY + 1 && area >= 18 && area < (urban > 0.4 ? 20000 : 1500);
}

// (clay tiles fade and gather dirt and moss within a few years: only the newest are really red)
const TILES = ['#8f5e4c', '#99654f', '#825347', '#a5725b', '#76504a', '#8c6552', '#80604f', '#6c5651', '#a07a66', '#7a6b62'];
const FLAT = ['#8d8b87', '#9a9791', '#7f7d7b', '#a6a39c', '#8a8680'];
const METAL = ['#9aa3a8', '#aeb4b6', '#8a959c', '#b8b6ae', '#97928a'];
const NAMES: Readonly<Record<string, string>> = { red: '#a4453a', brown: '#7b5546', grey: '#8d8b87', gray: '#8d8b87', silver: '#b4b8ba', black: '#4a4948', white: '#dcdad5', green: '#5f7f68', blue: '#5c748c', orange: '#b8704c', darkred: '#7d3a34', maroon: '#6f3832' };

/** The roof's colour: the mapped one, else a typical covering for its kind (clay tiles, bitumen or sheet metal). */
export function roofColour(t: Tags, pitched: boolean, seed: number): string {
  const c = t['roof:colour']?.toLowerCase();
  if (c && /^#[\da-f]{6}$/.test(c)) return c;
  if (c && NAMES[c]) return NAMES[c]!;
  if (t.building === 'greenhouse') return '#cfd8d6';
  const palette = pitched ? TILES : HALLS.has(t.building ?? '') ? METAL : FLAT;
  return palette[(seed >>> 10) % palette.length]!;
}

/** A ring without its closing point, repeated points and points on a straight edge, counter-clockwise. */
export function cleanRing(ring: readonly (readonly [number, number])[]): P2[] {
  let r: P2[] = ring.map(([e, n]) => [e, n]);
  const same = (a: P2, b: P2): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
  r = r.filter((p, i) => !same(p, r[(i + 1) % r.length]!) || r.length < 2);
  for (let changed = true; changed && r.length > 3; ) {
    changed = false;
    for (let i = 0; i < r.length && r.length > 3; i++) {
      const a = r[(i + r.length - 1) % r.length]!;
      const b = r[i]!;
      const c = r[(i + 1) % r.length]!;
      const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const off = l < 1e-6 ? 0 : Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / l;
      if (off >= 0.08) continue;
      r.splice(i, 1);
      changed = true;
      i--;
    }
  }
  return signedArea(r) < 0 ? r.reverse() : r;
}

/** The ring with every edge moved `d` m to its left (inwards for a counter-clockwise one, `turn` 1), or undefined when an edge would vanish or turn over. */
export function inset(r: readonly P2[], d: number, turn: 1 | -1 = 1): P2[] | undefined {
  const n = r.length;
  const dirs = r.map((a, i): P2 => {
    const b = r[(i + 1) % n]!;
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  });
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const u = dirs[(i + n - 1) % n]!;
    const v = dirs[i]!;
    const cross = u[0] * v[1] - u[1] * v[0];
    const p = r[i]!;
    if (Math.abs(cross) < 0.05) {
      out.push([p[0] - v[1] * d, p[1] + v[0] * d]);
      continue;
    }
    // the moved edges meet at p + k (v − u), with the left normals' distances both d
    const k = d / cross;
    out.push([p[0] + (v[0] - u[0]) * k, p[1] + (v[1] - u[1]) * k]);
  }
  for (let i = 0; i < n; i++) {
    const a = out[i]!;
    const b = out[(i + 1) % n]!;
    if ((b[0] - a[0]) * dirs[i]![0] + (b[1] - a[1]) * dirs[i]![1] < 0.02) return undefined;
  }
  // the two sides of a narrow wing went through each other
  for (let i = 0; i + 2 < n; i++) for (let j = i + 2; j < n; j++) if ((i || j < n - 1) && crosses(out[i]!, out[i + 1]!, out[j]!, out[(j + 1) % n]!)) return undefined;
  return signedArea(out) * turn > 0 ? out : undefined;
}

/** A convex outline of four corners near a rectangle. */
function isQuad(r: readonly P2[]): boolean {
  if (r.length !== 4) return false;
  return r.every((b, i) => {
    const a = r[(i + 3) % 4]!;
    const c = r[(i + 1) % 4]!;
    const u = [b[0] - a[0], b[1] - a[1]] as const;
    const v = [c[0] - b[0], c[1] - b[1]] as const;
    const l = Math.hypot(...u) * Math.hypot(...v);
    return l > 0 && Math.abs(u[0] * v[0] + u[1] * v[1]) / l < 0.3 && u[0] * v[1] - u[1] * v[0] > 0;
  });
}

/** Render colours of town houses, and of apartment blocks with their newer insulation (sRGB). */
const TOWN = ['#e6cf9a', '#e9dcbc', '#dcb98c', '#e3c4ad', '#cfd3bd', '#ece4d3', '#d9a98a', '#c9d2d6', '#e0c27c', '#d8cdb8', '#e8d3c4', '#c8bfa8'];
const BLOCKS = ['#e4ddcc', '#d9d4c8', '#e6cfa6', '#cdd3d4', '#e2c3a0', '#d5dac4', '#c9c5bb', '#ecdcb4', '#dcbfae', '#c4d0d8'];

const mappedWallColour = (t: Tags): string | undefined => /^#[\da-f]{6}$/i.test(t['building:colour'] ?? '') ? t['building:colour']!.toLowerCase() : undefined;
type WallLook = Pick<BuildingModel, 'facade' | 'wallColour' | 'grand'>;

/** The wall's material where the tags and the streets around say more than the shape, and its colour. */
export function facadeOf(t: Tags, area: number, eave: number, urban: number, seed: number, open = false): WallLook {
  const mapped = mappedWallColour(t);
  const look: WallLook = open ? { facade: 'shed' } : facadeStyle(t, area, eave, urban, seed, !!mapped);
  return mapped ? { ...look, wallColour: mapped } : look;
}

function facadeStyle(t: Tags, area: number, eave: number, urban: number, seed: number, painted: boolean): WallLook {
  const kind = t.building ?? 'yes';
  const of = (facade: FacadeMaterial, palette: readonly string[]): WallLook => ({ facade, wallColour: palette[(seed >>> 15) % palette.length]! });
  // plaster shows a mapped colour; without one the map build chooses plaster or stone
  if (outlineKind(t) !== 'Gebaeude') return painted ? { facade: 'plaster' } : {};
  if (isGrand(t, area, urban) && eave >= 4) return { ...of('town', TOWN), grand: grandStoreys(t, eave) };
  if (SHEDS.has(kind) || area < 30 || eave < 2.6) return {};
  if (SACRED.has(kind) || t.amenity === 'place_of_worship') return of('town', TOWN);
  if (HALLS.has(kind)) return urban > 0.6 && area < 1500 ? of('town', TOWN) : { facade: 'industrial' };
  if (urban > 0.4 && eave < 13) return of('town', TOWN);
  if (kind === 'apartments' || kind === 'dormitory' || (kind === 'yes' && eave > 11)) return of('block', BLOCKS);
  if (['school', 'university', 'hospital', 'public', 'civic', 'commercial', 'office', 'hotel', 'government', 'kindergarten'].includes(kind)) return eave > 9 ? { facade: 'modern' } : of('town', BLOCKS);
  if (kind === 'yes' && area > 1500) return {};
  // houses: mostly plain render, some as the map build chooses (shutters, stone, wood)
  return (seed >>> 20) % 10 < 7 ? of('town', TOWN) : { facade: 'plaster' };
}

/**
 * How closed the streets are around a point, from the share of the ground
 * that is built over within about 150 m: 0 for houses in gardens and blocks in
 * greenery … 1 for an old town.
 */
export function urbanity(outlines: Iterable<Polygon>): (e: number, n: number) => number {
  const share = builtShare(outlines);
  return (e, n) => Math.min(1, Math.max(0, (share(e, n) - 0.22) / 0.16));
}

const up = (r: readonly P2[], z: number): P3[] => r.map(([e, n]) => [e, n, z]);
const PITCH = Math.tan((33 * Math.PI) / 180);
/** The highest a roof rises over its eaves, m. */
const MAX_RISE = 5.5;

/** The roof over an outline without courtyards: its faces, and the gables that belong to the walls. */
export function pitchedRoof(r: readonly P2[], z: number, shape: string | undefined, steep = 1): { roofs: P3[][]; gables: P3[][] } {
  const pitch = PITCH * steep;
  const maxRise = MAX_RISE * steep;
  if (isQuad(r)) {
    const len = (i: number): number => Math.hypot(r[(i + 1) % 4]![0] - r[i]![0], r[(i + 1) % 4]![1] - r[i]![1]);
    // the ridge runs along the longer pair of edges (0–1 and 2–3 after turning the ring)
    const q = len(0) + len(2) >= len(1) + len(3) ? [...r] : [r[1]!, r[2]!, r[3]!, r[0]!];
    const width = (Math.hypot(q[2]![0] - q[1]![0], q[2]![1] - q[1]![1]) + Math.hypot(q[0]![0] - q[3]![0], q[0]![1] - q[3]![1])) / 2;
    const length = (Math.hypot(q[1]![0] - q[0]![0], q[1]![1] - q[0]![1]) + Math.hypot(q[3]![0] - q[2]![0], q[3]![1] - q[2]![1])) / 2;
    const top = z + Math.min(maxRise, (width / 2) * pitch);
    const m0: P2 = [(q[3]![0] + q[0]![0]) / 2, (q[3]![1] + q[0]![1]) / 2];
    const m1: P2 = [(q[1]![0] + q[2]![0]) / 2, (q[1]![1] + q[2]![1]) / 2];
    const [a, b, c, d] = up(q, z) as [P3, P3, P3, P3];
    const back = shape === 'pyramidal' ? 0.499 : shape === 'hipped' ? Math.min(0.49, width / 2 / length) : 0;
    const r0: P3 = [m0[0] + (m1[0] - m0[0]) * back, m0[1] + (m1[1] - m0[1]) * back, top];
    const r1: P3 = [m1[0] + (m0[0] - m1[0]) * back, m1[1] + (m0[1] - m1[1]) * back, top];
    const ends = [
      [b, c, r1],
      [d, a, r0],
    ] as P3[][];
    const sides = [
      [a, b, r1, r0],
      [c, d, r0, r1],
    ] as P3[][];
    return back ? { roofs: [...sides, ...ends], gables: [] } : { roofs: sides, gables: ends };
  }
  // a tower with more corners: every edge goes up to one point over the middle
  if (shape === 'pyramidal') {
    const mid: P2 = [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
    // (it sees every edge from the inside)
    const out = r.map((a, i) => ((r[(i + 1) % r.length]![0] - a[0]) * (mid[1] - a[1]) - (r[(i + 1) % r.length]![1] - a[1]) * (mid[0] - a[0])) / Math.hypot(r[(i + 1) % r.length]![0] - a[0], r[(i + 1) % r.length]![1] - a[1]));
    const near = Math.min(...out);
    if (near > 0.5) return { roofs: r.map((a, i): P3[] => [[...a, z], [...r[(i + 1) % r.length]!, z], [...mid, z + Math.min(maxRise, Math.max(...out) * pitch)]]), gables: [] };
  }
  // other outlines: slopes up from every edge, which meet in hips, valleys and ridges
  const even = slopesOver([r], z, pitch, maxRise);
  if (even) return { roofs: even.map((f) => f[0]!), gables: [] };
  // where that fails, to a flat top, as far in as the outline allows
  const far = farthest((d) => inset(r, d));
  if (!far || far.d < 0.6) return { roofs: [up(r, z)], gables: [] };
  const top = z + Math.min(maxRise, far.d * pitch);
  const inner = far.to;
  const n = r.length;
  return { roofs: [...r.map((a, i): P3[] => [[...a, z], [...r[(i + 1) % n]!, z], [...inner[(i + 1) % n]!, top], [...inner[i]!, top]]), up(inner, top)], gables: [] };
}

/** A flat top is at least twice this wide, m: the edges of a narrower strip would cross each other in whole centimetres. */
const HALF_TOP = 0.15;

/** What `moved` gives as far in as it can, at most 6 m and with room for a flat top, and how far that is. */
function farthest<T>(moved: (d: number) => T | undefined): { d: number; to: T } | undefined {
  let lo = 0;
  let hi = 6;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (moved(mid)) lo = mid;
    else hi = mid;
  }
  const d = lo - HALF_TOP;
  const to = d > 0 ? moved(d) : undefined;
  return to && { d, to };
}

const crosses = (a: P2, b: P2, c: P2, d: P2): boolean => {
  const side = (p: P2, q: P2, r: P2): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0;
};

/** An outline and its yards (clockwise, as holes are given reversed), every edge moved `d` m into the building; undefined where the wings are too narrow. */
function movedIn(outer: readonly P2[], yards: readonly P2[][], d: number): P2[][] | undefined {
  const ring = inset(outer, d);
  if (!ring) return undefined;
  const rings = [ring];
  for (const y of yards) {
    const m = inset(y, d, -1);
    if (!m || !m.every((p) => inRing(p, ring))) return undefined;
    rings.push(m);
  }
  for (let i = 0; i < rings.length; i++)
    for (let j = i + 1; j < rings.length; j++)
      for (let a = 0; a < rings[i]!.length; a++) for (let b = 0; b < rings[j]!.length; b++) if (crosses(rings[i]![a]!, rings[i]![(a + 1) % rings[i]!.length]!, rings[j]![b]!, rings[j]![(b + 1) % rings[j]!.length]!)) return undefined;
  return rings;
}

/** The outline and its yards moved in as far as they allow, and how far. */
function farthestIn(outer: readonly P2[], yards: readonly P2[][]): { d: number; rings: P2[][] } | undefined {
  const far = farthest((d) => movedIn(outer, yards, d));
  return far && { d: far.d, rings: far.to };
}

/** A ring without the small steps of its walls: corners less than `off` m beside the line between their neighbours go, the smallest first. */
function smoothed(r: readonly P2[], off: number): P2[] {
  const out = [...r];
  const step = (i: number): number => {
    const a = out[(i + out.length - 1) % out.length]!;
    const b = out[i]!;
    const c = out[(i + 1) % out.length]!;
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    return l < 1e-6 ? 0 : Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / l;
  };
  while (out.length > 4) {
    const steps = out.map((_, i) => step(i));
    const least = Math.min(...steps);
    if (least >= off) break;
    out.splice(steps.indexOf(least), 1);
  }
  return out;
}

/** Steps in the walls up to this deep, m, do not show in the roof: its edge runs straight over them. */
const EAVES = 0.6;
/** A roof of slopes is at least this many metres wide on each side of its ridge. */
const LEAST_SLOPE = 0.6;

/**
 * An even roof over an outline and its yards (clockwise). Small steps in the walls are left out, with a flat roof under
 * it that closes what is open along them. Undefined where the building is too narrow for slopes.
 */
function slopesOver(rings: readonly (readonly P2[])[], z: number, pitch: number, rise: number): P3[][][] | undefined {
  const plain = rings.map((r) => smoothed(r, EAVES));
  const less = plain.some((r, i) => r.length < rings[i]!.length);
  for (const over of less ? [plain, rings] : [rings]) {
    const roof = evenRoof(over, z, pitch, rise);
    if (!roof) continue;
    if (Math.max(...roof.flat(2).map((p) => p[2])) < z + LEAST_SLOPE * pitch) return undefined;
    return over === plain ? [rings.map((r) => up(r, z)), ...roof] : roof;
  }
  return undefined;
}

/**
 * The roof of a representative building, whose walls have many small steps: `roof` over its outline, else over the
 * outline without the steps, with a flat roof under it that closes what is left open along them.
 */
function overSteps(roof: typeof courtyardRoof, outer: readonly P2[], holes: readonly P2[][], z: number): P3[][][] | undefined {
  const plain = roof(outer, holes, z);
  if (plain) return plain;
  for (const off of [0.8, 1.6, 2.5]) {
    const smooth = roof(smoothed(outer, off), holes.map((h) => smoothed(h, off)), z);
    if (smooth) return [[up(outer, z), ...holes.map((h) => up([...h].reverse(), z))], ...smooth];
  }
  return undefined;
}

/** The faces of a roof between two heights: `from` at `z0` to the same rings moved in, `to`, at `z1`. */
const slopes = (from: readonly P2[][], z0: number, to: readonly P2[][], z1: number): P3[][][] =>
  from.flatMap((ring, k) => ring.map((a, i): P3[][] => [[[...a, z0], [...ring[(i + 1) % ring.length]!, z0], [...to[k]![(i + 1) % ring.length]!, z1], [...to[k]![i]!, z1]]]));

/** The roof round courtyards: slopes from the streets and from the yards to a ridge, or a flat top, between them; undefined where the wings are too narrow. */
export function courtyardRoof(outer: readonly P2[], holes: readonly P2[][], z: number): P3[][][] | undefined {
  // a yard runs clockwise, so its edges move inwards into the building too
  const yards = holes.map((h) => [...h].reverse());
  const even = slopesOver([outer, ...yards], z, PITCH, MAX_RISE);
  if (even) return even;
  const best = farthestIn(outer, yards);
  if (!best || best.d < 0.6) return undefined;
  const top = z + Math.min(MAX_RISE, best.d * PITCH);
  return [...slopes([[...outer], ...yards], z, best.rings, top), best.rings.map((r) => up(r, top))];
}

/** A mansard roof: the steep lower part goes this far in and up, m; above it the roof is this steep and rises at most this much more, m. */
const MANSARD = { in: 1.1, up: 2.8, pitch: 0.3, most: 1.6 } as const;

/** A mansard roof over an outline, with or without courtyards: a steep lower part, and a low roof with a flat top on it; undefined where the wings are too narrow. */
export function mansardRoof(outer: readonly P2[], holes: readonly P2[][], z: number): P3[][][] | undefined {
  const yards = holes.map((h) => [...h].reverse());
  const best = farthestIn(outer, yards);
  const knee = best && best.d > MANSARD.in + 0.5 ? movedIn(outer, yards, MANSARD.in) : undefined;
  if (!best || !knee) return undefined;
  const bend = z + MANSARD.up;
  const top = bend + Math.min(MANSARD.most, (best.d - MANSARD.in) * MANSARD.pitch);
  return [...slopes([[...outer], ...yards], z, knee, bend), ...slopes(knee, bend, best.rings, top), best.rings.map((r) => up(r, top))];
}

/** A box standing on a roof: its walls from `z0` to `z1` and its top, `w` wide along the unit vector (dx, dy) and `d` deep. */
function roofBox([x, y]: P2, [dx, dy]: P2, w: number, d: number, z0: number, z1: number): { walls: P3[][]; roof: P3[]; plan: P2[] } {
  const at = (a: number, b: number): P2 => [x + dx * a - dy * b, y + dy * a + dx * b];
  const plan = [at(-w / 2, -d / 2), at(w / 2, -d / 2), at(w / 2, d / 2), at(-w / 2, d / 2)];
  return { plan, roof: up(plan, z1), walls: plan.map((a, i): P3[] => [[...a, z0], [...plan[(i + 1) % 4]!, z0], [...plan[(i + 1) % 4]!, z1], [...a, z1]]) };
}

/** A chimney stands on a ridge at most this much lower than the top of the roof, m. */
const RIDGE_DROP = 0.3;
/** Where the wings meet, the top can be a short ridge or a point. Then it stands on one that is above this share of the roof's height, and falls less than so much in a metre. */
const RIDGE_SHARE = 0.5;
const RIDGE_FALL = 0.1;

/** The distance between the stairwells of a block, m. */
const STAIRWELLS = 19;

/**
 * What stands on the roofs: a chimney beside the ridge of most houses, and
 * over the stairwells of flat-roofed blocks the little houses of the lifts
 * and the way to the roof. `top` is the flat roof's height.
 */
export function roofStructures(outer: readonly P2[], roofs: readonly P3[][], pitched: boolean, eave: number, top: number, seed: number): { walls: P3[][]; roofs: P3[][] } {
  const out: { walls: P3[][]; roofs: P3[][] } = { walls: [], roofs: [] };
  if (pitched) {
    if (seed % 5 === 0) return out;
    const heights = roofs.flat().map((p) => p[2]);
    const [low, high] = [Math.min(...heights), Math.max(...heights)];
    // the longest ridge: an edge of one slope, as the tops of two wings can have a yard between them
    const longest = (from: number, fall: number): { a: P3; b: P3; l: number } | undefined => {
      let ridge: { a: P3; b: P3; l: number } | undefined;
      for (const face of roofs)
        face.forEach((a, i) => {
          const b = face[(i + 1) % face.length]!;
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (Math.min(a[2], b[2]) > from && Math.abs(a[2] - b[2]) <= fall * l && l > (ridge?.l ?? 1.5)) ridge = { a, b, l };
        });
      return ridge;
    };
    const ridge = longest(high - RIDGE_DROP, Infinity) ?? longest(low + (high - low) * RIDGE_SHARE, RIDGE_FALL);
    if (!ridge) return out;
    const { a, b, l } = ridge;
    const along: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const t = 0.2 + 0.6 * ((seed >>> 4) % 16) / 15;
    const crest = a[2] + (b[2] - a[2]) * t;
    const box = roofBox([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], along, 0.7, 0.5, crest - 0.7, crest + 0.9);
    return { walls: box.walls, roofs: [box.roof] };
  }
  if (eave < 11) return out;
  // along the longest side, a little way in
  const sides = outer.map((a, i) => ({ a, b: outer[(i + 1) % outer.length]! })).map((s) => ({ ...s, l: Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) }));
  const s = sides.reduce((m, x) => (x.l > m.l ? x : m));
  const n = Math.max(1, Math.round(s.l / STAIRWELLS));
  const along: P2 = [(s.b[0] - s.a[0]) / s.l, (s.b[1] - s.a[1]) / s.l];
  for (let i = 0; i < n; i++) {
    const d = ((i + 0.5) * s.l) / n;
    const box = roofBox([s.a[0] + along[0] * d - along[1] * 4.6, s.a[1] + along[1] * d + along[0] * 4.6], along, 3.4, 4.2, top, top + 2.5);
    // clear of the edge all round
    if (!roofBox([s.a[0] + along[0] * d - along[1] * 4.6, s.a[1] + along[1] * d + along[0] * 4.6], along, 5, 6, 0, 0).plan.every((p) => inRing(p, outer))) continue;
    out.walls.push(...box.walls);
    out.roofs.push(box.roof);
  }
  return out;
}

/** How far the walls go into the ground, m. */
const FOOT = 0.35;
/**
 * The map build digs the ground beside a road down to the road. So a wall goes down to the lowest ground this near, m:
 * what is under the ground is not seen, and beside a cutting it is the wall's plinth. The circles and directions it is looked for in.
 */
const CUTTINGS = [5, 10, 15];
const DIRECTIONS = Array.from({ length: 8 }, (_, i): P2 => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);

/** The points along a side, at most 5 m apart. */
function samples(a: P2, b: P2): P2[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5));
  return Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
}

/** The heights of both ends of a wall's foot: a straight line under the ground everywhere along it, also in the dips between the corners. */
function footOf(a: P2, b: P2, ground: (p: P2) => number): [number, number] {
  const g = samples(a, b).map(ground);
  const [first, last] = [g[0]!, g.at(-1)!];
  const dip = Math.max(...g.map((h, k) => first + ((last - first) * k) / (g.length - 1) - h));
  return [first - dip - FOOT, last - dip - FOOT];
}

/** Extends the outer walls of buildings down to a ground that lies lower than the one they were made on (beside roads that were lowered). */
export function extendWalls(models: readonly BuildingModel[], ground: (e: number, n: number) => number): void {
  for (const m of models)
    for (const w of m.walls.slice(0, m.standing ?? 0)) {
      const [a, b] = [w[0]!, w[1]!];
      const foot = footOf([a[0], a[1]], [b[0], b[1]], (p) => ground(...p));
      [a[2], b[2]] = [Math.min(a[2], foot[0]), Math.min(b[2], foot[1])];
    }
}

/** The thickness of a roof on posts, and what stays of a house over a passage at least, m. */
const ROOF_DEPTH = 0.4;
const OVER_PASSAGE = 0.6;
/** Height of a roof over a road when the data has none, m. */
const YARD_ROOF = 5;
/** Half the width of a post, m. */
const POST = 0.2;

/** The highest point of the lanes, m. */
const topOf = (lanes: readonly Lane[]): number => Math.max(-Infinity, ...lanes.map((l) => l.top));

/** A roof on posts: its edge and its underside as walls, with the posts first. `rings`: the outline, then the holes. */
function canopy(rings: readonly P2[][], z: number, clear: readonly Lane[], ground: (e: number, n: number) => number): { walls: P3[][]; standing: number } {
  const under = z - ROOF_DEPTH;
  const feet = posts(rings, clear).flatMap(([e, n]) => roofBox([e, n], [1, 0], 2 * POST, 2 * POST, ground(e, n) - FOOT, under).walls);
  const edges = rings.flatMap((r, k) => sides(k ? [...r].reverse() : r).map(([a, b]): P3[] => [[...a, under], [...b, under], [...b, z], [...a, z]]));
  // (a hole keeps its edge; the underside is not cut out over it, as nothing is seen there but the sky)
  return { walls: [...feet, ...edges, ...(rings.length > 1 ? [] : [up([...rings[0]!].reverse(), under)])], standing: feet.length };
}

const sides = (r: readonly P2[]): [P2, P2][] => r.map((a, i) => [a, r[(i + 1) % r.length]!]);

/** The walls of a house with openings for the lanes, up to `ceiling`; those on the ground first. `rings`: the outline, then the holes. */
function withOpenings(rings: readonly P2[][], z: number, ceiling: number, lanes: readonly Lane[], foot: (a: P2, b: P2) => [number, number]): { walls: P3[][]; standing: number } {
  const low: P3[][] = [];
  const high: P3[][] = [];
  const wall = (a: P2, b: P2, top: number): void => {
    const [f, g] = foot(a, b);
    low.push([[...a, f], [...b, g], [...b, top], [...a, top]]);
  };
  const cut = footprint(rings, lanes.map((l) => l.ring));
  for (const [a, b] of cut.solid) wall(a, b, z);
  for (const [a, b] of cut.open) high.push([[...a, ceiling], [...b, ceiling], [...b, z], [...a, z]]);
  // the sides of the passage, seen from the road, and its ceiling
  for (const [a, b] of cut.sides) wall(a, b, ceiling);
  for (const p of cut.parts) high.push(up([...p].reverse(), ceiling));
  return { walls: [...low, ...high], standing: low.length };
}

/** The volume of one outline. `ground(e, n)` is the terrain height; `passage`: the roads that run through it (passages.ts). */
export function buildingModel(id: string, t: Tags, polygon: Polygon, ground: (e: number, n: number) => number, urban = 0, passage?: Passage): (BuildingModel & { estimated: boolean }) | undefined {
  const outer = cleanRing(polygon[0]!);
  const area = signedArea(outer);
  if (outer.length < 3 || area < 4) return undefined;
  const holes = polygon.slice(1).map(cleanRing).filter((h) => h.length >= 3 && signedArea(h) > 4);
  const seed = hash32(id);
  const { eave, estimated } = eaveHeight(t, area, seed, urban);
  const heights = outer.flatMap((a, i) => samples(a, outer[(i + 1) % outer.length]!).map((p) => ground(...p))).sort((a, b) => a - b);
  // the ground floor above most of the ground round the building: on the low side a plinth shows
  const base = heights[Math.floor((heights.length - 1) * 0.8)]!;
  const open = passage ? passage.kind === 'roof' : isRoof(t);
  const top = topOf(passage?.lanes ?? []);
  const z = open ? Math.max(estimated && top > -Infinity ? top + YARD_ROOF : base + eave, top + HEADROOM + ROOF_DEPTH) : Math.max(base + eave, top + HEADROOM + OVER_PASSAGE);
  const walls: P3[][] = [];
  const lowest = ([e, n]: P2): number => Math.min(ground(e, n), ...CUTTINGS.flatMap((d) => DIRECTIONS.map(([x, y]) => ground(e + x * d, n + y * d))));
  const wall = (r: readonly P2[]): void => r.forEach((a, i) => {
    const b = r[(i + 1) % r.length]!;
    const foot = footOf(a, b, lowest);
    walls.push([[...a, foot[0]], [...b, foot[1]], [...b, z], [...a, z]]);
  });
  let standing = 0;
  if (open) {
    const roof = canopy([outer, ...holes], z, passage?.clear ?? [], ground);
    walls.push(...roof.walls);
    standing = roof.standing;
  } else if (passage) {
    const house = withOpenings([outer, ...holes], z, top + HEADROOM, passage.lanes, (a, b) => footOf(a, b, lowest));
    walls.push(...house.walls);
    standing = house.standing;
  } else {
    wall(outer);
    for (const h of holes) wall([...h].reverse());
    standing = walls.length;
  }
  const wanted = !open && isPitched(t, area, eave, urban);
  const look = { standing, ...facadeOf(t, area, eave, urban, seed, open), ...(open ? {} : { floor: base }) };
  const mansard = wanted && t['roof:shape'] === 'mansard' ? overSteps(mansardRoof, outer, holes, z) : undefined;
  if (mansard) return { id, walls, roofs: mansard, roofColour: roofColour(t, true, seed), ...look, estimated };
  const yards = wanted && holes.length ? (look.grand ? overSteps(courtyardRoof, outer, holes, z) : courtyardRoof(outer, holes, z)) : undefined;
  if (yards) return { id, walls, roofs: yards, roofColour: roofColour(t, true, seed), ...look, estimated };
  const pitched = wanted && !holes.length;
  const colour = roofColour(t, pitched, seed);
  if (!pitched) {
    const on = holes.length || open ? undefined : roofStructures(outer, [], false, eave, z, seed);
    return { id, walls: [...walls, ...(on?.walls ?? [])], roofs: [[up(outer, z), ...holes.map((h) => up([...h].reverse(), z))], ...(on?.roofs ?? []).map((r) => [r])], roofColour: colour, ...look, estimated };
  }
  const sacred = isSacred(t);
  // two in five of the houses without a mapped shape are hipped
  const roof = pitchedRoof(outer, z, t['roof:shape'] ?? (isBellTower(t) ? 'pyramidal' : !sacred && (look.grand || (seed >>> 5) % 5 < 2) ? 'hipped' : 'gabled'), sacred ? 1.5 : 1);
  const on = sacred || area < 45 ? { walls: [], roofs: [] } : roofStructures(outer, roof.roofs, true, eave, z, seed);
  return { id, walls: [...walls, ...roof.gables, ...on.walls], roofs: [...roof.roofs, ...on.roofs].map((r) => [r]), roofColour: colour, ...look, estimated };
}

/** The roofs as the Swiss buildings have them from the aerial image, mostly grey and brown: one for each of `TILES`. */
const SWISS_TILES = ['#827a72', '#736c63', '#93887f', '#827a72', '#85827d', '#8f776a', '#7d685c', '#6e6a66', '#595552', '#aaa49c'];
/** The share of the buildings without a mapped shape that get a flat roof beside Swiss ones, %: they have it more often than the pitched roofs of `isPitched` leave. */
const SWISS_FLAT = 15;
/** Above this plan area, m², the map build (`chooseMaterial`) takes a building without a known material for a hall. */
const HALL_AREA = 500;

/**
 * A building beyond the Swiss border, in a strip: where the map says nothing,
 * it looks like the Swiss buildings beside it. The map build chooses its wall
 * material and colour as it does for those, its tiles have their colours, and
 * more roofs are flat. What is mapped stays, and churches keep their own look.
 */
export function swissModel(id: string, t: Tags, polygon: Polygon, ground: (e: number, n: number) => number, urban = 0, passage?: Passage): ReturnType<typeof buildingModel> {
  const sacred = isSacred(t);
  const flat = !sacred && !t['roof:shape'] && hash32(`flat:${id}`) % 100 < SWISS_FLAT;
  const model = buildingModel(id, flat ? { ...t, 'roof:shape': 'flat' } : t, polygon, ground, urban, passage);
  if (!model) return undefined;
  const tile = TILES.indexOf(model.roofColour ?? '');
  if (!sacred && !t['roof:colour'] && tile >= 0) model.roofColour = SWISS_TILES[tile]!;
  // (a roof on posts has no walls to change)
  const open = passage ? passage.kind === 'roof' : isRoof(t);
  if (!open && !sacred && !model.grand && model.facade && model.facade !== 'industrial' && model.facade !== 'modern') {
    if (mappedWallColour(t)) {
      if (model.facade === 'town') model.facade = 'plaster';
    } else {
      delete model.facade;
      delete model.wallColour;
      // the map build makes a large low building a hall with band windows; one that is not mapped as a hall stays a house
      if (!HALLS.has(t.building ?? '') && signedArea(cleanRing(polygon[0]!)) > HALL_AREA) model.facade = 'plaster';
    }
  }
  return model;
}

/** How a building is made: `buildingModel` or `swissModel`. */
type Look = typeof buildingModel;

/** What a building was made from, to make it again when the roads are known. */
export interface Plan {
  id: string;
  tags: Tags;
  polygon: Polygon;
  urban: number;
}

/** How many buildings a road runs through, by what became of them; `left`: a road cuts a corner that could not be taken off. */
export type Opened = Record<Passage['kind'] | 'left', number>;

/**
 * Makes the buildings over a road again, as roofs on posts, with openings or
 * without the corner in the lane. `passage` finds the roads through one
 * (passages.ts), `look` makes one (as in `buildings`).
 */
export function openBuildings(models: BuildingModel[], plans: readonly Plan[], ground: (e: number, n: number) => number, passage: (t: Tags, polygon: Polygon) => Passage | undefined, look: Look = buildingModel): Opened {
  const count: Opened = { roof: 0, opening: 0, corner: 0, left: 0 };
  plans.forEach((p, i) => {
    const through = passage(p.tags, p.polygon);
    if (!through) return;
    // first the corners off, then the openings in the rest
    const cut = through.corners && withoutLanes(p.polygon, through.corners.map((l) => l.ring));
    if (through.corners) count[cut ? 'corner' : 'left']++;
    if (through.kind === 'corner' && !cut) return;
    const m = look(p.id, p.tags, cut ?? p.polygon, ground, p.urban, through.kind === 'corner' ? undefined : through);
    if (!m) return;
    const { estimated: _, ...model } = m;
    models[i] = model;
    if (through.kind !== 'corner' && through.lanes.length) count[through.kind]++;
  });
  return count;
}

/** Every building of the map; a building drawn in parts by its parts. `look`: how one is made (`swissModel` in a strip). */
export function buildings(map: LocalMap, ground: (e: number, n: number) => number, look: Look = buildingModel): { models: BuildingModel[]; outlines: Polygon[]; plans: Plan[]; estimated: number } {
  const models: BuildingModel[] = [];
  const outlines: Polygon[] = [];
  const plans: Plan[] = [];
  let estimated = 0;
  const skip = (t: Tags): boolean => t.location === 'underground' || t.building === 'no' || t.building === 'ruins' || Number(t.layer ?? 0) < 0;
  const areas = [...map.areas((t) => isBuilding(t) && !skip(t))];
  const urban = urbanity(areas.flatMap((a) => a.polygons));
  const outer = (polygon: Polygon): P2[] => cleanRing(polygon[0]!) as P2[];
  const likely = likelyStoreys(areas.flatMap((a) => a.polygons.map((polygon) => ({ tags: a.tags, outline: outer(polygon) }))));
  for (const a of areas)
    a.polygons.forEach((polygon, i) => {
      const alike = a.tags.building === 'apartments' && !storeys(a.tags['building:levels']) ? likely(outer(polygon)) : undefined;
      const plan: Plan = { id: `osm-${a.id}${i ? `-${i}` : ''}`, tags: alike ? { ...a.tags, [LIKELY_STOREYS]: String(alike) } : a.tags, polygon, urban: urban(...polygon[0]![0]!) };
      const m = look(plan.id, plan.tags, polygon, ground, plan.urban);
      if (!m) return;
      const { estimated: guess, ...model } = m;
      if (guess) estimated++;
      models.push(model);
      outlines.push(polygon);
      plans.push(plan);
    });
  return { models, outlines, plans, estimated };
}

const ring = (pts: readonly P3[]): string => [...pts, pts[0]!].map((p) => p.map((v) => v.toFixed(2)).join(' ')).join(' ');
const polygonXml = (rings: readonly P3[][]): string =>
  `<gml:surfaceMember><gml:Polygon>${rings.map((r, i) => `<gml:${i ? 'interior' : 'exterior'}><gml:LinearRing><gml:posList srsDimension="3">${ring(r)}</gml:posList></gml:LinearRing></gml:${i ? 'interior' : 'exterior'}>`).join('')}</gml:Polygon></gml:surfaceMember>`;
const surfaceXml = (type: string, polygons: readonly P3[][][]): string => (polygons.length ? `<bldg:boundedBy><bldg:${type}><bldg:lod2MultiSurface><gml:MultiSurface>${polygons.map(polygonXml).join('')}</gml:MultiSurface></bldg:lod2MultiSurface></bldg:${type}></bldg:boundedBy>` : '');

/** The buildings as a CityGML sheet, in the subset tools/map/citygml.ts reads. */
export function cityGml(models: readonly BuildingModel[]): string {
  const env = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
  for (const m of models)
    for (const r of [...m.walls, ...m.roofs.flat()])
      for (const [e, n] of r) {
        env.minE = Math.min(env.minE, e);
        env.minN = Math.min(env.minN, n);
        env.maxE = Math.max(env.maxE, e);
        env.maxN = Math.max(env.maxN, n);
      }
  const members = models.map((m) => {
    const colour = Object.entries({ ROOF_COLOUR: m.roofColour, WALL_COLOUR: m.wallColour, FACADE: m.facade, GRAND: m.grand, FLOOR: m.floor?.toFixed(2) }).map(([name, v]) => (v ? `<gen:stringAttribute name="${name}"><gen:value>${v}</gen:value></gen:stringAttribute>` : '')).join('');
    return `<core:cityObjectMember><bldg:Building gml:id="${m.id}">${colour}${surfaceXml('WallSurface', m.walls.map((w) => [w]))}${surfaceXml('RoofSurface', m.roofs)}</bldg:Building></core:cityObjectMember>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<core:CityModel xmlns:bldg="http://www.opengis.net/citygml/building/2.0" xmlns:core="http://www.opengis.net/citygml/2.0" xmlns:gen="http://www.opengis.net/citygml/generics/2.0" xmlns:gml="http://www.opengis.net/gml">
<gml:boundedBy><gml:Envelope srsDimension="3"><gml:lowerCorner>${env.minE} ${env.minN} 0</gml:lowerCorner><gml:upperCorner>${env.maxE} ${env.maxN} 1000</gml:upperCorner></gml:Envelope></gml:boundedBy>
${members.join('\n')}
</core:CityModel>
`;
}
