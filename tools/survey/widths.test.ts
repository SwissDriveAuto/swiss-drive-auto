import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon, Rect } from '../lib/geometry.ts';
import { gpkgLine } from '../map/test-helpers.ts';
import type { RoadWidth } from './format.ts';
import { RoadMask, RoadMeasure, stationWidth, type MaskKind } from './widths.ts';

/** Fictional roads around a round corner of the grid. */
const E = 2_600_000;
const N = 1_200_000;

type XY = [number, number];
interface Line {
  id: string;
  kind?: string;
  at: XY[];
  structure?: string;
  divided?: boolean;
  ring?: boolean;
  height?: number;
}

const rowOf = (l: Line) => ({ uuid: l.id, objektart: l.kind ?? '6m Strasse', belagsart: 'Hart', kunstbaute: l.structure ?? 'Keine', richtungsgetrennt: l.divided ? 'Wahr' : 'Falsch', kreisel: l.ring ? 'Wahr' : 'Falsch', verkehrsbedeutung: null, geom: gpkgLine(l.at.map(([e, n]) => [E + e, N + n, l.height ?? 400])) });

const box = (e0: number, n0: number, e1: number, n1: number): Polygon => [[[E + e0, N + n0], [E + e1, N + n0], [E + e1, N + n1], [E + e0, N + n1], [E + e0, N + n0]]];

const AROUND: Rect = { minE: E - 2000, minN: N - 2000, maxE: E + 2000, maxN: N + 2000 };

/** The widths of the lines, by id, as "width source"; `rect`: what the asking block reads. */
function widths(lines: readonly Line[], areas: readonly (Polygon | [Polygon, MaskKind])[], rect: Rect = AROUND): Record<string, string> {
  return Object.fromEntries(measured(lines, areas, rect).map((w) => [w.uuid, `${w.width} ${w.source}`]));
}

function measured(lines: readonly Line[], areas: readonly (Polygon | [Polygon, MaskKind])[], rect: Rect = AROUND): RoadWidth[] {
  const mask = new RoadMask();
  for (const a of areas) {
    const [polygon, kind] = (a.length === 2 && typeof a[1] === 'string' ? a : [a, 'road']) as [Polygon, MaskKind];
    mask.add(polygon, kind);
  }
  return measureOf(lines, mask, rect).widths(rect);
}

/** The canton files (by number) that gave the widths; one area per file. */
function sourcesOf(lines: readonly Line[], areas: readonly Polygon[], rect: Rect = AROUND): number[] {
  const mask = new RoadMask();
  for (const [i, a] of areas.entries()) mask.add(a, 'road', i);
  const m = measureOf(lines, mask, rect);
  m.widths(rect);
  return [...m.used].sort();
}

function measureOf(lines: readonly Line[], mask: RoadMask, rect: Rect): RoadMeasure {
  const boxed = lines.map((l) => ({ l, es: l.at.map((p) => E + p[0]), ns: l.at.map((p) => N + p[1]) }));
  return new RoadMeasure(rect, {
    rows: (r) => boxed.filter(({ es, ns }) => Math.min(...es) <= r.maxE && Math.max(...es) >= r.minE && Math.min(...ns) <= r.maxN && Math.max(...ns) >= r.minN).map(({ l }) => rowOf(l)),
    mask: () => mask,
  });
}

test('a line gets the width of the road area around it, and its class limits hold', () => {
  const road = (w: number) => widths([{ id: 'a', at: [[0, 0], [200, 0]] }], [box(-20, -w / 2, 220, w / 2)]);
  assert.deepEqual(road(8.2), { a: '8.2 measured' });
  assert.deepEqual(road(5), { a: '5.6 least' }, '0.8 of the 7 m of the class');
  assert.deepEqual(road(12), { a: '10 most' }, '3 m more than the class');
  assert.deepEqual(road(3), {}, 'too narrow to be this road');
  assert.deepEqual(road(18), {}, 'a square, not a road');
  assert.deepEqual(widths([{ id: 'a', at: [[0, 0], [200, 0]] }], []), {}, 'no survey');
  assert.deepEqual(widths([{ id: 'a', kind: '3m Strasse', at: [[0, 0], [200, 0]] }], [box(-20, -1.3, 220, 1.3)]), { a: '3 least' }, 'never narrower than the viewer drives');
});

