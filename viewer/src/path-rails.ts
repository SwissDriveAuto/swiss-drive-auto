/**
 * The railings of the bridges of paths hold a vehicle on them (pure, no rendering). A guardrail of a road (bridge.ts
 * `railPush`) pushes each circle of the body away from itself. Here the deck is often narrower than the vehicle is long, or
 * hardly wider than it: two railings would push it to and fro. So one rule looks at the whole body:
 *
 * - **The middle of the vehicle stays so far from a railing that its side does not go through it**, but is never pushed
 *   over the middle of the deck: where the deck is too narrow, the vehicle is held at the middle and drives on or back.
 * - **Where it has no room to turn, a railing that it touches turns it along the deck**, so that it can go on or back.
 * - **The bridge that carries its middle decides all of this**, with the bridges that it goes on in: no other one beside it
 *   pushes the vehicle or takes its wheels.
 * - **The wheels stay on that deck**, also where a part of the body is over the railing.
 * - Over the last `OPENS` m before an open end (the bank, or where a way joins) the railing holds less and less, and at the
 *   end only the middle of the vehicle: like a funnel, it catches nobody who drives on or off.
 *
 * **In a race a short and low bridge holds nobody** (`isHarmless`), since who leaves it at its side comes to no harm: it is as
 * if it had no railing. One answer for the whole bridge (roadnet.ts `harmlessPath`):
 *
 * - Its length is that of all pieces of bridges that join end to end, each counted once: also in the next tile, and at a fork
 *   all arms. So it is the same from everywhere.
 * - Its height is the greatest one of the deck, in the middle and at both edges, over the finest ground or water of the map
 *   there, whatever level of it is drawn or stood on.
 * - Until all pieces and the ground are known it holds, and for good when the ground cannot be read in time. An answer stays as long as the pieces are loaded.
 */
import { RAIL_HEIGHT, type Push, type Rail } from './bridge.ts';

/** A bridge from this length on holds in every race, m. */
export const HOLDS_FROM = 25;
/** So does one whose deck is anywhere higher than this over the ground, m. */
export const HOLDS_ABOVE = 3;
/** Whether a whole bridge, shorter than `HOLDS_FROM`, is so low that it holds nobody in a race. `heights`: of its deck over the ground, m. */
export const isHarmless = (heights: readonly number[]): boolean => heights.every((h) => h <= HOLDS_ABOVE);

/** The length over which the hold of a railing grows from its open end, m. */
const OPENS = 1.5;
/** How fast a railing moves a vehicle that is too near to it away, m/s. */
const GENTLE = 6;
/** A deck that lies over itself within this length of its line, this much higher, is a winding stair: no railing holds between its turns, m. */
const WINDS_IN = 4;
const WINDS_UP = 0.3;
/** The middle of the one turn is this near to that of the other, × half the width of the deck: a good part of the two decks lies over one another. */
const WINDS_OVER = 1.5;
/** The deck under a wheel is at most this much higher or lower than under the middle of the vehicle, for each m between them. */
const STEEPEST = 1.5;
/** How fast a vehicle that stands across the deck turns along it at a railing, rad/s. */
const TURN = 2.5;
/** So much more room than it is long a vehicle needs to each side to turn there by itself: with less it can stand between the railings for good, m. */
const TURNS_IN = 1.5;
/** A body that is too wide for the deck may still stand at this angle to it (the sine). */
const PLAY = 0.03;
/** A movement is looked at in parts this long, m: shorter than the narrowest deck is wide. */
const PART = 0.25;
/**
 * A wheel can be on the next part of the bridge when the join is at most so much further from the middle of the vehicle than
 * the wheel, m. Not 0: on the inside of a sharp bend the next part begins before the join of the middle lines.
 */
const JOINED = 1.2;
/** A wheel stands at least so far inside a railing, m. */
const WHEEL_IN = 0.02;
/** From here under the deck, m, up to the height of the railing a vehicle is on the bridge (as for the rails of roads). */
const BELOW = 0.65;

/** Where a point is beside a segment of a bridge: its share `t` of the way along it, and how far left of its middle, m. */
interface At {
  t: number;
  u: number;
}

