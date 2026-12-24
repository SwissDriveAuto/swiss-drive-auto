/** Barriers of a fictional region: x east, y north, metres from the centre. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIXTURE_CENTRE } from '../map/test-helpers.ts';
import { LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { barrierKind, barriersOf } from './barriers.ts';
import type { TlmLine } from './match.ts';

type XY = readonly [number, number];
const { e: E, n: N } = FIXTURE_CENTRE;
const RECT = { minE: E - 1000, minN: N - 1000, maxE: E + 1000, maxN: N + 1000 };

/** An extract whose degrees are LV95 metres already. */
function osm(ways: readonly [id: number, line: XY[], tags: Tags][]): LocalMap {
  const positions = new Map<number, [number, number]>();
  const made = ways.map(([id, line, tags]) => [id, { id, tags, refs: line.map(([x, y], i) => (positions.set(id * 100 + i, [E + x, N + y]), id * 100 + i)) }] as const);
  return new LocalMap(
    { positions, nodes: [], ways: new Map(made), relations: [] } as unknown as ConstructorParameters<typeof LocalMap>[0],
    { fromWgs84: ({ lon, lat }: { lon: number; lat: number }) => ({ e: lon, n: lat }) } as unknown as ConstructorParameters<typeof LocalMap>[1],
  );
}
const road = (kind: string, y: number, width: number, over: Partial<TlmLine> = {}): TlmLine => ({ kind, width, offset: 0, level: 'ground', pts: [[E - 900, N + y], [E + 900, N + y]], ...over }) as unknown as TlmLine;
const ROADS = [road('Autobahn', 0, 10), road('6m Strasse', 300, 6)];
const found = (ways: Parameters<typeof osm>[0], taken: string[] = [], roads = ROADS) => barriersOf(osm(ways), roads, RECT, new Set(taken)).map((b) => [b.osm, b.kind, b.height]);

test('the kinds of barriers; walls, garden things and what is on a bridge or in a tunnel are none', () => {
  assert.equal(barrierKind({ barrier: 'guard_rail' }), 'guardrail');
  assert.equal(barrierKind({ barrier: 'jersey_barrier' }), 'concrete');
  assert.equal(barrierKind({ barrier: 'wall', wall: 'noise_barrier' }), 'noise');
  assert.equal(barrierKind({ barrier: 'retaining_wall', wall: 'noise_barrier' }), 'noise');
  for (const t of [{ barrier: 'wall' }, { barrier: 'hedge' }, { barrier: 'guard_rail', bridge: 'yes' }, { barrier: 'guard_rail', layer: '1' }, { barrier: 'guard_rail', tunnel: 'yes' }] as Tags[]) assert.equal(barrierKind(t), undefined, JSON.stringify(t));
});

test('barriers near a road, with their height', () => {
  assert.deepEqual(
    found([
      [3, [[0, 304], [50, 304]], { barrier: 'guard_rail' }],
      [1, [[0, 310], [50, 310]], { barrier: 'wall', wall: 'noise_barrier', height: '4 m' }],
      [2, [[0, 600], [50, 600]], { barrier: 'guard_rail' }],
    ]),
    [['w1', 'noise', 4], ['w3', 'guardrail', undefined]],
    'in the order of their ids, without the one far from every road',
  );
});

test('a fence only along a motorway, and never the one of a garden or an airport', () => {
  const fence = { barrier: 'fence' };
  const ways: Parameters<typeof osm>[0] = [
    [1, [[0, 15], [200, 15]], fence],
    [2, [[0, 15], [60, 15]], fence],
    [3, [[0, 305], [200, 305]], fence],
    [4, [[0, 15], [0, 200]], fence],
    [5, [[300, 15], [500, 15]], fence],
  ];
  assert.deepEqual(found(ways, ['w5']), [['w1', 'fence', undefined]]);
  assert.deepEqual(found(ways, [], [road('Autobahn', 0, 10, { level: 'tunnel' }), ROADS[1]!]), [], 'not over a tunnel');
});
