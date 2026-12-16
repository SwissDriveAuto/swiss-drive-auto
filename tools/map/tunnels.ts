/**
 * Road tunnels (spec v0.24, world packages): the tube's cross-section, the
 * portal file's format and the queries on it, shared by the build and the
 * viewer (no imports: the viewer bundles it). The portals themselves are
 * found by tunnel-portals.ts.
 *
 * - **Tube:** sized from the road's drawn width: vertical walls with a
 *   walkway beside the road, and an elliptic arch. The viewer builds the tube
 *   along the tunnel lines of the road tiles (their deck is the line's own
 *   smoothed heights) and the collar and head wall at each portal.
 * - **File:** one `yourmap-tunnels` file per road network (the region's
 *   and the national base's), listed in the manifest's `tunnels` key.
 */

import { formatId } from '../lib/format-id.ts';

export const TUBE_WALKWAY = 0.9;
/** The collar: the tube reaches this far out of the hill beyond the portal, m. */
export const TUBE_COLLAR = 3;
/** The terrain is opened at most this far into a tunnel, m. */
export const MAX_OPEN = 80;
/** ... and at least this far (a mouth is always open). */
export const MIN_OPEN = 8;
/** Opening boxes are at most this long, m (a curved tunnel is followed piece by piece). */
export const OPENING_PIECE = 20;
/** The opening's box reaches this far below the deck and above the roof, m. */
export const OPENING_BELOW = 1.5;
export const OPENING_ABOVE = 0.8;
/** ... and this far beside the walls, m. */
export const OPENING_SIDE = 0.3;
/** A dead end this far under the terrain (above the roof) is closed, m. */
export const CLOSED_DEPTH = 25;

