/**
 * The mapped sports pitches (tools/osm-additions/pitches.ts) in their place on the drawn map: the rectangle between the
 * lines, or only an area where there is no place for lines. See tools/map/README.md, "Sports pitches".
 *
 * A pitch lies on the terrain as it is, never on a drawn road or in a building: a side that is a little too long comes
 * in, and what still does not fit is left out.
 */
import { pointInPolygon } from '../../house/geometry.ts';
import { areaIn, boxOf, crosses, inFrame, left, plus, ringOf, type Box } from '../../lib/box.ts';
import { boundingRect, pad, rectsOverlap, signedArea, type Polygon, type Rect } from '../../lib/geometry.ts';
import { distance, footOf, type P } from '../../lib/polyline.ts';
import type { MappedPitch } from '../../osm-additions/format.ts';
import { RECTANGLE } from '../../osm-additions/pitches.ts';
import type { NetLine } from '../road-network.ts';
import { FOOTBALL, FOOTBALL_FIELD, PITCH_KIND, type MapObject, type PitchSurface } from './objects-format.ts';

/** Two pitches farther apart have nothing to do with each other, m: more than the diagonal of the largest one. */
export const PITCH_REACH = 150;
/** Between the edge of a football pitch as OpenStreetMap has it and its lines, m: a share of its width, and the most (the median of some 370 pitches that swissTLM3D has too). */
const EDGE = { share: 0.05, most: 2.5 } as const;
/** A side comes in by at most this share of the width, and at most this far, m. */
const COMES_IN = { share: 0.15, most: 5 } as const;
/** Between a pitch and a road, m. */
const ROAD_CLEAR = 0.4;
/** The steps in which the edges of roads and buildings are looked at, m. */
const STEP = 0.5;
/** An untagged football pitch at least this wide has grass (19 of 20 that say it are green; of the smaller ones only half), m. */
const GRASS_WIDTH = 30;

const SURFACES: Readonly<Record<string, PitchSurface>> = {
  grass: 'grass', artificial_turf: 'artificial',
  asphalt: 'asphalt', concrete: 'asphalt', 'concrete:plates': 'asphalt', paved: 'asphalt', paving_stones: 'asphalt',
  tartan: 'tartan', rubber: 'tartan', acrylic: 'tartan', plastic: 'tartan', hard: 'tartan',
  clay: 'clay', sand: 'sand',
  gravel: 'gravel', fine_gravel: 'gravel', compacted: 'gravel', ground: 'gravel', dirt: 'gravel', earth: 'gravel', unpaved: 'gravel',
};

/** Why a pitch is not on the map. */
type NoPitch = 'on-road' | 'in-building' | 'double';

export interface PitchCounts {
  /** On the map: football pitches with their lines, other pitches with a place for lines, and areas without. */
  football: number;
  others: number;
  areas: number;
  left: Partial<Record<NoPitch, number>>;
}

export interface PitchSources {
  /** The tile, whose west and south edges belong to it. */
  rect: Rect;
  origin: { e0: number; n0: number };
  /** Those in the tile and `PITCH_REACH` around it. */
  pitches: readonly MappedPitch[];
  /** The drawn roads near them. */
  lines: readonly NetLine[];
  buildings: readonly Polygon[];
}

/** A pitch before the map around it is asked. */
interface Shape {
  pitch: MappedPitch;
  football: boolean;
  /** The rectangle between the lines, or round the area when there is no place for lines. */
  box: Box;
  /** Only an area. */
  area: boolean;
}

function shapeOf(pitch: MappedPitch): Shape | undefined {
  const football = pitch.sports.includes(FOOTBALL);
  const round = boxOf(pitch.ring);
  if (!round) return undefined;
  const [l, w] = round.half;
  const edge = football && pitch.shape === 'area' ? Math.min(EDGE.most, 2 * w * EDGE.share) : 0;
  const box: Box = { ...round, half: [l - edge, w - edge] };
  const fills = pitch.shape === 'lines' || Math.abs(signedArea(pitch.ring)) >= RECTANGLE * 4 * l * w;
  return fills && (!football || isField(box)) ? { pitch, football, box, area: false } : { pitch, football, box: round, area: true };
}

