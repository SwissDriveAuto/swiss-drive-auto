/**
 * The mapped running tracks (tools/osm-additions/tracks.ts) on the drawn map: their paved ground as it is mapped, and the
 * lanes where its shape says where they are: two straights with two half circles, or a straight strip. See
 * tools/map/README.md, "Running tracks".
 */
import { pointInPolygon } from '../../house/geometry.ts';
import { boxOf, inFrame, plus, type Box } from '../../lib/box.ts';
import { boundingRect, rectsOverlap, signedArea, type Polygon, type Rect } from '../../lib/geometry.ts';
import { distance, footOf, type P } from '../../lib/polyline.ts';
import { lengthOf } from '../../osm-additions/fences.ts';
import type { MappedTrack } from '../../osm-additions/format.ts';
import { RECTANGLE } from '../../osm-additions/pitches.ts';
import type { NetLine } from '../road-network.ts';
import { TRACK_KIND, type MapObject, type PitchSurface } from './objects-format.ts';
import { surfaceOfTag } from './pitches.ts';
import { LANE, lanesOn, ovalRing, STANDARD_TRACK } from './running-track.ts';

/** A straight strip is at most this wide, m. */
const WIDEST = 14;
/** The lanes of a round track that does not say how many: 6 on one of standard length (the middle of the mapped ones), 4 on a shorter one. */
const USUAL = { standard: 6, short: 4 } as const;
/** The length of the inner edge of a standard track, m, and how much longer a line round one can be that runs along its lanes. */
const INNER = STANDARD_TRACK.race - 2 * Math.PI * STANDARD_TRACK.beside;
const LONGER = 65;
/** An outline is round when this share of it lies this near to the shape, m. */
const ROUND = { share: 0.6, near: 0.8 } as const;
/** A track is left out when roads cover this share of its ground, or buildings this share of its edge. */
const COVERED = { roads: 0.25, buildings: 0.3 } as const;

type NoTrack = 'on-road' | 'in-building' | 'double';
export interface TrackCounts {
  /** Round ones, straight ones, and those that are only their ground. */
  round: number;
  straight: number;
  plain: number;
  left: Partial<Record<NoTrack, number>>;
}
export interface TrackSources {
  /** The tile, whose west and south edges belong to it. */
  rect: Rect;
  origin: { e0: number; n0: number };
  /** Those in the tile and around it. */
  tracks: readonly MappedTrack[];
  lines: readonly NetLine[];
  buildings: readonly Polygon[];
}

/** Two straights and two half circles: `straight` long, `r` to the outer edge. */
interface Oval {
  at: P;
  /** Of the straights, radians from east to north. */
  angle: number;
  straight: number;
  r: number;
}

/** A place every `step` m along a line. */
function* placesOn(line: readonly P[], step: number): Generator<P> {
  for (let i = 0; i + 1 < line.length; i++) {
    const [a, b] = [line[i]!, line[i + 1]!];
    const n = Math.max(1, Math.round(distance(a, b) / step));
    for (let k = 0; k < n; k++) yield [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
  }
}

/** How far a place is outside an oval, m. */
function outside({ at, angle, straight, r }: Oval, [e, n]: P): number {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const [u, v] = [(e - at[0]) * c + (n - at[1]) * s, (n - at[1]) * c - (e - at[0]) * s];
  return Math.hypot(Math.max(0, Math.abs(u) - straight / 2), v) - r;
}

/** The oval that an outline follows, if it does; the start of a sprint that sticks out of it does not matter. */
export function ovalOf(ring: readonly P[]): Oval | undefined {
  const box = boxOf(ring);
  if (!box) return undefined;
  const points = [...placesOn(ring, 3)];
  const cost = (o: Oval): number => points.reduce((sum, p) => sum + Math.min(2, Math.abs(outside(o, p))), 0);
  let best: { o: Oval; cost: number } | undefined;
  // (what sticks out makes the box longer)
  for (const more of [0, 10, 20]) {
    let o: Oval = { at: box.at, angle: Math.atan2(box.dir[1], box.dir[0]), straight: Math.max(0, 2 * (box.half[0] - box.half[1]) - more), r: box.half[1] };
    let now = cost(o);
    for (let step = 4; step > 0.02; ) {
      const next = [-step, step]
        .flatMap((d): Oval[] => [{ ...o, at: [o.at[0] + d, o.at[1]] }, { ...o, at: [o.at[0], o.at[1] + d] }, { ...o, angle: o.angle + d / 80 }, { ...o, straight: Math.max(0, o.straight + 2 * d) }, { ...o, r: o.r + d }])
        .map((q) => ({ o: q, cost: cost(q) }))
        .reduce((a, b) => (b.cost < a.cost ? b : a));
      if (next.cost < now - 1e-6) [o, now] = [next.o, next.cost];
      else step /= 2;
    }
    if (!best || now < best.cost) best = { o, cost: now };
  }
  const near = points.filter((p) => Math.abs(outside(best!.o, p)) < ROUND.near).length;
  return best && best.o.r > 5 && best.o.straight > 0 && near >= ROUND.share * points.length ? best.o : undefined;
}

const roundOf = ({ straight, r }: Oval): number => 2 * straight + 2 * Math.PI * r;
/** The closed ring on the map with the straights of an oval and half circles of the radius `r`. */
function edgeOf(o: Oval, r: number): [number, number][] {
  const [c, s] = [Math.cos(o.angle), Math.sin(o.angle)];
  return ovalRing(o.straight, r).map(([x, z]) => [o.at[0] - z * c + x * s, o.at[1] - z * s - x * c]);
}

/** The ground of a track with its lanes. */
interface Shape {
  osm: string;
  surface: PitchSurface;
  guessed: NonNullable<MapObject['guessed']>;
  /** The mapped ground; for a strip and a line this is what is drawn. */
  polygon: Polygon;
  /** The polygon has to be in the file: the other values do not say it. */
  outline: boolean;
  /** Where its lanes are. */
  lanes?: { count: number; oval: Oval } | { count: number; box: Box };
}

/** From the outer edge of an oval to its hole, m: beside the straights, where a field can lie nearer than at the ends. */
function widthTo(o: Oval, hole: readonly P[]): number {
  const [c, s] = [Math.cos(o.angle), Math.sin(o.angle)];
  const gaps = [-0.3, -0.15, 0, 0.15, 0.3].flatMap((t) => [-1, 1].map((side) => {
    const at: P = [o.at[0] + c * t * o.straight - s * side * o.r, o.at[1] + s * t * o.straight + c * side * o.r];
    return footOf(hole, at).d;
  }));
  return gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)]!;
}

