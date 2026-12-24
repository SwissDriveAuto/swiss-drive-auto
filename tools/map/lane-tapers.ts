/**
 * Where a road with lanes or a width from OpenStreetMap gets wider or narrower, its
 * width changes evenly instead of in a step. A carriageway of a motorway
 * changes over the same length and by the same curve as its middle moves
 * (road-shift.ts), so its inner edge runs straight on and the lane is added
 * on the right. For a slip lane (slip-lanes.ts) both change over a shorter
 * way on one side of the node, also on a bridge. A carriageway of a divided
 * street does the same where the survey gave a width (street-shift.ts).
 *
 * The ends of a bridge, a tunnel, a junction and the next change limit it.
 *
 * A bridge deck that is wider than the road or the deck it goes on in gets
 * narrower before its end, whatever its widths come from: a wheel beside the
 * edge of the next road would fall off it. The road on the ground takes as
 * much of the change as it has room for where OpenStreetMap has a say. A deck
 * that is narrower than the road before it keeps its width.
 */
import { SHIFT_LENGTH, smoothstep } from './road-shift.ts';
import { SLIP_CHANGE } from './slip-lanes.ts';
import { curveFor } from './street-shift.ts';
import type { LineEnd, NetLine, RoadNetwork } from './road-network.ts';

/** Length of a change per metre that each edge moves. */
const RATE = 20;
/** The length is at least this, m. */
const SHORTEST = 15;
/** No smaller difference is a step, m (each side). */
const NO_STEP = 0.05;
/** A deck keeps its width this far from a junction or a tunnel, m. */
const KEEP_OFF = 5;
/** The narrowest road for cars, m: a deck gets no narrower for a path. */
const CAR_ROAD = 3;
/** Changes this close to each other are one: a piece this short has no room for a change of its own, m. */
const CRUMB = 2;
/** Spacing of the places where the width is worked out, m. */
const STEP = 5;

/** How much further each side of a road reaches than its half width: arc length and metres, linear in between. */
export type Widening = [s: number, by: number][];

/** The length of a change by which each edge moves by `by`, m. */
const lengthOf = (by: number): number => Math.max(SHORTEST, Math.abs(by) * RATE);

interface Piece {
  line: number;
  /** Whether the line runs in the direction of the chain. */
  forward: boolean;
  from: number;
  length: number;
  hw: number;
  /** Its width does not change along it: a deck (but at the end where it is the wider one), and what is `closed`. */
  fixed: boolean;
  /** Nor does any change reach into it: a tunnel, a road that is not paved, or a ramp beside its gore, which has its own. */
  closed: boolean;
}

/** The roads through the joins of the network, each once. */
function chains(net: RoadNetwork): Piece[][] {
  const next = (e: LineEnd): LineEnd | undefined => {
    const node = net.nodes[net.lines[e.line]!.nodes[e.atStart ? 0 : 1]];
    return node?.kind === 'join' && node.ends.length === 2 ? node.ends.find((o) => o.line !== e.line) : undefined;
  };
  const seen = new Set<number>();
  const out: Piece[][] = [];
  net.lines.forEach((_, i) => {
    if (seen.has(i)) return;
    // back to the start of the road, or once round a ring
    let start: LineEnd = { line: i, atStart: true };
    for (let on = next(start); on && on.line !== i; on = next(start)) start = { line: on.line, atStart: !on.atStart };
    const chain: Piece[] = [];
    let from = 0;
    for (let at: LineEnd | undefined = start; at && !seen.has(at.line); at = next({ line: at.line, atStart: !at.atStart })) {
      seen.add(at.line);
      const l = net.lines[at.line]!;
      const closed = !!l.tunnel || l.surface !== 'paved' || !!l.gore;
      chain.push({ line: at.line, forward: at.atStart, from, length: l.length, hw: l.hw, fixed: l.carried || closed, closed });
      from += l.length;
    }
    out.push(chain);
  });
  return out;
}

/** Whether a line is one carriageway of a motorway or an expressway. */
const isCarriageway = (l: NetLine): boolean => l.kind === 'Autobahn' || l.kind === 'Autostrasse';

/** Whether OpenStreetMap says something about the width of a line. */
const isMapped = (l: NetLine): boolean => !!(l.lanes || l.mapped);

/** Whether two lines are a carriageway of a divided street whose width the survey changes. */
const isMeasuredStreet = (a: NetLine, b: NetLine): boolean => !!a.leftEdge && !!b.leftEdge && (a.widthSource === 'survey' || b.widthSource === 'survey');

/** Whether a deck gets narrower for the road that it goes on in. */
const narrows = (deck: Piece, road: Piece): boolean => deck.fixed && !deck.closed && !road.closed && deck.hw - road.hw >= NO_STEP && 2 * road.hw >= CAR_ROAD;

