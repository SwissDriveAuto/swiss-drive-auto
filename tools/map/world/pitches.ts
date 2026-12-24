/**
 * The mapped sports pitches (tools/osm-additions/pitches.ts) in their place on the drawn map: the rectangle between the
 * lines, or only an area where there is no place for lines, and the fences of the courts. See tools/map/README.md,
 * "Sports pitches".
 *
 * A pitch lies on the terrain as it is, never on a drawn road or in a building: a side that is a little too long comes
 * in, and what still does not fit is left out.
 */
import { pointInPolygon } from '../../house/geometry.ts';
import { areaIn, boxOf, crosses, inFrame, left, overlap, plus, ringOf, type Box } from '../../lib/box.ts';
import { boundingRect, pad, rectsOverlap, signedArea, type Polygon, type Rect } from '../../lib/geometry.ts';
import { distance, footOf, type P } from '../../lib/polyline.ts';
import { lengthOf } from '../../osm-additions/fences.ts';
import type { MappedPitch, MappedPitchFence } from '../../osm-additions/format.ts';
import { RECTANGLE } from '../../osm-additions/pitches.ts';
import type { NetLine } from '../road-network.ts';
import { fencePieces } from './airport-fence.ts';
import { FIELD_HOCKEY, FIXED_COURTS, groundOf, isRinkSport, isSkatepark, LARGEST_RINK, MULTI, type FixedCourt, type Ground } from './courts.ts';
import { FOOTBALL, FOOTBALL_FIELD, PITCH_FENCE_KIND, PITCH_KIND, type MapObject, type PitchSurface } from './objects-format.ts';

/** Two pitches farther apart have nothing to do with each other, m: more than the diagonal of the largest one. */
export const PITCH_REACH = 150;
/** Between the edge of a football pitch or a court as OpenStreetMap has it and its lines, m: a share of its width, and the most (the median of some 370 pitches that swissTLM3D has too). */
const EDGE = { share: 0.05, most: 2.5 } as const;
/** A side comes in by at most this share of the width, and at most this far, m. */
const COMES_IN = { share: 0.15, most: 5 } as const;
/** Between a pitch and a road, m. */
const ROAD_CLEAR = 0.4;
/** The steps in which the edges of roads and buildings are looked at, m. */
const STEP = 0.5;
/** An untagged football pitch at least this wide has grass (19 of 20 that say it are green; of the smaller ones only half), m. */
const GRASS_WIDTH = 30;
/** An untagged court for several sports at most this large has a hard floor (more than 8 of 10 that say it; the larger ones are mostly lawns), m. */
const HARD_SIZE = { length: 50, width: 31 } as const;
/** The floor goes on beyond the lines of a court by this, m, where the rules or the map say nothing else. */
const COURT_BORDER = 1.5;
/** A place that is no more than this larger than the lines of its court is mapped along them, m. */
const AT_LINES = 2.5;
/** Two places share ground when this share of the smaller one lies on the other. */
const SHARES = 0.1;
/** A fence of courts without a mapped height is this high, m: the middle of those that say it. */
const FENCE_HEIGHT = 4;

const SURFACES: Readonly<Record<string, PitchSurface>> = {
  grass: 'grass', artificial_turf: 'artificial',
  asphalt: 'asphalt', concrete: 'concrete', 'concrete:plates': 'concrete', paved: 'asphalt', paving_stones: 'asphalt',
  tartan: 'tartan', rubber: 'tartan', acrylic: 'tartan', plastic: 'tartan', hard: 'tartan', synthetic: 'tartan', green_set: 'tartan',
  clay: 'clay', sand: 'sand',
  ice: 'ice',
  gravel: 'gravel', fine_gravel: 'gravel', compacted: 'gravel', ground: 'gravel', dirt: 'gravel', earth: 'gravel', unpaved: 'gravel',
};

/** What a tag `surface` means here, if anything. */
export const surfaceOfTag = (tag: string): PitchSurface | undefined => SURFACES[tag];

/** Why a pitch is not on the map. */
type NoPitch = 'on-road' | 'in-building' | 'double';

export interface PitchCounts {
  /** On the map: football pitches with their lines, courts, other pitches with a place for lines, and areas without. */
  football: number;
  courts: number;
  others: number;
  areas: number;
  /** The fences, m. */
  fences: number;
  left: Partial<Record<NoPitch, number>>;
}

