/**
 * The rules for the field `garage` of `object.json` (garage-format.ts): first each number (garage-fields.ts), then what
 * they mean together, on the garage that the engine would build. What no check can see: the real ground, the streets and the walls there.
 * Browser-safe.
 */
import type { Vec2 } from '../house/types.ts';
import { areaOf, clip, dropOf, flightsOf, hasLevelWay, insideRings, LANDING, landingOf, MAX_EDGES, MAX_LAMPS, MAX_WALLS, onCircle, openingsOf, openLength, outlinesOf, RAIL, ringOf, ROUND_STRAIGHT, SLAB, spiralOf, stairFrame, STREET, type Garage, type GarageFloor, type InnerRamp, type LevelWay, type RoundRamp, type Stair, type StraightRamp } from '../../viewer/src/garage.ts';
import { garageOf } from '../../viewer/src/object-garage.ts';
import { checkFields, type Bad } from './garage-fields.ts';
import { GARAGE_LIMITS as MAX, WAY_SHAPES, type ObjectGarage } from './garage-format.ts';
import { isNum, isObj, type Rule } from './report.ts';
import { HEIGHTS, isCollisionShape, type CollisionShape } from './standard.ts';

type Fields = Record<string, unknown>;
type Range = readonly [min: number, max: number];

/** Steps along an arc, degrees. */
const ARC = 5;
/** So many degrees at the end of the way in of a round ramp have a wall. */
const WALLED = 6;
/** A gap or an overlap that nobody sees, m. */
const TINY = 0.05;

const m = (v: number): string => `${+v.toFixed(2)} m`;
const percent = (v: number): string => `${Math.round(v * 1000) / 10} %`;

export function checkGarage(o: Fields, report: (rule: Rule, field: string, problem: string, fix: string) => void): void {
  const bad: Bad = (field, problem, fix) => report('garage', field ? `garage.${field}` : 'garage', problem, fix);
  checkOwner(o, bad);
  // (what the numbers mean together makes sense only when each is right)
  if (checkFields(o.garage, bad)) checkMeaning(o, o.garage as ObjectGarage, bad);
}

/** Who can have a garage, and where. */
function checkOwner(o: Fields, bad: Bad): void {
  if (o.kind !== 'landmark' && o.kind !== 'structure') return bad('', 'only a landmark or a structure has a garage', 'Remove "garage", or write "kind": "landmark" when it is a building.');
  if (o.real !== true) return bad('', 'an invented object has no garage', 'Remove "garage", or write "real": true when the garage really is there.');
  if (!isObj(o.place)) return bad('', 'a garage needs a place', 'Add "place" with Swiss coordinates and a "height", or remove "garage".');
  if (o.place.map !== 'lv95') return bad('', 'a garage is only possible on maps with Swiss coordinates', 'Remove "garage". It can come back in a new version of the object when the maps of other countries have garages.');
  if (!isNum(o.place.height, ...HEIGHTS)) bad('', 'a garage needs a fixed height', 'Add "height" to "place": the metres above the sea (LN02) of the height 0 of the object. Without it the garage would move with the ground of the map.');
}

// ---------------------------------------------------------------- what they mean together

/** A room in the garage: what it covers, and from which height to which, m below the ground (downwards positive). */
interface Room {
  ring: Vec2[];
  low: number;
  high: number;
  what: string;
  /** On a way down: `low` and `high` where this ring lies in the room. */
  along?: (ring: readonly Vec2[]) => Pick<Room, 'low' | 'high'>;
}

