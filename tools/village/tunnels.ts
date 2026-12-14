/**
 * Road tunnels (spec v0.24, world packages): the tube's cross-section, the
 * portals and the terrain to open at each of them.
 *
 * - **Tube:** sized from the road's drawn width: vertical walls with a
 *   walkway beside the road, and an elliptic arch. The viewer builds the tube
 *   along the tunnel lines of the road tiles (their deck is the line's own
 *   smoothed heights) and the collar and head wall at each portal.
 * - **Portals:** where a tunnel line meets a road outside it (or ends on its
 *   own). Each portal says where the tunnel starts, which way it goes, its
 *   deck height and grade, and the boxes of terrain the viewer must not draw
 *   (the terrain is a height field, so the hill covers the mouth): from just
 *   outside the portal along the tunnel as far as the terrain stays lower
 *   than the tube's roof plus a margin, at most `MAX_OPEN` m. A tunnel line
 *   that ends deep under ground (a dead end far below the terrain) has a
 *   closed portal: no mouth, no opening.
 * - **File:** one `village-twin-tunnels` file per road network (the region's
 *   and the national base's), listed in the manifest's `tunnels` key; the
 *   viewer loads them at start (they are small), so the openings and the
 *   portals' tree clearance are known everywhere, while the tubes stream with
 *   the road tiles.
 */
import type { Rect } from '../lib/geometry.ts';
import { pointAt, profileAt, type NetLine, type P2, type RoadNetwork } from './road-network.ts';
import { toWorld, type Origin } from './terrain.ts';

/** Width of the walkway between the drawn road (with its shoulder) and the wall, m. */
export const TUBE_WALKWAY = 0.9;
/** The collar: the tube reaches this far out of the hill beyond the portal, m. */
export const TUBE_COLLAR = 3;
/** The terrain is opened at most this far into a tunnel, m. */
export const MAX_OPEN = 80;
/** ... and at least this far (a mouth is always open). */
export const MIN_OPEN = 8;
/** Opening boxes are at most this long, m (a curved tunnel is followed piece by piece). */
const OPENING_PIECE = 20;
/** The opening's box reaches this far below the deck and above the roof, m. */
const OPENING_BELOW = 1.5;
const OPENING_ABOVE = 0.8;
/** ... and this far beside the walls, m. */
const OPENING_SIDE = 0.3;
/** A dead end this far under the terrain (above the roof) is closed, m. */
const CLOSED_DEPTH = 25;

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
  /** How far into the tunnel the terrain is opened, m. */
  open: number;
  openings: OpeningBox[];
}

export interface TunnelsFile {
  format: 'village-twin-tunnels';
  version: 1;
  portals: TunnelPortal[];
  /** Tunnel lines of the network and their length, m (counting each bore). */
  lines: number;
  length: number;
}

export const TUNNELS_FORMAT = 'village-twin-tunnels';

