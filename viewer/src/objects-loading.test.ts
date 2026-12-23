/** How the street objects of a world package load beside its roads, and what a vehicle waits for. Without a GPU. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { PerspectiveCamera, Scene, Vector3, type WebGLRenderer } from 'three';
import { OBJECT_KINDS } from '../../tools/map/world/objects-format.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { Graphics } from './lighting.ts';
import { LoadError } from './load-failure.ts';
import { obstacleRules } from './obstacles.ts';
import { DEFAULT_OPTIONS } from './settings.ts';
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
function world(t: TestContext, objects: () => Promise<ArrayBuffer | undefined>, lines: () => ArrayBuffer | undefined = () => bytes(LINES)) {
  const clock = { now: 1000 };
  t.mock.method(performance, 'now', () => clock.now);
  const warn = t.mock.method(console, 'warn', () => undefined);
  const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, shadowMap: {}, getDrawingBufferSize: (v: { set(x: number, y: number): unknown }) => v.set(800, 600) } as unknown as WebGLRenderer;
  const w = new WorldStreamer(MANIFEST, {
    renderer,
    loader: {} as WorldOptions['loader'],
    graphics: new Graphics(renderer, new Scene(), 'low'),
    world: new CompositeWorld([]),
    source: { fetch: async (file) => (file.startsWith('o/') ? objects() : file.startsWith('l/') ? lines() : undefined) },
    quality: () => 'low',
    cutMaterial: () => {},
  });
  const at = new Vector3(500, 10, 500);
  const camera = new PerspectiveCamera();
  camera.position.copy(at);
  camera.updateMatrixWorld();
  const frames = async (ms = 0): Promise<void> => {
    clock.now += ms;
    for (let i = 0; i < 6; i++) {
      w.update(camera, at, clock.now);
      await new Promise((r) => setImmediate(r));
    }
  };
  const race = (mode: 'arcade' | 'realistic') => w.setObstacles(obstacleRules(mode, DEFAULT_OPTIONS), mode === 'realistic');
  return { w, frames, race, warnings: () => warn.mock.calls.map((c) => String(c.arguments[0])).filter((m) => m.includes('o/0_0')) };
}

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