test('only the paved classes are measured, and no open piece of a roundabout', () => {
  const area = [box(-20, -4, 220, 4)];
  for (const l of [{ kind: 'Autobahn' }, { kind: 'Autostrasse' }, { kind: 'Einfahrt' }, { kind: 'Platz' }, { kind: '2m Weg' }, { ring: true }, { kind: 'Autobahn', divided: true }, { kind: 'Einfahrt', divided: true }]) assert.deepEqual(widths([{ id: 'a', at: [[0, 0], [200, 0]], ...l }], area), {}, JSON.stringify(l));
});

test('a roundabout has one width: from its line, the edge of the island, to the outer edge between its roads', () => {
  const circle = (r: number, from = 0, to = 360): XY[] => Array.from({ length: Math.round((to - from) / 10) + 1 }, (_, i) => [r * Math.cos(((from + i * 10) * Math.PI) / 180), r * Math.sin(((from + i * 10) * Math.PI) / 180)]);
  const at = (r: number): [number, number][] => circle(r).map(([e, n]) => [E + e, N + n]);
  const ring: Line[] = [{ id: 'a', ring: true, at: circle(10, 0, 90) }, { id: 'b', ring: true, at: circle(10, 90, 360) }];
  const arms: Line[] = [{ id: 'x', at: [[10, 0], [150, 0]] }, { id: 'y', at: [[0, 10], [0, 150]] }];
  const mouths = [box(17.9, -4, 170, 4), box(-4, 17.9, 4, 170)];
  /** `inner`: the edge of the island in the survey. */
  const of = (outer: number, inner = 10) => widths([...ring, ...arms], [[at(outer), at(inner)], ...mouths]);
  assert.deepEqual([of(18).a, of(18).b], ['8 measured', '8 measured']);
  assert.equal(of(18, 8).a, '8 measured', 'the paved rim of the island is not a part of the ring');
  assert.equal(of(21).a, '10 most');
  assert.equal(widths(ring, []).a, undefined, 'no survey');
});

test('a line beside the middle of its road draws at most half a metre over the edge', () => {
  assert.equal(stationWidth(4, 4, 7), 8);
  assert.equal(stationWidth(3.5, 4, 7), 7.5);
  assert.equal(stationWidth(2.5, 6, 7), 6);
  assert.equal(stationWidth(undefined, 4, 7), undefined);
});

test('a traffic island is part of the road', () => {
  const [left, right, island] = [box(-20, 1, 220, 5), box(-20, -5, 220, -1), box(-20, -1, 220, 1)];
  // the survey's areas do not overlap: the road has a hole for the island
  assert.deepEqual(widths([{ id: 'a', kind: '8m Strasse', at: [[0, 0.2], [200, 0.2]] }], [left, [island, 'island'], right]), { a: '10 measured' });
});

