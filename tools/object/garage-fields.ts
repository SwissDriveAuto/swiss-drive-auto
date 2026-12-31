/** The rules for each number of the field `garage` of `object.json`, alone (garage-format.ts). Browser-safe. */
import type { Vec2 } from '../house/types.ts';
import { LANDING } from '../../viewer/src/garage.ts';
import { GARAGE_LIMITS as MAX, STAIR_SIDES, WAY_SHAPES } from './garage-format.ts';
import { isNum, isObj, textOf } from './report.ts';

type Fields = Record<string, unknown>;
type Range = readonly [min: number, max: number];
export type Bad = (field: string, problem: string, fix: string) => void;

/** Points lie this near, m, and heights over the object: no garage is larger. */
const NEAR = 250;
const UP: Range = [-50, 50];
const TURN: Range = [-360, 360];
const LINE = 'Write points as [x, z] in metres, as in "collision".';
const ARC = 'Write [x, z] for a corner, or { "around": [x, z], "radius": 10, "from": 270, "to": 90 } for an arc (degrees against the clock from +x, seen from above).';

const isPoint = (v: unknown): v is Vec2 => Array.isArray(v) && v.length === 2 && v.every((n) => isNum(n, -NEAR, NEAR));
const isAngles = (v: unknown, [min, max]: Range): v is Vec2 => Array.isArray(v) && v.length === 2 && v.every((n) => isNum(n, min, max)) && (v[0] as number) < (v[1] as number);
const isWhole = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && isNum(v, min, max);