function checkMeaning(o: Fields, garage: ObjectGarage, bad: Bad): void {
  const known = { ...garage, ways: garage.ways.filter((w) => (WAY_SHAPES as readonly unknown[]).includes(w.shape)) };
  /** Where a way is in the list of the file. */
  const wayAt = known.ways.map((w) => `ways[${garage.ways.indexOf(w)}]`);
  // in the frame of the object, and with depths below the ground over the garage
  const g = garageOf('garage', known, { at: [0, 0], heading: 180, height: 0 });
  const rings = g.floors.map((f) => ringOf(f.outline));
  if (!checkFloors(g, garage.ground ?? 0, rings, bad)) return;
  const stairs = g.stairs ?? [];
  const boxes = stairs.map(boxOf);
  g.floors.forEach((f, i) => checkRows(f, i, rings[i]!, boxes, bad));
  const inner = g.inner ?? [];
  // (the numbers of its floor and of the one above)
  const touches = (r: InnerRamp, floor: number): boolean => r.floor === floor || r.floor === floor + 1;
  /** What stands on each floor, where no car can wait or turn. */
  const busy = g.floors.map((f, i) => [...boxes, ...(f.rows ?? []).map(rowBox), ...inner.filter((r) => touches(r, i)).map(innerBox)]);
  stairs.forEach((s, i) => checkStair(g, s, `stairs[${i}]`, rings, boxes, i, g.floors.map((_, floor) => [...boxes, ...inner.filter((r) => touches(r, floor)).map(innerBox)]), bad));
  if (inner.map((r, i) => checkInner(g, r, `ramps[${i}]`, rings, boxes, bad)).includes(false)) return;

  const discs = g.ramps.map((r) => (r.kind === 'round' ? circle(r.around, r.outside) : stripe(r, 0, lengthOf(r))));
  const ways = g.ramps.map((r, i) => (r.kind === 'round' ? checkRound(g, r, wayAt[i]!, rings, boxes, busy, bad) : checkStraight(g, r, wayAt[i]!, rings, boxes, busy, bad)));
  if (ways.includes(false)) return;
  discs.forEach((d, i) => discs.slice(0, i).forEach((e, k) => {
    if (overlap(d, e)) bad(wayAt[i]!, `it lies in the same place as ${wayAt[k]}`, 'Move one of them: each way in needs its own room.');
  }));
  // (a way in of an unknown shape could lead there)
  if (known.ways.length === garage.ways.length) reachedFloors(g, rings, g.floors.map((_, i) => [...boxes, ...inner.filter((r) => touches(r, i)).map(innerBox)])).forEach((there, i) => {
    if (there) return;
    if (inner.some((r) => touches(r, i))) bad(`floors[${i}]`, 'no vehicle can reach this floor: the ramp to it stands in the way, or the stairs do', `Leave a lane of ${MAX.lane} m in the hall from the way in to the beginning of the ramp: beside its low walls, the stairs and the walls of the hall.`);
    else bad(`floors[${i}]`, 'no vehicle can reach this floor', 'Add a way in or a ramp that leads to it, or remove the floor.');
  });

  const openings = openingsOf(g);
  const edges = openings.flat().length;
  if (edges > MAX_EDGES) bad('ways', `the openings in the ground have ${edges} edges, at most ${MAX_EDGES} are possible`, 'Use fewer ways in or stairs. A round ramp takes about 70, a straight ramp and a stair 4 each.');
  if (hasLevelWay(g)) {
    const corners = outlinesOf(g).rings.flat().length;
    if (corners > MAX_WALLS) bad('floors', `with a level way in, the outlines of the halls have at most ${MAX_WALLS} corners together, and these have ${corners}`, `Use fewer corners and arcs (an arc counts a corner for each ${ARC} degrees), or the same outline for more floors: it counts once.`);
  }
  const lamps = g.floors.reduce((sum, f) => sum + (f.lamps?.length ?? 0), 0);
  if (lamps > MAX_LAMPS) bad('floors', `they have ${lamps} rows of lamps together, at most ${MAX_LAMPS} are possible`, 'Use fewer rows: one over each lane is enough.');

  const all = [...rings, ...openings].flat();
  const box = boundsOf(all);
  const side = Math.max(box.x[1] - box.x[0], box.y[1] - box.y[0]);
  if (side > MAX.side) bad('', `it is ${m(side)} long, more than ${MAX.side} m`, 'Look at the numbers: they are metres.');
  const away = Math.hypot(...all.reduce<Vec2>((best, p) => (Math.hypot(...toObject(g, p)) < Math.hypot(...best) ? toObject(g, p) : best), [Infinity, Infinity]));
  if (away > MAX.away && !insideRings(rings.slice(0, 1), ...toGarage(g, [0, 0]))) bad('', `it is ${m(away)} away from the middle of the object, more than ${MAX.away} m`, 'A garage lies at its building. Write the points from the origin of the model, not from the corner of a plan, or use "at".');
  g.noWalls?.forEach((ring, i) => {
    if (ring.some(([x, y]) => x < box.x[0] - MAX.noWallsOver || x > box.x[1] + MAX.noWallsOver || y < box.y[0] - MAX.noWallsOver || y > box.y[1] + MAX.noWallsOver)) bad(`noWalls[${i}]`, `it reaches more than ${MAX.noWallsOver} m over the garage`, 'Name only the walls of the garage itself. The walls of the houses beside it stay.');
  });
  checkSolid(o, g, rings, stairs, wayAt, garage.ground ?? 0, bad);
}

/** So near to a wall the middle of a car comes, m, and the steps in which a way through a hall is looked for. */
const BESIDE = 1;
const STEP = 0.5;

/** For each floor, whether a car gets to it: from a way in through the halls to the ends of the ramps between them. `solid`: what stands on each floor. */
function reachedFloors(g: Garage, rings: readonly Vec2[][], solid: readonly Vec2[][][]): boolean[] {
  const starts: Vec2[][] = g.floors.map(() => []);
  for (const r of g.ramps) {
    if (r.kind !== 'round') starts[r.floor]!.push(onLine(r, lengthOf(r) + MAX.foot / 2));
    else g.floors.forEach((_, i) => {
      const [from, to] = landingOf(r, i);
      for (let a = from; a <= to; a += ARC) starts[i]!.push(onCircle(r.around, r.outside + MAX.lane / 2, a));
    });
  }
  const ramps = (g.inner ?? []).map((r) => ({ floor: r.floor, top: onLine(r, -MAX.foot / 2), foot: onLine(r, lengthOf(r) + MAX.foot / 2) }));
  const been = g.floors.map(() => new Set<string>());
  /** Goes through the hall from these places, and on along the ramps that it finds. */
  const go = (floor: number, from: readonly Vec2[]): void => {
    const walls = [rings[floor]!, ...solid[floor]!].flatMap((ring) => ring.map((p, i) => [p, ring[(i + 1) % ring.length]!] as const));
    const free = (p: Vec2): boolean => insideRings([rings[floor]!], ...p) && !solid[floor]!.some((b) => insideRings([b], ...p)) && walls.every(([a, b]) => toLine(p, a, b) >= BESIDE);
    const open = from.map(([x, y]): Vec2 => [Math.round(x / STEP), Math.round(y / STEP)]);
    const next: { floor: number; at: Vec2 }[] = [];
    const found = new Set<object>();
    while (open.length) {
      const [i, k] = open.pop()!;
      const p: Vec2 = [i * STEP, k * STEP];
      if (been[floor]!.has(`${i},${k}`) || !free(p)) continue;
      been[floor]!.add(`${i},${k}`);
      open.push([i + 1, k], [i - 1, k], [i, k + 1], [i, k - 1]);
      for (const r of ramps) {
        const down = r.floor === floor + 1;
        if (found.has(r) || (!down && r.floor !== floor) || Math.hypot(p[0] - (down ? r.top : r.foot)[0], p[1] - (down ? r.top : r.foot)[1]) > 1) continue;
        found.add(r);
        next.push(down ? { floor: floor + 1, at: r.foot } : { floor: floor - 1, at: r.top });
      }
    }
    for (const n of next) go(n.floor, around(n.at));
  };
  // (without ramps inside there is nothing to look for)
  if (ramps.length) starts.forEach((s, i) => go(i, s.flatMap(around)));
  return g.floors.map((_, i) => starts[i]!.length > 0 || been[i]!.size > 0);
}