test('one carriageway of a divided road is as wide as from its line, the inner edge, to the outer edge', () => {
  const east: Line = { id: 'e', divided: true, at: [[0, 0], [200, 0]] };
  const west: Line = { id: 'w', divided: true, at: [[200, 3], [0, 3]] };
  // a gap, a traffic island and no gap at all between the two
  const areas: [string, (Polygon | [Polygon, MaskKind])[]][] = [
    ['gap', [box(-20, -8, 220, 0.2), box(-20, 2.8, 220, 12)]],
    ['island', [box(-20, -8, 220, 0.2), [box(-20, 0.2, 220, 2.8), 'island'], box(-20, 2.8, 220, 12)]],
    ['one area', [box(-20, -8, 220, 12)]],
    ['the line on the island', [box(-20, -8, 220, -0.4), box(-20, 3.4, 220, 12)]],
  ];
  for (const [name, a] of areas) assert.deepEqual(widths([east, west], a), { e: '8 measured', w: '9 measured' }, name);
  assert.deepEqual(widths([east], [box(-20, -5, 220, 0)]), { e: '5.6 least' });
  assert.deepEqual(widths([east], [box(-20, -12, 220, 0)]), { e: '10 most' });
  assert.deepEqual(widths([east], [box(-20, 1, 220, 9)]), {}, 'a road on the other side only');
  assert.deepEqual(widths([east], []), {}, 'no survey');
});

test('a carriageway ends where a road beside it begins, also without a gap', () => {
  const area = [box(-20, -14, 220, 0)];
  const main: Line = { id: 'm', divided: true, at: [[0, 0], [200, 0]] };
  // (a street of the class 3 m is 3.4 m wide around its line)
  const beside = (o: Partial<Line>) => widths([main, { id: 'o', at: [[0, -10], [200, -10]], ...o }], area).m;
  assert.equal(beside({ kind: '3m Strasse' }), '8.3 measured');
  assert.equal(beside({ kind: '3m Strasse', divided: true, at: [[0, -9], [200, -9]] }), '9 measured', 'its line is its near edge');
  assert.equal(beside({ kind: '3m Strasse', divided: true, at: [[200, -12], [0, -12]] }), '8.6 measured', 'and the far one when it comes the other way');
  assert.equal(beside({ kind: '2m Weg' }), '10 most', 'a path is a part of the road');
  assert.equal(beside({ kind: '3m Strasse', structure: 'Bruecke' }), '10 most', 'nor does a bridge over it count');
  assert.equal(beside({ kind: '3m Strasse', at: [[100, -100], [100, -5]] }), '10 most', 'nor a side street');
  // a street that comes near for 30 m only: at another height the carriageway would hang over it
  const short = { kind: '3m Strasse', at: [[80, -10], [110, -10]] as XY[] };
  assert.equal(beside(short), '10 most');
  assert.equal(beside({ ...short, height: 398 }), '8.3 most');
  assert.equal(beside({ ...short, at: [[80, -7], [110, -7]], height: 398 }), '7 most', 'but as wide as its class');
});

test('a carriageway and a two-way road give each other no width', () => {
  const lines: Line[] = [{ id: 'a', at: [[-200, 0], [0, 0]] }, { id: 's', at: [[0, 0], [20, 0]] }, { id: 'd', divided: true, at: [[20, 0], [220, 0]] }];
  const areas = [box(-220, -4, 20, 4), box(20, -9, 240, 0.2)];
  assert.deepEqual(widths(lines, areas), { a: '8 measured', s: '8 measured', d: '9 measured' });
  // a bridge between them has the width of its like
  const bridge = (divided: boolean) => widths([lines[0]!, { id: 's', structure: 'Bruecke', divided, at: [[0, 0], [20, 0]] }, lines[2]!], areas).s;
  assert.equal(bridge(false), '8 structure');
  assert.equal(bridge(true), '9 structure');
});

test('how much of a line is close to its width', () => {
  // 200 m, a bay of 50 m, 3 m deep
  const [road] = measured([{ id: 'a', divided: true, at: [[0, 0], [200, 0]] }], [box(-20, -8, 220, 0), box(100, -11, 150, -8)]);
  assert.equal(road!.width, 8);
  assert.ok(road!.close! > 0.65 && road!.close! < 0.8, `${road!.close}`);
});