export interface PitchSources {
  /** The tile, whose west and south edges belong to it. */
  rect: Rect;
  origin: { e0: number; n0: number };
  /** Those in the tile and `PITCH_REACH` around it. */
  pitches: readonly MappedPitch[];
  fences?: readonly MappedPitchFence[];
  /** The drawn roads near them. */
  lines: readonly NetLine[];
  buildings: readonly Polygon[];
}

/** A pitch before the map around it is asked. */
interface Shape {
  pitch: MappedPitch;
  ground: Ground;
  surface: PitchSurface | undefined;
  guessed: NonNullable<MapObject['guessed']>;
  /** The rectangle between the lines, or round the area when there is no place for lines. */
  box: Box;
  /** How far the floor goes on beyond it, m; `most`: at most, as far as there is room. */
  border: number;
  most: boolean;
  /** Only an area. */
  area: boolean;
}

/** What a pitch of this size is made of, and whether that is a guess. */
function surfaceOf({ sports, surface }: MappedPitch, length: number, width: number): { surface: PitchSurface | undefined; guess: boolean } {
  // ("sand" on a tennis court is the red clay, "Sandplatz" in German; bare earth is the same)
  const known = surface === null ? undefined : sports.includes('tennis') && ['sand', 'dirt', 'ground', 'earth'].includes(surface) ? 'clay' : SURFACES[surface];
  if (known || surface !== null) return { surface: known, guess: false };
  // the most common one of those that say it, in the whole country (courts for basketball or several sports are as often of
  // asphalt as of red plastic: grey is the one that looks less wrong)
  const guess = ((): PitchSurface | undefined => {
    if (sports.includes(FOOTBALL) && width >= GRASS_WIDTH) return 'grass';
    if (sports.includes('beachvolleyball')) return 'sand';
    if (sports.includes('handball')) return 'tartan';
    if (sports.some(isRinkSport) || (sports.includes(FIELD_HOCKEY) && length <= LARGEST_RINK.length + 5) || isSkatepark(sports)) return 'asphalt';
    if (sports.includes('basketball') || (sports.includes(MULTI) && length <= HARD_SIZE.length && width <= HARD_SIZE.width)) return 'asphalt';
    return sports.includes('tennis') ? 'clay' : undefined;
  })();
  return { surface: guess, guess: !!guess };
}

/** The one court of fixed size that a place is for, when it is mapped along the lines of it. */
function courtAtLines(ground: Ground, [l, w]: Box['half']): (typeof FIXED_COURTS)[FixedCourt] | undefined {
  const only = ground.sort === 'court' && ground.courts.length === 1 ? ground.courts[0]! : undefined;
  const court = only && only in FIXED_COURTS ? FIXED_COURTS[only as FixedCourt] : undefined;
  return court && 2 * l <= court.length + AT_LINES && 2 * w <= court.width + AT_LINES ? court : undefined;
}