const isField = ({ half: [l, w] }: Box): boolean => 2 * w >= FOOTBALL_FIELD.width[0] && 2 * w <= FOOTBALL_FIELD.width[1] && 2 * l >= FOOTBALL_FIELD.length[0] && 2 * l <= FOOTBALL_FIELD.length[1];

/** Something round that a pitch keeps off: a place on a road with half its width, or on the wall of a building. */
interface Spot {
  at: P;
  r: number;
  why: NoPitch;
}

/** The places along a line that are in or near a rectangle. */
function* along(pts: readonly P[], near: Box, r: number, why: NoPitch): Generator<Spot> {
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    if (!crosses(near, a, b, r)) continue;
    const n = Math.max(1, Math.ceil(distance(a, b) / STEP));
    for (let k = 0; k <= n; k++) yield { at: [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], r, why };
  }
}

/** The roads and buildings at a pitch. */
function spotsAt(box: Box, src: PitchSources): Spot[] {
  const area = boundingRect([[ringOf(box)]]);
  return [
    ...src.lines.filter((l) => !l.tunnel && !l.carried).flatMap((l) => [...along(l.pts.map((p): P => [p[0], p[1]]), box, l.hw + ROAD_CLEAR, 'on-road')]),
    ...src.buildings.filter((p) => rectsOverlap(boundingRect([p]), area)).flatMap(([outer]) => [...along(outer!, box, 0, 'in-building')]),
  ];
}

/** The rectangle with its sides moved in until nothing of it and of the `border` around it is on a road or a wall. */
function clear(box: Box, border: number, src: PitchSources): Box | NoPitch {
  const [l, w] = box.half;
  const most = Math.min(COMES_IN.most, 2 * w * COMES_IN.share);
  /** How far each side has come in: ahead, behind, left, right. */
  const come: [number, number, number, number] = [0, 0, 0, 0];
  const wide: Box = { ...box, half: [l + border, w + border] };
  // by how much each side would have to come in for one place alone
  const needs = spotsAt(wide, src).map(({ at, r, why }) => {
    const [s, t] = inFrame(wide, at);
    const need = [l + border - s + r, l + border + s + r, w + border - t + r, w + border + t + r] as const;
    const [first, second] = [...need].sort((a, b) => a - b);
    return { side: need.indexOf(first!), need, least: Math.round(first! * 1000) / 1000, second: second!, why };
  });
  // the deepest first, and of equal ones that far from a corner, where the other side would do too
  for (const { side, need, least, why } of needs.sort((a, b) => b.least - a.least || b.second - a.second)) {
    if (need.some((v, i) => v <= come[i]! + 1e-3)) continue;
    if (least > most) return why;
    come[side] = least;
  }
  const [ahead, behind, toLeft, toRight] = come;
  const out: Box = { dir: box.dir, at: plus(box.at, box.dir, (behind - ahead) / 2, left(box.dir), (toRight - toLeft) / 2), half: [l - (ahead + behind) / 2, w - (toLeft + toRight) / 2] };
  return src.buildings.some(([outer]) => pointInPolygon([...out.at], outer!)) ? 'in-building' : out;
}

/** What an area lies on, if it is a road or a building. */
function blocks({ pitch: { ring }, box }: Shape, src: PitchSources): NoPitch | undefined {
  const spot = spotsAt(box, src).find(({ at, r }) => pointInPolygon([...at], ring) || footOf(ring, at).d < r);
  return spot?.why ?? (src.buildings.some(([outer]) => pointInPolygon([...ring[0]!], outer!)) ? 'in-building' : undefined);
}

/** Whether two pitches are one place: they have a sport in common, or one of them has none, and the smaller one lies on the other by more than half. */
function isDouble(a: Shape, b: Shape): boolean {
  if (a.pitch.sports.length && b.pitch.sports.length && !a.pitch.sports.some((s) => b.pitch.sports.includes(s))) return false;
  const [first, second] = [a, b].map((s) => (s.area ? s.pitch.ring : ringOf(s.box)));
  const least = Math.min(Math.abs(signedArea(first!)), Math.abs(signedArea(second!)));
  // (of two areas without a rectangle about)
  return (b.area ? areaIn(second!, a.box) : areaIn(first!, b.box)) > least / 2;
}

