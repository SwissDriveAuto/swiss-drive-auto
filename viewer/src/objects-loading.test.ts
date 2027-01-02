/** How the street objects of a world package load beside its roads, and what a vehicle waits for. Without a GPU. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { PerspectiveCamera, Scene, Vector3, type WebGLRenderer } from 'three';
import { encodeGround } from '../../tools/map/world/ground-format.ts';
import { encodeTerrain } from '../../tools/map/world/terrain-format.ts';
import { OBJECT_KINDS } from '../../tools/map/world/objects-format.ts';
import { TILE_FLAG_GROUND, type WorldManifest } from '../../tools/map/world/types.ts';
import { Graphics } from './lighting.ts';
import { LoadError } from './load-failure.ts';
import { obstacleRules, type ObstacleMode } from './obstacles.ts';
import { DEFAULT_OPTIONS } from './settings.ts';
import { StreetLife } from './street-life.ts';
import { WorldStreamer, type WorldOptions } from './world-package.ts';
import { CompositeWorld } from './world.ts';

// an invented square of 1 km with one street, whose terrain file is missing (nothing to wait for)
const MANIFEST = {
  format: 'yourmap-world',
  version: 2,
  origin: { e0: 0, n0: 0 },
  area: { minX: 0, maxX: 1000, minZ: 0, maxZ: 1000 },
  attribution: 'invented',
  sources: [],
  levels: [{ level: 0, size: 1000, metresPerPixel: 1, geometricError: 1, roadsFitted: true }],
  grid: { originE: 0, originN: 0, rootSize: 1000, cols: 1, rows: 1, levels: 1 },
  terrain: { files: 't/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 0, 1, 0, 0]] },
  posts: 2,
  ground: { files: 'g/{level}/{x}_{y}.bin', size: 1, tiles: 0 },
  roadLines: { level: 0, files: 'l/{x}_{y}.json', tiles: [[0, 0, 0, 1, 1, 0]] },
  objects: { level: 0, files: 'o/{x}_{y}.json', tiles: [[0, 0, 0, 1, 1, 0]] },
} as unknown as WorldManifest;
const LINES = { format: 'yourmap-road-lines', version: 1, lines: [{ kind: '4m Strasse', surface: 'paved', width: 5, carried: false, points: [0, 0, 500, 1000, 0, 500] }] };
const OBJECTS = { format: 'yourmap-objects', version: 1, objects: [{ kind: 'street-lamp', x: 500, z: 495, heading: Math.PI }] };
const bytes = (v: unknown): ArrayBuffer => new TextEncoder().encode(JSON.stringify(v)).buffer as ArrayBuffer;

const drivable = (w: WorldStreamer) => {
  const { ok, failed } = w.drivableAt(500, 500);
  return { ok, failed };
};

/** The world with this answer for its objects file, and a clock that the test moves. */
function world(t: TestContext, objects: () => Promise<ArrayBuffer | undefined>, lines: () => ArrayBuffer | undefined = () => bytes(LINES), more: { manifest?: object; fetch?: (file: string) => ArrayBuffer | undefined | Promise<ArrayBuffer | undefined> } = {}) {
  const clock = { now: 1000 };
  t.mock.method(performance, 'now', () => clock.now);
  const warn = t.mock.method(console, 'warn', () => undefined);
  const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, shadowMap: {}, initTexture: () => undefined, getDrawingBufferSize: (v: { set(x: number, y: number): unknown }) => v.set(800, 600) } as unknown as WebGLRenderer;
  const w = new WorldStreamer({ ...MANIFEST, ...more.manifest } as WorldManifest, {
    renderer,
    loader: {} as WorldOptions['loader'],
    graphics: new Graphics(renderer, new Scene(), 'low'),
    world: new CompositeWorld([]),
    source: { fetch: async (file) => (file.startsWith('o/') ? objects() : file.startsWith('l/') ? lines() : more.fetch?.(file)) },
    quality: () => 'low',
  });
  const at = new Vector3(500, 10, 500);
  const camera = new PerspectiveCamera();
  camera.position.copy(at);
  camera.updateMatrixWorld();
  const frames = async (ms = 0, worldNow?: number): Promise<void> => {
    clock.now += ms;
    for (let i = 0; i < 6; i++) {
      w.update([{ camera, focus: at }], clock.now, worldNow);
      await new Promise((r) => setImmediate(r));
    }
  };
  const race = (mode: ObstacleMode) => w.setObstacles(obstacleRules(mode, DEFAULT_OPTIONS), mode === 'realistic', mode !== 'free');
  return { w, frames, race, warnings: () => warn.mock.calls.map((c) => String(c.arguments[0])).filter((m) => m.includes('o/0_0')) };
}

