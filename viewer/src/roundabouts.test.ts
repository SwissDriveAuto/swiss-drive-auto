import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BufferAttribute, BufferGeometry } from 'three';
import type { RoadCentreline } from '../../tools/map/types.ts';
import { gridNormals, setPostHeights } from './ground-material.ts';
import { insideRing, islandPosts, Islands, levelAt, RingFinder } from './roundabouts.ts';

/** The ground of the tests: a plane that leans to the east and the south. */
const plane = (x: number, z: number): number => 400 + 0.05 * x + 0.02 * z;

/** A paved road through the points (x, z), its surface on the plane. */
function road(points: [number, number][], width = 7): RoadCentreline {
  const profile: number[] = [];
  let s = 0;
  points.forEach(([x, z], i) => {
    const [px, pz] = points[Math.max(0, i - 1)]!;
    s += Math.hypot(x - px, z - pz);
    const [ax, az] = points[Math.max(0, i - 1)]!;
    const [bx, bz] = points[Math.min(points.length - 1, i + 1)]!;
    const l = Math.hypot(bx - ax, bz - az);
    // the plane's own slope along the left normal (dz, -dx)
    profile.push(s, plane(x, z), (0.05 * (bz - az) - 0.02 * (bx - ax)) / l);
  });
  return { kind: '6m Strasse', surface: 'paved', width, carried: false, points: points.flatMap(([x, z]) => [x, plane(x, z), z]), profile };
}

/** An arc around (0, 0), degrees. */
const arc = (r: number, from: number, to: number, width?: number): RoadCentreline =>
  road(Array.from({ length: 13 }, (_, i) => ((from + ((to - from) * i) / 12) * Math.PI) / 180).map((a): [number, number] => [r * Math.cos(a), r * Math.sin(a)]), width);

const arms = (r: number): RoadCentreline[] => [road([[r, 0], [r + 50, 0]]), road([[0, r], [0, r + 50]]), road([[-r - 50, 0], [-r, 0]])];
/** A roundabout of three roads; its last piece is drawn the other way round. */
const roundabout = (r = 12, width?: number): RoadCentreline[] => [arc(r, 0, 90, width), arc(r, 90, 180, width), arc(r, 360, 180, width), ...arms(r)];

const rings = (lines: RoadCentreline[]) => new RingFinder().addTile('t', lines);

describe('finding roundabouts', () => {
  it('finds a ring of roads, whatever way its pieces are drawn', () => {
    const [r, ...more] = rings(roundabout());
    assert.ok(r && !more.length, 'one ring');
    assert.ok(Math.hypot(r.x, r.z) < 0.1);
    assert.equal(r.half, 3.5);
    assert.ok(insideRing(r, 11, 0) && !insideRing(r, 13, 0) && !insideRing(r, 9, 0, 3.5) && insideRing(r, 8, 0, 3.5));
  });

  it('leaves out turning places, squares, paths and streets round some houses', () => {
    assert.equal(rings([arc(12, 0, 180), arc(12, 180, 360), arms(12)[0]!]).length, 0, 'one road only');
    const square = road([[-12, -12], [12, -12], [12, 12], [-12, 12], [-12, -12]]);
    assert.equal(rings([square, road([[-12, -12], [-60, -12]]), road([[-12, -12], [-12, -60]])]).length, 0, 'a square');
    assert.equal(rings([...roundabout().slice(0, 4), road([[0, 12], [0, 60]], 1.8), road([[-60, 0], [-12, 0]], 1.8)]).length, 0, 'one road and two paths');
    assert.equal(rings(roundabout(25, 5)).length, 0, 'a narrow street round some houses');
    assert.equal(rings(roundabout(25, 8)).length, 1, 'a large roundabout');
    assert.equal(rings(roundabout().map((l) => ({ ...l, surface: 'path' as const }))).length, 0);
    assert.equal(rings(roundabout().slice(1)).length, 0, 'an open ring');
  });

  it('closes a ring over the edge of two tiles, once, and knows it after they are unloaded', () => {
    const [a, b, ...rest] = roundabout() as [RoadCentreline, RoadCentreline, ...RoadCentreline[]];
    const islands = new Islands();
    assert.equal(islands.addTile('west', [b, ...rest]).length, 0);
    const [r] = islands.addTile('east', [a]);
    assert.ok(r);
    assert.equal(islands.at(3, 4), r);
    assert.equal(islands.at(30, 4), undefined);
    for (const id of ['west', 'east']) islands.removeTile(id);
    assert.equal(islands.at(3, 4), r);
    assert.equal(islands.addTile('east', [a]).length + islands.addTile('west', [b, ...rest]).length, 0, 'not a second time');
    assert.equal(islands.rings.length, 1);
  });
});