function shapeOf({ osm, shape, surface: tag, lanes, width, polygon }: MappedTrack): Shape | undefined {
  const surface = tag === null ? 'tartan' : surfaceOfTag(tag);
  if (!surface) return undefined;
  const [outer, ...holes] = polygon;
  const base = { osm, surface, guessed: tag === null ? (['surface'] as const).slice() : [], polygon, outline: true };
  const painted = surface === 'tartan' || surface === 'asphalt';
  const box = boxOf(outer!);
  if (!box) return undefined;
  const wide = 2 * box.half[1];
  if (shape !== 'line' && !holes.length && wide < WIDEST) {
    if (Math.abs(signedArea(outer!)) < RECTANGLE * 4 * box.half[0] * box.half[1]) return base;
    const guess = shape === 'strip' && width === null && lanes === null ? (['width'] as const) : [];
    const fits = lanes !== null && wide / lanes > 0.8 && wide / lanes < 2 ? lanes : lanesOn(wide);
    return { ...base, guessed: [...guess, ...base.guessed], outline: false, lanes: { count: painted ? fits : 0, box } };
  }
  const oval = ovalOf(outer!);
  // (a curved strip is only its ground)
  if (!oval) return holes.length || (shape !== 'line' && (2 * Math.abs(signedArea(outer!))) / lengthOf(outer!) < WIDEST) ? base : undefined;
  const standard = (length: number): boolean => length > INNER - 5 && length < INNER + LONGER;
  if (shape === 'line' || !holes.length) {
    // the line can be along any lane: that of a standard track tells which one by its length
    const count = lanes ?? (width === null ? (standard(roundOf(oval)) ? USUAL.standard : USUAL.short) : lanesOn(width));
    const whole = width ?? count * LANE;
    const beyond = shape !== 'line' ? 0 : standard(roundOf(oval)) ? Math.max(0, whole - Math.max(0, (roundOf(oval) - INNER) / (2 * Math.PI))) : whole / 2;
    const own = { ...oval, r: oval.r + beyond };
    if (own.r - whole < 3) return undefined;
    return { ...base, guessed: [...(lanes === null && width === null ? (['width'] as const) : []), ...base.guessed], polygon: [edgeOf(own, own.r), edgeOf(own, own.r - whole)], outline: false, lanes: { count: painted ? count : 0, oval: own } };
  }
  const room = lanesOn(widthTo(oval, holes[0]!));
  const byLength = Math.round((roundOf(oval) - INNER) / (2 * Math.PI * LANE));
  const count = lanes ?? (byLength >= 1 && byLength <= 10 && standard(roundOf(oval)) ? Math.min(byLength, room) : Math.min(room, 8));
  return { ...base, lanes: { count: painted ? count : 0, oval } };
}

/** The middle line of a straight strip: one beside another track shares an edge with it. */
const axisOf = ({ lanes }: Shape): P[] | undefined => (lanes && 'box' in lanes ? [-1, 1].map((end): P => plus(lanes.box.at, lanes.box.dir, end * lanes.box.half[0])) : undefined);

const cm = (v: number): number => Math.round(v * 100) / 100;
const isOn = ([outer, ...holes]: Polygon, p: P): boolean => pointInPolygon([...p], outer!) && !holes.some((h) => pointInPolygon([...p], h));
const groundOf = ([outer, ...holes]: Polygon): number => Math.abs(signedArea(outer!)) - holes.reduce((sum, h) => sum + Math.abs(signedArea(h)), 0);