test('falling street props follow the world clock through a pause', async (t) => {
  const runInto = t.mock.method(StreetLife.prototype, 'runInto', () => false);
  const { frames } = world(t, async () => bytes(OBJECTS));
  for (const [elapsed, worldNow] of [[100, 1100], [2000, 1100], [100, 1200]] as const) {
    runInto.mock.resetCalls();
    await frames(elapsed, worldNow);
    assert.ok(runInto.mock.calls.length > 0);
    assert.deepEqual(new Set(runInto.mock.calls.map((call) => call.arguments[1])), new Set([worldNow]));
  }
});

test('a failed objects file keeps neither the roads nor an arcade vehicle waiting, and is tried again by itself', async (t) => {
  let up = false;
  let asked = 0;
  const { w, frames, race } = world(t, async () => {
    asked++;
    if (!up) throw new Error('HTTP 503');
    return bytes(OBJECTS);
  });
  race('arcade');
  await frames();
  assert.ok(w.network.hasTile('0_0'));
  assert.deepEqual(drivable(w), { ok: true, failed: false });
  assert.equal(w.objectsKnownAt(500, 500), false);
  race('realistic');
  assert.deepEqual(drivable(w), { ok: false, failed: true });
  up = true;
  await frames(2500);
  assert.equal(asked, 2);
  assert.deepEqual(drivable(w), { ok: true, failed: false });
  assert.equal(w.objectsKnownAt(500, 500), true);
});

test('a file with kinds that nothing draws yet loads without a warning', async (t) => {
  const objects = OBJECT_KINDS.map((kind, i) => ({ kind, osm: `n${i}`, x: 480 + i, z: 495, heading: 1, ...(kind === 'bus-stop' ? { shelter: true } : {}) }));
  const { w, frames, race, warnings } = world(t, async () => bytes({ ...OBJECTS, objects }));
  race('realistic');
  await frames();
  assert.deepEqual([w.objectsKnownAt(500, 500), drivable(w), warnings()], [true, { ok: true, failed: false }, []]);
});

test('a realistic race waits for a slow objects file, but not for ever', async (t) => {
  let answer: (b: ArrayBuffer) => void = () => {};
  const { w, frames, race } = world(t, () => new Promise((r) => (answer = r)));
  race('realistic');
  await frames();
  assert.ok(w.network.hasTile('0_0'));
  assert.deepEqual(drivable(w), { ok: false, failed: false });
  await frames(9000);
  assert.equal(w.drivableAt(500, 500).ok, false);
  await frames(1500);
  assert.equal(w.drivableAt(500, 500).ok, true);
  assert.equal(w.objectsKnownAt(500, 500), false, 'and the run says so');
  answer(bytes(OBJECTS));
  await frames();
  assert.equal(w.objectsKnownAt(500, 500), true);
});

test('a realistic race waits as long for the rails and tunnels too, where no car is parked; one that is missing is not waited for', async (t) => {
  for (const file of ['rails.json', 'tunnels.json'])
    await t.test(file, async (t2) => {
      let answer: (b?: ArrayBuffer) => void = () => {};
      const { w, frames, race } = world(t2, async () => bytes(OBJECTS), undefined, {
        manifest: { rails: { files: ['rails.json'] }, tunnels: { files: ['tunnels.json'] } },
        fetch: (f) => f === file ? new Promise((r) => (answer = r)) : undefined,
      });
      await frames();
      assert.equal(w.drivableAt(500, 500).ok, true, 'free driving waits for neither');
      race('realistic');
      assert.deepEqual([drivable(w), w.objectsKnownAt(500, 500)], [{ ok: false, failed: false }, false]);
      await frames(10500);
      assert.deepEqual([drivable(w).ok, w.objectsKnownAt(500, 500)], [true, false], 'not for ever, and the run says so');
      answer();
      await frames();
      assert.deepEqual([drivable(w).ok, w.objectsKnownAt(500, 500)], [true, true]);
    });
});