/** A place and those next to it: the steps do not hit the middle of a narrow lane. */
const around = ([x, y]: Vec2): Vec2[] => [[x, y], [x + STEP / 2, y], [x - STEP / 2, y], [x, y + STEP / 2], [x, y - STEP / 2]];
/** The middle of a ramp, so far after its top. */
const onLine = ({ from, to }: { from: Vec2; to: Vec2 }, s: number): Vec2 => {
  const length = lengthOf({ from, to });
  return [from[0] + ((to[0] - from[0]) * s) / length, from[1] + ((to[1] - from[1]) * s) / length];
};
/** How far a point is from the line between two others. */
const toLine = ([x, y]: Vec2, a: Vec2, b: Vec2): number => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y);
};

function checkFloors(g: Garage, ground: number, rings: readonly Vec2[][], bad: Bad): boolean {
  let good = true;
  const no: Bad = (...finding) => {
    good = false;
    bad(...finding);
  };
  g.floors.forEach((f, i) => {
    const where = `floors[${i}]`;
    const ring = rings[i]!;
    if (ring.length > MAX.points) return no(`${where}.outline`, `its arcs give ${ring.length} points, at most ${MAX.points} are possible`, 'Use fewer arcs.');
    if (crossesItself(ring)) return no(`${where}.outline`, 'the line around the hall crosses itself', 'Write the corners one after the other around the hall. An arc goes from "from" to "to": turn the two around when it runs the wrong way.');
    if (ring.length < 3 || Math.abs(areaOf(ring)) < MAX.area) return no(`${where}.outline`, `the hall is smaller than ${MAX.area} m²`, 'Write the corners around the whole hall, in metres.');
    if (f.depth > MAX.depth) no(`${where}.depth`, `the floor is ${m(f.depth)} below the ground, more than ${MAX.depth} m`, 'Write how deep it lies below the height 0 of the object, in metres.');
    const over = i ? g.floors[i - 1]!.depth + SLAB : STREET;
    const ceiling = f.depth - f.clear;
    if (ceiling < over - 1e-6)
      no(`${where}.depth`, i ? `its ceiling is less than ${SLAB} m below the floor above it` : `its ceiling is less than ${STREET} m below the ground`, `The floors go from the highest to the deepest. Here "depth" is at least ${+(over + f.clear - ground).toFixed(2)} with this free height${i ? '' : ', or "ground" is higher: it says how high the ground over the garage is'}.`);
    const { y } = boundsOf(ring);
    for (const lamp of f.lamps ?? []) if (lamp <= y[0] || lamp >= y[1]) no(`${where}.lamps`, `the row at z = ${+(0 - lamp).toFixed(2)} is outside the hall`, 'Write the z of each row; it goes along x.');
  });
  return good;
}

function checkRows(f: GarageFloor, index: number, ring: readonly Vec2[], boxes: readonly Vec2[][], bad: Bad): void {
  (f.rows ?? []).forEach((r, i) => {
    const where = `floors[${index}].rows[${i}]`;
    const width = lengthOf(r) / r.count;
    if (width < MAX.placeWidth[0] || width > MAX.placeWidth[1]) bad(`${where}.count`, `each place would be ${m(width)} wide`, 'Divide the length of the line by the width of one place, about 2.5 m.');
    const box = rowBox(r);
    if (!isIn(box, ring)) bad(where, 'its places reach out of the hall', 'They lie to the left of the line, seen from above on the way from "from" to "to". Turn the two around when they lie on the wrong side.');
    if (boxes.some((b) => overlap(box, b))) bad(where, 'its places lie in the stairs', 'End the row before the stairs, or make two rows.');
  });
}

