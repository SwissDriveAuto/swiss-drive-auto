/**
 * Where the fence of an airport stands beside the drawn roads (tools/map/README.md, "Airports"): it is often mapped right
 * at the edge of the road along it, which the map draws a little wider or elsewhere. There the fence moves aside; where a
 * road goes through, it is open. Every rule looks at places, not at the tile, so two tiles agree on it.
 */
import { pad, type Rect } from '../../lib/geometry.ts';
import { distance, type P } from '../../lib/polyline.ts';
import { OpenRoads, within } from '../beside-roads.ts';
import type { NetLine } from '../road-network.ts';
import { flareAt } from '../tunnel-lanes.ts';
import { simplify } from './navmap.ts';

/** From the edge of the road to a fence along it, m, and the farthest that the fence moves for it. */
const BESIDE = 0.4;
const MOST_SHIFT = 4;
/** An opening is this much wider than the road with its shoulders, on each side, m. */
const GATE = 1;
const STEP = 2;
/** What is left between two roads is no fence when it is shorter than this, m. */
const SHORTEST = 2;
const TOLERANCE = 0.1;

/** The pieces of a fence that stand in `near`. */
export function fencePieces(line: readonly P[], roads: readonly NetLine[], near: Rect): P[][] {
  const around = pad(near, 40);
  const open = new OpenRoads(roads, near, { edge: (r, s) => r.hw + flareAt(r, s) + BESIDE, gate: (r) => r.ext + GATE, mostShift: MOST_SHIFT });
  const out: P[][] = [];
  let part: P[] | undefined;
  const add = (at: P | undefined): void => {
    if (!at || (part && open.crosses(part.at(-1)!, at))) part = undefined;
    if (!at) return;
    if (part) part.push(at);
    else out.push((part = [at]));
  };
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const long = distance(a, b);
    if (long < 0.01) continue;
    const dir: P = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
    const n = Math.ceil(long / STEP);
    for (let k = 0; k <= n; k++) {
      const p: P = [a[0] + (dir[0] * long * k) / n, a[1] + (dir[1] * long * k) / n];
      const at = within(around, p) ? open.place(p, dir) : undefined;
      add(typeof at === 'string' ? undefined : at);
    }
  }
  return out.flatMap((pts): P[][] => {
    const flat = simplify(pts.flatMap(([e, n]) => [e, n]), 2, TOLERANCE);
    const kept = Array.from({ length: flat.length / 2 }, (_, i): P => [flat[2 * i]!, flat[2 * i + 1]!]);
    return kept.length > 1 && kept.reduce((s, p, i) => (i ? s + distance(kept[i - 1]!, p) : 0), 0) >= SHORTEST ? [kept] : [];
  });
}
