/**
 * Road tunnels (spec v0.24, world packages): the tube's cross-section, the
 * portal file's format and the queries on it, shared by the build and the
 * viewer (no imports: the viewer bundles it). The portals themselves are
 * found by tunnel-portals.ts.
 *
 * - **Tube:** sized from the road's drawn width: vertical walls with a
 *   walkway beside the road, and an elliptic arch; a low tunnel (`roof`,
 *   tunnel-roofs.ts) a flat concrete box instead. The viewer builds the tube
 *   along the tunnel lines of the road tiles (their deck is the line's own
 *   smoothed heights) and the collar and head wall at each portal.
 * - **File:** one `yourmap-tunnels` file per road network (the region's
 *   and the national base's), listed in the manifest's `tunnels` key.
 */

import { formatId } from '../lib/format-id.ts';

/** The room between the road's verge and the wall, m, where a line or a portal gives none of its own (`walkway`). */
export const TUBE_WALKWAY = 0.9;
/** The collar: the tube reaches this far out of the hill beyond the portal, m. */
export const TUBE_COLLAR = 3;
/** ... and this far into the tube, m (a merged mouth's further, `reach`). */
export const COLLAR_IN = 0.3;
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

/** A low tunnel is a concrete box: its roof is this thick, and its walls, m. The terrain is opened only inside the concrete, so the ground closes against it. */
export const BOX_SLAB = 0.3;
export const BOX_WALL = 0.4;
/** The box reaches this far out of the hill (the ground stands in a wall at an underpass, not in a slope as over a tunnel), m ... */
const BOX_COLLAR = 2;
/** ... and its head wall this far beside it and above its roof slab, m. */
const BOX_WING = 2;
export const BOX_PARAPET = 0.3;