/** Widens and narrows the roads where their lanes or their mapped widths change, and the decks that are wider than the road after them. Returns how many changes there are, and how many stay a step. */
export function taperLanes(net: RoadNetwork): { tapers: number; steps: number } {
  const out = { tapers: 0, steps: 0 };
  for (const chain of chains(net)) {
    /** `mapped`: the road on the ground changes too, not only a deck. */
    const changes: { at: number; by: number; want: number; mapped: boolean; before: Piece; after: Piece }[] = [];
    for (let i = 1; i < chain.length; i++) {
      const [before, after] = [chain[i - 1]!, chain[i]!];
      const [a, b] = [net.lines[before.line]!, net.lines[after.line]!];
      const by = after.hw - before.hw;
      const street = isMeasuredStreet(a, b);
      const mapped = street || isMapped(a) || isMapped(b);
      if (Math.abs(by) < NO_STEP || !(mapped || narrows(before, after) || narrows(after, before))) continue;
      changes.push({ at: after.from, by, want: isCarriageway(a) && isCarriageway(b) ? SHIFT_LENGTH : street ? Math.min(curveFor(Math.abs(by)), 2 * before.length, 2 * after.length) : lengthOf(by), mapped, before, after });
    }
    if (!changes.length) continue;
    const last = chain[chain.length - 1]!;
    // a junction patch ends the road before the node
    const first = net.lines[chain[0]!.line]!.trim[chain[0]!.forward ? 0 : 1];
    const end = last.from + last.length - net.lines[last.line]!.trim[last.forward ? 1 : 0];
    const endsAtJunction = ({ line, forward }: Piece, start: boolean): boolean => net.nodes[net.lines[line]!.nodes[forward === start ? 0 : 1]]?.kind === 'junction';
    const curves: { at: number; from: number; length: number; by: number }[] = [];
    const slipOf = (c: (typeof changes)[number]): number | undefined => (c.after.forward ? net.lines[c.after.line]!.change : undefined);
    // the changes at the two ends of a crumb share their room (such a piece is left where a road is cut at a border)
    const groups: (typeof changes)[] = [];
    for (const c of changes) {
      const group = groups.at(-1);
      const last = group?.at(-1);
      if (last && c.at - last.at < CRUMB && !slipOf(c) && !slipOf(last) && !c.before.closed) group!.push(c);
      else groups.push([c]);
    }
    groups.forEach((group, k) => {
      const [c, next] = [group[0]!, group.at(-1)!];
      const slip = slipOf(c);
      if (slip) {
        // (never cut short by the next change: the middle of the road moves over the same way, and the two add up)
        out.tapers++;
        curves.push({ at: c.at, from: slip > 0 ? c.at : c.at - SLIP_CHANGE, length: SLIP_CHANGE, by: c.by });
        return;
      }
      const by = next.after.hw - c.before.hw;
      const want = group.length > 1 ? lengthOf(by) : c.want;
      const i = chain.indexOf(c.after);
      /** How far the change can reach back and ahead, up to a piece that `stops` it, m. */
      const roomBack = (stops: (p: Piece) => boolean, off = 0): number => {
        let back = Math.max(first + (endsAtJunction(chain[0]!, true) ? off : 0), k ? (groups[k - 1]!.at(-1)!.at + c.at) / 2 : 0);
        for (let j = i - 1; j >= 0; j--) if (stops(chain[j]!)) { back = Math.max(back, chain[j]!.from + chain[j]!.length + off); break; }
        return Math.max(0, c.at - back);
      };
      const roomAhead = (stops: (p: Piece) => boolean, off = 0): number => {
        let ahead = Math.min(end - (endsAtJunction(last, false) ? off : 0), k + 1 < groups.length ? (next.at + groups[k + 1]![0]!.at) / 2 : end);
        for (let j = chain.indexOf(next.after); j < chain.length; j++) if (stops(chain[j]!)) { ahead = Math.min(ahead, chain[j]!.from - off); break; }
        return Math.max(0, ahead - next.at);
      };
      const fixed = (p: Piece): boolean => p.fixed;
      const [groundBack, groundAhead] = group.some((x) => x.mapped) ? [roomBack(fixed), roomAhead(fixed)] : [0, 0];
      // half on each side; what does not fit on one goes to the other
      let left = Math.min(groundBack, Math.max(want / 2, want - groundAhead));
      let right = Math.min(groundAhead, want - left);
      // and what does not fit on the ground, or is not known there, to the deck that is wider
      const closed = (p: Piece): boolean => p.closed;
      const rest = lengthOf(by) - left - right;
      if (rest > 0 && narrows(c.before, next.after)) left = Math.min(roomBack(closed, KEEP_OFF), rest);
      else if (rest > 0 && narrows(next.after, c.before)) right = Math.min(roomAhead(closed, KEEP_OFF), rest);
      if (left + right < 1) out.steps += group.length;
      else {
        out.tapers += group.length;
        for (const x of group) curves.push({ at: x.at, from: c.at - left, length: left + next.at - c.at + right, by: x.by });
      }
    });
    for (const p of chain) {
      const own = curves.filter((c) => c.from < p.from + p.length && c.from + c.length > p.from);
      if (!own.length) continue;
      // each change against the step that it replaces, at the node
      const at = (s: number): number => own.reduce((sum, c) => sum + c.by * (smoothstep((p.from + s - c.from) / c.length) - Number(c.at <= p.from)), 0);
      const n = Math.max(1, Math.ceil(p.length / STEP));
      const knots: Widening = Array.from({ length: n + 1 }, (_, i) => [(p.length * i) / n, at((p.length * i) / n)]);
      net.lines[p.line]!.widening = p.forward ? knots : knots.map(([s, by]): [number, number] => [p.length - s, by]).reverse();
    }
  }
  return out;
}

/** How much further each side reaches at arc length s, m (negative: less far). */
export function wideningAt(l: { widening?: Widening }, s: number): number {
  const w = l.widening;
  if (!w) return 0;
  let i = 1;
  while (i < w.length - 1 && w[i]![0] < s) i++;
  const [[s0, a], [s1, b]] = [w[i - 1]!, w[i]!];
  return a + (b - a) * Math.max(0, Math.min(1, (s - s0) / (s1 - s0 || 1)));
}