test('a realistic race can start once nearby files are ready, even if another block is still loading', async (t) => {
  const rails = { format: 'yourmap-rails', version: 1, x0: 0, z0: 0, paths: [{ points: [0, 0, 50000, 100000, 0, 50000], spans: [], switches: [] }], stations: [] };
  const tunnels = { format: 'yourmap-tunnels', version: 1, portals: [] };
  for (const [layer, file] of Object.entries({ rails, tunnels })) await t.test(layer, async (t2) => {
    const local = `blocks/2600-1200/${layer}.json`;
    const remote = `blocks/2601-1200/${layer}.json`;
    let answerLocal: (b: ArrayBuffer) => void = () => {};
    let answerRemote: (b?: ArrayBuffer) => void = () => {};
    const { w, frames, race } = world(t2, async () => bytes(OBJECTS), undefined, {
      manifest: {
        origin: { e0: 2600000, n0: 1201000 },
        area: { ...MANIFEST.area, maxX: 2000 },
        grid: { ...MANIFEST.grid, originE: 2600000, originN: 1201000, cols: 2 },
        terrain: { ...MANIFEST.terrain, tiles: [...MANIFEST.terrain.tiles, [0, 1, 0, 0, 1, 0]] },
        [layer]: { files: [local, remote] },
      },
      fetch: (f) => f === local ? new Promise((r) => (answerLocal = r)) : f === remote ? new Promise((r) => (answerRemote = r)) : undefined,
    });
    t2.after(() => w.dispose());
    race('realistic');
    await frames();
    assert.deepEqual([drivable(w).ok, w.objectsKnownAt(500, 500)], [false, false]);
    answerLocal(bytes(file));
    await frames();
    assert.deepEqual([drivable(w).ok, w.objectsKnownAt(500, 500)], [true, true]);
    if (layer === 'rails') {
      assert.ok(w.rails?.onBallast(500, 500, 1));
      assert.equal(w.railsKnownAt(500, 500), true);
      assert.equal(w.railsKnownAt(990, 500), false);
    }
    assert.deepEqual([w.drivableAt(990, 500).ok, w.objectsKnownAt(990, 500)], [false, false], 'an adjacent block can clear obstacles at the edge');
    await frames(10500);
    assert.deepEqual([w.drivableAt(990, 500).ok, w.objectsKnownAt(990, 500)], [true, false]);
    assert.equal(w.objectsKnownAt(500, 500), true);
    answerRemote();
    await frames();
    assert.equal(w.objectsKnownAt(990, 500), true);
    if (layer === 'rails') assert.equal(w.railsKnownAt(990, 500), false, 'a missing rail file does not contribute its ballast');
  });
});

test('an objects file that is missing or broken counts as empty, with a warning, and not as the build of the map', async (t) => {
  for (const [name, answer, known] of [['missing', undefined, false], ['broken', bytes({ format: 'other' }), false], ['good', bytes(OBJECTS), true]] as const)
    await t.test(name, async (t2) => {
      const { w, frames, race, warnings } = world(t2, async () => answer);
      race('realistic');
      await frames();
      assert.equal(w.drivableAt(500, 500).ok, true);
      assert.equal(w.objectsKnownAt(500, 500), known);
      assert.equal(warnings().length, known ? 0 : 1);
      // far from it there is nothing to know
      assert.equal(w.objectsKnownAt(5000, 5000), true);
    });
});

test('a vehicle waits for its road; the reason of a failure is kept, and a road missing for good lets it go on', async (t) => {
  let answer = (): ArrayBuffer => {
    throw new TypeError('Failed to fetch');
  };
  const { w, frames } = world(t, async () => bytes(OBJECTS), () => answer());
  await frames();
  await frames(2100);
  await frames(4100);
  const lost = 'terrain:0/0_0';
  assert.deepEqual(w.drivableAt(500, 500), { ok: false, failed: true, networkErrors: 3, reason: 'network', lost: [lost] });
  answer = () => {
    throw new LoadError('l', { status: 429, retryAfterMs: 50000 });
  };
  await frames(8100);
  assert.deepEqual(w.drivableAt(500, 500), { ok: false, failed: true, networkErrors: 0, reason: 'busy', lost: [lost] });
  answer = () => {
    throw new LoadError('l', { status: 404 });
  };
  await frames(40000);
  assert.equal(w.drivableAt(500, 500).reason, 'busy', 'not asked again before the time the server named');
  await frames(10100);
  await frames(30100);
  assert.equal(w.drivableAt(500, 500).ok, false);
  await frames(30100);
  assert.deepEqual(w.drivableAt(500, 500), { ok: true, failed: false, networkErrors: 0, reason: undefined, lost: [lost, 'lines:0_0'] });
  answer = () => bytes(LINES);
  await frames(300100);
  assert.ok(w.network.hasTile('0_0'), 'it is still asked for now and then');
});