/** What a railing needs of the segment of the path under it. */
export interface PathSpan {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  /** Distance along the line at a, and its length, m. */
  s0: number;
  length: number;
  /** The way to the left at a and at b, mitred. */
  ma: readonly [number, number];
  mb: readonly [number, number];
  /** Undefined where the point is before or after the segment. */
  at(x: number, z: number): At | undefined;
  heightAt(t: number, u: number): number;
  /** How far the deck reaches to each side, m. */
  halfAt(t: number): number;
}

/** A piece of a railing: from `from` to `to` along the line, `u0` and `u1` m beside its middle. */
interface Run {
  from: number;
  to: number;
  u0: number;
  u1: number;
  /** Where the whole railing of which it is a part has its open ends, along the line (±Infinity: none). */
  opens: number;
  ends: number;
}

/** A segment of a path's bridge with the railings at its left and its right. */
export interface RailedSpan {
  span: PathSpan;
  sides: readonly [Run[], Run[]];
}

/** The body of a vehicle on a bridge: `radius` to each side, and `reach` m to the front and the back of its middle. */
export interface PathBody {
  yaw: number;
  radius: number;
  reach: number;
}

/** What holds a vehicle: how it moves, and how far it turns. */
export interface PathHold extends Push {
  turn: number;
}

/**
 * The railings of the segments of one line. `rails`: of each segment, at its left and its right. A railing that is one point
 * (a and b are the same) may stand there `alone` on its side.
 * `on`: the railing goes on straight in the next line, at the start and at the end of this one.
 */
export function railedLine(spans: readonly PathSpan[], rails: readonly (readonly (Rail & { alone?: boolean })[])[], on: readonly [boolean, boolean]): RailedSpan[] {
  const out = spans.map((span): { span: PathSpan; sides: [Run[], Run[]] } => ({ span, sides: [[], []] }));
  const first = spans[0]!.s0;
  const last = spans.at(-1)!.s0 + spans.at(-1)!.length;
  out.forEach(({ span: s, sides }, k) => {
    const [dx, dz] = [(s.bx - s.ax) / s.length, (s.bz - s.az) / s.length];
    for (const { a, b, alone } of rails[k]!) {
      const along = (x: number, z: number) => s.at(x, z)?.t ?? Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / s.length));
      const [u0, u1] = [a, b].map((p) => (p.x - s.ax) * dz - (p.z - s.az) * dx) as [number, number];
      let [from, to] = [along(a.x, a.z), along(b.x, b.z)];
      // (an edge that is one point, inside a sharp bend, closes the railing up to the next segment)
      if (a === b) [from, to] = alone ? [0, 1] : from < 0.5 ? [0, from] : [from, 1];
      sides[u0 + u1 > 0 ? 0 : 1].push({ from: s.s0 + from * s.length, to: s.s0 + to * s.length, u0: Math.abs(u0), u1: Math.abs(u1), opens: -Infinity, ends: Infinity });
    }
  });
  const winding = new Set<PathSpan>();
  spans.forEach((s, i) => {
    const [x, z] = [(s.ax + s.bx) / 2, (s.az + s.bz) / 2];
    for (let j = i + 1; j < spans.length && spans[j]!.s0 - s.s0 < WINDS_IN; j++) {
      const o = spans[j]!;
      const at = o.at(x, z);
      if (at && Math.abs(at.u) <= WINDS_OVER * o.halfAt(at.t) && Math.abs(o.heightAt(at.t, at.u) - s.heightAt(0.5, 0)) > WINDS_UP) for (const w of spans.slice(i, j + 1)) winding.add(w);
    }
  });
  for (const o of out) if (winding.has(o.span)) o.sides = [[], []];
  for (const side of [0, 1] as const) {
    const runs = out.flatMap((o) => o.sides[side]).sort((p, q) => p.from - q.from);
    for (let i = 0, j; i < runs.length; i = j) {
      for (j = i + 1; j < runs.length && runs[j]!.from - runs[j - 1]!.to < 0.02; ) j++;
      const opens = on[0] && runs[i]!.from - first < 0.02 ? -Infinity : runs[i]!.from;
      const ends = on[1] && last - runs[j - 1]!.to < 0.02 ? Infinity : runs[j - 1]!.to;
      for (const run of runs.slice(i, j)) Object.assign(run, { opens, ends });
    }
  }
  return out;
}

