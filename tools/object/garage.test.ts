/** The field `garage` of an object: what passes, one broken garage for each rule, the garage of the engine, and the key. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { zipSync } from 'fflate';
import type { Garage } from '../../viewer/src/garage.ts';
import { garageOf } from '../../viewer/src/object-garage.ts';
import { checkFiles, checkZip, GARAGE_LIMITS, garageKey, type Finding, type ObjectReport } from './check.ts';
import { CASTELLO, EXAMPLE, LEVELS, LEVEL_WAY, MARKET, TWO_HALLS, TWO_SIDES } from './test-garages.ts';

type Json = Record<string, any>;
const FOLDER = path.resolve(import.meta.dirname, '../../examples/objects/wooden-fountain');
const FIELDS = JSON.parse(readFileSync(path.join(FOLDER, 'object.json'), 'utf8')) as Json;
const GLB = new Uint8Array(readFileSync(path.join(FOLDER, 'model.glb')));
const text = (o: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(o));
const check = (o: Json): ObjectReport => checkFiles(new Map([['object.json', text(o)], ['model.glb', GLB]]));

const object = (more: Json): Json => ({ ...FIELDS, id: 'a-building', kind: 'landmark', real: true, collision: 'none', ...structuredClone(more) });
/** The example of the guide, changed. */
function changed(change: (o: Json, garage: Json) => void, from: Json = EXAMPLE): Json {
  const o = object(from);
  change(o, o.garage);
  return o;
}
const passes = (o: Json): void => assert.deepEqual([check(o).problems, check(o).notes], [[], []]);
/** This is wrong, and nothing else. */
function fails(o: Json, where: string, problem: RegExp, fix?: RegExp): Finding {
  const { problems, object: none } = check(o);
  assert.deepEqual(problems.map((p) => [p.rule, p.where]), [['garage', `object.json: ${where}`]], JSON.stringify(problems));
  assert.match(problems[0]!.problem, problem);
  if (fix) assert.match(problems[0]!.fix, fix);
  assert.equal(none, undefined);
  return problems[0]!;
}

test('the example of the guide and a real garage pass, also in a zip', () => {
  passes(object(EXAMPLE));
  passes(object(LEVELS));
  passes(object(CASTELLO));
  passes(object({ ...CASTELLO, kind: 'structure' }));
  const zipped = checkZip(zipSync({ 'a-building/object.json': text(object(CASTELLO)), 'a-building/model.glb': GLB }));
  assert.deepEqual(zipped.problems, []);
  assert.deepEqual(zipped.object!.garage, CASTELLO.garage);
});

/** Both have the same fields, and each number is this near. */
function near(a: unknown, b: unknown, by: number, where = ''): void {
  if (typeof a === 'number' && typeof b === 'number') return assert.ok(Math.abs(a - b) <= by, `${where}: ${a} is not ${b}`);
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return assert.equal(a, b, where);
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), where);
  for (const [name, value] of Object.entries(a)) near(value, (b as Json)[name], by, `${where}.${name}`);
}

test('the garage of an object is the garage that the engine has as a file, to 1 cm and 0.01 degrees', () => {
  const { credit: _, ...file } = JSON.parse(readFileSync(new URL('../../viewer/public/models/garages/lugano-piazza-castello.json', import.meta.url), 'utf8')) as Garage;
  near(garageOf(file.id, CASTELLO.garage, CASTELLO.place), file, 0.01);
});

test('the front of the object, its right side and a turned garage lie where they do on the map', () => {
  const at = (heading: number, more: Json = {}) => {
    const g = garageOf('g', { floors: [], ways: [], parapet: 0, at: [10, 3], ...more }, { at: [1000, 2000], heading, height: 5 });
    return [...g.at, g.heading, g.height].map((v) => Math.round(v * 1e6) / 1e6 + 0);
  };
  // it looks to the south: its right side (+x) is east, its front (+z) south
  assert.deepEqual(at(180), [1010, 1997, 0, 5]);
  // to the east: +x is north, +z east
  assert.deepEqual(at(90), [1003, 2010, 90, 5]);
  assert.deepEqual(at(180, { turn: 30, ground: 2 }), [1010, 1997, 30, 7]);
});