function checkStair(g: Garage, s: Stair, where: string, rings: readonly Vec2[][], boxes: readonly Vec2[][], index: number, before: readonly Vec2[][][], bad: Bad): void {
  const turn = stairFrame(s);
  const [width, length] = s.size;
  if (width / g.floors.length < MAX.flight) bad(`${where}.width`, `it has a flight for each floor beside the other, and each would be ${m(width / g.floors.length)} wide`, `Make it at least ${m(MAX.flight * g.floors.length)} wide.`);
  flightsOf(s, g.floors).forEach((f, i) => {
    const run = f.box[3] - f.box[1];
    const slope = (f.to - f.from) / run;
    if (slope > MAX.stairSlope) bad(`${where}.length`, `the steps to floors[${i}] are too steep: ${m(f.to - f.from)} down on ${m(run)}`, `Make it at least ${+(length - run + (f.to - f.from) / MAX.stairSlope + 0.005).toFixed(2)} long: each flight needs its steps and ${LANDING} m at an end that is not at the ground.`);
    // the door at the foot of the flight, and a step of room behind it
    const [y0, y1] = f.down === 1 ? [s.at[1] + length, s.at[1] + length + 1 + TINY] : [s.at[1] - 1 - TINY, s.at[1] - TINY];
    const middle = s.at[0] + width / 2;
    const door = rect(middle - 0.5, y0 + TINY, middle + 0.5, y1).map(turn);
    if (isIn(boxes[index]!, rings[i]!, TINY) && (!isIn(door, rings[i]!) || before[i]!.some((b) => overlap(door, b)))) bad(where, `its door to floors[${i}] has no room in front of it`, 'Leave 1 m free at both ends of the stairs: the doors are in the middle, for one floor at one end and for the next at the other.');
  });
  rings.forEach((ring, i) => {
    if (!isIn(boxes[index]!, ring, TINY)) bad(where, `it does not lie inside the hall of floors[${i}]`, 'Stairs stand in the hall and lead to every floor. Move them, or make the hall larger.');
  });
  if (boxes.slice(0, index).some((b) => overlap(b, boxes[index]!))) bad(where, 'it lies in other stairs', 'Move one of them.');
}

/** Whether a car gets down and up a straight ramp of this length to a floor. False: it is so short that nothing else can be said. */
function checkSlope(length: number, depth: number, clear: number, floor: number, where: string, bad: Bad): boolean {
  // (it is rounded at both ends)
  const run = length - 2 * ROUND_STRAIGHT;
  if (run <= 0 || depth / run > MAX.slope + 1e-6) {
    bad(where, `the ramp is too steep: ${m(depth)} down on ${m(length)}${run > 0 ? `, ${percent(depth / run)}` : ''}. At most ${percent(MAX.slope)} are possible`, `Make it at least ${m(Math.ceil((depth / MAX.slope + 2 * ROUND_STRAIGHT) * 100) / 100)} long: it is flat over the first and the last ${ROUND_STRAIGHT} m.`);
    if (run <= 0) return false;
  } else {
    const needed = MAX.footClear + (MAX.footSlope * depth) / run;
    if (clear < needed) bad(where, `a car hits the edge of the ceiling at the foot of the ramp: ${m(clear)} free height is not enough for a slope of ${percent(depth / run)}`, `Make the ramp longer, or "clear" of floors[${floor}] at least ${+(needed + 0.005).toFixed(2)}. When the real garage is lower, say so in the title of a source.`);
  }
  return true;
}

function checkInner(g: Garage, r: InnerRamp, where: string, rings: readonly Vec2[][], boxes: readonly Vec2[][], bad: Bad): boolean {
  const length = lengthOf(r);
  if (!checkSlope(length, dropOf(r, g.floors), g.floors[r.floor]!.clear, r.floor, where, bad)) return false;
  const box = innerBox(r);
  const ends = [{ i: r.floor - 1, room: stripe(r, -MAX.foot, 0), name: 'from' }, { i: r.floor, room: stripe(r, length, length + MAX.foot), name: 'to' }];
  for (const { i } of ends)
    if (!isIn(box, rings[i]!)) {
      bad(where, `the ramp does not lie inside the hall of floors[${i}]`, `It goes from floors[${r.floor - 1}] to floors[${r.floor}] and lies in both halls, with ${RAIL.thick} m for a low wall on each side. Move it, or make the hall larger.`);
      return false;
    }
  // (one sentence: when it stands in the wrong place, the others say nothing new)
  const no = (...finding: Parameters<Bad>): true => {
    bad(...finding);
    return true;
  };
  if (boxes.some((b) => overlap(box, b))) return no(where, 'the ramp goes through the stairs', 'Move one of them.');
  const at = ends.map((end) => ({ ...end, rows: (g.floors[end.i]!.rows ?? []).map(rowBox), others: (g.inner ?? []).filter((o) => o !== r && (o.floor === end.i || o.floor === end.i + 1)).map(innerBox) }));
  for (const { i, rows, others } of at) {
    if (rows.some((b) => overlap(box, b))) return no(where, `there are parking places of floors[${i}] in the ramp`, 'End the row before the ramp, or make two rows.');
    if (others.some((b) => overlap(box, b))) return no(where, `it lies in the same place as another ramp of floors[${i}]`, 'Move one of them: a ramp needs its room on both of its floors.');
  }
  for (const { i, room, name, rows, others } of at)
    if (!isIn(room, rings[i]!) || [...boxes, ...rows, ...others].some((b) => overlap(room, b))) return no(where, `a car has no room at "${name}", on floors[${i}]`, `Leave ${MAX.foot} m free in the hall ${name === 'from' ? 'before "from"' : 'behind "to"'}, as wide as the ramp: no wall, no stairs, no other ramp and no parking places.`);
  return true;
}

/** A ramp inside the halls with its low walls. */
const innerBox = (r: InnerRamp): Vec2[] => stripe({ ...r, width: r.width + 2 * RAIL.thick }, 0, lengthOf(r) + RAIL.thick);