/** The inside of a tube: half width at the floor, height of the vertical walls, rise of the arch above them, total height (deck to crown), m. */
export interface TubeSection {
  halfWidth: number;
  wallHeight: number;
  rise: number;
  height: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The tube of a road of drawn `width` and `shoulder` (m): 3.8 m wide and 3.0 m high for a footpath, 7.7 × 4.6 m for a 5 m road, 13.7 × 6.6 m for a motorway carriageway. */
export function tubeSection(width: number, shoulder = 0): TubeSection {
  const halfWidth = width / 2 + shoulder + TUBE_WALKWAY;
  const wallHeight = clamp(1.6 + 0.25 * width, 2.2, 3.6);
  const rise = clamp(0.45 * halfWidth, 0.8, 3);
  return { halfWidth, wallHeight, rise, height: wallHeight + rise };
}

/** Height of the roof above the deck at lateral offset u, m (0 beyond the walls). */
export function roofAt(t: TubeSection, u: number): number {
  const a = Math.abs(u) / t.halfWidth;
  if (a > 1) return 0;
  return t.wallHeight + t.rise * Math.sqrt(1 - a * a);
}

/** Half width of the inside at height y above the deck, m (0 above the crown or below the deck). */
export function halfWidthAt(t: TubeSection, y: number): number {
  if (y < 0 || y > t.height) return 0;
  if (y <= t.wallHeight) return t.halfWidth;
  const a = (y - t.wallHeight) / t.rise;
  return t.halfWidth * Math.sqrt(Math.max(0, 1 - a * a));
}

/** The inside outline as (u, h) pairs from the left foot over the arch to the right foot, `arch` segments on the arch. */
export function sectionOutline(t: TubeSection, arch = 10): [number, number][] {
  const out: [number, number][] = [[-t.halfWidth, 0]];
  for (let k = 0; k <= arch; k++) {
    const th = (Math.PI * k) / arch;
    out.push([-t.halfWidth * Math.cos(th), t.wallHeight + t.rise * Math.sin(th)]);
  }
  out.push([t.halfWidth, 0]);
  return out;
}

/**
 * A box of terrain the viewer does not draw, world frame: centre (x, z), unit
 * direction along it (dx, dz), half length and half width, the deck height y
 * at the centre and its grade along (dx, dz), and how far the box reaches
 * below and above that sloping deck line.
 */
export type OpeningBox = [x: number, z: number, dx: number, dz: number, halfLength: number, halfWidth: number, y: number, grade: number, below: number, above: number];

export interface TunnelPortal {
  /** The portal (the tunnel line's end), world frame; y is the deck there. */
  x: number;
  y: number;
  z: number;
  /** Unit direction into the tunnel, world x and z. */
  dx: number;
  dz: number;
  /** Rise of the deck per metre into the tunnel. */
  grade: number;
  /** The road's drawn width and shoulder, m (the tube follows from them, `tubeSection`). */
  width: number;
  shoulder: number;
  name?: string;
  /** The line ends deep under ground: no mouth (the viewer closes the tube there). */
  closed?: boolean;
  /** How far the head wall rises above the tube's crown, m, where less than HEAD_WALL_TOP (a road passes over the mouth, v0.34). */
  wallTop?: number;
  /** How far into the tunnel the terrain is opened, m. */
  open: number;
  openings: OpeningBox[];
}

export interface TunnelsFile {
  format: typeof TUNNELS_FORMAT;
  version: 1;
  portals: TunnelPortal[];
  /** Tunnel lines of the network and their length, m (counting each bore). */
  lines: number;
  length: number;
}

export const TUNNELS_FORMAT = formatId('tunnels');

// ------------------------------------------------------------------ queries (the viewer's terrain opening and portal collision)

/** Whether the world point (x, y, z) lies in the opening box `b` (where the terrain is not drawn). */
export function insideOpening(b: OpeningBox, x: number, y: number, z: number): boolean {
  const qx = x - b[0];
  const qz = z - b[1];
  const a = qx * b[2] + qz * b[3];
  if (Math.abs(a) > b[4]) return false;
  const u = -qx * b[3] + qz * b[2];
  if (Math.abs(u) > b[5]) return false;
  const dy = y - (b[6] + b[7] * a);
  return dy > -b[8] && dy < b[9];
}

/** Coordinates relative to a portal: `a` along the tunnel (into it positive, the head wall at −TUBE_COLLAR), `u` across it, and the deck height there. */
export function portalLocal(p: Pick<TunnelPortal, 'x' | 'y' | 'z' | 'dx' | 'dz' | 'grade'>, x: number, z: number): { a: number; u: number; deck: number } {
  const qx = x - p.x;
  const qz = z - p.z;
  const a = qx * p.dx + qz * p.dz;
  return { a, u: -qx * p.dz + qz * p.dx, deck: p.y + p.grade * a };
}

/** The head wall reaches this far beside the tube, and this far above its crown, m. */
export const HEAD_WALL_WING = 4;
export const HEAD_WALL_TOP = 2.5;
/** ... and is this thick (into the hill). */
const HEAD_WALL_DEPTH = 2;

/** The deck of the collar (from the head wall to the portal) under (x, z), or undefined outside it. */
export function collarDeck(p: TunnelPortal, x: number, z: number): number | undefined {
  if (p.closed) return undefined;
  const { a, u, deck } = portalLocal(p, x, z);
  if (a < -TUBE_COLLAR || a > 0.5) return undefined;
  return Math.abs(u) <= tubeSection(p.width, p.shoulder).halfWidth ? deck : undefined;
}

/**
 * Horizontal push that keeps a vertical capsule (axis at x, z from height
 * `lo` to `hi`, `radius`) out of a portal's collar walls and head wall, or
 * undefined. Inside the collar the walls hold it in; outside, the head wall
 * beside and above the mouth stops it.
 */
export function portalPush(p: TunnelPortal, x: number, z: number, lo: number, hi: number, radius: number): { x: number; z: number } | undefined {
  if (p.closed) return undefined;
  const sec = tubeSection(p.width, p.shoulder);
  const { a, u, deck } = portalLocal(p, x, z);
  if (hi + radius < deck || lo - radius > deck + sec.height + (p.wallTop ?? HEAD_WALL_TOP)) return undefined;
  const room = halfWidthAt(sec, Math.max(0, Math.min(sec.height, hi - deck))) - radius;
  const au = Math.abs(u);
  const side = u >= 0 ? 1 : -1;
  // the lateral direction of +u in the world: (−dz, dx)
  if (a >= -TUBE_COLLAR && a <= 0.5) {
    if (au <= room) return undefined;
    if (au > sec.halfWidth + HEAD_WALL_WING) return undefined;
    const push = -(au - Math.max(0, room)) * side;
    return { x: -p.dz * push, z: p.dx * push };
  }
  // in front of the head wall: stopped by its face where it is not the mouth
  const front = -TUBE_COLLAR - radius;
  if (a < front || a > -TUBE_COLLAR + HEAD_WALL_DEPTH) return undefined;
  if (au <= room && hi < deck + sec.height) return undefined;
  if (au > sec.halfWidth + HEAD_WALL_WING + radius) return undefined;
  const push = front - a;
  return { x: p.dx * push, z: p.dz * push };
}