// ---- what is refused ----

const BROKEN: [name: string, o: Json, where: string, problem: RegExp, fix?: RegExp][] = [
  ['no fixed height', changed((o) => delete o.place.height), 'garage', /needs a fixed height/, /"height"/],
  ['outside the Swiss coordinates', changed((o) => Object.assign(o.place, { map: 'wgs84', at: [2.35, 48.85] })), 'garage', /Swiss coordinates/],
  ['no place', changed((o) => delete o.place), 'garage', /needs a place/],
  ['a bench with a garage', changed((o) => (o.kind = 'bench')), 'garage', /only a landmark or a structure/],
  ['not a list of fields', changed((o) => (o.garage = 'yes')), 'garage', /not a list of fields/],
  ['a typing mistake', changed((_, g) => (g.floors[0].hight = 2)), 'garage.floors[0].hight', /no such field/, /depth, clear, outline/],
  ['a number as text', changed((_, g) => (g.floors[0].clear = '2.4')), 'garage.floors[0].clear', /free height/, /quotation marks/],
  ['too low for a car', changed((_, g) => (g.floors[0].clear = 2)), 'garage.floors[0].clear', /from 2\.1 to 6/],
  ['no low walls and no 0', changed((_, g) => delete g.parapet), 'garage.parapet', /low walls/],
  ['no way in', changed((_, g) => (g.ways = [])), 'garage.ways', /list of 1 to 4/],
  ['too many floors', changed((_, g) => (g.floors = Array.from({ length: 5 }, (_n, i) => ({ ...g.floors[0], depth: 3.2 + 3 * i })))), 'garage.floors', /list of 1 to 4/],
  ['a corner that is no point', changed((_, g) => (g.floors[0].outline[1] = [25, '10'])), 'garage.floors[0].outline[1]', /neither a corner nor an arc/],
  ['an outline that crosses itself', changed((_, g) => Object.assign(g.floors[0], { rows: [], outline: [[-25, 10], [25, 28], [25, 10], [-25, 28]] }), { ...EXAMPLE, garage: { ...EXAMPLE.garage, stairs: [] } }), 'garage.floors[0].outline', /crosses itself/],
  ['a ceiling in the street', changed((_, g) => (g.floors[0].depth = 2.5)), 'garage.floors[0].depth', /less than 0\.5 m below the ground/, /at least 2\.9 /],
  ['floors in each other', changed((_, g) => (g.floors[1].depth = 3.5), CASTELLO), 'garage.floors[1].depth', /less than 0\.3 m below the floor above/, /at least 4\.2 /],
  ['a lane that is too narrow', changed((_, g) => (g.ways[0].width = 2.2)), 'garage.ways[0].width', /from 2\.5 to 30/],
  ['a steep ramp', changed((_, g) => (g.ways[0].from = [40, 19])), 'garage.ways[0]', /too steep: 3\.2 m down on 15 m, 26\.7 %/, /at least 19 m long/],
  ['a ramp that is low at its foot', changed((_, g) => (g.floors[0].clear = 2.2)), 'garage.ways[0]', /edge of the ceiling/, /at least 2\.4\./],
  ['a ramp that ends in front of the hall', changed((_, g) => Object.assign(g.ways[0], { from: [51, 19], to: [27, 19] })), 'garage.ways[0]', /not at the edge of floors\[0\]/],
  ['a ramp from the wrong side', changed((_, g) => (g.ways[0].from = [0, 19])), 'garage.ways[0]', /goes through the hall/],
  ['a ramp to a floor that is not there', changed((_, g) => (g.ways[0].floor = 1)), 'garage.ways[0].floor', /no such floor/, /0 for the first/],
  ['places in front of the ramp', changed((_, g) => (g.floors[0].rows[0].to = [24, 17.5])), 'garage.ways[0]', /no room at the foot/],
  ['a floor that no ramp reaches', changed((_, g) => g.floors.push({ depth: 6.2, clear: 2.4, outline: g.floors[0].outline }), { ...EXAMPLE, garage: { ...EXAMPLE.garage, stairs: [] } }), 'garage.floors[1]', /no vehicle can reach/],
  ['places in the wall', changed((_, g) => Object.assign(g.floors[0].rows[0], { from: [19, 15], to: [-20, 15], length: 14 })), 'garage.floors[0].rows[0].length', /length of a parking place/],
  ['places on the wrong side of their line', changed((_, g) => Object.assign(g.floors[0].rows[1], { from: [-20, 15], to: [19, 15], length: 6 })), 'garage.floors[0].rows[1]', /reach out of the hall/, /Turn the two around/],
  ['stairs outside the hall', changed((_, g) => (g.stairs[0].at = [-40, 19])), 'garage.stairs[0]', /not lie inside the hall/],
  ['steep stairs', changed((_, g) => (g.stairs[0].length = 5)), 'garage.stairs[0].length', /too steep/, /at least 5\.8[67] long/],
  ['stairs with a door in the wall', changed((_, g) => (g.stairs[0].at = [-23, 13.2]), { ...EXAMPLE, garage: { ...EXAMPLE.garage } }), 'garage.stairs[0]', /no room in front of it/],
  ['a round ramp in the hall', changed((_, g) => (g.ways[0].outside = 14.6), { ...CASTELLO, garage: { ...CASTELLO.garage, floors: [CASTELLO.garage.floors[0]!] } }), 'garage.ways[0]', /lies in the hall of floors\[0\]/, /"radius": 14\.6/],
  ['a round ramp that is too small', changed((_, g) => Object.assign(g.ways[0], { core: 3, divider: 6.5 }), CASTELLO), 'garage.ways[0]', /too narrow a turn/],
  ['a round ramp without a hall at its landing', changed((_, g) => (g.ways[0].landing = [0, 60]), { ...CASTELLO, garage: { ...CASTELLO.garage, floors: [CASTELLO.garage.floors[0]!] } }), 'garage.ways[0]', /does not touch the ramp/],
  ['a hall that ends before its round ramp', changed((_, g) => (g.floors[0].outline[3].radius = 13.8), { ...CASTELLO, garage: { ...CASTELLO.garage, floors: [CASTELLO.garage.floors[0]!] } }), 'garage.ways[0]', /ends before the ramp/, /"outside": 13\.6/],
  ['far away from its building', changed((_, g) => (g.at = [200, 0])), 'garage', /away from the middle of the object/],
  ['too large', changed((_, g) => Object.assign(g.floors[0], { outline: [[-190, 10], [25, 10], [25, 28], [-190, 28]] })), 'garage', /long, more than 200 m/],
  ['too many lamps', changed((_, g) => (g.floors[0].lamps = [12, 14, 19, 21, 26])), 'garage.floors', /5 rows of lamps/],
  ['walls of the neighbour', changed((_, g) => (g.noWalls = [[[0, 0], [90, 0], [90, 9]]])), 'garage.noWalls[0]', /more than 5 m over/],
];
for (const [name, o, where, problem, fix] of BROKEN) test(`a garage is refused: ${name}`, () => void fails(o, where, problem, fix));