test('junctions, bus bays and short gaps in the areas do not change a width', () => {
  // the mouth of a junction at both ends, a bay of 30 m on one side, and a gap of 5 cm between two areas along the line
  const areas = [box(-20, -3.5, 220, 0), box(-20, 0.05, 220, 3.5), box(-20, -30, 8, 30), box(192, -30, 220, 30), box(80, 3.5, 110, 6.5)];
  assert.deepEqual(widths([{ id: 'a', at: [[0, 0], [200, 0]] }], areas), { a: '7 measured' });
});

test('one road cut into lines has no steps: the lines are measured together, within 100 m', () => {
  const lines: Line[] = [0, 40, 80, 120, 160].map((x, i) => ({ id: `l${i}`, at: [[x, 0], [x + 40, 0]] }));
  // the middle line has a wider piece of its own
  const areas = [box(-20, -3.5, 220, 3.5), box(80, 3.5, 120, 5)];
  assert.deepEqual(new Set(Object.values(widths(lines, areas))), new Set(['7 measured']));
  // where the road really gets wider, its lines do
  const wide = widths([{ id: 'a', at: [[-300, 0], [0, 0]] }, { id: 'b', at: [[0, 0], [300, 0]] }], [box(-320, -3.5, 0, 3.5), box(0, -4.5, 320, 4.5)]);
  assert.deepEqual(wide, { a: '7 measured', b: '9 measured' });
});

test('a short piece between two roads is not narrower or wider than both', () => {
  const lines: Line[] = [{ id: 'a', at: [[-200, 0], [0, 0]] }, { id: 's', kind: '4m Strasse', at: [[0, 0], [20, 0]] }, { id: 'b', at: [[20, 0], [220, 0]] }];
  assert.deepEqual(widths(lines, [box(-220, -3.8, 0, 3.8), box(20, -3.6, 240, 3.6)]), { a: '7.6 measured', b: '7.2 measured', s: '7.2 between' });
  // a long one stays what it is
  assert.equal(widths([lines[0]!, { ...lines[1]!, at: [[0, 0], [60, 0]] }, { id: 'b', at: [[60, 0], [260, 0]] }], [box(-220, -3.8, 0, 3.8), box(0, -2.4, 60, 2.4), box(60, -3.6, 280, 3.6)]).s, '4.8 measured');
});

test('a bridge has the width of the road at its ends: of the narrower one, and of its own class where that goes on', () => {
  const lines: Line[] = [
    { id: 'a', at: [[-200, 0], [0, 0]] },
    { id: 'x', structure: 'Bruecke', at: [[0, 0], [30, 0]] },
    { id: 'y', structure: 'Bruecke', at: [[30, 0], [60, 0]] },
    { id: 'b', at: [[60, 0], [260, 0]] },
  ];
  const areas = [box(-220, -4, 0, 4), box(0, -6, 60, 6), box(60, -3.7, 280, 3.7)];
  assert.deepEqual(widths(lines, areas), { a: '8 measured', b: '7.4 measured', x: '7.4 structure', y: '7.4 structure' });
  const lane = { ...lines[3]!, kind: '3m Strasse' };
  assert.equal(widths([...lines.slice(0, 3), lane], [areas[0]!, box(60, -1.8, 280, 1.8)]).x, '8 structure', 'a lane at the other end does not make it narrow');
  assert.equal(widths(lines, []).x, undefined);
  const narrow = [{ ...lines[2]!, kind: '4m Strasse' }, { ...lines[3]!, kind: '4m Strasse' }];
  assert.equal(widths([...lines.slice(0, 2), ...narrow], [areas[0]!, box(60, -2.9, 280, 2.9)]).x, '5.8 structure', 'one of two classes has the width of the narrower end');
});

