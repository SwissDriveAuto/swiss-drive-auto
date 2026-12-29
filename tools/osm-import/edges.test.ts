import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LV95 } from '../lib/crs.ts';
import { blockCells, parseBlockId } from '../lib/blocks.ts';
import { buildRoadNetwork, pointAt, profileAt } from '../map/road-network.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from '../map/roads.ts';
import { lv95Area } from './area.ts';
import { crossesEdge, edgeHeights, holdEdges, MARGIN, sharedEdges } from './edges.ts';
import { landTables, LocalMap, type Row } from './features.ts';
import { landEnds, limitGrades } from './grades.ts';
import { keyOf } from './joins.ts';
import type { OsmExtract, OsmWay } from './pbf.ts';
import { roadTables } from './roads.ts';

/** Two blocks side by side, at an invented place of the grid; the edge between them, and the middle of it. */
const [WEST, EAST] = ['2592-1200', '2608-1200'];
const [E0, N0] = [2608000, 1208500];
type Ground = (e: number, n: number) => number;

/** What an import of one block makes of the roads: it has the ways that come within `MARGIN` m of the block. */
function imported(block: string, ways: { tags: OsmWay['tags']; line: [number, number][] }[], ground: Ground) {
  const { crs, cells, rect } = lv95Area([...blockCells(parseBlockId(block))]);
  const osm: OsmExtract = { positions: new Map(), nodes: [], ways: new Map(), relations: [] };
  const ids = new Map<string, number>();
  ways.forEach(({ tags, line }, i) => {
    const es = line.map(([e]) => E0 + e);
    if (Math.max(...es) < rect.minE - MARGIN || Math.min(...es) > rect.maxE + MARGIN) return;
    const refs = line.map(([e, n]) => {
      const key = `${e},${n}`;
      if (!ids.has(key)) ids.set(key, ids.size + 1);
      const g = LV95.toWgs84({ e: E0 + e, n: N0 + n });
      osm.positions.set(ids.get(key)!, [g.lon, g.lat]);
      return ids.get(key)!;
    });
    osm.ways.set(i + 1, { id: i + 1, tags, refs });
  });
  // the heights end one cell beyond the block
  const known: Ground = (e, n) => ground(Math.max(rect.minE - 1000, Math.min(rect.maxE + 1000, e)) - E0, n - N0);
  const map = new LocalMap(osm, crs);
  const held = holdEdges(roadTables(map, known, () => undefined).tables.tlm_strassen_strasse!, edgeHeights(osm, crs, cells, known));
  const rows = limitGrades(held.rows, landTables(map).tlm_oev_eisenbahn!, known, held.fixed);
  const lines = rows.map((r): RoadLine => ({ ...(classifyRoad(r.values as unknown as RoadAttributes, { tunnels: true }) as Omit<RoadLine, 'points'>), open: true, points: r.line! }));
  const net = buildRoadNetwork(lines, { minE: rect.minE - 500, minN: N0 - 1000, maxE: rect.maxE + 500, maxN: N0 + 1000 }, { heightAt: known });
  /** The built heights of the roads on the edge. */
  const built = net.lines.flatMap((l) => {
    const out: number[] = [];
    for (let s = 0; s + 0.5 <= l.length; s += 0.5) if (pointAt(l, s)[0] < E0 !== pointAt(l, s + 0.5)[0] < E0) out.push(profileAt(l.profile, s + 0.25).h);
    return out;
  });
  return { rows, built };
}

const motorway = { highway: 'motorway', lanes: '2' };

test('two blocks imported on their own give a bridge one height at their edge', () => {
  // a level deck over the edge; only the block in the east knows the steep road behind its far end
  const ground: Ground = (e) => 100 + 0.25 * Math.max(0, Math.min(80, e - 310));
  const ways = [
    { tags: motorway, line: [[-500, 0], [-100, 0]] as [number, number][] },
    { tags: { ...motorway, bridge: 'yes', layer: '1' }, line: [[-100, 0], [310, 0]] as [number, number][] },
    { tags: motorway, line: [[310, 0], [390, 0]] as [number, number][] },
    { tags: motorway, line: [[390, 0], [900, 0]] as [number, number][] },
  ];
  const [west, east] = [imported(WEST, ways, ground), imported(EAST, ways, ground)];
  // both have the bridge, and the east still takes the steepness out of the road behind it
  const far = (x: typeof west): number => Math.max(...x.rows.filter((r) => r.values.kunstbaute === 'Bruecke').map((r) => r.line!.at(-1)!));
  assert.ok(far(east) > far(west) + 1, `${far(east)} and ${far(west)}`);
  assert.deepEqual([west.built.length, east.built.length], [1, 1]);
  assert.ok(Math.abs(west.built[0]! - east.built[0]!) < 0.05, `${west.built[0]} and ${east.built[0]}`);
});