test('a hall around a large round ramp is refused when only its corners lie too far away', () => {
  const large = (radius: number): Json => changed((_, g) => {
    Object.assign(g, { at: [0, 0], turn: 0, stairs: [], noWalls: [], floors: [{ depth: 5, clear: 2.5, outline: [[-70, 0], [-radius, 0], { around: [0, 0], radius, from: 180, to: 90 }, [0, -70], [-70, -70]] }] });
    g.ways = [{ shape: 'round', around: [0, 0], core: 26, divider: 30, outside: 35, top: [100, 185], landing: [92.5, 157.5] }];
  }, CASTELLO);
  passes(large(35));
  passes(large(35.04));
  fails(large(35.08), 'garage.ways[0]', /ends before the ramp/);
});

test('each mistake has a sentence of its own', () => {
  const said = BROKEN.map(([, o]) => check(o).problems[0]!.problem);
  assert.ok(new Set(said).size >= 30, `${new Set(said).size}`);
});

test('an invented object has no garage', () => {
  const { problems } = check(changed((o) => (o.real = false)));
  assert.deepEqual(problems.map((p) => p.rule), ['place', 'garage']);
});

test('nothing in a broken garage makes the check throw', () => {
  const values: unknown[] = [undefined, null, 7, -1, 'x', [], {}, [[]], [{}], { toString: 1 } as Json, 1e308, [[1e308, 0]], [[0, 0], [0, 0], [0, 0]]];
  // every field of both garages in turn, with every value
  for (const from of [EXAMPLE, CASTELLO]) {
    const paths: (string | number)[][] = [];
    const walk = (v: unknown, p: (string | number)[]): void => {
      paths.push(p);
      if (typeof v === 'object' && v) for (const k of Object.keys(v)) if (p.length < 5) walk((v as Json)[k], [...p, k]);
    };
    walk(from.garage, ['garage']);
    for (const p of paths) for (const v of values) {
      const o = object(from);
      let holder: any = o;
      for (const k of p.slice(0, -1)) holder = holder[k];
      holder[p.at(-1)!] = v;
      for (const finding of check(o).problems) assert.ok(finding.where && finding.problem && finding.fix && !/NaN|undefined|Infinity/.test(finding.problem + finding.fix), JSON.stringify(finding));
    }
  }
});