/** False: it is so wrong that what it means together with the others says nothing. */
function checkStraight(g: Garage, r: StraightRamp | LevelWay, where: string, rings: readonly Vec2[][], boxes: readonly Vec2[][], busy: readonly Vec2[][][], bad: Bad): boolean {
  const ring = rings[r.floor]!;
  const length = lengthOf(r);
  const what = r.kind === 'level' ? 'way in' : 'ramp';
  if (r.kind === 'level') {
    if (length < MAX.level) bad(where, `the way in is only ${m(length)} long`, `Make it at least ${MAX.level} m long: it begins on the open ground, where that is as high as floors[${r.floor}], and ends at the edge of the hall.`);
  } else if (!checkSlope(length, g.floors[r.floor]!.depth, g.floors[r.floor]!.clear, r.floor, where, bad)) return false;
  const [ux, uy] = [(r.to[0] - r.from[0]) / length, (r.to[1] - r.from[1]) / length];
  const foot = ring.some((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    const edge = lengthOf({ from: p, to: q });
    const [ex, ey] = [(q[0] - p[0]) / edge, (q[1] - p[1]) / edge];
    const along = (r.to[0] - p[0]) * ex + (r.to[1] - p[1]) * ey;
    const across = (r.to[1] - p[1]) * ex - (r.to[0] - p[0]) * ey;
    return Math.abs(across) < TINY && Math.abs(ux * ex + uy * ey) < 0.03 && along - r.width / 2 > -1e-6 && along + r.width / 2 < edge + 1e-6;
  });
  if (!foot) {
    bad(where, `"to" is not at the edge of floors[${r.floor}]`, `A ${what} ends in the middle of its width on a straight side of the outline, at a right angle to it. The side is at least as wide as the ${what}.`);
    return false;
  }
  const own = stripe(r, 0, length);
  const through = rings.slice(0, r.floor + 1).findIndex((other) => overlap(own, other));
  if (through >= 0) {
    bad(where, `the ${what} goes through the hall of floors[${through}]`, `It lies outside of its hall and of the halls above it${r.kind === 'level' ? ', for it is open to the sky' : ''}, and touches its hall only at "to". Cut it out of the outline.`);
    return false;
  }
  if (boxes.some((b) => overlap(own, b))) bad(where, `the ${what} goes through the stairs`, 'Move one of them.');
  const room = stripe(r, length, length + MAX.foot);
  if (!isIn(room, ring) || busy[r.floor]!.some((b) => overlap(room, b))) bad(where, `a car has no room at the ${r.kind === 'level' ? 'end of the way in' : 'foot of the ramp'}`, `Leave ${MAX.foot} m free in the hall behind "to", as wide as the ${what}: no wall, no stairs and no parking places.`);
  return true;
}

