/**
 * Navigation when the world grows (a neighbouring block joins): a fictional graph, invented coordinates.
 *
 *   A(0,0) ── B(100,0)            first world: the destination X(1000,0) lies beyond its last road
 *   A(0,0) ── B(100,0) ── X(1000,0)   grown world: the road reaches it
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Object3D } from 'three';
import { NAV_FLAG, PLACES_FORMAT, type MapManifest } from '../../tools/map/world/nav-format.ts';
import { buildGraph, type GraphLine } from '../../tools/map/world/navmap.ts';
import { Navigation, type NavigationHost } from './navigation.ts';
import type { TileSource } from './world-package.ts';

// the route panel's few elements, without a browser
class Element {
  hidden = false;
  className = '';
  textContent = '';
  id = '';
  style = {};
  append(): void {}
  appendChild(): void {}
  replaceChildren(): void {}
}
(globalThis as { document?: unknown }).document ??= { createElement: () => new Element() };

const ROAD = NAV_FLAG.car | NAV_FLAG.foot;
const line = (pts: [number, number][]): GraphLine => ({ cls: 'road6', flags: ROAD, points: pts.flatMap(([x, z]) => [x, -z, 500]) });
const small = buildGraph([line([[0, 0], [100, 0]])], { e0: 0, n0: 0 });
const grown = buildGraph([line([[0, 0], [100, 0]]), line([[100, 0], [1000, 0]])], { e0: 0, n0: 0 });
const places = { format: PLACES_FORMAT, version: 1, places: [] };
const map = { graph: 'nav/graph.json', places: 'nav/places.json' } as MapManifest;

const NO_CREDITS = {};

function host(source: TileSource): NavigationHost {
  return {
    map,
    source,
    credits: NO_CREDITS,
    openCredits: () => undefined,
    covered: () => false,
    extent: { minX: -8000, maxX: 8000, minZ: -8000, maxZ: 8000 },
    parent: new Element() as unknown as HTMLElement,
    scene: new Object3D(),
    player: () => ({ x: 0, z: 0, yaw: 0, driving: true, flying: false }),
    house: () => undefined,
    terrainHeightAt: () => 500,
    note: () => {},
    location: () => '',
    isMapKey: () => false,
    onMapOpen: () => {},
  } as NavigationHost;
}

const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).buffer as ArrayBuffer;
const routeLength = (nav: Navigation) => (nav as unknown as { route?: { length: number } }).route?.length;

test('a failed read of the road graph is tried again when the world grows; a grown graph plans the route again', async () => {
  let graph: unknown = small;
  let fail = true;
  const source: TileSource = {
    fetch: async (file: string) => {
      if (file === map.graph) {
        if (fail) throw new Error('worker failed');
        return json(graph);
      }
      return json(places);
    },
  } as TileSource;
  const nav = new Navigation(host(source));
  const error = console.error;
  console.error = () => {};
  try {
    await nav.load();
  } finally {
    console.error = error;
  }
  assert.equal(nav.roads, undefined, 'the first read failed');
  fail = false;
  // the world grows: read again, though the last read failed
  nav.setWorld(map, NO_CREDITS);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(nav.roads, 'read again when the world grew');
  nav.setDestination(1000, 0, 'X');
  const before = routeLength(nav)!;
  assert.ok(before > 0 && before < 200, `the route ends at the old last road: ${before}`);
  graph = grown;
  nav.setWorld(map, NO_CREDITS);
  await nav.load();
  assert.ok(routeLength(nav)! > 900, `planned again on the grown roads: ${routeLength(nav)}`);
});

test('a destination that is the start of a race says which race, until it is cleared, changed or reached', async () => {
  const arrived: string[] = [];
  const nav = new Navigation({ ...host({ fetch: async (file: string) => json(file === map.graph ? small : places) } as TileSource), arrivedAtRace: (id) => arrived.push(id) });
  await nav.load();
  nav.setDestination(90, 0, 'Start', undefined, undefined, 'a');
  nav.update(0);
  assert.equal(nav.raceTo, 'a', 'on the way');
  nav.clearDestination();
  assert.equal(nav.raceTo, undefined);
  nav.setDestination(90, 0, 'Start', undefined, undefined, 'a');
  nav.setDestination(90, 0, 'A point on the map');
  assert.equal(nav.raceTo, undefined, 'another destination');
  assert.deepEqual(arrived, [], 'none of these is an arrival');
  nav.setDestination(10, 0, 'Start', undefined, undefined, 'b');
  nav.update(1);
  assert.deepEqual([nav.raceTo, arrived], [undefined, ['b']]);
});

test('a road graph says which roads it has: the world as it was when its reading began, also when a later reading fails', async () => {
  let fail = false;
  // the world's squares are 1 km wide, one after the other
  let squares = 1;
  let open: (() => void) | undefined;
  const source = {
    fetch: async (file: string) => {
      if (file !== map.graph) return json(places);
      if (fail) throw new Error('no connection');
      if (open === undefined) return json(small);
      await new Promise<void>((r) => (open = r));
      return json(grown);
    },
  } as TileSource;
  const heard: ((x: number, z: number) => boolean)[] = [];
  const nav = new Navigation({
    ...host(source),
    coverage: () => {
      const now = squares;
      return (x) => x < now * 1000;
    },
    onGraph: (_, covers) => heard.push(covers),
  });
  await nav.load();
  squares = 2;
  assert.deepEqual([heard[0]!(500, 0), heard[0]!(1500, 0)], [true, false], 'the ground of the second square is there, its roads are not');
  const error = console.error;
  console.error = () => {};
  try {
    fail = true;
    nav.setWorld(map, NO_CREDITS);
    await nav.load();
  } finally {
    console.error = error;
  }
  assert.equal(heard.length, 1, 'the old graph stays, with what it covers');
  fail = false;
  open = () => {};
  nav.setWorld(map, NO_CREDITS);
  const read = nav.load();
  await new Promise((r) => setTimeout(r, 0));
  squares = 3;
  open();
  await read;
  assert.deepEqual([heard[1]!(1500, 0), heard[1]!(2500, 0)], [true, false], 'not the square that joined during the reading');
});