test('without a measurement no rule changes a width: not between two roads, not on a bridge', () => {
  const link: Line[] = [{ id: 'a', at: [[-200, 0], [0, 0]] }, { id: 's', kind: '3m Strasse', at: [[0, 0], [20, 0]] }, { id: 'b', at: [[20, 0], [220, 0]] }];
  assert.deepEqual(widths(link, [box(0, 500, 200, 508)]), {}, 'survey elsewhere only');
  // measured on one side: the narrower road beside is the one that decides, and it was not measured
  assert.deepEqual(widths(link, [box(-220, -4.5, 0, 4.5)]), { a: '9 measured' });
  assert.equal(widths(link, [box(-220, -3, 0, 3)]).s, '6 between', 'and here it was');
  const bridge: Line[] = [{ id: 'a', kind: '10m Strasse', at: [[-200, 0], [0, 0]] }, { id: 'x', structure: 'Bruecke', at: [[0, 0], [30, 0]] }, { id: 'b', kind: '4m Strasse', at: [[30, 0], [230, 0]] }];
  assert.deepEqual(widths(bridge, [box(-220, -5, 0, 5)]), { a: '10 measured' });
});

test('a short piece before a divided road keeps its width, also when the divided piece is as short', () => {
  const lines: Line[] = [{ id: 'a', kind: '8m Strasse', at: [[-200, 0], [0, 0]] }, { id: 's', at: [[0, 0], [20, 0]] }, { id: 'd', divided: true, at: [[20, 0], [25, 0]] }, { id: 'b', kind: '8m Strasse', at: [[25, 0], [225, 0]] }];
  assert.deepEqual(widths(lines, [box(-220, -4.8, 0, 4.8), box(25, -4.6, 245, 4.6)]), { a: '9.6 measured', b: '9.2 measured' });
});

test('a bridge that ends at a tunnel has the width of its own end, and so has the tunnel', () => {
  const lines: Line[] = [
    { id: 'a', at: [[-200, 0], [0, 0]] },
    { id: 'x', structure: 'Bruecke', at: [[0, 0], [30, 0]] },
    { id: 'y', kind: '4m Strasse', structure: 'Tunnel', at: [[30, 0], [60, 0]] },
    { id: 'b', kind: '4m Strasse', at: [[60, 0], [260, 0]] },
  ];
  assert.deepEqual(widths(lines, [box(-220, -4, 0, 4), box(60, -2.5, 280, 2.5)]), { a: '8 measured', b: '5 measured', x: '8 structure', y: '5 structure' });
  // a gallery before a tunnel is one tube with it
  assert.deepEqual(widths(lines.map((l) => (l.id === 'x' ? { ...l, structure: 'Galerie' } : l)), [box(-220, -4, 0, 4), box(60, -2.5, 280, 2.5)]), { a: '8 measured', b: '5 measured', x: '5.6 structure', y: '5.6 structure' });
  // a bridge between two tunnels has no road at its ends: the narrower tunnel counts
  const valley: Line[] = [lines[0]!, { id: 't', structure: 'Tunnel', at: [[0, 0], [30, 0]] }, { id: 'x', structure: 'Bruecke', at: [[30, 0], [60, 0]] }, { id: 'u', structure: 'Tunnel', at: [[60, 0], [90, 0]] }, { id: 'b', at: [[90, 0], [290, 0]] }];
  assert.deepEqual(widths(valley, [box(-220, -4, 0, 4), box(90, -3.7, 310, 3.7)]), { a: '8 measured', b: '7.4 measured', t: '8 structure', u: '7.4 structure', x: '7.4 structure' });
});

