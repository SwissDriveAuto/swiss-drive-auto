/**
 * Where a road with lanes or a width from OpenStreetMap gets wider or narrower, its
 * width changes evenly instead of in a step. A carriageway of a motorway
 * changes over the same length and by the same curve as its middle moves
 * (road-shift.ts), so its inner edge runs straight on and the lane is added
 * on the right.
 *
 * The ends of a bridge, a tunnel, a junction and the next change limit it:
 * rails and walls run beside a road of one width.
 */
import { SHIFT_LENGTH, smoothstep } from './road-shift.ts';
import type { LineEnd, NetLine, RoadNetwork } from './road-network.ts';

/** Length of a change per metre that each edge moves. */
const RATE = 20;
/** The length is at least this, m. */
const SHORTEST = 15;
/** No smaller difference is a step, m (each side). */
const NO_STEP = 0.05;
/** Spacing of the places where the width is worked out, m. */
const STEP = 5;

/** How much further each side of a road reaches than its half width: arc length and metres, linear in between. */
export type Widening = [s: number, by: number][];

interface Piece {
  line: number;
  /** Whether the line runs in the direction of the chain. */
  forward: boolean;
  from: number;
  length: number;
  hw: number;
  /** Its width cannot change along it. */
  fixed: boolean;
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
      chain.push({ line: at.line, forward: at.atStart, from, length: l.length, hw: l.hw, fixed: l.carried || !!l.tunnel || l.surface !== 'paved' });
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

/** Widens and narrows the roads where their lanes or their mapped widths change. Returns how many changes there are, and how many stay a step. */
export function taperLanes(net: RoadNetwork): { tapers: number; steps: number } {
  const out = { tapers: 0, steps: 0 };
  if (!net.lines.some(isMapped)) return out;
  for (const chain of chains(net)) {
    const changes: { at: number; by: number; want: number; before: Piece; after: Piece }[] = [];
    for (let i = 1; i < chain.length; i++) {
      const [before, after] = [chain[i - 1]!, chain[i]!];
      const [a, b] = [net.lines[before.line]!, net.lines[after.line]!];
      const by = after.hw - before.hw;
      if (Math.abs(by) < NO_STEP || !(isMapped(a) || isMapped(b))) continue;
      changes.push({ at: after.from, by, want: isCarriageway(a) && isCarriageway(b) ? SHIFT_LENGTH : Math.max(SHORTEST, Math.abs(by) * RATE), before, after });
    }
    if (!changes.length) continue;
    const last = chain[chain.length - 1]!;
    // a junction patch ends the road before the node
    const first = net.lines[chain[0]!.line]!.trim[chain[0]!.forward ? 0 : 1];
    const end = last.from + last.length - net.lines[last.line]!.trim[last.forward ? 1 : 0];
    const curves: { at: number; from: number; length: number; by: number }[] = [];
    changes.forEach((c, k) => {
      const i = chain.indexOf(c.after);
      let back = c.before.fixed ? c.at : Math.max(first, k ? (changes[k - 1]!.at + c.at) / 2 : first);
      for (let j = i - 1; j >= 0 && !c.before.fixed; j--) if (chain[j]!.fixed) { back = Math.max(back, chain[j]!.from + chain[j]!.length); break; }
      let ahead = c.after.fixed ? c.at : Math.min(end, k + 1 < changes.length ? (c.at + changes[k + 1]!.at) / 2 : end);
      for (let j = i; j < chain.length && !c.after.fixed; j++) if (chain[j]!.fixed) { ahead = Math.min(ahead, chain[j]!.from); break; }
      // half on each side; what does not fit on one goes to the other
      const [roomBack, roomAhead] = [Math.max(0, c.at - back), Math.max(0, ahead - c.at)];
      const left = Math.min(roomBack, Math.max(c.want / 2, c.want - roomAhead));
      const right = Math.min(roomAhead, c.want - left);
      if (left + right < 1) out.steps++;
      else {
        out.tapers++;
        curves.push({ at: c.at, from: c.at - left, length: left + right, by: c.by });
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
