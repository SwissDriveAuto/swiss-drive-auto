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

const NO_CREDITS = { lines: [], terms: [] };

function host(source: TileSource): NavigationHost {
  return {
    map,
    source,
    credits: NO_CREDITS,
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