test('a value with very many levels is refused, not a crash', () => {
  const deep = `${'['.repeat(20_000)}${']'.repeat(20_000)}`;
  const json = JSON.stringify(changed((_, g) => (g.ways[0].shape = 'DEEP'))).replace('"DEEP"', deep);
  const { problems } = checkFiles(new Map([['object.json', new TextEncoder().encode(json)], ['model.glb', GLB]]));
  assert.deepEqual(problems.map((p) => p.where), ['object.json: garage.ways[0].shape']);
});

// ---- solid parts of the object ----

test('nothing of the object is solid in its garage, on the ramps and in front of them', () => {
  const large = { width: 120, length: 120, height: 14 };
  /** What the check says about the garage only: the model of the example is no building. */
  const said = (o: Json): string[] => check({ ...o, size: large }).problems.filter((p) => p.rule === 'garage').map((p) => p.problem);
  const solid = (...collision: Json[]): string[] => said(changed((o) => (o.collision = collision)));
  const stands = (found: string[], what: RegExp, where = ''): void => {
    assert.equal(found.length, 1, `${where} ${what}: ${found.join('; ')}`);
    assert.match(found[0]!, what);
  };
  const box = (x: number, z: number, more: Json = {}): Json => ({ shape: 'box', at: [x, z], width: 0.4, length: 0.4, height: 4, ...more });
  // a building over the hall, and a wall beside the ramp
  assert.deepEqual(solid(box(-5, 0, { width: 30, length: 40 }), box(40, 23)), []);
  stands(solid(box(40, 19)), /^the solid part collision\[0\] of the object stands in ways\[0\]$/);
  stands(solid({ shape: 'cylinder', at: [36, 23], radius: 1.5, height: 3 }), /ways\[0\]/);
  stands(solid(box(52, 19)), /5 m in front of ways\[0\]/);
  // a thin wall across the ramp, wherever it stands
  // (nearer to the hall a wall at the street is more than 2.3 m over the ramp)
  for (const width of [0.02, 0.1, 0.12]) for (let x = 33; x < 53.5; x += 0.0625) stands(solid(box(x, 19, { width, length: 6 })), /ways\[0\]/, `${width} m wide at ${x}`);
  // a thin wall over a long ramp: the height counts where it stands
  const over = (top: number): string[] => said(changed((o, g) => {
    Object.assign(g.floors[0], { depth: 4.4, clear: 2.6 });
    g.ways[0].from = [51, 19];
    g.stairs = [];
    o.collision = [box(51 - top, 19, { width: 0.12, length: 6 })];
  }));
  assert.deepEqual(over(14.035), []);
  stands(over(13), /ways\[0\]/);
  stands(solid(box(-23, 20)), /stairs\[0\]/);
  stands(solid(box(-23, 22.8)), /1\.5 m in front of stairs\[0\]/);
  stands(solid(box(10, 0), { shape: 'ramp', at: [45, 19], width: 4, length: 1, low: 0, height: 1, up: '-z' }), /collision\[1\]/);
  stands(said(changed((o) => Object.assign(o, { kind: 'structure', collision: 'box' }))), /"collision": "box"/);
  // a hall that reaches above the height 0 of the object
  const high = (...collision: Json[]): string[] => said(changed((o, g) => {
    o.collision = collision;
    g.ground = 3.2;
    g.floors[0].depth = 0;
  }));
  assert.deepEqual(high(box(0, 0)), []);
  stands(high(box(10, 19)), /the hall of floors\[0\]/);
  // a round ramp, its way in from the street and its hall, in a frame of its own
  const round = (x: number, z: number, garage = CASTELLO.garage): string[] => {
    const { at, turn } = garage;
    const a = (turn! * Math.PI) / 180;
    return said(object({ ...CASTELLO, garage, collision: [box(at![0] + x * Math.cos(a) + z * Math.sin(a), at![1] - x * Math.sin(a) + z * Math.cos(a))] }));
  };
  stands(round(-6, 9), /stands in ways\[0\]/);
  // in front of the way in, the lane to the first floor goes below: a part that begins 2.1 m under the street reaches into it, one that begins at the street does not
  stands(round(-8, -9), /stands in ways\[0\]/);
  const { ground = 0, floors } = CASTELLO.garage;
  stands(round(-8, -9, { ...CASTELLO.garage, ground: 0, floors: floors.map((f) => ({ ...f, depth: f.depth + ground })) }), /5 m in front of ways\[0\]/);
  stands(round(-50, 9), /the hall of floors\[0\]/);
  assert.deepEqual(round(20, -20), []);
});