/** Whether every number is right, but for the shape of a way in: it can be unknown. */
export function checkFields(garage: unknown, bad: Bad): boolean {
  if (!isObj(garage)) {
    bad('', 'it is not a list of fields', 'Write { "floors": […], "ways": […], "parapet": 1 }, as in docs/make-an-object.md.');
    return false;
  }
  let wrong = false;
  const no: Bad = (...finding) => {
    wrong = true;
    bad(...finding);
  };
  /** A number in this range, or left out when it may be. */
  const num = (v: unknown, field: string, [min, max]: Range, what: string, optional = false): void => {
    if (!(optional && v === undefined) && !isNum(v, min, max)) no(field, `${what} is not a number from ${min} to ${max}`, 'Write it as a number, without quotation marks.');
  };
  const known = (v: Fields, where: string, names: readonly string[]): void => {
    for (const name of Object.keys(v)) if (!names.includes(name)) no(`${where}${name}`, 'a garage has no such field', `Look for a typing mistake. The fields here are: ${names.join(', ')}. A newer field needs a newer version of the check.`);
  };
  const list = (v: unknown, field: string, min: number, max: number, each: (value: Fields, where: string) => void): void => {
    if (v === undefined && !min) return;
    if (!Array.isArray(v) || v.length < min || v.length > max) return no(field, `it is not a list of ${min} to ${max}`, 'Write it as a list: [ … ].');
    v.forEach((value: unknown, i) => (isObj(value) ? each(value, `${field}[${i}]`) : no(`${field}[${i}]`, 'it is not a list of fields', 'Write { … }, as in docs/make-an-object.md.')));
  };
  const line = (v: Fields, field: string): void => {
    if (!isPoint(v.from) || !isPoint(v.to) || Math.hypot(v.from[0] - v.to[0], v.from[1] - v.to[1]) < 0.5) no(field, '"from" and "to" are not two different points', LINE);
  };

  const g = garage;
  known(g, '', ['at', 'turn', 'ground', 'floors', 'ways', 'ramps', 'stairs', 'parapet', 'noWalls']);
  if (g.at !== undefined && !isPoint(g.at)) no('at', 'it is not a point', LINE);
  num(g.turn, 'turn', TURN, 'the turn in degrees', true);
  num(g.ground, 'ground', UP, 'the height of the ground over the garage, in metres above the height 0 of the object,', true);
  num(g.parapet, 'parapet', MAX.parapet, 'the height of the low walls around the openings in metres (0 when the object has its own)');

  list(g.floors, 'floors', 1, MAX.floors, (f, where) => {
    known(f, `${where}.`, ['depth', 'clear', 'outline', 'rows', 'lamps']);
    num(f.depth, `${where}.depth`, UP, 'how deep the floor lies below the height 0 of the object, in metres,');
    num(f.clear, `${where}.clear`, MAX.clear, 'the free height in metres');
    if (!Array.isArray(f.outline) || f.outline.length > MAX.corners) no(`${where}.outline`, `it is not a list of at most ${MAX.corners} corners and arcs`, ARC);
    else f.outline.forEach((p: unknown, i) => {
      if (isPoint(p)) return;
      const arc = isObj(p) && isPoint(p.around) && isNum(p.radius, 0.5, NEAR) && isNum(p.from, ...TURN) && isNum(p.to, ...TURN) && p.from !== p.to && Math.abs(p.to - p.from) <= 360;
      if (!arc) return no(`${where}.outline[${i}]`, 'it is neither a corner nor an arc', ARC);
      known(p, `${where}.outline[${i}].`, ['around', 'radius', 'from', 'to']);
    });
    if (f.lamps !== undefined && !(Array.isArray(f.lamps) && f.lamps.every((z) => isNum(z, -NEAR, NEAR)))) no(`${where}.lamps`, 'it is not a list of numbers', 'Write the z of each row of lamps, for example [-8, 8]. The rows go along x.');
    list(f.rows, `${where}.rows`, 0, MAX.rows, (r, row) => {
      known(r, `${row}.`, ['from', 'to', 'count', 'length', 'pillarEvery']);
      line(r, row);
      if (!isWhole(r.count, 1, MAX.places)) no(`${row}.count`, `the number of places is not a whole number from 1 to ${MAX.places}`, 'Count the parking places of this row.');
      num(r.length, `${row}.length`, MAX.placeLength, 'the length of a parking place in metres');
      if (r.pillarEvery !== undefined && !isWhole(r.pillarEvery, 1, MAX.places)) no(`${row}.pillarEvery`, 'it is not a whole number', 'Write 3 for a pillar after every third place, or leave it out.');
    });
  });

  const floors = Array.isArray(g.floors) ? g.floors.length : 0;
  list(g.ways, 'ways', 1, MAX.ways, (w, where) => {
    if (w.shape === 'straight' || w.shape === 'level') {
      known(w, `${where}.`, ['shape', 'from', 'to', 'width', 'floor']);
      line(w, where);
      num(w.width, `${where}.width`, [MAX.lane, 30], `the width of the ${w.shape === 'level' ? 'way in' : 'ramp'} in metres`);
      if (!isWhole(w.floor, 0, floors - 1)) no(`${where}.floor`, 'there is no such floor', `Write the number of its floor in "floors": 0 for the first${floors > 1 ? `, up to ${floors - 1}` : ''}.`);
    } else if (w.shape === 'round') {
      known(w, `${where}.`, ['shape', 'around', 'core', 'divider', 'outside', 'top', 'landing', 'landings', 'street', 'rim']);
      if (!isPoint(w.around)) no(`${where}.around`, 'it is not a point', LINE);
      if (![w.core, w.divider, w.outside].every((r) => isNum(r, 1, 40))) no(where, '"core", "divider" and "outside" are not three radii from 1 to 40', 'Write the radius of the wall in the middle, of the line between the two lanes, and of the outer wall, in metres.');
      if (!isAngles(w.top, [0, 360])) no(`${where}.top`, 'it is not [from, to] in degrees from 0 to 360, first the smaller one', 'Write where the ramp is flat at the ground, for example [100, 185]. The ramp goes down against the clock from there.');
      const isLanding = (v: unknown): boolean => isAngles(v, [-180, 360]) && v[1] - v[0] <= 180;
      if (w.landings !== undefined) {
        if (w.landing !== undefined) no(`${where}.landings`, 'there is a "landing" too', 'Write "landing" when the ramp is open to every floor on the same side, or "landings" with one for each floor, not both.');
        else if (!Array.isArray(w.landings) || w.landings.length !== floors || !w.landings.every(isLanding)) no(`${where}.landings`, `it is not a list of ${floors} times [from, to] in degrees from -180 to 360, first the smaller one, at most 180 apart`, 'Write one for each floor, in the order of "floors": where the ramp is flat and open to it, for example [[80, 158], [200, 280]].');
      } else if (!isLanding(w.landing)) no(`${where}.landing`, 'it is not [from, to] in degrees from -180 to 360, first the smaller one, at most 180 apart', 'Write where the ramp is flat at every floor and open to it, for example [80, 158].');
      num(w.rim, `${where}.rim`, MAX.rim, 'the width of the rim in metres', true);
      if (w.street !== undefined) {
        if (!isObj(w.street)) no(`${where}.street`, 'it is not a line', 'Write { "from": [x, z], "to": [x, z] }: the ground stays closed to the left of it, seen from above.');
        else {
          known(w.street, `${where}.street.`, ['from', 'to']);
          line(w.street, `${where}.street`);
        }
      }
    } else {
      bad(`${where}.shape`, `"${textOf(w.shape)}" is not a shape of a way in that this version knows`, `Use one of: ${WAY_SHAPES.join(', ')}. Another shape may need a newer version of the check and of the game.`);
    }
  });

  list(g.ramps, 'ramps', 0, MAX.ramps, (r, where) => {
    known(r, `${where}.`, ['from', 'to', 'width', 'floor']);
    line(r, where);
    num(r.width, `${where}.width`, [MAX.lane, 30], 'the width of the ramp in metres');
    if (!isWhole(r.floor, 1, floors - 1)) no(`${where}.floor`, 'there is no such floor below another one', floors > 1 ? `Write the number of the floor where the ramp ends, from 1${floors > 2 ? ` to ${floors - 1}` : ''}. It begins on the floor above. A ramp from the ground belongs into "ways".` : 'A ramp between two floors needs a second floor in "floors". A ramp from the ground belongs into "ways".');
  });

  list(g.stairs, 'stairs', 0, MAX.stairs, (s, where) => {
    known(s, `${where}.`, ['at', 'width', 'length', 'up']);
    if (!isPoint(s.at)) no(`${where}.at`, 'it is not a point', 'Write the middle of the stairs as [x, z].');
    num(s.width, `${where}.width`, [MAX.stairWidth, 30], 'the size of the stairs along x in metres');
    num(s.length, `${where}.length`, [2 * LANDING + 1, 30], 'the size of the stairs along z in metres');
    if (!(STAIR_SIDES as readonly unknown[]).includes(s.up)) no(`${where}.up`, 'it does not name the side where one comes out at the ground', `Write "up" with one of: ${STAIR_SIDES.join(', ')}. For stairs along x, turn the whole garage with "turn".`);
  });

  if (g.noWalls !== undefined && !(Array.isArray(g.noWalls) && g.noWalls.length <= MAX.noWalls && g.noWalls.every((ring: unknown) => Array.isArray(ring) && ring.length >= 3 && ring.length <= MAX.corners && ring.every(isPoint)))) no('noWalls', `it is not a list of at most ${MAX.noWalls} areas`, 'Write each area as a list of 3 or more corners [x, z].');
  return !wrong;
}
