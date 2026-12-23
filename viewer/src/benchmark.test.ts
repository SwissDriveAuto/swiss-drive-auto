/**
 * The benchmark on a fictional map (invented coordinates): the route choice, the recorder's summaries, the sweep, the
 * public form and the comparison of two reports.
 *
 * Level-2 tiles are 1 km squares: tile (x, y) covers world x 1000x…1000x+1000 and z 1000y…1000y+1000.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NAV_FLAG, type NavClass } from '../../tools/map/world/nav-format.ts';
import { buildGraph, type GraphLine } from '../../tools/map/world/navmap.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { checkBenchmark, compareReports, FrameRecorder, percentile, publicReport, reportText, sweepRows, type BenchmarkReport, type FrameSample, type PartReport } from './benchmark-report.ts';
import { chooseParts, FAST_SPEED, FLY_CLEARANCE, FLY_RADIUS, longestStraight, makePath, partPose, type BenchPart } from './benchmark-route.ts';
import { NavGraph } from './route.ts';

const ROAD = NAV_FLAG.car | NAV_FLAG.foot;
const line = (cls: NavClass, flags: number, pts: [number, number][]): GraphLine => ({ cls, flags, points: pts.flatMap(([x, z]) => [x, -z, 500]) });
const manifest = {
  origin: { e0: 0, n0: 4000 },
  grid: { originE: 0, originN: 4000, rootSize: 4000, cols: 1, rows: 1, levels: 3 },
  // [x, y, minY, maxY, count, triangles]
  buildings: {
    level: 2,
    files: 'buildings/{x}_{y}.glb',
    tiles: [
      [1, 1, 0, 40, 500, 9000],
      [2, 1, 0, 60, 300, 6000],
      [0, 3, 0, 90, 100, 2000],
    ],
  },
} as unknown as WorldManifest;
const graph = new NavGraph(
  buildGraph(
    [
      // the town street through tile (1, 1), and a link to the motorway
      line('road4', ROAD, [[1000, 1500], [1500, 1500], [2000, 1500]]),
      line('road4', ROAD, [[1000, 1500], [1000, 3900]]),
      // a motorway of three edges, nearly straight over 4 km
      line('motorway', NAV_FLAG.car, [[0, 3900], [1000, 3900]]),
      line('motorway', NAV_FLAG.car, [[1000, 3900], [2000, 3902]]),
      line('motorway', NAV_FLAG.car, [[2000, 3902], [4000, 3896]]),
      // a road that bends by 30° half way
      line('road6', ROAD, [[2000, 1500], [3000, 1500], [3866, 1000]]),
    ],
    // (the lines are given as E, N = −z: an origin of 0 keeps z)
    { e0: 0, n0: 0 },
  ),
);

describe('benchmark route', () => {
  const { parts, missing } = chooseParts(manifest, graph);
  const part = (name: BenchPart['name']) => parts.find((p) => p.name === name)!;

  it('finds all three parts', () => {
    assert.deepEqual(missing, []);
    assert.deepEqual(parts.map((p) => p.name), ['fly', 'town', 'fast']);
  });

  it('flies a circle around the densest buildings, looking at their middle', () => {
    const fly = part('fly');
    // the tiles within 1.5 km of the densest, weighted by their buildings: (1500·500 + 2500·300) / 800
    assert.ok(Math.abs(fly.look!.x - 1875) < 1e-6 && Math.abs(fly.look!.z - 1500) < 1e-6);
    const p = partPose(fly, 10);
    assert.ok(Math.abs(Math.hypot(p.x - 1875, p.z - 1500) - FLY_RADIUS) < 1);
    // over the highest of those buildings (the far tile's 90 m does not count)
    assert.equal(p.y, 60 + FLY_CLEARANCE);
    // looking at the middle: forward (−sin yaw, −cos yaw) points there
    const d = Math.hypot(1875 - p.x, 1500 - p.z);
    assert.ok(Math.abs(-Math.sin(p.yaw) - (1875 - p.x) / d) < 1e-6 && Math.abs(-Math.cos(p.yaw) - (1500 - p.z) / d) < 1e-6);
  });

  it('drives through the densest tile at town speed', () => {
    const town = part('town');
    assert.equal(town.mode, 'drive');
    assert.ok(Math.abs(town.path.length - 800) < 1, `${town.path.length}`);
    for (let i = 0; i < town.path.pts.length; i += 3) assert.ok(town.path.pts[i + 1] === 1500);
  });

  it('chooses the longest nearly straight road for the fast drive', () => {
    const fast = part('fast');
    assert.equal(fast.speed, FAST_SPEED);
    assert.ok(Math.abs(fast.path.length - 4000) < 1, `${fast.path.length}`);
    // the same map gives the same route
    assert.deepEqual(longestStraight(graph), longestStraight(graph));
  });

  it('turns at the end of a short route and drives back', () => {
    const p: BenchPart = { name: 'fast', mode: 'drive', seconds: 60, speed: 10, path: makePath([0, 0, 5, 100, 0, 5]), eye: 1.5, pitch: 0, ahead: 10 };
    const out = partPose(p, 5);
    assert.deepEqual([out.x, out.y, out.z], [50, 6.5, 0]);
    // east: yaw −π/2
    assert.ok(Math.abs(out.yaw + Math.PI / 2) < 1e-9);
    const back = partPose(p, 15);
    assert.equal(back.x, 50);
    assert.ok(Math.abs(back.yaw - Math.PI / 2) < 1e-9);
  });

  it('says what is missing on a map without roads', () => {
    const r = chooseParts(manifest, undefined);
    assert.deepEqual(r.parts.map((p) => p.name), ['fly']);
    assert.equal(r.missing.length, 2);
  });
});

const sample = (o: Partial<FrameSample> = {}): FrameSample => ({ frameMs: 10, jsMs: 2, calls: 100, triangles: 50_000, mode: 'drive', x: 0, y: 0, z: 0, waiting: false, ...o });

describe('benchmark recorder', () => {
  it('writes a row per second and a summary per part', () => {
    const r = new FrameRecorder(() => ({ tiles: 10, loading: 2, gpuMB: 300 }));
    r.frame(sample()); // outside a part: not recorded
    r.begin('town', { pass: 'cold' });
    for (let i = 0; i < 250; i++) r.frame(sample({ frameMs: i === 100 ? 40 : 10, x: i, waiting: i >= 50 && i < 60 }));
    r.gpu(4);
    r.gpu(6);
    const part = r.end()!;
    assert.equal(part.frames.frames, 250);
    assert.equal(part.frames.over33, 1);
    assert.equal(part.frames.over50, 0);
    assert.equal(part.frames.gpuMs, 5);
    assert.equal(part.frames.calls, 100);
    assert.equal(part.waits, 1);
    // 2.53 s: two full seconds and the rest
    assert.equal(r.rows.length, 3);
    assert.deepEqual([r.rows[0]!.tiles, r.rows[0]!.loading, r.rows[0]!.gpuMB, r.rows[0]!.part], [10, 2, 300, 0]);
    // 1 m a frame: 99 m in the first second (the part's first frame moved nowhere), 360 km/h in the last (10 ms frames)
    assert.deepEqual([r.rows[0]!.speed, r.rows[2]!.speed], [356.4, 360]);
    assert.equal(r.parts.length, 1);
  });

  it('measures the shake of the camera and of the car', () => {
    const r = new FrameRecorder(() => undefined);
    r.begin('play', { shake: true });
    // the camera accelerates upwards at 2 m/s²; the car is in the air for 5 frames
    for (let i = 0; i < 100; i++) {
      const t = i * 0.01;
      r.frame(sample({ y: t * t, car: { y: 0, grounded: i < 20 || i >= 25 } }));
    }
    const s = r.end()!.shake!;
    assert.ok(Math.abs(s.cameraP95 - 2) < 1e-6 && Math.abs(s.cameraPeak - 2) < 1e-6);
    assert.equal(s.carPeak, 0);
    assert.equal(s.airborne, 5);
    assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
  });
});

/** A report whose parts have per-second rows around `ms`. */
function report(parts: { name: PartReport['name']; pass?: 'cold' | 'warm'; off?: PartReport['off']; ms: number }[], seed = 0): BenchmarkReport {
  const r = new FrameRecorder(() => ({ tiles: 1, loading: 0, gpuMB: 1 }));
  for (const p of parts) {
    r.begin(p.name, { ...(p.pass ? { pass: p.pass } : {}), ...(p.off ? { off: p.off } : {}), path: { length: 800, start: [1100, 1500], end: [1900, 1500] } });
    // ±1 % wobble from second to second
    for (let i = 0; i < 1000; i++) r.frame(sample({ frameMs: p.ms * (1 + 0.01 * Math.sin(i / 7 + seed)), x: 1000 + i, z: 1500 }));
    r.end();
  }
  const header = { gpu: 'Test GPU', software: false, gpuTimer: true, browser: 'test', window: { width: 1280, height: 720 }, pixelRatio: 1, devicePixelRatio: 1, quality: 'high', settings: { trees: true }, map: { revision: 'abcd1234', blocks: 1, data: '' }, game: '0.0.0' };
  return { format: 'yourmap-benchmark', version: 1, id: 'run-20260101-000000', created: '2026-01-01T00:00:00.000Z', kind: 'run', header, parts: r.parts, sweep: sweepRows(r.parts), rows: r.rows };
}