function shapeOf(pitch: MappedPitch): Shape | undefined {
  const round = boxOf(pitch.ring);
  if (!round) return undefined;
  const [l, w] = round.half;
  const { surface, guess } = surfaceOf(pitch, 2 * l, 2 * w);
  const share = Math.min(EDGE.most, 2 * w * EDGE.share);
  const ground = groundOf(pitch.sports, surface, 2 * (w - (pitch.shape === 'area' ? share : 0)));
  const atLines = courtAtLines(ground, round.half);
  // (a rink is mapped along its boards)
  const rink = ground.sort === 'court' && ground.courts[0] === 'hockey';
  const edge = ground.sort !== 'other' && pitch.shape === 'area' && !atLines && !rink ? share : 0;
  const box: Box = { ...round, half: [l - edge, w - edge] };
  const fills = pitch.shape === 'lines' || Math.abs(signedArea(pitch.ring)) >= RECTANGLE * 4 * l * w;
  const base = { pitch, ground, surface, guessed: guess ? (['surface'] as const).slice() : [] };
  if (!fills || (ground.sort === 'pitch' && !isField(box))) return { ...base, box: round, border: 0, most: false, area: true };
  const border = ground.sort === 'pitch' ? FOOTBALL_FIELD.border : ground.sort === 'other' || rink ? 0 : edge || (atLines?.free ?? COURT_BORDER);
  return { ...base, guessed: [...(edge ? (['length', 'width'] as const) : []), ...base.guessed], box, border, most: ground.sort === 'court' && !edge, area: false };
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

const outlineOf = (s: Shape): [number, number][] => (s.area ? s.pitch.ring : ringOf(s.box));
const areaOf = (s: Shape): number => Math.abs(signedArea(outlineOf(s)));

/** The share of the smaller one of two places that lies on the other (of two areas without a rectangle about). */
const shared = (a: Shape, b: Shape): number => (b.area ? areaIn(outlineOf(b), a.box) : areaIn(outlineOf(a), b.box)) / Math.min(areaOf(a), areaOf(b));

/** Whether two pitches are one place: they have a sport in common, or one of them has none, and the smaller one lies on the other by more than half. */
const isDouble = (a: Shape, b: Shape): boolean => (!a.pitch.sports.length || !b.pitch.sports.length || a.pitch.sports.some((s) => b.pitch.sports.includes(s))) && shared(a, b) > 0.5;

const cm = (v: number): number => Math.round(v * 100) / 100;
const number = (id: string): number => Number(id.slice(1));

/** The places for several sports, without the sport of a smaller court that is mapped on it: that one says where it is. */
function withoutMapped(pitches: readonly MappedPitch[]): MappedPitch[] {
  const all = pitches.map((pitch) => ({ pitch, shape: shapeOf(pitch) }));
  return all.map(({ pitch, shape }) => {
    if (!shape || shape.ground.sort !== 'court' || !pitch.sports.includes(MULTI)) return pitch;
    const own = new Set(all.flatMap((o) => (o.shape && o.pitch !== pitch && !o.pitch.sports.includes(MULTI) && o.shape.ground.sort !== 'other' && areaOf(o.shape) < areaOf(shape) && overlap(o.shape.box, shape.box) && shared(o.shape, shape) > 0.5 ? o.pitch.sports : [])));
    return own.has(FOOTBALL) || own.has('basketball') ? { ...pitch, sports: [...pitch.sports.filter((s) => s !== MULTI), ...[FOOTBALL, 'basketball'].filter((s) => !own.has(s) && !pitch.sports.includes(s))] } : pitch;
  });
}

const RANK = { pitch: 0, court: 1, other: 2 } as const;

/** The pitches and the fences of one tile: those whose middle is in it. */
export function placePitches(src: PitchSources): { objects: MapObject[]; counts: PitchCounts } {
  const { rect, origin } = src;
  const inside = ([e, n]: P): boolean => e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN;
  const counts: PitchCounts = { football: 0, courts: 0, others: 0, areas: 0, fences: 0, left: {} };
  const objects: MapObject[] = [];
  // the one that stays of two comes first: with a sport, football before courts, with its lines, of two football pitches
  // the larger one and else the smaller one, which can be one court of several
  const shapes = withoutMapped(src.pitches).flatMap((p) => shapeOf(p) ?? [])
    .sort((a, b) => Number(!a.pitch.sports.length) - Number(!b.pitch.sports.length) || RANK[a.ground.sort] - RANK[b.ground.sort] || Number(a.area) - Number(b.area) || Number(a.pitch.shape === 'area') - Number(b.pitch.shape === 'area') || (a.ground.sort === 'pitch' ? areaOf(b) - areaOf(a) : areaOf(a) - areaOf(b)) || number(a.pitch.osm) - number(b.pitch.osm));
  const rects = shapes.map((s) => pad(boundingRect([[ringOf(s.box)]]), FOOTBALL_FIELD.border));
  const near = (i: number): number[] => shapes.flatMap((_, k) => (k !== i && rectsOverlap(rects[k]!, rects[i]!) ? [k] : []));

  /** Each place on the map, or why it is not there. */
  const settled = new Map<number, Shape | NoPitch>();
  const settle = (i: number): Shape | NoPitch => {
    const known = settled.get(i);
    if (known) return known;
    const s = shapes[i]!;
    const place = (): Shape | NoPitch => {
      if (near(i).some((k) => k < i && isDouble(shapes[k]!, s))) return 'double';
      if (s.area) return blocks(s, src) ?? s;
      let { border } = s;
      if (s.most) {
        /** Nothing is in the way of a floor that is this much larger. */
        const room = (more: number): boolean => {
          const floor: Box = { ...s.box, half: [s.box.half[0] + more, s.box.half[1] + more] };
          return !spotsAt(floor, src).length && !near(i).some((k) => shapes[k]!.surface !== s.surface && !overlap(shapes[k]!.box, s.box) && overlap(shapes[k]!.box, floor));
        };
        border = [border, border / 2, border / 4].find(room) ?? 0;
      }
      const box = clear(s.box, border, src);
      if (typeof box === 'string') return box;
      return s.ground.sort === 'pitch' && !isField(box) ? 'on-road' : { ...s, box, border };
    };
    const out = place();
    settled.set(i, out);
    return out;
  };

  /** Which of two places on the same ground has the floor: a pitch or a court before other sports, of two courts the larger one, of two others the smaller one. */
  const floorFirst = (a: Shape, b: Shape): boolean => {
    if (a.ground.sort !== b.ground.sort) return RANK[a.ground.sort] < RANK[b.ground.sort];
    const by = areaOf(a) - areaOf(b) || number(b.pitch.osm) - number(a.pitch.osm);
    return a.ground.sort === 'other' ? by < 0 : by > 0;
  };

  shapes.forEach((mapped, i) => {
    // (by the place as mapped: one that comes in at the edge of a tile stays in its tile)
    if (!inside(mapped.box.at)) return;
    const s = settle(i);
    if (typeof s === 'string') return void (counts.left[s] = (counts.left[s] ?? 0) + 1);
    const { pitch, box, ground } = s;
    counts[s.area ? 'areas' : ({ pitch: 'football', court: 'courts', other: 'others' } as const)[ground.sort]]++;
    // two floors would flicker through each other (but not two of the same colour, and only grass has stripes)
    const covered = s.surface && near(i).map(settle).some((o) => typeof o !== 'string' && o.surface && (o.surface !== s.surface || s.surface === 'grass') && floorFirst(o, s) && shared(o, s) > SHARES);
    const surface = covered ? undefined : s.surface;
    const guessed = covered ? s.guessed.filter((g) => g !== 'surface') : s.guessed;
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
      ...(ground.sort === 'court' && !s.area ? { border: cm(s.border) } : {}),
      ...(pitch.hoops === null ? {} : { hoops: pitch.hoops }),
      ...(guessed.length ? { guessed } : {}),
    });
  });

  for (const { osm, height, line } of src.fences ?? []) {
    const around = boundingRect([[line.map(([e, n]): [number, number] => [e, n])]]);
    const at: P = [(around.minE + around.maxE) / 2, (around.minN + around.maxN) / 2];
    if (!inside(at)) continue;
    const pieces = fencePieces(line, src.lines, pad(around, 2));
    if (!pieces.length) continue;
    counts.fences += pieces.reduce((sum, p) => sum + lengthOf(p), 0);
    objects.push({ kind: PITCH_FENCE_KIND, osm, x: cm(at[0] - origin.e0), z: cm(origin.n0 - at[1]), height: height ?? FENCE_HEIGHT, paths: pieces.map((p) => p.flatMap(([e, n]) => [cm(e - at[0]), cm(at[1] - n)])), ...(height === null ? { guessed: ['height'] } : {}) });
  }
  return { objects, counts };
}

const WHY: Readonly<Record<NoPitch, string>> = { 'on-road': 'on a road', 'in-building': 'in a building', double: 'over another one' };

/** The counts of several tiles in words, for the build log. */
export function pitchesLine(list: readonly PitchCounts[]): string | undefined {
  const sum = (f: (c: PitchCounts) => number): number => list.reduce((s, c) => s + f(c), 0);
  const why = (Object.keys(WHY) as NoPitch[]).map((k) => [k, sum((c) => c.left[k] ?? 0)] as const).filter(([, n]) => n);
  const [football, courts, others, areas, fences] = (['football', 'courts', 'others', 'areas', 'fences'] as const).map((k) => sum((c) => c[k])) as [number, number, number, number, number];
  if (!football && !courts && !others && !areas && !fences && !why.length) return undefined;
  return `objects: ${football} football pitches, ${courts} courts with ${Math.round(fences)} m of fences, ${others} other sports pitches, ${areas} sports areas without a place for lines${why.length ? `; left out: ${why.map(([k, n]) => `${n} ${WHY[k]}`).join(', ')}` : ''}`;
}