// ---- a ramp between two halls ----

const twoHalls = (change: (garage: Json) => void): Json => changed((_, g) => change(g), TWO_HALLS);

test('a ramp between two halls passes, and each mistake in it has its sentence', () => {
  passes(object(TWO_HALLS));
  // up as well as down, and the way in may lead to the lower hall
  passes(twoHalls((g) => {
    g.ways = [{ ...g.ways[0], from: [75, 0], floor: 1 }];
    g.floors[0].outline = [[-30, -12], [20, -12], [20, 12], [-30, 12]];
    g.floors[0].rows = [];
  }));
  const ramp = (more: Json) => twoHalls((g) => Object.assign(g.ramps[0], more));
  for (const floor of [0, 2, 1.5, undefined]) fails(ramp({ floor }), 'garage.ramps[0].floor', /no such floor below another one/, /from 1.*"ways"/);
  fails(changed((_, g) => (g.ramps = [{ from: [10, 19], to: [-10, 19], width: 4, floor: 1 }])), 'garage.ramps[0].floor', /no such floor/, /needs a second floor/);
  fails(ramp({ shape: 'straight' }), 'garage.ramps[0].shape', /no such field/);
  fails(ramp({ width: 2 }), 'garage.ramps[0].width', /not a number from 2\.5/);
  fails(ramp({ to: [-3, 0] }), 'garage.ramps[0]', /too steep: 3 m down on 15 m/, /at least 18 m long/);
  fails(ramp({ to: [-7, 0] }), 'garage.ramps[0]', /hits the edge of the ceiling/, /floors\[1\] at least 2\.45/);
  fails(ramp({ from: [12, 10.5], to: [-11, 10.5] }), 'garage.ramps[0]', /not lie inside the hall of floors\[0\]/, /0\.2 m for a low wall/);
  fails(ramp({ from: [12, 5.6], to: [-11, 5.6] }), 'garage.ramps[0]', /parking places of floors\[0\] in the ramp/);
  fails(ramp({ from: [-26, -3], to: [-3, -3] }), 'garage.ramps[0]', /no room at "from", on floors\[0\]/, /5 m free/);
  fails(ramp({ from: [-3, -3], to: [-26, -3] }), 'garage.ramps[0]', /no room at "to", on floors\[1\]/);
  const both = check(twoHalls((g) => g.ramps.push({ ...g.ramps[0], from: [10, 1], to: [-13, 1] }))).problems;
  assert.deepEqual(both.map((p) => p.where), ['object.json: garage.ramps[0]', 'object.json: garage.ramps[1]']);
  for (const { problem } of both) assert.match(problem, /same place as another ramp/);
  fails(twoHalls((g) => (g.ramps = [])), 'garage.floors[1]', /no vehicle can reach/, /or a ramp/);
  // it stands behind the foot of the way in, or in front of a door of the stairs
  fails(twoHalls((g) => {
    g.floors.forEach((f: Json) => (f.rows = []));
    Object.assign(g.ramps[0], { from: [12, 5.6], to: [-11, 5.6] });
    Object.assign(g.ways[0], { from: [0, 36], to: [0, 12] });
  }), 'garage.ways[0]', /no room at the foot/);
  fails(twoHalls((g) => {
    g.floors.forEach((f: Json) => (f.rows = []));
    g.stairs[0].at = [0, 5.9];
  }), 'garage.stairs[0]', /door to floors\[0\] has no room/);
});

