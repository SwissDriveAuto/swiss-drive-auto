/**
 * How much wider a road can get before it reaches the road beside it. Lanes
 * are 3.5 m wide in the build, on ramps often less in the world: a ramp with
 * two of them would then lie on the one that runs back beside it.
 *
 * Only roads that cannot merge count: carriageways of opposite directions,
 * and a carriageway beside a two-way road. Two of the same direction may be
 * about to join, and overlap there anyway.
 */
import { distance, placeOn, type P } from '../lib/polyline.ts';
import { laneWidth } from '../map/road-lanes.ts';
import type { RoadAttributes } from './format.ts';
import { SegmentIndex, STATION_STEP, type TlmLine } from './match.ts';

/** Roads that run within 20° of each other are side by side (cosine). */
const PARALLEL = 0.94;
/** The furthest that the middles of two roads lie apart whose edges can meet, m. */
const REACH = 30;
/** Near a node that both share, the two come together: that is their junction, m. */
const SHARED = 30;

/** Sets `room` for the lines whose width by their lanes does not fit beside their neighbours. */
export function fitRoom(lines: readonly TlmLine[], values: ReadonlyMap<string, RoadAttributes>): void {
  const roads = lines.filter((l) => !l.connector && l.way === undefined && !l.accepts.has('path'));
  const index = new SegmentIndex(roads);
  /** How much wider than its class a line would get. */
  const more = (l: TlmLine): number => {
    const a = values.get(l.uuid);
    return a ? Math.max(0, (laneWidth(l.kind, l.width, { ...a, room: null }, l.offset > 0)?.width ?? 0) - l.width) : 0;
  };
  /** Of it, how much reaches out on one side: a carriageway grows on the right only. */
  const onSide = (l: TlmLine, right: boolean): number => (l.offset ? (right ? 1 : 0) : 0.5) * more(l);
  const ends = (l: TlmLine): P[] => [l.pts[0]!, l.pts[l.pts.length - 1]!];
  for (const line of roads) {
    const extra = more(line);
    if (!extra) continue;
    let fits = extra;
    const n = Math.max(1, Math.round(line.length / STATION_STEP));
    for (let i = 0; i < n; i++) {
      const s = ((i + 0.5) * line.length) / n;
      const { at: axis, dir } = placeOn(line.pts, s);
      for (const { item: o, i: k, at } of index.near(axis, REACH)) {
        if (o === line || (o.level === 'tunnel') !== (line.level === 'tunnel') || (!line.divided && !o.divided)) continue;
        const [a, b] = [o.pts[k]!, o.pts[k + 1]!];
        const along = (dir[0] * (b[0] - a[0]) + dir[1] * (b[1] - a[1])) / distance(a, b);
        // (past the end of the other line its nearest place is not beside this one)
        const [x, y] = [at[0] - axis[0], at[1] - axis[1]];
        if (!(Math.abs(along) >= PARALLEL) || (line.divided && o.divided && along > 0) || Math.abs(x * dir[0] + y * dir[1]) > 0.5 * Math.hypot(x, y)) continue;
        if (ends(line).some((p) => distance(p, axis) < SHARED && ends(o).some((q) => distance(p, q) < 0.1))) continue;
        const right = x * dir[1] - y * dir[0];
        const isRight = right > 0;
        // on the other line's right as well when it runs back
        const theirs = isRight === along < 0;
        const own = onSide(line, isRight);
        if (!own) continue;
        const middles = isRight ? right + (theirs ? 1 : -1) * o.offset - line.offset : -right + (theirs ? 1 : -1) * o.offset + line.offset;
        // (each side of the pair keeps what its class has)
        const free = Math.max(0, middles - (line.width + o.width) / 2);
        const share = (free * own) / (own + onSide(o, theirs));
        fits = Math.min(fits, (extra * share) / own);
      }
    }
    if (fits < extra) {
      const a = values.get(line.uuid)!;
      a.room = Math.min(a.room ?? Infinity, Math.floor((line.width + fits) * 10) / 10);
    }
  }
}