test('a road that has a point on the edge keeps one height there', () => {
  const ground: Ground = (e) => 100 + 0.25 * Math.max(0, Math.min(80, e - 310));
  const ways = [
    { tags: { ...motorway, bridge: 'yes', layer: '1' }, line: [[-100, 0], [0, 0]] as [number, number][] },
    { tags: { ...motorway, bridge: 'yes', layer: '1' }, line: [[0, 0], [310, 0]] as [number, number][] },
    { tags: motorway, line: [[310, 0], [390, 0]] as [number, number][] },
    { tags: motorway, line: [[-500, 0], [-100, 0]] as [number, number][] },
  ];
  const at = (x: ReturnType<typeof imported>): number[] => x.rows.flatMap((r) => r.line!.flatMap((v, i) => (i % 3 === 0 && Math.abs(v - E0) < 1 ? [r.line![i + 2]!] : [])));
  const [west, east] = [at(imported(WEST, ways, ground)), at(imported(EAST, ways, ground))];
  assert.ok(west.length >= 2 && east.length >= 2);
  assert.ok(Math.max(...west, ...east) - Math.min(...west, ...east) < 0.05, `${west} and ${east}`);
});

test('the edges that another import may share', () => {
  const cells = lv95Area(['2607,1208', '2608,1208', '2609,1208']).cells;
  const edges = sharedEdges(cells);
  // around the three cells 8, and the edge of the blocks between the first two
  assert.equal(edges.length, 9);
  assert.ok(edges.some((e) => e.axis === 0 && e.at === 2608000 && e.from === 1208000));
  assert.ok(!edges.some((e) => e.axis === 0 && e.at === 2609000));
});

test('roads that meet on an edge all get the height there, without a point twice', () => {
  const edge = sharedEdges(lv95Area(['2608,1208']).cells).find((e) => e.axis === 0 && e.at === E0)!;
  const row = (id: string, ...points: [number, number, number][]) => ({ values: { uuid: id, kunstbaute: 'Bruecke' }, line: points.flatMap(([e, n, h]) => [E0 + e, N0 + n, h]) });
  const { rows, fixed } = holdEdges([row('w1-0', [-50, 0, 100], [0, 0, 100]), row('w1-1', [0, 0, 100], [50, 0, 100]), row('w2-2', [0, 0, 100], [0, 50, 100]), row('w3-3', [-50, 90, 100], [50, 90, 100])], [
    { way: 'w1', edge, p: [E0, N0], h: 102 },
    { way: 'w3', edge, p: [E0, N0 + 90.5], h: 103 },
  ]);
  assert.deepEqual(rows.map((r) => r.line!.filter((_, i) => i % 3 === 2)), [[100, 102], [102, 100], [102, 100], [100, 103, 100]]);
  assert.ok(fixed(keyOf(E0, N0)));
  // the point inside the last road is that road's own
  assert.ok(fixed(keyOf(E0, N0 + 90), rows[3]) && !fixed(keyOf(E0, N0 + 90)) && !fixed(keyOf(E0, N0 + 90), rows[0]));
});

test('a bridge and the road under it that cross on an edge keep their own heights', () => {
  const edge = sharedEdges(lv95Area(['2608,1208']).cells).find((e) => e.axis === 0 && e.at === E0)!;
  const row = (id: string, h: number, n: number) => ({ values: { uuid: id, kunstbaute: h > 100 ? 'Bruecke' : 'Keine' }, line: [E0 - 50, N0 - n, h, E0 + 50, N0 + n, h] });
  const heights = [{ way: 'w1', edge, p: [E0, N0] as [number, number], h: 106 }, { way: 'w2', edge, p: [E0, N0] as [number, number], h: 100 }];
  for (const list of [heights, [...heights].reverse()]) {
    const { rows, fixed } = holdEdges([row('w1-0', 106, 0), row('w2-1', 100, 40)], list);
    const graded = limitGrades(rows, [], () => 100, fixed);
    assert.deepEqual(graded.map((r) => r.line!.filter((_, i) => i % 3 === 2)), [[106, 106, 106], [100, 100, 100]]);
  }
});