test('every race waits for the land cover, which says where a square is; free driving does not', async (t) => {
  // asphalt in the west half of the square, 250 pixels of 4 m
  const size = 250;
  const b = new Uint8Array(size * size * 4).map((_, i) => (i % 4 === 3 && (i >> 2) % size < size / 2 ? 255 : 0));
  const file = gzipSync(encodeGround({ size, a: new Uint8Array(b.length), b, trees: new Uint16Array() }));
  let up = false;
  const { w, frames, race } = world(t, async () => bytes(OBJECTS), undefined, {
    manifest: { terrain: { ...MANIFEST.terrain, tiles: [[0, 0, 0, 0, 1, TILE_FLAG_GROUND, 0]] } },
    fetch: (f) => {
      if (!f.startsWith('g/')) return undefined;
      if (!up) throw new LoadError(f, { status: 503 });
      return new Uint8Array(file).buffer;
    },
  });
  race('free');
  await frames();
  assert.equal(w.drivableAt(500, 500).ok, true);
  race('arcade');
  await frames();
  assert.equal(w.drivableAt(500, 500).ok, false);
  up = true;
  // (the file is unpacked beside the test: on a busy computer that takes many more rounds)
  for (const end = Date.now() + 10_000; Date.now() < end && !w.drivableAt(500, 500).ok; ) await frames(3000);
  assert.equal(w.drivableAt(500, 500).ok, true);
  const at = (x: number, r: boolean) => w.network.surfaceAt(x, 300, r);
  assert.deepEqual([at(400, true), at(600, true), at(400, false)], ['paved', 'off', 'off']);
  assert.deepEqual([await w.hardGroundFileAt(400, 300), await w.hardGroundFileAt(600, 300)], ['paved', undefined]);
});

test('land cover given up in a realistic race is told, and the run is not one on this build of the map', async (t) => {
  const { w, frames, race } = world(t, async () => bytes(OBJECTS), undefined, {
    manifest: { terrain: { ...MANIFEST.terrain, tiles: [[0, 0, 0, 0, 1, TILE_FLAG_GROUND, 0]] } },
    fetch: (file) => {
      if (file.startsWith('g/')) throw new LoadError(file, { status: 404 });
      return undefined;
    },
  });
  race('realistic');
  await frames();
  assert.equal(w.drivableAt(500, 500).ok, false);
  await frames(2100);
  await frames(4100);
  const d = w.drivableAt(500, 500);
  assert.equal(d.ok, true);
  assert.ok(d.lost.some((k) => k.startsWith('ground')), d.lost.join());
  assert.equal(w.objectsKnownAt(500, 500), false);
});

test('a road given up does not hold the vehicle again when another failure follows', async (t) => {
  let status = 404;
  const { w, frames } = world(t, async () => bytes(OBJECTS), () => {
    throw new LoadError('l', { status });
  });
  for (const ms of [0, 2100, 4100]) await frames(ms);
  assert.equal(w.drivableAt(500, 500).ok, true);
  status = 503;
  await frames(300100);
  assert.deepEqual([w.drivableAt(500, 500).ok, w.drivableAt(500, 500).lost.includes('lines:0_0')], [true, true]);
});