/** The railing on a side of a span at `t`: how far from the middle it stands, and how much of the body it holds (0 to 1). */
function railingAt({ span, sides }: RailedSpan, side: 0 | 1, t: number): { u: number; hold: number } | undefined {
  const d = span.s0 + t * span.length;
  for (const r of sides[side]) {
    if (d < r.from - 1e-6 || d > r.to + 1e-6) continue;
    const k = r.to > r.from ? (d - r.from) / (r.to - r.from) : 0;
    return { u: r.u0 + (r.u1 - r.u0) * k, hold: Math.max(0, Math.min(1, (d - r.opens) / OPENS, (r.ends - d) / OPENS)) };
  }
  return undefined;
}

const sideOf = (u: number): 0 | 1 => (u >= 0 ? 0 : 1);

/** Where (x, z), y is beside a span, when that is at the height of its deck and its railing. */
function onLevel({ span }: RailedSpan, x: number, y: number, z: number): At | undefined {
  const at = span.at(x, z);
  if (!at) return undefined;
  const half = span.halfAt(at.t);
  const over = y - span.heightAt(at.t, Math.max(-half, Math.min(half, at.u)));
  return over >= -BELOW && over <= RAIL_HEIGHT ? at : undefined;
}

/** The span that carries who is at (x, z), y: the nearest in height of those whose deck is there. */
function carrierAt(spans: readonly RailedSpan[], x: number, y: number, z: number): { s: RailedSpan; height: number } | undefined {
  let best: { s: RailedSpan; height: number } | undefined;
  for (const s of spans) {
    const at = onLevel(s, x, y, z);
    if (!at || Math.abs(at.u) > s.span.halfAt(at.t)) continue;
    const height = s.span.heightAt(at.t, at.u);
    if (!best || Math.abs(height - y) < Math.abs(best.height - y)) best = { s, height };
  }
  return best;
}

/** The height of the bridge of a path that (x, z), y is on. */
export const pathDeckAt = (spans: readonly RailedSpan[], x: number, y: number, z: number): number | undefined => carrierAt(spans, x, y, z)?.height;

/** The bridge that `s` is a part of: the spans that go on from it, end to end. `within`: only over joins that are so near to (x, z), m. */
function bridgeOf(spans: readonly RailedSpan[], s: RailedSpan, x = 0, z = 0, within = Infinity): RailedSpan[] {
  const bridge = [s];
  const ends = ({ span: p }: RailedSpan) => [[p.ax, p.ay, p.az], [p.bx, p.by, p.bz]] as const;
  for (const one of bridge)
    for (const o of spans)
      if (!bridge.includes(o) && ends(one).some(([ex, ey, ez]) => Math.hypot(ex - x, ez - z) <= within && ends(o).some((e) => Math.hypot(e[0] - ex, e[2] - ez) < 0.03 && Math.abs(e[1] - ey) < 0.3))) bridge.push(o);
  return bridge;
}

/** Whether (x, z), y is beside a railing of the bridge, outside and at most `near` m from it. */
const isOutside = (bridge: readonly RailedSpan[], x: number, y: number, z: number, near: number): boolean =>
  bridge.some((s) => {
    const at = onLevel(s, x, y, z);
    const out = at && Math.abs(at.u) - (railingAt(s, sideOf(at.u), at.t)?.u ?? Infinity);
    return out !== undefined && out > 0 && out <= near;
  });

/** How a body at (x, z) that touches a railing is turned when it has no room to turn on the deck: to the nearer direction along it. */
function turnAt(s: RailedSpan, at: At, body: PathBody): number {
  const [left, right] = [railingAt(s, 0, at.t), railingAt(s, 1, at.t)];
  const hold = Math.min(left?.hold ?? 0, right?.hold ?? 0);
  if (!left || !right || !hold) return 0;
  const room = (left.u + right.u) / 2 / hold - body.radius;
  const needs = body.reach + TURNS_IN;
  if (room >= needs) return 0;
  const { ax, az, bx, bz } = s.span;
  const along = Math.atan2(ax - bx, az - bz);
  // from the line to the nose, or to the tail: -90° to 90°
  const off = body.yaw - along;
  const across = Math.atan2(Math.sin(2 * off), Math.cos(2 * off)) / 2;
  const most = Math.asin(Math.max(PLAY, room / needs));
  return Math.abs(across) > most ? Math.sign(across) * most - across : 0;
}

/**
 * Keeps a vehicle that moves from (ox, oz) to (x, z) at height y on the bridge, or outside of it. `dt`: how long the
 * movement took, s. Undefined where nothing holds it.
 */