const cm = (v: number): number => Math.round(v * 100) / 100;
const number = (id: string): number => Number(id.slice(1));
const size = (s: Shape): number => s.box.half[0] * s.box.half[1];

/** The pitches of one tile: those whose middle is in it. */
export function placePitches(src: PitchSources): { objects: MapObject[]; counts: PitchCounts } {
  const { rect, origin } = src;
  const inside = ([e, n]: P): boolean => e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN;
  const counts: PitchCounts = { football: 0, others: 0, areas: 0, left: {} };
  const objects: MapObject[] = [];
  // the one that stays of two comes first: with a sport, with its lines, the larger one
  const shapes = src.pitches.flatMap((p) => shapeOf(p) ?? [])
    .sort((a, b) => Number(!a.pitch.sports.length) - Number(!b.pitch.sports.length) || Number(a.area) - Number(b.area) || Number(a.pitch.shape === 'area') - Number(b.pitch.shape === 'area') || size(b) - size(a) || number(a.pitch.osm) - number(b.pitch.osm));
  const rects = shapes.map((s) => pad(boundingRect([[ringOf(s.box)]]), FOOTBALL_FIELD.border));
  shapes.forEach((s, i) => {
    // (by the place as mapped: one that comes in at the edge of a tile stays in its tile)
    if (!inside(s.box.at)) return;
    const leave = (why: NoPitch): void => void (counts.left[why] = (counts.left[why] ?? 0) + 1);
    if (shapes.some((o, k) => k < i && rectsOverlap(rects[k]!, rects[i]!) && isDouble(o, s))) return leave('double');
    const { pitch, football } = s;
    let { box } = s;
    if (s.area) {
      const why = blocks(s, src);
      if (why) return leave(why);
    } else {
      const free = clear(box, football ? FOOTBALL_FIELD.border : 0, src);
      if (typeof free === 'string') return leave(free);
      if (football && !isField(free)) return leave('on-road');
      box = free;
    }
    counts[s.area ? 'areas' : football ? 'football' : 'others']++;
    const known = pitch.surface === null ? undefined : SURFACES[pitch.surface];
    const guessed: NonNullable<MapObject['guessed']> = [...(football && !s.area && pitch.shape === 'area' ? (['length', 'width'] as const) : [])];
    const lawn = !known && pitch.surface === null && football && 2 * box.half[1] >= GRASS_WIDTH;
    if (lawn) guessed.push('surface');
    const surface = lawn ? 'grass' : known;
    objects.push({
      kind: PITCH_KIND,
      osm: pitch.osm,
      x: cm(box.at[0] - origin.e0),
      z: cm(origin.n0 - box.at[1]),
      // (rounded first: a pitch that runs north has 0, not π)
      heading: Number(((((Math.atan2(box.dir[0], box.dir[1]) + 2 * Math.PI) % Math.PI) * 1000) | 0) / 1000),
      ...(s.area ? { outline: pitch.ring.slice(0, -1).map(([e, n]): [number, number] => [cm(e - box.at[0]), cm(box.at[1] - n)]) } : { length: cm(2 * box.half[0]), width: cm(2 * box.half[1]) }),
      ...(pitch.sports.length ? { sports: pitch.sports } : {}),
      ...(surface ? { surface } : {}),
      ...(guessed.length ? { guessed } : {}),
    });
  });
  return { objects, counts };
}

const WHY: Readonly<Record<NoPitch, string>> = { 'on-road': 'on a road', 'in-building': 'in a building', double: 'over another one' };

/** The counts of several tiles in words, for the build log. */
export function pitchesLine(list: readonly PitchCounts[]): string | undefined {
  const sum = (f: (c: PitchCounts) => number): number => list.reduce((s, c) => s + f(c), 0);
  const why = (Object.keys(WHY) as NoPitch[]).map((k) => [k, sum((c) => c.left[k] ?? 0)] as const).filter(([, n]) => n);
  const [football, others, areas] = [sum((c) => c.football), sum((c) => c.others), sum((c) => c.areas)];
  if (!football && !others && !areas && !why.length) return undefined;
  return `objects: ${football} football pitches, ${others} other sports pitches, ${areas} sports areas without a place for lines${why.length ? `; left out: ${why.map(([k, n]) => `${n} ${WHY[k]}`).join(', ')}` : ''}`;
}