test('tunnel and rail files that failed are read again by a timer, not after dispose', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked: string[] = [];
  let up = false;
  const { w, frames } = world(t, async () => bytes(OBJECTS), undefined, {
    manifest: { tunnels: { files: ['tunnels.json'] }, rails: { files: ['rails.json'] } },
    fetch: (file) => {
      if (!/tunnels|rails/.test(file)) return undefined;
      asked.push(file);
      if (!up) throw new LoadError(file, { status: 503, retryAfterMs: 20000 });
      return undefined;
    },
  });
  const count = () => asked.length;
  await frames();
  assert.equal(count(), 2);
  t.mock.timers.tick(19000);
  await frames();
  assert.equal(count(), 2, 'the time the server named is respected');
  t.mock.timers.tick(1500);
  await frames();
  assert.equal(count(), 4);
  w.retryFailed();
  await frames();
  assert.equal(count(), 6, 'a retry asks at once');
  up = true;
  t.mock.timers.tick(30000);
  await frames();
  assert.equal(count(), 8);
  t.mock.timers.tick(600000);
  await frames();
  assert.equal(count(), 8, 'read once');
  const other = world(t, async () => undefined, undefined, { manifest: { rails: { files: ['rails.json'] } }, fetch: (file) => { if (/rails/.test(file)) { asked.push(file); throw new TypeError('x'); } return undefined; } });
  await other.frames();
  assert.equal(count(), 9);
  other.w.dispose();
  t.mock.timers.tick(600000);
  assert.equal(count(), 9);
});

test('coverage tells the squares of the world as it was when asked, also after it grew', (t) => {
  const { w } = world(t, async () => undefined);
  const before = w.coverage();
  const area = { minX: 0, maxX: 2000, minZ: 0, maxZ: 1000 };
  w.extend({ ...w.manifest, area, grid: { ...w.manifest.grid, cols: 2 }, terrain: { ...w.manifest.terrain, tiles: [...w.manifest.terrain.tiles, [0, 1, 0, 0, 1, 0]] } } as WorldManifest);
  const now = w.coverage();
  assert.deepEqual([before(500, 500), before(1500, 500), now(1500, 500), now(2500, 500)], [true, false, true, false]);
});

test('in a race a vehicle waits for the finest ground under a short bridge of a path, which says whether its railings hold', async (t) => {
  const path = (carried: boolean, z: number, to: number) => ({ kind: 'path', surface: 'path', width: 1.2, carried, caps: [false, false], points: [480, 10, z, 480, 10, to] });
  const lines = { ...LINES, lines: [path(false, 490, 460), path(true, 460, 445), path(false, 445, 400)] };
  const manifest = {
    levels: [0, 1].map((level) => ({ level, size: 1000 / 2 ** level, metresPerPixel: 1, geometricError: 1, roadsFitted: true })),
    grid: { ...MANIFEST.grid, levels: 2 },
    // (the coarse ground is 1 m under the deck)
    terrain: { files: 't/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 0, 10, 31], ...[[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [1, x, y, 0, 10, 0])] },
  };
  const ground = (height: number) => new Uint8Array(gzipSync(encodeTerrain({ n: 2, skirt: 1, heights: new Float32Array(9).fill(height) }))).buffer as ArrayBuffer;
  const hold = (w: WorldStreamer) => !!w.network.pathHold(480.5, 450, 481.2, 10, 450, { yaw: 0, radius: 0.5, reach: 0.5 }, 1 / 60);
  for (const [height, held, slow] of [[9, false], [4, true], [undefined, true], [9, true, true]] as const) {
    let answer = () => {};
    const waits = new Promise<void>((r) => (answer = r));
    const { w, frames, race } = world(t, async () => bytes(OBJECTS), () => bytes(lines), {
      manifest,
      fetch: async (file) => {
        if (!file.startsWith('t/')) return undefined;
        if (file.startsWith('t/0')) return ground(9);
        await waits;
        return height === undefined ? undefined : ground(height);
      },
    });
    // (real files are unpacked, which takes longer on a busy computer; the clock of the game stands still meanwhile)
    const loaded = async () => {
      for (const end = Date.now() + 10_000; Date.now() < end && !w.drivableAt(480, 470).ok; ) await frames();
    };
    await frames();
    await loaded();
    assert.equal(w.drivableAt(480, 470).ok, true, 'a free drive waits for nothing');
    race('arcade');
    assert.equal(w.drivableAt(480, 470).ok, false, 'it is not known yet');
    assert.ok(hold(w));
    if (slow) {
      // (it waits no longer than for the street objects, and the answer stays)
      await frames(11_000);
      assert.equal(w.drivableAt(480, 470).ok, true);
    }
    answer();
    await frames(1000);
    await frames(1000);
    await loaded();
    assert.equal(w.drivableAt(480, 470).ok, true);
    assert.equal(hold(w), held, `ground at ${height}`);
    race('free');
    assert.ok(hold(w), 'in a free drive it holds');
    w.dispose();
    t.mock.restoreAll();
  }
});
