/**
 * Where the player is, as text: the coordinates (WGS84 and LV95 with the
 * height) and the location line (the address, the street, the motorway and
 * its exit, or the locality) from the world package's address layer
 * (address-format.ts). The tiles of 1 km load on demand around the player and
 * are the spatial index: a lookup reads only the tiles within its radius, a
 * few times a second, never per frame. A new line is shown only once the same
 * one has come out twice in a row, so it does not flicker between two
 * candidates; the road one is on is kept while it is nearly as near as another.
 */
import { iconButton, iconSvg, type IconName } from './ui-buttons.ts';
import { LV95, tmercConverter } from '../../tools/lib/crs.ts';
import { lv95ToWgs84 } from '../../tools/lib/lv95.ts';
import { localToWgs84, type LocalFrame } from '../../tools/lib/tmerc.ts';
import { ADDRESS_FIELDS, ADDRESS_TILE_FORMAT, EXIT_FIELDS, EXIT_KINDS, ROAD_FIELDS, type AddressManifest, type AddressTileFile } from '../../tools/map/world/address-format.ts';
import { deltaDecode, foldName, NAV_CLASSES, type NavClass } from '../../tools/map/world/nav-format.ts';
import { isFormat } from '../../tools/lib/format-id.ts';
import type { MapAt } from './map-screen.ts';
import type { Arrival } from './teleport.ts';
import { readJson, type TileSource } from './world-package.ts';
import { t as translate } from './locale.ts';

// ------------------------------------------------------------------ coordinates

/** Thousands with an apostrophe, the Swiss way (2'600'000). */
const swiss = (v: number) => Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, "'");

/** Where somebody is, in two parts that a narrow window shows below each other. */
export interface Coordinates {
  degrees: string;
  grid: string;
}

/**
 * The position in the world frame (`tools/map/README.md` "Frame") as WGS84 latitude and longitude
 * (swisstopo's approximate formulas, about 1 m; 5 decimals) and LV95 east and
 * north with the height above sea level (LN02). In a world outside Switzerland
 * (`projection`) the latitude and longitude come from its own local frame.
 * The hemisphere letters are the compass letters of the active language; the
 * E and N before the grid numbers name the grid axes and stay.
 */
export function formatCoordinates(origin: { e0: number; n0: number }, x: number, y: number, z: number, projection?: LocalFrame): Coordinates {
  const e = origin.e0 + x;
  const n = origin.n0 - z;
  const w = projection ? localToWgs84(projection, { e, n }) : lv95ToWgs84({ e, n });
  const lat = `${Math.abs(w.lat).toFixed(5)}° ${translate(w.lat >= 0 ? 'map.compass.n' : 'map.compass.s')}`;
  const lon = `${Math.abs(w.lon).toFixed(5)}° ${translate(w.lon >= 0 ? 'map.compass.e' : 'map.compass.w')}`;
  // the height keeps its width at 1000 m: what stands after it must not jump
  return { degrees: `${lat}  ${lon}`, grid: `E ${swiss(e)}  N ${swiss(n)}  · ${String(Math.round(y)).padStart(4)} m` };
}

/** A world point (x, z) in LV95, rounded to the metre. */
export const lv95Of = (origin: { e0: number; n0: number }, x: number, z: number): { e: number; n: number } => ({ e: Math.round(origin.e0 + x), n: Math.round(origin.n0 - z) });

/** The yaw of a compass heading in degrees (`headingOf` the other way round). */
export const yawOf = (heading: number): number => -(heading * Math.PI) / 180;

/** The compass heading of a yaw (0 looks north, −z; positive turns left), degrees 0–359. */
export const headingOf = (yaw: number): number => ((Math.round((-yaw * 180) / Math.PI) % 360) + 360) % 360;

/**
 * A position as text to paste into a bug report or a chat: LV95 east and
 * north, the height, the heading and a link that opens the viewer there
 * (`?at=E,N,height above ground,heading`, main.ts).
 */
export function positionText(origin: { e0: number; n0: number }, p: { x: number; z: number; y?: number; aboveGround?: number; yaw?: number }, base = `${location.origin}${location.pathname}`): string {
  const { e, n } = lv95Of(origin, p.x, p.z);
  const heading = p.yaw === undefined ? undefined : headingOf(p.yaw);
  const above = Math.max(2, Math.round(p.aboveGround ?? 30));
  const parts = [`E ${e} N ${n}`];
  if (p.y !== undefined) parts.push(`${Math.round(p.y)} m`);
  if (heading !== undefined) parts.push(translate('map.position.heading', { degrees: heading }));
  parts.push(`${base}?at=${e},${n},${above}${heading !== undefined ? `,${heading}` : ''}`);
  return parts.join(' · ');
}