describe('benchmark report', () => {
  it('gives the cost of each kind of object from the sweep', () => {
    const r = report([
      { name: 'sweep', ms: 20 },
      { name: 'sweep', off: 'trees', ms: 15 },
      { name: 'sweep', off: 'shadows', ms: 18 },
      { name: 'sweep', ms: 20 },
    ]);
    const trees = r.sweep!.find((s) => s.item === 'trees')!;
    assert.ok(Math.abs(trees.costMs! - 5) < 0.05, `${trees.costMs}`);
    assert.ok(Math.abs(r.sweep!.find((s) => s.item === 'shadows')!.costMs! - 2) < 0.05);
    assert.equal(r.sweep!.find((s) => s.item === 'grass')!.costMs, null);
    assert.ok(reportText(r).some((l) => l.startsWith('trees')));
  });

  it('leaves the positions out of a public report', () => {
    const r = report([{ name: 'town', pass: 'warm', ms: 16 }]);
    assert.ok(r.rows[0]!.x !== undefined && r.parts[0]!.path!.start);
    const p = publicReport(r);
    assert.ok(p.rows.every((row) => row.x === undefined && row.z === undefined));
    assert.deepEqual(p.parts[0]!.path, { length: 800 });
    assert.doesNotMatch(JSON.stringify(p), /1100|"x"|"z"/);
    assert.ok(reportText(r, true).some((l) => l.includes('1100,1500')));
    assert.ok(!reportText(p, true).some((l) => l.includes('1100,1500')));
  });

  it('marks the differences larger than the noise', () => {
    const a = report([
      { name: 'town', pass: 'warm', ms: 16 },
      { name: 'fast', pass: 'warm', ms: 20 },
    ]);
    const b = report(
      [
        { name: 'town', pass: 'warm', ms: 16.05 },
        { name: 'fast', pass: 'warm', ms: 24 },
      ],
      1,
    );
    const [town, fast] = compareReports(a, b);
    assert.equal(town!.significant, false);
    assert.equal(fast!.significant, true);
    assert.ok(Math.abs(fast!.share - 0.2) < 0.01);
  });

  it('pairs parts with the same label in order (the sweep\'s two baselines)', () => {
    const a = report([
      { name: 'sweep', ms: 20 },
      { name: 'sweep', off: 'trees', ms: 15 },
      { name: 'sweep', ms: 22 },
    ]);
    const b = report([
      { name: 'sweep', ms: 20 },
      { name: 'sweep', off: 'trees', ms: 15 },
      { name: 'sweep', ms: 22 },
    ]);
    const changes = compareReports(a, b);
    assert.equal(changes.length, 3);
    assert.deepEqual(
      changes.map((c) => c.diff),
      [0, 0, 0],
    );
  });

  it('checks a saved report', () => {
    const r = report([{ name: 'fly', pass: 'cold', ms: 30 }]);
    assert.equal(checkBenchmark(JSON.parse(JSON.stringify(r))).id, r.id);
    assert.throws(() => checkBenchmark({ ...r, id: 'Not A Slug' }), /id/);
    assert.throws(() => checkBenchmark({ ...r, rows: 'none' }), /rows/);
  });
});
