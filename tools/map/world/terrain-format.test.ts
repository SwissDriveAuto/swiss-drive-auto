/** The terrain tile format of world packages (version 2): heights only, the mesh made from the post count. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeTerrain, encodeTerrain, shortSkirtPosts, skirtBorder, terrainIndices, terrainPositions, terrainUvs, thinPosts, thinPostsSteps, thinTerrainIndices } from './terrain-format.ts';

describe('terrain format', () => {
  it('round-trips heights within half a step', () => {
    const n = 20;
    const heights = Array.from({ length: (n + 1) ** 2 }, (_, k) => 300 + 40 * Math.sin(k / 7) + (k % (n + 1)) * 0.37);
    const t = decodeTerrain(encodeTerrain({ n, skirt: 24, heights }));
    assert.equal(t.n, n);
    assert.equal(t.skirt, 24);
    const step = (Math.max(...heights) - Math.min(...heights)) / 65535;
    heights.forEach((h, k) => assert.ok(Math.abs(t.heights[k]! - h) <= step / 2 + 1e-4, `${t.heights[k]} vs ${h}`));
  });

  it('keeps a shortened skirt per border post (version 2), rounded down to a 255th', () => {
    const n = 4;
    const skirts = Array.from({ length: 4 * n }, (_, k) => (k === 3 ? 0 : k === 5 ? 7.3 : 20));
    const t = decodeTerrain(encodeTerrain({ n, skirt: 20, heights: new Array(25).fill(500), skirts }));
    assert.ok(t.skirts);
    assert.equal(t.skirts[3], 0);
    assert.ok(t.skirts[5]! <= 7.3 && t.skirts[5]! > 7.3 - 20 / 255);
    assert.equal(t.skirts[0], 20);
    const pos = terrainPositions(t, { minX: 0, maxX: 4, minZ: 0, maxZ: 4 });
    assert.equal(pos[(25 + 3) * 3 + 1], 500);
    // full skirts everywhere: version 1, no depths
    assert.equal(decodeTerrain(encodeTerrain({ n, skirt: 20, heights: new Array(25).fill(500), skirts: new Array(16).fill(20) })).skirts, undefined);
  });

  it('keeps a flat tile flat', () => {
    const t = decodeTerrain(encodeTerrain({ n: 2, skirt: 20, heights: new Array(9).fill(512.25) }));
    assert.ok(t.heights.every((h) => Math.abs(h - 512.25) < 1e-3));
  });

  it('makes the mesh of the posts and the skirt, as the version 1 GLBs had it', () => {
    const n = 4;
    const t = { n, skirt: 10, heights: new Float32Array(25).map((_, k) => k) };
    const box = { minX: 100, maxX: 200, minZ: -50, maxZ: 50 };
    const pos = terrainPositions(t, box);
    const border = skirtBorder(n);
    assert.equal(border.length, 4 * n);
    assert.equal(pos.length, (25 + border.length) * 3);
    // post (i, j) = (4, 1): east edge, one row south of the north edge
    assert.deepEqual([...pos.subarray((1 * 5 + 4) * 3, (1 * 5 + 4) * 3 + 3)], [200, 9, -25]);
    // the first skirt vertex hangs under the north-west post
    assert.deepEqual([...pos.subarray(25 * 3, 25 * 3 + 3)], [100, -10, -50]);
    const uv = terrainUvs(n);
    assert.deepEqual([...uv.subarray(9 * 2, 9 * 2 + 2)], [1, 0.25]);
    const idx = terrainIndices(n);
    assert.equal(idx.length, n * n * 6 + border.length * 6);
    assert.ok(idx instanceof Uint16Array);
    assert.ok([...idx].every((i) => i < 25 + border.length));
    // the first cell's triangles turn counter-clockwise seen from above (x east, z south): (0,0) (0,1) (1,0)
    assert.deepEqual([...idx.subarray(0, 3)], [0, 5, 1]);
  });
});

describe('terrain in few triangles', () => {
  const n = 50;
  const s = n + 1;
  const flat = new Float32Array(s * s).fill(5);
  /** The drawn triangles (without the skirt): the plan area, each seen from above, and the edges used once with their length (the rim). */
  const measure = (idx: ArrayLike<number>, width = s): { area: number; rim: number; surface: number; triangles: number[][] } => {
    let area = 0;
    let surface = 0;
    const edges = new Map<string, number>();
    const triangles: number[][] = [];
    // (the skirt has the only vertices beyond the posts)
    for (let t = 0; t < idx.length && Math.max(idx[t]!, idx[t + 1]!, idx[t + 2]!) < width * width; t += 3) {
      const v = [idx[t]!, idx[t + 1]!, idx[t + 2]!];
      const [ax, az, bx, bz, cx, cz] = v.flatMap((k) => [k % width, Math.floor(k / width)]) as [number, number, number, number, number, number];
      const cross = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      assert.ok(cross > 0);
      area += cross / 2;
      surface++;
      triangles.push(v);
      for (let e = 0; e < 3; e++) {
        const [p, q] = [v[e]!, v[(e + 1) % 3]!];
        if (!edges.delete(`${q} ${p}`)) edges.set(`${p} ${q}`, Math.hypot((p % width) - (q % width), Math.floor(p / width) - Math.floor(q / width)));
      }
    }
    return { area, rim: [...edges.values()].reduce((a, b) => a + b, 0), surface, triangles };
  };
  /** The height of the ground at (x, y) posts as the triangles of `terrainIndices` have it. */
  const exact = (h: ArrayLike<number>, x: number, y: number): number => {
    const i = Math.min(n - 1, Math.floor(x));
    const j = Math.min(n - 1, Math.floor(y));
    const [u, v] = [x - i, y - j];
    const at = (a: number, b: number): number => h[(j + b) * s + i + a]!;
    return u + v <= 1 ? at(0, 0) + u * (at(1, 0) - at(0, 0)) + v * (at(0, 1) - at(0, 0)) : at(1, 1) + (1 - u) * (at(0, 1) - at(1, 1)) + (1 - v) * (at(1, 0) - at(1, 1));
  };
  /** How far the drawn triangles lie over and under the ground at most, at many points of each. */
  const off = (h: ArrayLike<number>, triangles: number[][]): [number, number] => {
    let [over, under] = [0, 0];
    for (const v of triangles)
      for (let a = 0; a <= 8; a++)
        for (let b = 0; a + b <= 8; b++) {
          const share = [a / 8, b / 8, (8 - a - b) / 8];
          const sum = (f: (k: number) => number): number => v.reduce((t, k, i) => t + share[i]! * f(k), 0);
          const d = sum((k) => h[k]!) - exact(h, sum((k) => k % s), sum((k) => Math.floor(k / s)));
          over = Math.max(over, d);
          under = Math.max(under, -d);
        }
    return [over, under];
  };
  /** A town's ground: hollows for its streets, a slope, a mound and a little unevenness. */
  const town = Float32Array.from({ length: s * s }, (_, k) => {
    const [x, y] = [k % s, Math.floor(k / s)];
    return 0.02 * x + 3 * Math.exp(-((x - 33) ** 2 + (y - 14) ** 2) / 40) + 0.015 * Math.sin(x * 1.7) * Math.cos(y * 2.3) - (Math.abs(y - 20 - 0.3 * x) < 2 || Math.abs(x - 12) < 2 ? 0.09 : 0);
  });

  it('draws flat and evenly sloping land with very few', () => {
    const slope = flat.map((_, k) => 2 * (k % s) + 3 * Math.floor(k / s));
    for (const h of [flat, slope]) {
      const { area, rim, surface } = measure(thinTerrainIndices(n, thinPosts(h, n), 0.01, 0.01));
      // (fifty cells do not halve to the end: a few are left along two sides)
      assert.ok(surface < 200, String(surface));
      assert.equal(area, n * n);
      assert.equal(rim, 4 * n);
    }
  });

  it('looks through a tile in parts as it does at once', () => {
    const steps = thinPostsSteps(town, n, [], 100);
    let parts = 0;
    for (let step = steps.next(); ; step = steps.next(), parts++) {
      if (!step.done) continue;
      assert.ok(parts > 10);
      assert.deepEqual(step.value, thinPosts(town, n));
      return;
    }
  });

  it('builds a cold triangle table in slices and shares unfinished work with other tiles', () => {
    const n = 250;
    const h = new Float32Array((n + 1) ** 2).map((_, i) => Math.sin(i));
    const slice = 2000;
    const first = thinPostsSteps(h, n, [], slice);
    let heightsRead = 0;
    const heights = new Proxy(h, { get: (a, k: string) => (heightsRead++, a[Number(k)]) });
    const second = thinPostsSteps(heights, n, [], slice);
    assert.equal(first.next().done, false);
    assert.equal(second.next().done, false);
    assert.equal(heightsRead, 0, 'both steps were spent on the shared table');
    const finish = (steps: ReturnType<typeof thinPostsSteps>) => {
      let yields = 0;
      for (let step = steps.next(); ; step = steps.next(), yields++) {
        if (step.done) return { yields, above: step.value.above, below: step.value.below };
      }
    };
    const cold = finish(first);
    const warm = finish(second);
    assert.deepEqual([cold.above, cold.below], [warm.above, warm.below]);
    const slices = Math.ceil((2 * 256 ** 2 - 2) / slice);
    assert.deepEqual([cold.yields, warm.yields], [2 * slices - 2, slices]);
  });

  it('is never off by more than what is asked for, over or under, and has no gaps', () => {
    const posts = thinPosts(town, n);
    let last = Infinity;
    for (const [above, below] of [[0.005, 0.005], [0.02, 0.02], [0.02, 0.16], [0.16, 0.16], [0.64, 0.64]] as const) {
      const { area, rim, surface, triangles } = measure(thinTerrainIndices(n, posts, above, below));
      const [over, under] = off(town, triangles);
      assert.ok(over <= above + 1e-6 && under <= below + 1e-6, `${above} ${below}: ${over} ${under}`);
      assert.equal(area, n * n);
      assert.equal(rim, 4 * n);
      assert.ok(surface <= last);
      last = surface;
    }
    assert.ok(last < 300, String(last));
    // all of them, in the shape of the full tile
    const all = measure(thinTerrainIndices(n, posts, -1, -1));
    assert.equal(all.surface, 2 * n * n);
    assert.ok(off(town, all.triangles).every((d) => d < 1e-6));
  });

  it('keeps a bump for one who is near, and a hollow under a road from any distance', () => {
    const bump = flat.slice();
    bump[13 * s + 24] = 5.5;
    const few = measure(thinTerrainIndices(n, thinPosts(flat, n), 0.02, 0.6)).surface;
    assert.equal(measure(thinTerrainIndices(n, thinPosts(bump, n), 1.2, 1.2)).surface, few);
    assert.ok(measure(thinTerrainIndices(n, thinPosts(bump, n), 0.1, 0.1)).surface > few);
    const hollow = flat.slice();
    hollow[13 * s + 24] = 4.5;
    assert.ok(measure(thinTerrainIndices(n, thinPosts(hollow, n), 0.02, 0.6)).surface > few);
  });

  it('sees a ridge that runs across the cells, between the posts', () => {
    // a valley along the north-west to south-east diagonal: the grid splits each cell the other way and runs a metre lower in the cells along it
    const valley = flat.map((_, k) => -Math.abs((k % s) - Math.floor(k / s)));
    const { triangles, area } = measure(thinTerrainIndices(n, thinPosts(valley, n), 0.02, 0.6));
    assert.ok(off(valley, triangles)[0] <= 0.02);
    assert.equal(area, n * n);
  });

  it('hangs the skirt from the posts of the edge that are left', () => {
    const idx = thinTerrainIndices(n, thinPosts(town, n), 0.02, 0.16);
    const { triangles } = measure(idx);
    const onEdge = new Set(triangles.flat().filter((k) => k % s === 0 || k % s === n || k < s || k >= n * s));
    const border = skirtBorder(n);
    const strips = [...idx.slice(triangles.length * 3)];
    assert.equal(strips.length, onEdge.size * 6);
    const tops = strips.filter((k) => k < s * s);
    assert.deepEqual(new Set(tops), onEdge);
    // each foot is under its own post
    for (let q = 0; q < strips.length; q += 6) {
      const [i, j] = border[strips[q + 2]! - s * s]!;
      assert.equal(j * s + i, strips[q]);
    }
  });

  it('hangs no skirt into a tunnel, however few triangles are left', () => {
    // flat land, and a tunnel under a part of each edge: the skirt ends above it
    const border = skirtBorder(n);
    const skirts = border.map((_, k) => (k % n >= 18 && k % n <= 23 ? 3 + (k % 3) : 20));
    const tile = { n, skirt: 20, skirts: Float32Array.from(skirts) };
    const at = new Map(border.map(([i, j], k) => [j * s + i, k]));
    /** The deepest that the drawn skirt hangs at each post of the edge, also between two that are left. */
    const depths = (idx: ArrayLike<number>): number[] => {
      const out: number[] = [];
      for (let q = measure(idx).triangles.length * 3; q < idx.length; q += 6) {
        const [a, b] = [at.get(idx[q]!)!, at.get(idx[q + 1]!)! || 4 * n];
        for (let k = a; k <= b; k++) out[k % (4 * n)] = Math.max(out[k % (4 * n)] ?? 0, skirts[a]! + ((skirts[b % (4 * n)]! - skirts[a]!) * (k - a)) / (b - a));
      }
      return out;
    };
    const keep = shortSkirtPosts(tile);
    assert.equal(keep.length, 4 * 8);
    const idx = thinTerrainIndices(n, thinPosts(flat, n, keep), 0.6, 0.6);
    assert.deepEqual(depths(idx), skirts);
    assert.ok(measure(idx).surface < 700, String(measure(idx).surface));
    // without them it does
    assert.ok(Math.max(...depths(thinTerrainIndices(n, thinPosts(flat, n), 0.6, 0.6)).slice(18, 24)) > 19);
    assert.deepEqual(shortSkirtPosts({ n, skirt: 20 }), []);
  });

  it('works with any count of posts', () => {
    for (const side of [1, 2, 3, 16, 17]) {
      const idx = thinTerrainIndices(side, thinPosts(new Float32Array((side + 1) ** 2), side), 0.01, 0.01);
      assert.equal(measure(idx, side + 1).area, side * side, String(side));
      assert.ok(idx.length <= terrainIndices(side).length);
    }
  });
});