function checkRound(g: Garage, r: RoundRamp, where: string, rings: readonly Vec2[][], boxes: readonly Vec2[][], busy: readonly Vec2[][][], bad: Bad): boolean {
  let good = true;
  const no: Bad = (...finding) => {
    good = false;
    bad(...finding);
  };
  const { around, core, divider, outside, top, street } = r;
  // (with one for all floors, each mistake in it is told once)
  const named = r.landings ? r.landings.map((l, i) => [`landings[${i}]`, l, 0] as const) : [['landing', r.landing, 0] as const];
  if (divider - core < MAX.roundLane || outside - divider < MAX.roundLane) no(where, `a lane is narrower than ${MAX.roundLane} m`, '"core", "divider" and "outside" are radii from the middle of the ramp, each larger than the one before by the width of a lane.');
  const inner = (core + divider) / 2;
  if (inner < MAX.innerRadius) no(where, `the inner lane is too narrow a turn: ${m(inner)} from the middle of the ramp`, `Make "core" and "divider" larger: the middle of the lane is at least ${MAX.innerRadius} m from the middle of the ramp.`);
  for (const [name, [from, to], walled] of [['top', top, WALLED] as const, ...named]) {
    const open = Math.max(0, ((to - from - walled) * Math.PI * outside) / 180);
    if (open < 2 * MAX.lane) no(`${where}.${name}`, `it is too short: a car does not get through ${m(open)}`, `Make it at least ${Math.ceil((360 * MAX.lane) / (Math.PI * outside)) + walled} degrees wide.`);
  }
  g.floors.reduce((above, f, i) => {
    const turn = landingOf(r, i)[0] + 360 - (i ? landingOf(r, i - 1)[1] : top[1]);
    const slope = turn > 0 ? (f.depth - above) / ((turn * Math.PI * inner) / 180) : Infinity;
    if (slope > MAX.slope) no(where, `the way down to floors[${i}] is too steep: ${m(f.depth - above)} on ${Math.max(0, Math.round(turn))} degrees${turn > 0 ? `, ${percent(slope)}` : ''}. At most ${percent(MAX.slope)} are possible in the inner lane`, i ? (r.landings ? `Let the landing of floors[${i}] begin later (a larger angle), or make the ramp larger.` : 'Make "landing" shorter or the ramp larger.') : 'The first turn goes from the end of "top" to the beginning of "landing", against the clock. Make it longer, or the ramp larger.');
    return f.depth;
  }, 0);
  if (street) {
    const away = -crossOf(street.from, street.to, around) / lengthOf(street);
    const angle = (Math.atan2(street.to[1] - street.from[1], street.to[0] - street.from[0]) * 180) / Math.PI;
    if (Math.abs(angle) > 5 || away < core || away > outside - 1 || street.from[0] > around[0] || street.to[0] < around[0]) no(`${where}.street`, 'the line of the street does not lie behind the middle of the ramp', 'It goes from the side -x to the side +x, on the side -z of the wall in the middle and inside the outer wall. When the street is on another side, turn the whole garage with "turn".');
    else if (top[0] < 90 || top[1] > 200) no(`${where}.top`, 'with a street, one drives in from it', 'Then "top" lies between 90 and 200 degrees, for example [100, 185].');
    else {
      // (the last degrees of the flat part have a wall already)
      const end = top[1] - WALLED;
      const along = (degrees: number): number => (degrees >= 180 ? -Infinity : away / Math.tan((degrees * Math.PI) / 180));
      const open = along(top[0]) - Math.max(along(end), -Math.sqrt(outside ** 2 - away ** 2));
      if (open < 2 * MAX.lane) no(`${where}.top`, `the ramp is open to the street over ${m(Math.max(0, open))} only`, `It needs ${2 * MAX.lane} m: begin "top" at a smaller angle or end it at a larger one, for example [100, 185].`);
    }
  }
  if (!good) return false;

  // the lanes go under each other, and under the closed part of the street
  const spiral = spiralOf(r, g.floors);
  for (let a = top[1] + 10; a <= spiral.end; a += ARC) {
    const depth = spiral.depthAt(a);
    // (the first turn has one ceiling with the street at its flat part)
    const first = a - 360 >= spiral.start && a - 360 < top[1] + 30;
    const above = a - 360 >= spiral.start ? Math.max(spiral.depthAt(a - 360) + SLAB, first ? STREET : 0) : 0;
    const closed = !!street && [core, inner, divider, (divider + outside) / 2, outside].some((radius) => crossOf(street.from, street.to, onCircle(around, radius, a)) > 0);
    const free = depth - Math.max(above, closed ? STREET : 0);
    const needed = closed || first ? MAX.edgeClear : MAX.clear[0];
    if ((closed || above) && free < needed - 1e-6) {
      no(where, `at ${Math.round(((a % 360) + 360) % 360)} degrees a lane has only ${m(Math.max(0, free))} free height under ${closed ? 'the street' : 'the turn above it'}`, `It needs ${m(needed)}. Let the ramp go down earlier (a smaller end of "top"), or make the floors deeper.`);
      break;
    }
  }
  const disc = circle(around, outside - 3 * TINY);
  rings.forEach((ring, i) => {
    const landing = landingOf(r, i);
    const angles = Array.from({ length: Math.floor((landing[1] - landing[0]) / ARC) + 1 }, (_, k) => landing[0] + k * ARC);
    if (overlap(disc, ring)) no(where, `the ramp lies in the hall of floors[${i}]`, `The outline of each floor goes around the ramp with an arc: { "around": [${around[0]}, ${+(0 - around[1]).toFixed(3)}], "radius": ${outside}, "from": …, "to": … }.`);
    // (a hall can end before the landing does: there is a wall then)
    else if (!angles.some((a) => insideRings([ring], ...onCircle(around, outside + 0.3, a)))) no(where, `floors[${i}] does not touch the ramp at its "landing"`, `Its outline needs an arc around the same point with the radius ${outside}, where the ramp is flat: between ${landing[0]} and ${landing[1]} degrees.${r.landings ? '' : ' When the halls lie on different sides of the ramp, write "landings" with one for each floor.'}`);
    else if (!angles.some((a) => insideRings([ring], ...onCircle(around, outside + TINY, a))) || ring.some((p) => isBeside(p, r, landing))) no(where, `floors[${i}] ends before the ramp: a wall stays between the two`, `The arc of its outline around the ramp needs the same "radius" as "outside": ${outside}.`);
    else {
      let [run, best] = [0, 0];
      for (const a of angles) {
        const p = onCircle(around, outside + MAX.lane, a);
        run = insideRings([ring], ...p) && insideRings([ring], ...onCircle(around, outside + 0.3, a)) && !busy[i]!.some((b) => insideRings([b], ...p)) ? run + 1 : 0;
        best = Math.max(best, run);
      }
      if ((best * ARC * Math.PI * outside) / 180 < 2 * MAX.lane) no(where, `a car has no room where the ramp meets floors[${i}]`, `Leave ${m(MAX.lane)} free in the hall before the ramp, over at least ${m(2 * MAX.lane)}: no wall, no stairs and no parking places.`);
    }
  });
  if (boxes.some((b) => overlap(circle(around, outside + (r.rim ?? 0)), b))) no(where, 'the ramp goes through the stairs', 'Move one of them. The rim counts too.');
  return good;
}

// ---------------------------------------------------------------- solid parts of the object

/**
 * Nothing of the object is solid in the garage: its next version can have the same garage with other solid parts, and a race
 * that goes through the garage must not break then.
 */