export interface PortalOptions {
  /** Terrain height at (E, N), NaN where unknown. */
  heightAt: (e: number, n: number) => number;
  origin: Origin;
  /** Only portals at points for which this is true (the network's own road tiles). */
  include?: (p: P2) => boolean;
  /** The terrain counts as covering the tube only this far above its roof, m (more on coarse terrain). */
  margin?: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Point and direction of a line at distance s from one end, measured into the line (s < 0: straight on beyond that end). */
function along(line: NetLine, atStart: boolean, s: number): { p: P2; d: P2; h: number } {
  const L = line.length;
  const at = atStart ? s : L - s;
  const clamped = Math.max(0, Math.min(L, at));
  const p0 = pointAt(line, clamped);
  // direction into the line from that end, over a short base
  const a = Math.max(0, Math.min(L, clamped - 1));
  const b = Math.max(0, Math.min(L, clamped + 1));
  const pa = pointAt(line, a);
  const pb = pointAt(line, b);
  let d: P2 = [pb[0] - pa[0], pb[1] - pa[1]];
  const l = Math.hypot(d[0], d[1]) || 1;
  d = atStart ? [d[0] / l, d[1] / l] : [-d[0] / l, -d[1] / l];
  const beyond = s < 0 ? s : 0;
  const p: P2 = [p0[0] + d[0] * beyond, p0[1] + d[1] * beyond];
  // beyond the end the deck continues with its grade
  const h0 = profileAt(line.profile, clamped).h;
  const g = (profileAt(line.profile, atStart ? Math.min(L, 2) : Math.max(0, L - 2)).h - profileAt(line.profile, atStart ? 0 : L).h) / Math.min(2, L || 1);
  return { p, d, h: h0 + (s < 0 ? g * s : 0) };
}

/**
 * The portals of the network's tunnel lines, with the terrain to open at
 * each. A tunnel end is a portal where a line outside the tunnel meets it,
 * or where it ends on its own; where only tunnel lines meet (a bend or a
 * junction inside the tunnel) it is not.
 */
export function tunnelPortals(net: RoadNetwork, opts: PortalOptions): TunnelsFile {
  const margin = opts.margin ?? 2;
  const portals: TunnelPortal[] = [];
  let lines = 0;
  let length = 0;
  for (const [li, line] of net.lines.entries()) {
    if (!line.tunnel) continue;
    lines++;
    length += line.length;
    for (const atStart of [true, false]) {
      const node = net.nodes[line.nodes[atStart ? 0 : 1]];
      if (!node) continue; // cut by the network's area: the tunnel goes on
      const others = node.ends.filter((e) => e.line >= 0 && !(e.line === li && e.atStart === atStart)).map((e) => net.lines[e.line]!);
      const outside = others.some((o) => !o.tunnel);
      const deadEnd = others.length === 0 && node.ends.length === 1;
      if (!outside && !deadEnd) continue;
      if (opts.include && !opts.include(node.p)) continue;
      const sec = tubeSection(line.width, line.ext - line.hw);
      const start = along(line, atStart, 0);
      const ahead = along(line, atStart, Math.min(2, line.length));
      const grade = (ahead.h - start.h) / Math.max(1e-6, Math.min(2, line.length));
      // how far the terrain stays below the roof (plus the margin) from the mouth on
      const covered = (s: number): boolean => {
        const a = along(line, atStart, s);
        const t = opts.heightAt(a.p[0], a.p[1]);
        return Number.isFinite(t) && t > a.h + sec.height + margin;
      };
      const t0 = opts.heightAt(start.p[0], start.p[1]);
      const closed = deadEnd && Number.isFinite(t0) && t0 > start.h + sec.height + CLOSED_DEPTH;
      let open = 0;
      if (!closed) {
        let run = 0;
        const reach = Math.min(MAX_OPEN, line.length);
        for (let s = 0; s <= reach; s += 2) {
          if (covered(s)) {
            run += 2;
            if (run >= 10) break;
          } else {
            run = 0;
            open = s;
          }
        }
        open = Math.min(line.length, MAX_OPEN, Math.max(MIN_OPEN, open + 4));
      }
      const [x, y, z] = toWorld(opts.origin, start.p[0], start.p[1], start.h);
      const openings: OpeningBox[] = [];
      if (!closed) {
        // pieces from the head wall (the collar's outer end) to the end of the opening, each a box along its chord
        const from = -TUBE_COLLAR;
        const pieces = Math.max(1, Math.ceil((open - from) / OPENING_PIECE));
        for (let k = 0; k < pieces; k++) {
          const s0 = from + ((open - from) * k) / pieces;
          const s1 = from + ((open - from) * (k + 1)) / pieces;
          const a = along(line, atStart, s0);
          const b = along(line, atStart, s1);
          const cd: P2 = [b.p[0] - a.p[0], b.p[1] - a.p[1]];
          const cl = Math.hypot(cd[0], cd[1]) || 1;
          const u: P2 = [cd[0] / cl, cd[1] / cl];
          // the line's largest distance from the chord widens the box
          let sag = 0;
          for (let j = 1; j < 8; j++) {
            const m = along(line, atStart, s0 + ((s1 - s0) * j) / 8).p;
            sag = Math.max(sag, Math.abs((m[0] - a.p[0]) * u[1] - (m[1] - a.p[1]) * u[0]));
          }
          const c = toWorld(opts.origin, (a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2, (a.h + b.h) / 2);
          // the deck between the ends may bow from the straight line between them
          let bow = 0;
          for (let j = 1; j < 8; j++) {
            const m = along(line, atStart, s0 + ((s1 - s0) * j) / 8);
            bow = Math.max(bow, Math.abs(m.h - (a.h + ((b.h - a.h) * j) / 8)));
          }
          openings.push([r2(c[0]), r2(c[2]), r4(u[0]), r4(-u[1]), r2(cl / 2), r2(sec.halfWidth + OPENING_SIDE + sag), r2(c[1]), r4((b.h - a.h) / cl), r2(OPENING_BELOW + bow), r2(sec.height + OPENING_ABOVE + bow)]);
        }
      }
      portals.push({
        x: r2(x),
        y: r2(y),
        z: r2(z),
        dx: r4(start.d[0]),
        dz: r4(-start.d[1]),
        grade: r4(grade),
        width: line.width,
        shoulder: r2(line.ext - line.hw),
        ...(line.name ? { name: line.name } : {}),
        ...(closed ? { closed: true } : {}),
        open: r2(open),
        openings,
      });
    }
  }
  return { format: TUNNELS_FORMAT, version: 1, portals, lines, length: Math.round(length) };
}

/** Whether a point lies in one of the rectangles. */
export const inRects = (rects: readonly Rect[]) => (p: P2): boolean => rects.some((r) => p[0] >= r.minE && p[0] < r.maxE && p[1] > r.minN && p[1] <= r.maxN);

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
  if (hi + radius < deck || lo - radius > deck + sec.height + HEAD_WALL_TOP) return undefined;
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