/** A position read from text: LV95 (or the world's own frame) east and north, m; height above the ground, m; heading in degrees from north. */
export interface PositionInput {
  e: number;
  n: number;
  above?: number;
  heading?: number;
}

/** A height that somebody wrote is at most this, m above the ground: from higher up nobody finds the map again. */
const MOST_ABOVE = 20_000;

/** The position of a link, in any text. */
const LINK_AT = /(?:^|[?&])at=([^&#\s]*)/i;

/**
 * The position in a text somebody pasted: a link of the viewer or a text with
 * one (`?at=E,N[,height[,heading]]`, as `positionText` writes it), or only
 * these numbers, separated by commas, semicolons or spaces, thousands with or
 * without apostrophes. Undefined when the text is anything else (a name).
 */
export function parsePosition(text: string): PositionInput | undefined {
  const at = LINK_AT.exec(text)?.[1];
  // a link in a text: decoded as the browser does; the bracket or full stop after it does not count
  const numbers = at === undefined ? text : (new URLSearchParams(`at=${at}`).get('at') ?? '').replace(/[)\]>.,;:!?"'»]+$/, '');
  const parts = numbers.replace(/['’]/g, '').trim().split(/\s*[,;]\s*|\s+/);
  if (parts.length < 2 || parts.length > 4 || !parts.every((p) => /^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i.test(p) && Number.isFinite(Number(p)))) return undefined;
  const [e, n, above, heading] = parts.map(Number);
  return { e: e!, n: n!, ...(above !== undefined ? { above } : {}), ...(heading !== undefined ? { heading: heading % 360 } : {}) };
}

/** What a world says about a position that somebody wrote. */
export interface PositionFrame {
  origin: { e0: number; n0: number };
  /** The world's own frame; absent: LV95. */
  projection?: LocalFrame | undefined;
  /** The world's map at (x, z); absent: taken as there. */
  mapAt?(x: number, z: number): MapAt;
}

/** A position that somebody wrote, as a point of the world. */
export interface FoundPosition {
  x: number;
  z: number;
  /** Its two numbers, as they were meant. */
  name: string;
  /** They are latitude and longitude. */
  degrees: boolean;
  map: MapAt;
  arrival: Arrival;
}

/** Latitude and longitude (two numbers) in the world's grid; undefined when they cannot be that, or lie too far away for the grid. */
function fromDegrees({ e: lat, n: lon, above }: PositionInput, projection: LocalFrame | undefined): PositionInput | undefined {
  if (above !== undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return undefined;
  const grid = projection ? tmercConverter(projection) : LV95;
  const p = grid.fromWgs84({ lat, lon });
  // (far away the formulas give a wrong point, which could lie on the map)
  const back = grid.toWgs84(p);
  // (179.999° and -180.001° are the same)
  const turn = Math.abs(((back.lon - lon + 540) % 360) - 180);
  return Math.abs(back.lat - lat) < 1e-3 && turn < 1e-3 ? p : undefined;
}

/**
 * Where the position in `text` is (`parsePosition`: a link, or only numbers), for the map's search and for a paste into
 * the game. Two numbers are the world's east and north when the world has a map there, else latitude and longitude when
 * they can be that: small numbers are right in both, and only the place tells which was meant.
 */
export function findPosition(text: string, { origin, projection, mapAt }: PositionFrame): FoundPosition | undefined {
  const p = parsePosition(text);
  if (!p) return undefined;
  const found = (at: PositionInput, degrees: boolean): FoundPosition => {
    const x = at.e - origin.e0;
    const z = origin.n0 - at.n;
    const arrival: Arrival = { ...(at.above !== undefined ? { above: Math.min(at.above, MOST_ABOVE) } : {}), ...(at.heading !== undefined ? { yaw: yawOf(at.heading) } : {}) };
    return { x, z, name: `${p.e}, ${p.n}`, degrees, map: mapAt?.(x, z) ?? 'here', arrival };
  };
  const grid = found(p, false);
  if (grid.map !== 'none' || LINK_AT.test(text)) return grid;
  const degrees = fromDegrees(p, projection);
  return degrees ? found(degrees, true) : grid;
}

/** Copies `text` to the clipboard and shows "Copied" on `button` for a moment. */
export function copyWithFeedback(button: HTMLButtonElement, text: string): void {
  const label = button.textContent;
  copyText(text, (ok) => {
    button.textContent = translate(ok ? 'map.copy.done' : 'map.copy.failed');
    setTimeout(() => (button.textContent = label), 1200);
  });
}

/** Copies `text` and calls `done` with whether it worked. */
function copyText(text: string, done: (ok: boolean) => void): void {
  navigator.clipboard?.writeText(text).then(() => done(true), () => done(false)) ?? done(false);
}

/** An icon button that copies `text()`; for a moment its icon and its name say if it worked. */
export function copyIconButton(title: string, text: () => string | undefined): HTMLButtonElement {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = (icon: IconName, name: string): void => {
    button.replaceChildren(iconSvg(icon)!);
    button.title = name;
    button.setAttribute('aria-label', name);
  };
  const button = iconButton('copy', title, () => {
    const value = text();
    if (!value) return;
    copyText(value, (ok) => {
      show(ok ? 'done' : 'clear', translate(ok ? 'map.copy.done' : 'map.copy.failed'));
      clearTimeout(timer);
      timer = setTimeout(() => show('copy', title), 1200);
    });
  });
  return button;
}

// ------------------------------------------------------------------ tiles

/** One address tile decoded into the world frame (metres). */
export interface AddressTile {
  names: string[];
  /** Folded street names (for matching a road's name with an address's street). */
  folded: string[];
  /** Addresses: x, z per address; `addrInfo` street, number, place per address. */
  addr: Float64Array;
  addrInfo: Int32Array;
  /** Roads: per road class, name, ref, area, first point, point count; points in `pts` as x, z. */
  roads: Int32Array;
  pts: Float64Array;
  /** Exits: x, z per exit; `exitInfo` kind, number, name per exit. */
  exits: Float64Array;
  exitInfo: Int32Array;
  /** Settlement areas clipped to the tile: name and ring (x, z). */
  localities: { name: number; ring: Float64Array; area: number }[];
}

export function decodeAddressTile(f: AddressTileFile): AddressTile {
  if (!isFormat(f.format, ADDRESS_TILE_FORMAT) || f.version !== 1) throw new Error('not an address tile');
  const na = f.addresses.length / ADDRESS_FIELDS;
  const addr = new Float64Array(na * 2);
  const addrInfo = new Int32Array(na * 3);
  for (let i = 0; i < na; i++) {
    const o = i * ADDRESS_FIELDS;
    addr[i * 2] = f.x0 + f.addresses[o]! / 10;
    addr[i * 2 + 1] = f.z0 + f.addresses[o + 1]! / 10;
    addrInfo.set([f.addresses[o + 2]!, f.addresses[o + 3]!, f.addresses[o + 4]!], i * 3);
  }
  const nr = f.roads.length / ROAD_FIELDS;
  const roads = new Int32Array(nr * 6);
  const pts = deltaDecode(f.roadGeom, 2, 0.1);
  let at = 0;
  for (let i = 0; i < nr; i++) {
    const o = i * ROAD_FIELDS;
    const count = f.roads[o + 4]!;
    roads.set([f.roads[o]!, f.roads[o + 1]!, f.roads[o + 2]!, f.roads[o + 3]!, at, count], i * 6);
    at += count;
  }
  // each line was delta-encoded on its own: undo the running sum across lines
  const abs = new Float64Array(pts.length);
  for (let i = 0; i < nr; i++) {
    const first = roads[i * 6 + 4]!;
    const count = roads[i * 6 + 5]!;
    const bx = first ? pts[(first - 1) * 2]! : 0;
    const bz = first ? pts[(first - 1) * 2 + 1]! : 0;
    for (let k = first; k < first + count; k++) {
      abs[k * 2] = f.x0 + pts[k * 2]! - bx;
      abs[k * 2 + 1] = f.z0 + pts[k * 2 + 1]! - bz;
    }
  }
  const ne = f.exits.length / EXIT_FIELDS;
  const exits = new Float64Array(ne * 2);
  const exitInfo = new Int32Array(ne * 3);
  for (let i = 0; i < ne; i++) {
    const o = i * EXIT_FIELDS;
    exits[i * 2] = f.x0 + f.exits[o]! / 10;
    exits[i * 2 + 1] = f.z0 + f.exits[o + 1]! / 10;
    exitInfo.set([f.exits[o + 2]!, f.exits[o + 3]!, f.exits[o + 4]!], i * 3);
  }
  const localities = f.localities.map((l) => {
    const ring = deltaDecode(l.slice(1), 2, 0.1, [f.x0, f.z0]) as Float64Array;
    let area = 0;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) area += (ring[j]! - ring[i]!) * (ring[j + 1]! + ring[i + 1]!);
    return { name: l[0]!, ring, area: Math.abs(area / 2) };
  });
  return { names: f.names, folded: f.names.map(foldName), addr, addrInfo, roads, pts: abs, exits, exitInfo, localities };
}

// ------------------------------------------------------------------ the line

/** Where one is: the position (world frame), whether driving, and the height of the eyes or the car above the ground. */
export interface Where {
  x: number;
  z: number;
  driving: boolean;
  aboveGround: number;
}

/** Distances of the rules, m. */
export const LOCATION_RULES = {
  /** On a road: within this of its centreline. */
  road: 20,
  /** A house number on the street one is on: within this. */
  streetNumber: 80,
  /** Off the streets: the nearest address within this. */
  address: 50,
  /** On a motorway: an exit or junction within this. */
  exit: 600,
  /** The road one was on is kept while it is no more than this farther than the nearest. */
  keep: 4,
  /** Higher above the ground than this (flying): only the locality. */
  high: 60,
} as const;

/** The largest radius a lookup reads tiles within, m. */
export const LOOKUP_RADIUS = LOCATION_RULES.exit;

const MOTOR = new Set<NavClass>(['motorway', 'expressway', 'ramp']);

/** Squared distance from (px, pz) to the segment a–b. */
function segDist2(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
  const ex = px - ax - t * dx;
  const ez = pz - az - t * dz;
  return ex * ex + ez * ez;
}

function insideRing(ring: Float64Array, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i]!;
    const zi = ring[i + 1]!;
    const xj = ring[j]!;
    const zj = ring[j + 1]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** The result of a lookup: the line, and the road it is about (to keep it next time). */
export interface Location {
  text: string;
  road?: string;
}

const nameOf = (t: AddressTile, i: number): string | undefined => (i >= 0 ? t.names[i] : undefined);

/**
 * The location line for a position from the tiles around it (pure):
 * - on a motorway, expressway or ramp: its numbers (A2 · E35) and the exit or
 *   junction within 600 m ("exit 49 Name");
 * - on a named street: the street with the nearest house number on it within
 *   80 m and that address's postcode and locality, or else the street and the
 *   locality (or the street's municipality);
 * - on a numbered road without a name: "Road 13" and the locality;
 * - elsewhere: the nearest address within 50 m, or else the settlement one
 *   is in, or nothing.
 * High above the ground only the settlement is named. `keep` is the road of
 * the previous line: it stays while it is no more than 4 m farther than the nearest.
 */
export function describeLocation(tiles: readonly AddressTile[], w: Where, keep?: string): Location {
  const { x, z } = w;
  // the settlement one is in: the smallest area that holds the point (areas are clipped to their tiles)
  let locality: string | undefined;
  let best = Infinity;
  for (const t of tiles)
    for (const l of t.localities)
      if (l.area < best && insideRing(l.ring, x, z)) {
        best = l.area;
        locality = t.names[l.name];
      }
  if (w.aboveGround > LOCATION_RULES.high) return { text: locality ?? '' };

  // the nearest road (with a name or a number), the kept one preferred
  type Hit = { t: AddressTile; i: number; d: number; key: string };
  let road: Hit | undefined;
  let kept: Hit | undefined;
  const r2 = LOCATION_RULES.road ** 2;
  for (const t of tiles) {
    for (let i = 0; i < t.roads.length; i += 6) {
      const first = t.roads[i + 4]!;
      const count = t.roads[i + 5]!;
      let d2 = Infinity;
      for (let k = first; k + 1 < first + count; k++) d2 = Math.min(d2, segDist2(x, z, t.pts[k * 2]!, t.pts[k * 2 + 1]!, t.pts[k * 2 + 2]!, t.pts[k * 2 + 3]!));
      if (d2 > r2) continue;
      const d = Math.sqrt(d2);
      const key = `${t.roads[i]}|${nameOf(t, t.roads[i + 1]!) ?? ''}|${nameOf(t, t.roads[i + 2]!) ?? ''}`;
      if (!road || d < road.d) road = { t, i, d, key };
      if (key === keep && (!kept || d < kept.d)) kept = { t, i, d, key };
    }
  }
  if (kept && road && kept.d <= road.d + LOCATION_RULES.keep) road = kept;

  if (road) {
    const t = road.t;
    const cls = NAV_CLASSES[t.roads[road.i]!]!;
    const name = nameOf(t, t.roads[road.i + 1]!);
    const ref = nameOf(t, t.roads[road.i + 2]!);
    const area = nameOf(t, t.roads[road.i + 3]!);
    if (MOTOR.has(cls)) {
      const exit = nearestExit(tiles, x, z);
      const parts = [ref, exit].filter(Boolean);
      if (parts.length) return { text: parts.join(' · '), road: road.key };
      if (cls !== 'ramp') return { text: translate(cls === 'motorway' ? 'map.location.motorway' : 'map.location.expressway'), road: road.key };
    }
    if (name) {
      const folded = t.folded[t.roads[road.i + 1]!]!;
      const a = nearestAddress(tiles, x, z, LOCATION_RULES.streetNumber, folded);
      if (a) return { text: `${name} ${a.t.names[a.t.addrInfo[a.i * 3 + 1]!]}${placeOf(a)}`, road: road.key };
      const where = locality ?? area;
      return { text: where ? `${name}, ${where}` : name, road: road.key };
    }
    if (ref) return { text: locality ? `${translate('map.location.road', { ref })}, ${locality}` : translate('map.location.road', { ref }), road: road.key };
  }
  const a = addressText(tiles, x, z, LOCATION_RULES.address);
  if (a) return { text: a, ...(road ? { road: road.key } : {}) };
  return { text: locality ?? '', ...(road ? { road: road.key } : {}) };
}

/** The nearest address within `radius` as "Street 12, Place" (also the label of a removed building), or undefined. */
export function addressText(tiles: readonly AddressTile[], x: number, z: number, radius: number): string | undefined {
  const a = nearestAddress(tiles, x, z, radius);
  if (!a) return undefined;
  const street = a.t.names[a.t.addrInfo[a.i * 3]!] ?? '';
  const number = a.t.names[a.t.addrInfo[a.i * 3 + 1]!] ?? '';
  return `${[street, number].filter(Boolean).join(' ')}${placeOf(a)}`;
}

const placeOf = (a: { t: AddressTile; i: number }): string => {
  const p = a.t.names[a.t.addrInfo[a.i * 3 + 2]!];
  return p ? `, ${p}` : '';
};

/** The nearest address within `radius`, of the street `folded` when given. */
function nearestAddress(tiles: readonly AddressTile[], x: number, z: number, radius: number, folded?: string): { t: AddressTile; i: number } | undefined {
  let best: { t: AddressTile; i: number } | undefined;
  let bestD = radius * radius;
  for (const t of tiles)
    for (let i = 0; i < t.addr.length / 2; i++) {
      const dx = t.addr[i * 2]! - x;
      const dz = t.addr[i * 2 + 1]! - z;
      const d = dx * dx + dz * dz;
      if (d > bestD || (folded !== undefined && t.folded[t.addrInfo[i * 3]!] !== folded)) continue;
      bestD = d;
      best = { t, i };
    }
  return best;
}

/** The nearest exit or junction within reach, as "exit 49 Name". */
function nearestExit(tiles: readonly AddressTile[], x: number, z: number): string | undefined {
  let best: string | undefined;
  let bestD = LOCATION_RULES.exit ** 2;
  for (const t of tiles)
    for (let i = 0; i < t.exits.length / 2; i++) {
      const dx = t.exits[i * 2]! - x;
      const dz = t.exits[i * 2 + 1]! - z;
      const d = dx * dx + dz * dz;
      if (d >= bestD) continue;
      bestD = d;
      const kind = translate(EXIT_KINDS[t.exitInfo[i * 3]!] === 'junction' ? 'map.location.junction' : 'map.location.exit');
      best = [kind, nameOf(t, t.exitInfo[i * 3 + 1]!), nameOf(t, t.exitInfo[i * 3 + 2]!)].filter(Boolean).join(' ');
    }
  return best;
}

// ------------------------------------------------------------------ loading and debouncing

/** The address tiles of a package, loaded on demand and kept while used (at most `MAX_TILES`). */
export class AddressTiles {
  private readonly exists: Set<string>;
  private readonly tiles = new Map<string, AddressTile | null | Promise<void>>();
  private static readonly MAX_TILES = 36;
  private readonly manifest: AddressManifest;
  private readonly source: TileSource;

  constructor(manifest: AddressManifest, source: TileSource) {
    this.manifest = manifest;
    this.source = source;
    this.exists = new Set(manifest.tiles.map(([x, y]) => `${x}_${y}`));
  }

  /** The loaded tiles within `radius` of (x, z); starts loading the missing ones. */
  near(x: number, z: number, radius: number): AddressTile[] {
    const out: AddressTile[] = [];
    for (const [tx, ty] of this.cells(x, z, radius)) {
      const t = this.tile(tx, ty);
      if (t) out.push(t);
    }
    return out;
  }

  /** The tiles within `radius` of (x, z) once those being loaded have arrived (a destination's label: the tile may not be loaded yet). */
  async load(x: number, z: number, radius: number): Promise<AddressTile[]> {
    this.near(x, z, radius);
    await Promise.all(this.cells(x, z, radius).map(([tx, ty]) => this.tiles.get(`${tx}_${ty}`)).filter((t): t is Promise<void> => t instanceof Promise));
    return this.near(x, z, radius);
  }

  /** The grid cells within `radius` of (x, z). */
  private cells(x: number, z: number, radius: number): [number, number][] {
    const m = this.manifest;
    const out: [number, number][] = [];
    const x0 = Math.floor((x - radius - m.originX) / m.size);
    const x1 = Math.floor((x + radius - m.originX) / m.size);
    const y0 = Math.floor((z - radius - m.originZ) / m.size);
    const y1 = Math.floor((z + radius - m.originZ) / m.size);
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) out.push([tx, ty]);
    return out;
  }

  private tile(x: number, y: number): AddressTile | undefined {
    const key = `${x}_${y}`;
    if (!this.exists.has(key)) return undefined;
    const t = this.tiles.get(key);
    if (t === undefined) {
      const file = this.manifest.files.replace('{x}', String(x)).replace('{y}', String(y));
      const p = readJson(this.source, file)
        .then((json) => {
          this.tiles.set(key, decodeAddressTile(json as AddressTileFile));
        })
        .catch((err: unknown) => {
          console.warn('[location] tile', key, err);
          this.tiles.set(key, null);
        });
      this.tiles.set(key, p);
      this.evict();
      return undefined;
    }
    if (t === null || t instanceof Promise) return undefined;
    // most recently used last
    this.tiles.delete(key);
    this.tiles.set(key, t);
    return t;
  }

  private evict(): void {
    for (const [k, v] of this.tiles) {
      if (this.tiles.size <= AddressTiles.MAX_TILES) break;
      if (!(v instanceof Promise)) this.tiles.delete(k);
    }
  }
}

/** Lookups at most this often, ms. */
export const LOCATION_INTERVAL_MS = 250;

/**
 * The shown location line: looked up every `LOCATION_INTERVAL_MS` and changed
 * only when the same new line came out twice in a row.
 */
export class LocationTracker {
  text = '';
  private road: string | undefined;
  private candidate = '';
  private last = -Infinity;
  private readonly tiles: Pick<AddressTiles, 'near'>;

  constructor(tiles: Pick<AddressTiles, 'near'>) {
    this.tiles = tiles;
  }

  /** Looks up the line when it is time; true when the shown text changed. */
  update(now: number, w: Where): boolean {
    if (now - this.last < LOCATION_INTERVAL_MS) return false;
    this.last = now;
    const loc = describeLocation(this.tiles.near(w.x, w.z, LOOKUP_RADIUS), w, this.road);
    if (loc.text === this.text) {
      this.candidate = loc.text;
      this.road = loc.road;
      return false;
    }
    if (loc.text !== this.candidate) {
      this.candidate = loc.text;
      return false;
    }
    this.text = loc.text;
    this.road = loc.road;
    return true;
  }
}