/** The inside of a tube: half width at the floor, height of the vertical walls, rise of the arch above them (0: a flat roof), total height (deck to crown), m. */
export interface TubeSection {
  halfWidth: number;
  wallHeight: number;
  rise: number;
  height: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The tube of a road of drawn `width` and `shoulder` (m): 3.8 m wide and 3.0 m high for a footpath, 7.7 × 4.6 m for a 5 m road, 11.3 × 6.1 m for a motorway carriageway (its `walkway`, tunnel-lanes.ts). `roof`: a flat roof that high over the deck instead of the arch. `walkway`: the room between the verge and the wall. */
export function tubeSection(width: number, shoulder = 0, roof?: number, walkway = TUBE_WALKWAY): TubeSection {
  const halfWidth = width / 2 + shoulder + walkway;
  if (roof !== undefined) return { halfWidth, wallHeight: roof, rise: 0, height: roof };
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
  /** A low tunnel's flat roof, this high over the deck, m (`tubeSection`; absent: the arch). */
  roof?: number;
  /** The room between the verge and the wall, m (`tubeSection`; absent: TUBE_WALKWAY). Not the default at the bore of a motorway's carriageway. */
  walkway?: number;
  /** The line ends deep under ground: no mouth (the viewer closes the tube there). */
  closed?: boolean;
  /** How far the head wall rises above the tube's crown, m, where less than HEAD_WALL_TOP (a road passes over the mouth, v0.34). */
  wallTop?: number;
  /** How far into the tunnel the terrain is opened, m. */
  open: number;
  openings: OpeningBox[];
  /** Set by `mergeMouths` only (never in a file): the collar reaches this much further into the tunnel, m, to cover the road up to where the last merged line's tube starts. */
  reach?: number;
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

/** The cross-section of a portal's tube. */
export const portalSection = (p: Pick<TunnelPortal, 'width' | 'shoulder' | 'roof' | 'walkway'>): TubeSection => tubeSection(p.width, p.shoulder, p.roof, p.walkway);
/** How far a portal's collar reaches out of the hill, m. */
export const collarOf = (p: Pick<TunnelPortal, 'roof'>): number => (p.roof === undefined ? TUBE_COLLAR : BOX_COLLAR);
/** How far its head wall reaches beside the tube, m. */
export const wingOf = (p: Pick<TunnelPortal, 'roof'>): number => (p.roof === undefined ? HEAD_WALL_WING : BOX_WING);
/** How far its head wall rises above the inside of the roof, m. */
export const wallTopOf = (p: Pick<TunnelPortal, 'roof' | 'wallTop'>): number => p.wallTop ?? (p.roof === undefined ? HEAD_WALL_TOP : BOX_SLAB + BOX_PARAPET);

// ------------------------------------------------------------------ mouths (portals that are one structure)

/** Portals at most this far apart, along and across their direction, whose tubes touch, are one mouth, m. */
export const MOUTH_JOIN = 15;
/** ... if their directions differ by no more than this (cosine of 30°). */
const MOUTH_COS = 0.866;
/** ... and their decks, each followed to the other, by no more than this, m. */
const MOUTH_STEP = 1;

type Mouth = Pick<TunnelPortal, 'x' | 'y' | 'z' | 'dx' | 'dz' | 'grade' | 'width' | 'shoulder' | 'walkway' | 'closed'>;

/** The portals (by index) that are one mouth each. */
export function mouthGroups(portals: readonly Mouth[]): number[][] {
  const n = portals.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const hw = portals.map((p) => portalSection(p).halfWidth);
  const order = Array.from({ length: n }, (_, i) => i).filter((i) => !portals[i]!.closed).sort((a, b) => portals[a]!.x - portals[b]!.x);
  for (let oi = 0; oi < order.length; oi++) {
    const i = order[oi]!;
    const p = portals[i]!;
    for (let oj = oi + 1; oj < order.length; oj++) {
      const j = order[oj]!;
      const q = portals[j]!;
      if (q.x - p.x > MOUTH_JOIN) break;
      if (p.dx * q.dx + p.dz * q.dz < MOUTH_COS) continue;
      const { a, u } = portalLocal(p, q.x, q.z);
      if (Math.abs(a) > MOUTH_JOIN || Math.abs(u) > hw[i]! + hw[j]!) continue;
      // one collar has one floor: bores at different heights stay apart
      if (Math.abs(q.y - p.y - (a * (p.grade + q.grade)) / 2) > MOUTH_STEP) continue;
      parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const g = groups.get(find(i));
    if (g) g.push(i);
    else groups.set(find(i), [i]);
  }
  return [...groups.values()];
}

/**
 * Portals of tunnel lines that run side by side into one bore (a carriageway
 * each, swissTLM3D gives them as two lines) are one mouth: one collar and one
 * head wall over the union of their tubes, not a wall of each across the
 * other's mouth. The merged portal sits at the outermost one, centred over the
 * union, `reach` covers the road up to the innermost one; its openings are all
 * of theirs. Closed portals and portals that do not touch stay as they are.
 */
export function mergeMouths(portals: readonly TunnelPortal[]): TunnelPortal[] {
  const hw = portals.map((p) => portalSection(p).halfWidth);
  const out: TunnelPortal[] = [];
  for (const members of mouthGroups(portals)) {
    if (members.length === 1) {
      out.push(portals[members[0]!]!);
      continue;
    }
    const ps = members.map((i) => portals[i]!);
    let dx = 0;
    let dz = 0;
    for (const p of ps) {
      dx += p.dx;
      dz += p.dz;
    }
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl;
    dz /= dl;
    const o = ps[0]!;
    // each member along (a) and across (u, left of the direction as in portalLocal) the merged direction
    const at = ps.map((p, k) => ({ p, hw: hw[members[k]!]!, a: (p.x - o.x) * dx + (p.z - o.z) * dz, u: -(p.x - o.x) * dz + (p.z - o.z) * dx }));
    const a0 = Math.min(...at.map((m) => m.a));
    const a1 = Math.max(...at.map((m) => m.a));
    const lo = Math.min(...at.map((m) => m.u - m.hw));
    const hi = Math.max(...at.map((m) => m.u + m.hw));
    const uc = (lo + hi) / 2;
    const outer = at.find((m) => m.a === a0)!.p;
    const shoulder = Math.min(...ps.map((p) => p.shoulder));
    const named = ps.find((p) => p.name);
    const tops = ps.map((p) => p.wallTop).filter((t): t is number => t !== undefined);
    // (the build gives the lines of one mouth one roof, or arches to all)
    const roof = ps.every((p) => p.roof !== undefined) ? Math.max(...ps.map((p) => p.roof!)) : undefined;
    const merged: TunnelPortal = {
      x: o.x + dx * a0 - dz * uc,
      y: outer.y,
      z: o.z + dz * a0 + dx * uc,
      dx,
      dz,
      grade: ps.reduce((s, p) => s + p.grade, 0) / ps.length,
      width: Math.max(1, 2 * ((hi - lo) / 2 - shoulder - TUBE_WALKWAY)),
      shoulder,
      ...(named ? { name: named.name! } : {}),
      ...(roof !== undefined ? { roof } : {}),
      ...(tops.length ? { wallTop: Math.min(...tops) } : {}),
      open: Math.max(...at.map((m) => m.p.open + (m.a - a0))),
      openings: ps.flatMap((p) => p.openings),
      reach: a1 - a0,
    };
    out.push(merged);
  }
  return out;
}

/** Whether the world point (x, y, z) lies in the opening box `b` (where the terrain is not drawn), or at most `beside` m beside it. */
export function insideOpening(b: OpeningBox, x: number, y: number, z: number, beside = 0): boolean {
  const qx = x - b[0];
  const qz = z - b[1];
  const a = qx * b[2] + qz * b[3];
  if (Math.abs(a) > b[4]) return false;
  const u = -qx * b[3] + qz * b[2];
  if (Math.abs(u) > b[5] + beside) return false;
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
  if (a < -collarOf(p) || a > 0.5 + (p.reach ?? 0)) return undefined;
  return Math.abs(u) <= portalSection(p).halfWidth ? deck : undefined;
}

/** The top of the roof slab of a low tunnel's collar over (x, z), or its floor for who is under that top (`y`); undefined outside its walls. */
export function collarSlab(p: TunnelPortal, x: number, z: number, y: number): number | undefined {
  if (p.closed || p.roof === undefined) return undefined;
  const { a, u, deck } = portalLocal(p, x, z);
  if (a < -collarOf(p) || a > 0.5 + (p.reach ?? 0) || Math.abs(u) > portalSection(p).halfWidth + BOX_WALL) return undefined;
  const slab = deck + p.roof + BOX_SLAB;
  return y < slab ? deck : slab;
}

/**
 * Horizontal push that keeps a vertical capsule (axis at x, z from height
 * `lo` to `hi`, `radius`) out of a portal's collar walls and head wall, or
 * undefined. Inside the collar the walls hold it in; outside, the head wall
 * beside and above the mouth stops it.
 */
export function portalPush(p: TunnelPortal, x: number, z: number, lo: number, hi: number, radius: number): { x: number; z: number } | undefined {
  if (p.closed) return undefined;
  const sec = portalSection(p);
  const collar = collarOf(p);
  const wing = wingOf(p);
  const { a, u, deck } = portalLocal(p, x, z);
  if (hi + radius < deck || lo - radius > deck + sec.height + wallTopOf(p)) return undefined;
  const room = halfWidthAt(sec, Math.max(0, Math.min(sec.height, hi - deck))) - radius;
  const au = Math.abs(u);
  const side = u >= 0 ? 1 : -1;
  // the lateral direction of +u in the world: (−dz, dx)
  if (a >= -collar && a <= 0.5 + (p.reach ?? 0)) {
    if (au <= room) return undefined;
    if (au > sec.halfWidth + wing) return undefined;
    // who stands beside the collar of a low tunnel is kept out of its wall, not drawn in
    const outside = p.roof !== undefined && au > sec.halfWidth + BOX_WALL / 2;
    if (outside && au >= sec.halfWidth + BOX_WALL + radius) return undefined;
    const push = (outside ? sec.halfWidth + BOX_WALL + radius - au : -(au - Math.max(0, room))) * side;
    return { x: -p.dz * push, z: p.dx * push };
  }
  // in front of the head wall: stopped by its face where it is not the mouth
  const front = -collar - radius;
  if (a < front || a > -collar + HEAD_WALL_DEPTH) return undefined;
  // (a flat roof may be hardly higher than a vehicle: one that comes over a bump goes in too, and the roof brings it down)
  if (au <= room && (p.roof === undefined ? hi : lo - radius) < deck + sec.height) return undefined;
  if (au > sec.halfWidth + wing + radius) return undefined;
  const push = front - a;
  return { x: p.dx * push, z: p.dz * push };
}