test('a floor counts as reached only when a car gets to the beginning of its ramp', () => {
  // two narrow halls: the edge of the hole stands across the way
  const narrow = (from: number, to: number, side = 2.05): Json => twoHalls((g) => {
    for (const f of g.floors) Object.assign(f, { clear: 2.5, outline: [[0, -2.05], [33, -2.05], [33, side], [0, side]], rows: [], lamps: [0] });
    Object.assign(g.ways[0], { from: [57, 0], to: [33, 0], width: 4 });
    Object.assign(g.ramps[0], { from: [from, 0], to: [to, 0] });
    delete g.stairs;
  });
  fails(narrow(7, 25), 'garage.floors[1]', /no vehicle can reach this floor: the ramp to it stands in the way/, /a lane of 2\.5 m/);
  // turned around it begins in front of the way in; or there is a lane beside it
  passes(narrow(25, 7));
  passes(narrow(7, 25, 4.55));
  // from below: the way in leads to the second floor, and the ramp begins there
  passes(twoHalls((g) => {
    Object.assign(g.ways[0], { from: [75, 0], floor: 1 });
    Object.assign(g.floors[0], { outline: [[-30, -12], [20, -12], [20, 12], [-30, 12]], rows: [] });
  }));
});

test('without ramps a garage keeps its key, and each number of a ramp changes it', () => {
  const key = keyOf(object(CASTELLO));
  assert.equal(keyOf(changed((_, g) => (g.ramps = []), CASTELLO)), key);
  const keys = [TWO_HALLS, twoHalls((g) => (g.ramps = [])), twoHalls((g) => (g.ramps[0].width = 3.5)), twoHalls((g) => (g.ramps[0].from[0] = 12.1)), twoHalls((g) => (g.ramps[0].to[1] = 0.1))].map((o) => keyOf(o as Json));
  assert.equal(new Set(keys).size, keys.length);
});

// ---- a level way in ----

test('a level way in passes, and each mistake in it has its sentence', () => {
  passes(object(MARKET));
  const { height, floors } = garageOf('market', MARKET.garage, MARKET.place);
  assert.equal(height - floors[0]!.depth, 290.5);
  const market = (change: (garage: Json) => void): Json => changed((_, g) => change(g), MARKET);
  const way = (more: Json) => market((g) => Object.assign(g.ways[0], more));
  fails(way({ from: [32, -12] }), 'garage.ways[0]', /only 2 m long/, /at least 3 m long/);
  fails(way({ to: [28, -12] }), 'garage.ways[0]', /"to" is not at the edge of floors\[0\]/, /A way in ends/);
  fails(way({ from: [38, -18], to: [30, -18] }), 'garage.ways[0]', /"to" is not at the edge/);
  fails(way({ width: 2 }), 'garage.ways[0].width', /width of the way in/);
  fails(way({ floor: 1 }), 'garage.ways[0].floor', /no such floor/);
  fails(market((g) => g.floors[0].rows.push({ from: [29, -9], to: [29, -12], count: 1, length: 3 })), 'garage.ways[0]', /no room at the end of the way in/);
  // the ground over the hall is missing
  fails(market((g) => delete g.ground), 'garage.floors[0].depth', /less than 0\.5 m below the ground/);
  // the shaders of the game have room for 48 corners; the same outline counts once
  const curved = (radius: number) => ({ depth: 3, clear: 2.4, outline: [[-30, -20], [20, -20], { around: [20, 0], radius, from: 90, to: -90 }, [20, 20], [-30, 20]] });
  const arcs = (...radii: number[]) => market((g) => {
    g.floors = radii.map((r, i) => ({ ...curved(r), depth: 3 * i }));
    Object.assign(g.ways[0], { from: [-38, 0], to: [-30, 0] });
    g.ramps = radii.slice(1).map((_, i) => ({ from: [-16, -8], to: [8, -8], width: 4, floor: i + 1 }));
  });
  passes(arcs(19));
  passes(arcs(19, 19));
  fails(arcs(19, 18), 'garage.floors', /at most 48 corners together, and these have 82/, /same outline/);
  // it is open to the sky: no hall lies over it
  fails(market((g) => {
    g.floors.unshift({ depth: -4, clear: 3, outline: [[-30, -20], [40, -20], [40, 20], [-30, 20]] });
    g.ways[0].floor = 1;
    g.ways.push({ shape: 'straight', from: [80, 0], to: [40, 0], width: 6, floor: 0 });
  }), 'garage.ways[0]', /the way in goes through the hall of floors\[0\]/, /open to the sky/);
  // what is solid of a building stands beside it
  const solid = (at: number[]): string[] => check(changed((o) => (o.collision = [{ shape: 'box', at, width: 1, length: 1, height: 3 }]), MARKET)).problems.filter((p) => p.rule === 'garage').map((p) => p.problem);
  assert.match(solid([34, -12]).join(), /stands in ways\[0\]$/);
  assert.match(solid([41, -12]).join(), /stands in the 5 m in front of ways\[0\]$/);
  assert.deepEqual(solid([34, -16]), []);
});