/** The running tracks of one tile: those whose middle is in it. */
export function placeTracks({ rect, origin, tracks, lines, buildings }: TrackSources): { objects: MapObject[]; counts: TrackCounts } {
  const counts: TrackCounts = { round: 0, straight: 0, plain: 0, left: {} };
  const objects: MapObject[] = [];
  const shapes = tracks.flatMap((t) => shapeOf(t) ?? []).map((s) => ({ ...s, area: groundOf(s.polygon), rect: boundingRect([s.polygon]) }));
  type Known = (typeof shapes)[number];
  /** The larger one of two that lie on each other stays. */
  const isDouble = (s: Known, i: number): boolean =>
    shapes.some((o, k) => {
      if (k === i || !rectsOverlap(o.rect, s.rect) || o.area < s.area || (o.area === s.area && k > i)) return false;
      const at = [...placesOn(axisOf(s) ?? s.polygon[0]!, 4)];
      return at.filter((p) => isOn(o.polygon, p)).length > at.length / 2;
    });
  const blocked = (s: Known): NoTrack | undefined => {
    let road = 0;
    for (const l of lines) {
      if (l.tunnel || l.carried) continue;
      const pts = l.pts.map((p): P => [p[0], p[1]]);
      if (!rectsOverlap(boundingRect([[pts.map(([e, n]): [number, number] => [e, n])]]), s.rect)) continue;
      for (const p of placesOn(pts, 2)) if (isOn(s.polygon, p)) road += 2 * 2 * l.hw;
    }
    if (road > COVERED.roads * s.area) return 'on-road';
    const near = buildings.filter((b) => rectsOverlap(boundingRect([b]), s.rect));
    const edge = [...placesOn(s.polygon[0]!, 4)];
    return edge.filter((p) => near.some((b) => isOn(b, p))).length > COVERED.buildings * edge.length ? 'in-building' : undefined;
  };
  shapes.forEach((s, i) => {
    const { lanes } = s;
    const at: P = lanes ? ('oval' in lanes ? lanes.oval.at : lanes.box.at) : [(s.rect.minE + s.rect.maxE) / 2, (s.rect.minN + s.rect.maxN) / 2];
    if (at[0] < rect.minE || at[0] >= rect.maxE || at[1] < rect.minN || at[1] >= rect.maxN) return;
    const why = isDouble(s, i) ? 'double' : blocked(s);
    if (why) return void (counts.left[why] = (counts.left[why] ?? 0) + 1);
    const dir: P = !lanes ? [0, 1] : 'oval' in lanes ? [Math.cos(lanes.oval.angle), Math.sin(lanes.oval.angle)] : lanes.box.dir;
    const heading = Math.floor(((Math.atan2(dir[0], dir[1]) + 2 * Math.PI) % Math.PI) * 10_000) / 10_000;
    // (in the frame of the rounded heading: a stadium is long)
    const frame: Box = { at, dir: [Math.sin(heading), Math.cos(heading)], half: [0, 0] };
    const local = (ring: readonly P[]): number[] => ring.slice(0, -1).flatMap((p) => {
      const [ahead, toLeft] = inFrame(frame, p);
      return [cm(-toLeft), cm(-ahead)];
    });
    counts[!lanes ? 'plain' : 'oval' in lanes ? 'round' : 'straight']++;
    objects.push({
      kind: TRACK_KIND, osm: s.osm, x: cm(at[0] - origin.e0), z: cm(origin.n0 - at[1]), heading,
      ...(!lanes ? {} : 'oval' in lanes ? { length: cm(lanes.oval.straight + 2 * lanes.oval.r), width: cm(2 * lanes.oval.r), round: true as const } : { length: cm(2 * lanes.box.half[0]), width: cm(2 * lanes.box.half[1]) }),
      ...(lanes?.count ? { lanes: lanes.count } : {}),
      surface: s.surface,
      ...(s.outline ? { paths: s.polygon.map(local) } : {}),
      ...(s.guessed.length ? { guessed: s.guessed } : {}),
    });
  });
  return { objects, counts };
}

const WHY: Readonly<Record<NoTrack, string>> = { 'on-road': 'on a road', 'in-building': 'in a building', double: 'on another one' };
/** The counts of several tiles in words, for the build log. */
export function tracksLine(list: readonly TrackCounts[]): string | undefined {
  const sum = (f: (c: TrackCounts) => number): number => list.reduce((s, c) => s + f(c), 0);
  const why = (Object.keys(WHY) as NoTrack[]).map((k) => [k, sum((c) => c.left[k] ?? 0)] as const).filter(([, n]) => n);
  const [round, straight, plain] = [sum((c) => c.round), sum((c) => c.straight), sum((c) => c.plain)];
  if (!round && !straight && !plain && !why.length) return undefined;
  return `objects: ${round} round running tracks, ${straight} straight ones, ${plain} without lanes${why.length ? `; left out: ${why.map(([k, n]) => `${n} ${WHY[k]}`).join(', ')}` : ''}`;
}