function checkSolid(o: Fields, g: Garage, rings: readonly Vec2[][], stairs: readonly Stair[], wayAt: readonly string[], ground: number, bad: Bad): void {
  const shapes = solidOf(o);
  if (!shapes.length) return;
  const rooms: Room[] = g.floors.map((f, i) => ({ ring: rings[i]!, low: f.depth, high: f.depth - f.clear, what: `the hall of floors[${i}]` }));
  g.ramps.forEach((r, i) => rooms.push(...(r.kind === 'round' ? roundRooms(g, r, wayAt[i]!) : r.kind === 'level' ? levelRooms(g, r, wayAt[i]!) : straightRooms(g, r, wayAt[i]!))));
  stairs.forEach((s, i) => {
    const turn = stairFrame(s);
    const [x0, y0, x1, y1] = flightsOf(s, g.floors)[0]!.box;
    rooms.push(
      { ring: boxOf(s), low: g.floors.at(-1)!.depth, high: STREET, what: `stairs[${i}]` },
      { ring: rect(x0, y0, x1, y1).map(turn), low: STREET, high: -MAX.over, what: `stairs[${i}]` },
      { ring: rect(x0, y0 - MAX.beforeStair, x1, y0).map(turn), low: 0, high: -MAX.over, what: `the ${MAX.beforeStair} m in front of stairs[${i}]` },
    );
  });
  for (const { shape, where } of shapes) {
    const corners: Vec2[] = shape.shape === 'cylinder' ? circle([shape.at[0], 0 - shape.at[1]], shape.radius) : boxAround([shape.at[0], 0 - shape.at[1]], shrunk(shape.width), shrunk(shape.length));
    const ring = corners.map((p) => toGarage(g, p));
    const [high, low] = [ground - shape.height, ground - (shape.shape === 'ramp' ? Math.min(0, shape.low) : 0)];
    const room = rooms.find((r) => {
      if (high >= r.low - TINY || low <= r.high + TINY || !overlap(ring, r.ring)) return false;
      const there = r.along?.(ring);
      return !there || (high < there.low - TINY && low > there.high + TINY);
    });
    if (room) bad('', `the solid part ${where} of the object stands in ${room.what}`, `Leave the garage free of "collision": the halls, the stairs, and ${MAX.over} m over the ramps. Make it smaller or lower, or cut it into parts around the garage. Pillars of the garage itself belong into "rows".`);
  }
}

/** A little smaller, so that it may touch a room; what is thin stays. */
const shrunk = (size: number): number => Math.max(size - 2 * TINY, Math.min(size, 0.02));

function solidOf({ collision, size }: Fields): { shape: CollisionShape; where: string }[] {
  if (collision === 'box' && isObj(size)) {
    const shape = { shape: 'box', at: [0, 0], ...size };
    return isCollisionShape(shape) ? [{ shape, where: '"collision": "box"' }] : [];
  }
  return Array.isArray(collision) ? collision.flatMap((shape: unknown, i) => (isCollisionShape(shape) ? [{ shape, where: `collision[${i}]` }] : [])) : [];
}

function levelRooms(g: Garage, r: LevelWay, name: string): Room[] {
  const low = g.floors[r.floor]!.depth;
  const high = low - MAX.over;
  return [{ ring: stripe(r, -MAX.before, 2 * TINY), low, high, what: `the ${MAX.before} m in front of ${name}` }, { ring: stripe(r, 0, lengthOf(r) + 2 * TINY), low, high, what: name }];
}

function straightRooms(g: Garage, r: StraightRamp, name: string): Room[] {
  const f = g.floors[r.floor]!;
  const { open, length, depthAt } = openLength(r, f);
  // (each part goes a little over the next one: nothing thin stands between two)
  const over = 2 * TINY;
  const rooms: Room[] = [{ ring: stripe(r, -MAX.before, over), low: 0, high: -MAX.over, what: `the ${MAX.before} m in front of ${name}` }];
  const part = (s: number, t: number, highAt: (s: number) => number): void => {
    const ring = stripe(r, s - over, t + over);
    rooms.push({
      ring, low: depthAt(t), high: highAt(s), what: name,
      along: (shape) => {
        // the part of the shape over the ramp, and how far down that lies
        const over = ring.reduce<Vec2[]>((rest, p, i) => clip(rest, p, ring[(i + 1) % ring.length]!, true), [...shape]);
        const ways = over.map((p) => ((p[0] - r.from[0]) * (r.to[0] - r.from[0]) + (p[1] - r.from[1]) * (r.to[1] - r.from[1])) / length);
        return ways.length ? { low: depthAt(Math.min(length, Math.max(...ways))), high: highAt(Math.max(0, Math.min(...ways))) } : { low: -Infinity, high: Infinity };
      },
    });
  };
  if (open > 0) part(0, open, (s) => depthAt(s) - MAX.over);
  if (open < length) part(open, length, () => f.depth - f.clear);
  return rooms;
}

function roundRooms(g: Garage, r: RoundRamp, name: string): Room[] {
  const spiral = spiralOf(r, g.floors);
  const sector = (from: number, to: number, inside: number, outside: number): Vec2[] => [onCircle(r.around, inside, from), onCircle(r.around, outside, from), onCircle(r.around, outside, to), onCircle(r.around, inside, to)];
  const rooms: Room[] = [];
  // (small steps: the depth is nearly the same in each)
  for (let a = spiral.start; a < spiral.end; a++) {
    const b = Math.min(spiral.end, a + 1);
    const cell = sector(a, b, r.core, r.outside);
    const ring = r.street && a < r.top[1] + 10 ? clip(cell, r.street.from, r.street.to) : cell;
    if (ring.length > 2) rooms.push({ ring, low: spiral.depthAt(b), high: spiral.depthAt(a) - MAX.over, what: name });
    if (b <= r.top[1] && !r.street) rooms.push({ ring: sector(a, b, r.outside, r.outside + MAX.before), low: 0, high: -MAX.over, what: `the ${MAX.before} m in front of ${name}` });
  }
  if (r.street) {
    // from where the lanes begin along the street to the other side
    const line = clip(circle(r.around, r.outside), r.street.from, r.street.to).filter((p) => Math.abs(crossOf(r.street!.from, r.street!.to, p)) / lengthOf(r.street!) < 1e-6);
    const from = line.reduce((p, q) => (p[0] < q[0] ? p : q));
    const away = -crossOf(r.street.from, r.street.to, r.around) / lengthOf(r.street);
    const to = onCircle(r.around, away / Math.sin((r.top[0] * Math.PI) / 180), r.top[0]);
    rooms.push({ ring: [from, to, [to[0], to[1] + MAX.before], [from[0], from[1] + MAX.before]], low: 0, high: -MAX.over, what: `the ${MAX.before} m in front of ${name}` });
  }
  return rooms;
}