// ---- halls on different sides of a round ramp ----

test('a round ramp opens to each hall on its own side, and each mistake in that has its sentence', () => {
  passes(object(TWO_SIDES));
  const way = (more: Json): Json => changed((_, g) => Object.assign(g.ways[0], more), TWO_SIDES);
  fails(way({ landing: [140, 215] }), 'garage.ways[0].landings', /there is a "landing" too/);
  for (const landings of [[[140, 215]], [[140, 215], [60, -10]], [[140, 215], 5], 'both']) fails(way({ landings }), 'garage.ways[0].landings', /not a list of 2 times/, /one for each floor/);
  fails(way({ landings: [[140, 215], [-60, 20]] }), 'garage.ways[0]', /way down to floors\[1\] is too steep/, /landing of floors\[1\] begin later/);
  fails(way({ landings: [[140, 215], [45, 60]] }), 'garage.ways[0].landings[1]', /too short/);
  fails(way({ landings: [[140, 215], [120, 200]] }), 'garage.ways[0]', /floors\[1\] does not touch the ramp/);
  // one landing for both: the sentence says what to write
  fails(way({ landings: undefined, landing: [140, 215] }), 'garage.ways[0]', /floors\[1\] does not touch the ramp/, /write "landings"/);
  // the same garage with one landing has the same shape, but it is another text: only the old one keeps its key
  assert.notEqual(keyOf(TWO_SIDES), keyOf(way({ landings: [[140, 215], [-10, 61]] })));
});

test('a shape that this version does not know is refused with one clear sentence', () => {
  const lift = { ...LEVEL_WAY, shape: 'lift' };
  fails(object({ ...MARKET, garage: { ...MARKET.garage, ways: [lift] } }), 'garage.ways[0].shape', /"lift" is not a shape of a way in that this version knows/, /straight, level, round.*newer version/);
  // beside a way in that it knows, too
  fails(changed((_, g) => g.ways.push(lift)), 'garage.ways[1].shape', /"lift"/);
  // the other numbers are checked already
  const { problems } = check(changed((_, g) => Object.assign(g, { ground: 0, ways: [lift] }), MARKET));
  assert.deepEqual(problems.map((p) => p.where), ['object.json: garage.ways[0].shape', 'object.json: garage.floors[0].depth']);
});

// ---- the key ----

const keyOf = (o: Json): string => garageKey(o)!;
/** The same fields, each list of them the other way round. */
const reversed = (v: unknown): unknown => (Array.isArray(v) ? v.map(reversed) : typeof v === 'object' && v ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reversed(x)])) : v);
const eachNumber = (v: unknown, change: (n: number) => number): unknown => (typeof v === 'number' ? change(v) : Array.isArray(v) ? v.map((x) => eachNumber(x, change)) : typeof v === 'object' && v ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, eachNumber(x, change)])) : v);