test('only the files of the stations that count are named: those of the lines asked for, also through a bridge or a short piece', () => {
  const west: Rect = { ...AROUND, maxE: E + 190 };
  const on: Line[] = [{ id: 'a', at: [[0, 0], [200, 0]] }, { id: 'b', at: [[200, 0], [600, 0]] }];
  assert.deepEqual(sourcesOf(on, [box(-20, -4, 350, 4), box(350, -4, 620, 4)], west), [0], 'a file that starts 150 m after the line');
  assert.deepEqual(sourcesOf(on, [box(-20, -4, 260, 4), box(260, -4, 620, 4)], west), [0, 1], 'and one that starts 60 m after it');
  const bridge: Line[] = [{ id: 'a', at: [[-200, 0], [0, 0]] }, { id: 'x', structure: 'Bruecke', at: [[0, 0], [30, 0]] }, { id: 'b', at: [[30, 0], [230, 0]] }];
  const middle: Rect = { ...AROUND, minE: E + 5, maxE: E + 25 };
  assert.deepEqual(sourcesOf(bridge, [box(-220, -4, 0, 4), box(30, -3.7, 250, 3.7), box(-220, 50, 0, 58)], middle), [0, 1]);
  const link: Line[] = [bridge[0]!, { id: 's', kind: '4m Strasse', at: [[0, 0], [20, 0]] }, { id: 'b', at: [[20, 0], [220, 0]] }];
  assert.deepEqual(sourcesOf(link, [box(-220, -4, 0, 4), box(20, -3.7, 240, 3.7)], middle), [0, 1]);
});

test('a file that only joins the areas of another one is named too', () => {
  const line: Line = { id: 'a', at: [[0, 0], [200, 0]] };
  // the first file has both edges of the road, the second the strip between them
  const [low, high] = [[[0, -4], [200, 1.5]], [[0, 3], [200, 4]]].map(([a, b]) => box(a![0]!, a![1]!, b![0]!, b![1]!)[0]!);
  const mask = new RoadMask();
  mask.add([low!], 'road', 0);
  mask.add([high!], 'road', 0);
  mask.add(box(0, 1.4, 200, 3.1), 'road', 1);
  const m = measureOf([line], mask, AROUND);
  m.widths(AROUND);
  assert.deepEqual([...m.used].sort(), [0, 1]);
  assert.deepEqual(sourcesOf([line], [box(0, -4, 200, 4), box(0, 6, 200, 8)]), [0], 'not one beside the road');
});

test('two blocks that share a line give it the same width, whatever the order of the data', () => {
  const lines: Line[] = Array.from({ length: 40 }, (_, i) => ({ id: `l${String(i).padStart(2, '0')}`, kind: i % 7 === 3 ? '4m Strasse' : '6m Strasse', ...(i % 9 === 5 ? { structure: 'Bruecke' } : {}), at: [[i * 60, 0], [(i + 1) * 60, 0]] as XY[] }));
  const areas = lines.map((_, i) => box(i * 60, -3 - (i % 5) * 0.4, (i + 1) * 60, 3 + (i % 5) * 0.4));
  const part = (minE: number, maxE: number) => ({ minE: E + minE, maxE: E + maxE, minN: N - 100, maxN: N + 100 });
  const [west, east] = [widths(lines, areas, part(0, 1100)), widths([...lines].reverse(), [...areas].reverse(), part(1000, 2400))];
  const shared = Object.keys(west).filter((id) => id in east);
  assert.ok(shared.length >= 2);
  for (const id of shared) assert.equal(west[id], east[id], id);
});

test('beside a motorway the paved ground is measured to its edge, on the right of the line only', () => {
  const lines: Line[] = [{ id: 'm', kind: 'Autobahn', divided: true, at: [[0, 0], [200, 0]] }, { id: 'a', at: [[0, 100], [200, 100]] }];
  const reachOf = (areas: readonly Polygon[]) => {
    const mask = new RoadMask();
    for (const a of areas) mask.add(a, 'road');
    return measureOf(lines, mask, AROUND).paved(AROUND);
  };
  const got = reachOf([box(-20, -11, 100, 30), box(100, -8, 220, 30)]);
  assert.deepEqual(got.map((x) => x.uuid), ['m']);
  assert.equal(got[0]!.reach.length, 20);
  assert.ok(got[0]!.reach.every((r, i) => Math.abs(r! - (i < 10 ? 11 : 8)) < 0.11), got[0]!.reach.join());
  assert.ok(reachOf([]).every((x) => x.reach.every((r) => r === null)), 'no survey');
});