test('a long bridge without a node near the edge has one height there too', () => {
  const ground: Ground = (e) => 100 + 0.25 * Math.max(0, Math.min(80, e - 400));
  const ways = [
    { tags: motorway, line: [[-900, 0], [-400, 0]] as [number, number][] },
    { tags: { ...motorway, bridge: 'yes', layer: '1' }, line: [[-400, 0], [400, 0]] as [number, number][] },
    { tags: motorway, line: [[400, 0], [480, 0]] as [number, number][] },
    { tags: motorway, line: [[480, 0], [900, 0]] as [number, number][] },
  ];
  const [west, east] = [imported(WEST, ways, ground), imported(EAST, ways, ground)];
  assert.ok(Math.abs(west.built[0]! - east.built[0]!) < 0.05, `${west.built[0]} and ${east.built[0]}`);
});

test('a bridge over an edge clears a railway that has no node near it', () => {
  const road = { highway: 'primary' };
  // across the edge, and beside it without crossing it
  for (const rail of [[[-75, -2500], [75, 2500]], [[20, -2500], [20, 2500]]] as [number, number][][]) {
    const ways: Parameters<typeof imported>[1] = [
      { tags: road, line: [[-200, 0], [-40, 0]] },
      { tags: { ...road, bridge: 'yes', layer: '1' }, line: [[-40, 0], [40, 0]] },
      { tags: road, line: [[40, 0], [200, 0]] },
      { tags: { railway: 'rail' }, line: rail },
    ];
    for (const block of [WEST, EAST]) {
      const deck = imported(block, ways, () => 500).rows.find((r) => r.values.kunstbaute === 'Bruecke' && r.values.uuid!.startsWith('w2-'))!;
      const heights = deck.line!.filter((_, i) => i % 3 === 2);
      assert.ok(Math.min(...heights) > 506, `${block}: ${heights}`);
    }
  }
});

test('two imports leave a dead-end bridge over their common edge alike', () => {
  const [west, east] = [lv95Area(['2607,1208']).cells, lv95Area(['2608,1208']).cells];
  const at = 2608000;
  const n = 1208500;
  // a ramp, and a bridge over the edge that only the east knows to end in the air
  const rows = [[at - 900, 100, at - 400, 105], [at - 400, 105, at + 500, 105]].map(([e0, h0, e1, h1], i): Row => ({ values: { uuid: `w${i}-0`, objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Bruecke' }, line: [e0!, n, h0!, e1!, n, h1!], ...(i ? {} : { ramp: true }) }));
  const kinds = (cells: typeof west, read: number) => landEnds(rows, () => 100, (_, e) => e > read, crossesEdge(cells)).map((r) => `${r.values.uuid} ${r.values.kunstbaute}`);
  assert.deepEqual(kinds(west, at + 300), kinds(east, Infinity));
  assert.equal(kinds(east, Infinity).length, 2);
  assert.ok(!crossesEdge(east)(rows[0]!));
});

test('a tunnel of several lines under a block edge has one height there in both imports', () => {
  // only the block in the east knows the far mouth, which lies 25 m higher
  const ground: Ground = (e) => 100 + 25 * Math.max(0, Math.min(1, (e - 450) / 200)) + 60 * Math.max(0, 1 - Math.abs(e - 100) / 550);
  const tunnel = { highway: 'secondary', tunnel: 'yes', layer: '-1' };
  const ways = [
    { tags: { highway: 'secondary' }, line: [[-900, 0], [-500, 0]] as [number, number][] },
    { tags: tunnel, line: [[-500, 0], [200, 0]] as [number, number][] },
    { tags: tunnel, line: [[200, 0], [400, 0]] as [number, number][] },
    { tags: tunnel, line: [[400, 0], [700, 0]] as [number, number][] },
    { tags: { highway: 'secondary' }, line: [[700, 0], [1100, 0]] as [number, number][] },
  ];
  const [west, east] = [imported(WEST, ways, ground), imported(EAST, ways, ground)];
  const at = (x: typeof west): number => {
    const l = x.rows.find((r) => r.values.uuid!.startsWith('w2-'))!.line!;
    const i = Array.from({ length: l.length / 3 }, (_, k) => k).find((k) => Math.abs(l[k * 3]! - E0) < 0.5)!;
    return l[i * 3 + 2]!;
  };
  assert.ok(Math.abs(at(west) - at(east)) < 0.05, `${at(west)} and ${at(east)}`);
});