describe('the level ground of an island', () => {
  const [ring] = rings(roundabout()) as [ReturnType<typeof rings>[number]];
  const n = 20;
  const grid = (mound: number) => ({
    x0: -20, z0: -20, dx: 2, dz: 2, n,
    heights: Float32Array.from({ length: (n + 1) ** 2 }, (_, k) => {
      const [x, z] = [-20 + 2 * (k % (n + 1)), -20 + 2 * Math.floor(k / (n + 1))];
      return plane(x, z) + mound * Math.max(0, 1 - Math.hypot(x, z) / 8);
    }),
  });

  it('leans with the ring, just under the edge of the road', () => {
    for (const [x, z] of [[0, 0], [5, -3], [-8, 0], [0, 8]] as const) assert.ok(Math.abs(levelAt(ring, x, z)! - plane(x, z) + 0.05) < 0.02, `at ${x}, ${z}`);
    assert.equal(levelAt(ring, 10, 0), undefined, 'the road');
    assert.equal(levelAt(ring, 40, 0), undefined, 'outside');
    const [old] = rings(roundabout().map(({ profile: _, ...l }) => l));
    assert.ok(old, 'found without driving profiles');
    assert.equal(levelAt(old, 0, 0), undefined, 'but the height of the road is not known');
  });

  it('names the posts on the island only, with both heights', () => {
    const g = grid(1.5);
    const p = islandPosts(ring, g)!;
    const middle = p.posts.indexOf(10 * (n + 1) + 10);
    assert.ok(Math.abs(p.own[middle]! - 401.5) < 0.01);
    assert.ok(Math.abs(p.level[middle]! - 399.95) < 0.02);
    for (const k of p.posts) assert.ok(Math.hypot(-20 + 2 * (k % (n + 1)), -20 + 2 * Math.floor(k / (n + 1))) <= 8.5);
    assert.equal(islandPosts(ring, { ...g, x0: 100 }), undefined);
  });

  it('gives a drawn tile the new heights and the normals that belong to them', () => {
    const tile = (heights: ArrayLike<number>) => new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from({ length: (n + 1) ** 2 * 3 }, (_, i) => {
      const k = Math.floor(i / 3);
      return i % 3 === 1 ? heights[k]! : -20 + 2 * (i % 3 ? Math.floor(k / (n + 1)) : k % (n + 1));
    }), 3));
    const g = grid(1.5);
    const p = islandPosts(ring, g)!;
    const changed = tile(g.heights);
    gridNormals(changed, n);
    setPostHeights(changed, n, p.posts, p.level);
    p.posts.forEach((k, i) => (g.heights[k] = p.level[i]!));
    const fresh = tile(g.heights);
    gridNormals(fresh, n);
    for (const name of ['position', 'normal']) assert.deepEqual(changed.getAttribute(name).array, fresh.getAttribute(name).array, name);
    const [range] = (changed.getAttribute('position') as BufferAttribute).updateRanges;
    assert.ok(range!.count < (n + 1) ** 2 * 3, 'only a part goes to the graphics card again');
  });
});