// ---------------------------------------------------------------- plane geometry, in the frame of the garage (y to the left of x)

const lengthOf = ({ from, to }: { from: Vec2; to: Vec2 }): number => Math.hypot(to[0] - from[0], to[1] - from[1]);
/** Positive when `p` lies to the left of the line from `a` to `b`. */
const crossOf = (a: Vec2, b: Vec2, p: Vec2): number => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const boxAround = ([x, y]: Vec2, width: number, length: number): Vec2[] => rect(x - width / 2, y - length / 2, x + width / 2, y + length / 2);
const boxOf = (s: Stair): Vec2[] => rect(s.at[0], s.at[1], s.at[0] + s.size[0], s.at[1] + s.size[1]);
const circle = (around: Vec2, radius: number): Vec2[] => Array.from({ length: 360 / ARC }, (_, i) => onCircle(around, radius, i * ARC));
const boundsOf = (ring: readonly Vec2[]): { x: Range; y: Range } => {
  const [xs, ys] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
  return { x: [Math.min(...xs), Math.max(...xs)], y: [Math.min(...ys), Math.max(...ys)] };
};

/** A corner of a hall at the landing that lies a little too far away from the ramp. */
function isBeside([x, y]: Vec2, { around, outside }: RoundRamp, landing: Vec2): boolean {
  const away = Math.hypot(x - around[0], y - around[1]) - outside;
  const angle = (Math.atan2(y - around[1], x - around[0]) * 180) / Math.PI;
  return away > TINY + 1e-6 && away < 0.3 && [angle - 360, angle, angle + 360].some((a) => a > landing[0] && a < landing[1]);
}

/** The part of a ramp from `s` to `t` metres after its top, a little smaller: it may touch what lies beside it. */
function stripe(r: Pick<StraightRamp, 'from' | 'to' | 'width'>, s: number, t: number): Vec2[] {
  const length = lengthOf(r);
  const [ux, uy] = [(r.to[0] - r.from[0]) / length, (r.to[1] - r.from[1]) / length];
  const at = (along: number, left: number): Vec2 => [r.from[0] + ux * along - uy * left, r.from[1] + uy * along + ux * left];
  const half = r.width / 2 - TINY;
  return [at(s + TINY, -half), at(t - TINY, -half), at(t - TINY, half), at(s + TINY, half)];
}

/** The places of a row, a little smaller: they may touch the wall. */
function rowBox(r: { from: Vec2; to: Vec2; depth: number }): Vec2[] {
  const length = lengthOf(r);
  const [ux, uy] = [(r.to[0] - r.from[0]) / length, (r.to[1] - r.from[1]) / length];
  const at = (along: number, left: number): Vec2 => [r.from[0] + ux * along - uy * left, r.from[1] + uy * along + ux * left];
  return [at(TINY, TINY), at(length - TINY, TINY), at(length - TINY, r.depth - TINY), at(TINY, r.depth - TINY)];
}

/** Whether two lines cross (that they touch is no crossing). */
const crosses = (a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean => crossOf(a, b, c) * crossOf(a, b, d) < -1e-9 && crossOf(c, d, a) * crossOf(c, d, b) < -1e-9;
const edgesCross = (a: readonly Vec2[], b: readonly Vec2[]): boolean => a.some((p, i) => b.some((q, k) => crosses(p, a[(i + 1) % a.length]!, q, b[(k + 1) % b.length]!)));
const overlap = (a: readonly Vec2[], b: readonly Vec2[]): boolean => a.some((p) => insideRings([b], ...p)) || b.some((p) => insideRings([a], ...p)) || edgesCross(a, b);
const isIn = (a: readonly Vec2[], ring: readonly Vec2[], room = 0): boolean => (room ? grown(a, room) : a).every((p) => insideRings([ring], ...p)) && !edgesCross(a, ring);
/** A box along the axes, larger on each side. */
const grown = (box: readonly Vec2[], by: number): Vec2[] => {
  const { x, y } = boundsOf(box);
  return rect(x[0] - by, y[0] - by, x[1] + by, y[1] + by);
};

function crossesItself(ring: readonly Vec2[]): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++)
    for (let k = i + 1; k < n; k++) {
      if (crosses(ring[i]!, ring[(i + 1) % n]!, ring[k]!, ring[(k + 1) % n]!)) return true;
      // the same corner twice: two halls that touch in a point
      if (Math.hypot(ring[i]![0] - ring[k]![0], ring[i]![1] - ring[k]![1]) < 1e-6) return true;
    }
  return false;
}

/** From the garage to the object and back, here both with y to the left of x: the converter put the object at [0, 0], not turned. */
const turned = ([x, y]: Vec2, degrees: number): Vec2 => {
  const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return [x * c - y * s, x * s + y * c];
};
const toObject = (g: Garage, p: Vec2): Vec2 => {
  const [x, y] = turned(p, g.heading);
  return [x + g.at[0], y + g.at[1]];
};
const toGarage = (g: Garage, [x, y]: Vec2): Vec2 => turned([x - g.at[0], y - g.at[1]], -g.heading);