test('the key of a garage never changes: races keep it', () => {
  // when this fails, every race with a garage would lose it: correct the code, not the numbers here
  assert.equal(keyOf(CASTELLO), 'ffe4c9e4969fd027ba11b38c568982df4830ecb89c05adb55f585bbfd3cd57af');
  assert.equal(keyOf(changed((_, g) => (g.ways = []), MARKET)), '57774844149b446fb466ffc73c06da0e90fd11657547d1c3e8a395dd7f2ac5cc');
});

test('the key is the same for the same garage, however it is written', () => {
  const key = keyOf(object(CASTELLO));
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(keyOf(reversed(object(CASTELLO)) as Json), key);
  assert.equal(keyOf(JSON.parse(JSON.stringify(object(CASTELLO)))), key);
  // -0, and what a computer makes of 0.1 + 0.2
  assert.equal(keyOf(eachNumber(CASTELLO, (n) => (n === 0 ? -0 : n)) as Json), key);
  for (const noise of [1e-9, -1e-9]) assert.equal(keyOf(eachNumber(CASTELLO, (n) => n + noise) as Json), key);
  // what is left out, and what that means; a whole turn
  const bare = keyOf(EXAMPLE);
  assert.equal(keyOf(changed((_, g) => Object.assign(g, { at: [0, 0], turn: 0, ground: 0, noWalls: [] }))), bare);
  assert.equal(keyOf(changed((_, g) => (g.turn = 360))), bare);
  assert.equal(keyOf(changed((_, g) => (g.at = undefined))), bare);
});

test('the key does not know the building, and knows every number of the garage', () => {
  const key = keyOf(object(EXAMPLE));
  assert.equal(keyOf(changed((o) => Object.assign(o, { id: 'other', name: 'Other', author: 'Other', kind: 'structure', size: { width: 9, length: 9, height: 9 }, collision: [], sources: [1] }))), key);
  assert.equal(keyOf(changed((o) => (o.place.replaces = [{ id: 'B1', at: [2600000, 1200000], size: [12, 8] }]))), key);
  const others: Json[] = [
    changed((o) => (o.place.height += 0.01)),
    changed((o) => (o.place.heading += 0.1)),
    changed((o) => (o.place.at = [2600000, 1200000.01])),
    changed((_, g) => (g.ground = 0.1)),
    changed((_, g) => (g.parapet = 1)),
    changed((_, g) => (g.floors[0].clear = 2.41)),
    changed((_, g) => (g.floors[0].rows[0].pillarEvery = 2)),
    changed((_, g) => (g.floors[0].outline[0][0] -= 0.01)),
    changed((_, g) => (g.stairs[0].up = '-z')),
    changed((_, g) => (g.ways[0].width = 5)),
    changed((_, g) => delete g.stairs),
    changed((_, g) => (g.noWalls = [[[0, 10], [5, 10], [5, 12]]])),
  ];
  assert.equal(new Set([key, ...others.map(keyOf)]).size, others.length + 1);
  assert.equal(garageKey(FIELDS), undefined);
});

test('the guide has the limits of the check', () => {
  const guide = readFileSync(path.resolve(import.meta.dirname, '../../docs/make-an-object.md'), 'utf8');
  const part = guide.slice(guide.indexOf('\n## An underground garage\n'), guide.indexOf('\n## Light by night\n'));
  const { slope, lane, roundLane, innerRadius, clear, over, before, beforeStair, foot, side, depth, away, area, edgeClear } = GARAGE_LIMITS;
  for (const words of [`at most ${slope * 100} %`, `at least ${lane} m wide, in a round ramp ${roundLane} m`, `at least ${innerRadius} m from the middle`, `${clear[0]} to ${clear[1]} m`, `${over} m over a ramp`, `${before} m in front of a ramp`, `${beforeStair} m in front of stairs`, `${foot} m are free`, `at most ${side} m long, at most ${depth} m deep, and at most ${away} m away`, `${area} m²`, `needs ${edgeClear} m under`]) assert.ok(part.includes(words), words);
});