export function holdOnPath(spans: readonly RailedSpan[], ox: number, oz: number, x: number, y: number, z: number, body: PathBody, dt: number): PathHold | undefined {
  const parts = Math.max(1, Math.ceil(Math.hypot(x - ox, z - oz) / PART));
  const [dx, dz] = [(x - ox) / parts, (z - oz) / parts];
  const step = Math.hypot(dx, dz);
  let [qx, qz] = [ox, oz];
  let held = false;
  for (let i = 0; i < parts; i++) {
    const [px, pz] = [qx, qz];
    const carrier = carrierAt(spans, px, y, pz);
    const near = 2 * step + 0.1;
    qx += dx;
    qz += dz;
    let move: Push & { far: number } | undefined;
    for (const s of carrier ? bridgeOf(spans, carrier.s) : spans) {
      const at = onLevel(s, qx, y, qz);
      const rail = at && railingAt(s, sideOf(at.u), at.t);
      if (!at || !rail) continue;
      const u = Math.abs(at.u);
      // (further out than it can have come just now: it is on another turn of the bridge)
      if (carrier && u > s.span.halfAt(at.t) + near) continue;
      // (who was on none comes over the open end, or from beside the railing)
      const on = !!carrier || (u <= rail.u && !isOutside(bridgeOf(spans, s), px, y, pz, near));
      const { ax, az, bx, bz, length, ma, mb } = s.span;
      // (the sine of the angle between the vehicle and the line)
      const across = Math.abs(Math.cos(body.yaw) * (ax - bx) - Math.sin(body.yaw) * (az - bz)) / length;
      const wide = (body.radius + body.reach * across) * rail.hold;
      // (through the railing it never comes; further away from it only gently, so that nobody is thrown who lands beside it)
      // (nor who stands there when the next tile comes, and the railing with it is further in)
      const beyond = Math.min(2 * step, (on ? u - rail.u : rail.u - u) + 0.001);
      const due = on ? u - Math.max(0, rail.u - wide) : rail.u + wide - u;
      const by = due > 0 ? (on ? -1 : 1) * Math.min(due, Math.max(0, beyond) + (GENTLE * dt) / parts) : 0;
      if (!by || (move && move.far >= Math.abs(by))) continue;
      const k = Math.sign(at.u || 1) * by;
      move = { x: (ma[0] + (mb[0] - ma[0]) * at.t) * k, z: (ma[1] + (mb[1] - ma[1]) * at.t) * k, far: Math.abs(by) };
    }
    if (!move) continue;
    held = true;
    qx += move.x;
    qz += move.z;
  }
  if (!held) return undefined;
  const most = TURN * dt;
  const on = carrierAt(spans, qx, y, qz)?.s;
  const turn = on ? Math.max(-most, Math.min(most, turnAt(on, on.span.at(qx, qz)!, body))) : 0;
  return { x: qx - x, z: qz - z, turn };
}

/**
 * The height of the deck under a wheel at (wx, wz) that is over the railing of the bridge that carries its vehicle, whose
 * middle is at (x, z), y; undefined where the wheel stands on the deck itself, or beyond the end of the bridge.
 */
export function wheelOnPath(spans: readonly RailedSpan[], x: number, y: number, z: number, wx: number, wz: number): number | undefined {
  const carrier = carrierAt(spans, x, y, z);
  if (!carrier) return undefined;
  const away = Math.hypot(wx - x, wz - z);
  const most = 0.3 + STEEPEST * away;
  let best: { height: number; far: number } | undefined;
  // (not another arm of a bridge that turns back beside itself: the wheel is not on that one)
  for (const s of bridgeOf(spans, carrier.s, x, z, away + JOINED)) {
    const at = s.span.at(wx, wz);
    if (!at) continue;
    const side = sideOf(at.u);
    const rail = railingAt(s, side, at.t);
    const u = Math.min(Math.abs(at.u), rail ? rail.u - WHEEL_IN : Infinity);
    const height = s.span.heightAt(at.t, side ? -u : u);
    if (Math.abs(height - carrier.height) > most) continue;
    const far = Math.abs(at.u) - u;
    if (!far && u <= s.span.halfAt(at.t)) return undefined;
    if (far && (!best || far < best.far)) best = { height, far };
  }
  return best?.height;
}
