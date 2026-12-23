import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Polygon, Rect } from '../lib/geometry.ts';
import { gpkgLine } from '../map/test-helpers.ts';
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
}

const rowOf = (l: Line) => ({ uuid: l.id, objektart: l.kind ?? '6m Strasse', belagsart: 'Hart', kunstbaute: l.structure ?? 'Keine', richtungsgetrennt: l.divided ? 'Wahr' : 'Falsch', kreisel: l.ring ? 'Wahr' : 'Falsch', verkehrsbedeutung: null, geom: gpkgLine(l.at.map(([e, n]) => [E + e, N + n, 400])) });

const box = (e0: number, n0: number, e1: number, n1: number): Polygon => [[[E + e0, N + n0], [E + e1, N + n0], [E + e1, N + n1], [E + e0, N + n1], [E + e0, N + n0]]];

/** The widths of the lines, by id, as "width source"; `rect`: what the asking block reads. */
function widths(lines: readonly Line[], areas: readonly (Polygon | [Polygon, MaskKind])[], rect: Rect = { minE: E - 2000, minN: N - 2000, maxE: E + 2000, maxN: N + 2000 }): Record<string, string> {
  const mask = new RoadMask();
  for (const a of areas) {
    const [polygon, kind] = (a.length === 2 && typeof a[1] === 'string' ? a : [a, 'road']) as [Polygon, MaskKind];
    mask.add(polygon, kind);
  }
  const boxed = lines.map((l) => ({ l, es: l.at.map((p) => E + p[0]), ns: l.at.map((p) => N + p[1]) }));
  const m = new RoadMeasure(rect, {
    rows: (r) => boxed.filter(({ es, ns }) => Math.min(...es) <= r.maxE && Math.max(...es) >= r.minE && Math.min(...ns) <= r.maxN && Math.max(...ns) >= r.minN).map(({ l }) => rowOf(l)),
    mask: () => mask,
  });
  return Object.fromEntries(m.widths(rect).map((w) => [w.uuid, `${w.width} ${w.source}`]));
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

test('only the paved classes are measured, no roundabout and no single carriageway', () => {
  const area = [box(-20, -4, 220, 4)];
  for (const l of [{ kind: 'Autobahn' }, { kind: 'Autostrasse' }, { kind: 'Einfahrt' }, { kind: 'Platz' }, { kind: '2m Weg' }, { ring: true }, { divided: true }]) assert.deepEqual(widths([{ id: 'a', at: [[0, 0], [200, 0]], ...l }], area), {}, JSON.stringify(l));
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

test('one carriageway of a divided road keeps the width of its class: its line runs along the inner edge', () => {
  assert.deepEqual(widths([{ id: 'a', kind: '8m Strasse', divided: true, at: [[0, 0.2], [200, 0.2]] }], [box(-20, -7.8, 220, 0.4)]), {});
  // and it does not change the short piece where the two become one road
  const lines: Line[] = [{ id: 'a', at: [[-200, 0], [0, 0]] }, { id: 's', at: [[0, 0], [20, 0]] }, { id: 'd', divided: true, at: [[20, 0], [220, 0]] }];
  assert.equal(widths(lines, [box(-220, -4, 20, 4), box(20, -7, 240, 0.2)]).s, '8 measured');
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

test('two blocks that share a line give it the same width, whatever the order of the data', () => {
  const lines: Line[] = Array.from({ length: 40 }, (_, i) => ({ id: `l${String(i).padStart(2, '0')}`, kind: i % 7 === 3 ? '4m Strasse' : '6m Strasse', ...(i % 9 === 5 ? { structure: 'Bruecke' } : {}), at: [[i * 60, 0], [(i + 1) * 60, 0]] as XY[] }));
  const areas = lines.map((_, i) => box(i * 60, -3 - (i % 5) * 0.4, (i + 1) * 60, 3 + (i % 5) * 0.4));
  const part = (minE: number, maxE: number) => ({ minE: E + minE, maxE: E + maxE, minN: N - 100, maxN: N + 100 });
  const [west, east] = [widths(lines, areas, part(0, 1100)), widths([...lines].reverse(), [...areas].reverse(), part(1000, 2400))];
  const shared = Object.keys(west).filter((id) => id in east);
  assert.ok(shared.length >= 2);
  for (const id of shared) assert.equal(west[id], east[id], id);
});
