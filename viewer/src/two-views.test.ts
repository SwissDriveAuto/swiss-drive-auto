/** Two people at one screen: one stream of tiles for both (world-package.ts `update`). Without a GPU, over an invented square of 8 km. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { PerspectiveCamera, Scene, Vector3, type WebGLRenderer } from 'three';
import { encodeGround } from '../../tools/map/world/ground-format.ts';
import { encodeTerrain } from '../../tools/map/world/terrain-format.ts';
import { TILE_FLAG_GROUND, TILE_FLAG_REFINABLE, type WorldManifest, type WorldTerrainTile } from '../../tools/map/world/types.ts';
import { makeGameDataWait, type GameDataWaitHost } from './game-data-wait.ts';
import type { Seat } from './game-seat.ts';
import { Graphics } from './lighting.ts';
import { obstacleRules } from './obstacles.ts';
import { DEFAULT_OPTIONS } from './settings.ts';
import { followViews, type StreamView, type WorldView } from './stream-view.ts';
import { fakePage, FakeNode } from './test-dom.ts';
import { WorldStreamer, type WorldOptions } from './world-package.ts';
import { CompositeWorld } from './world.ts';

const SIDE = 8000;
const LAST = 4;
const grid = (level: number): [number, number][] => Array.from({ length: 4 ** level }, (_, i) => [i % 2 ** level, Math.floor(i / 2 ** level)]);
const MANIFEST = {
  format: 'yourmap-world',
  version: 2,
  origin: { e0: 0, n0: 0 },
  area: { minX: 0, maxX: SIDE, minZ: 0, maxZ: SIDE },
  attribution: 'invented',
  sources: [],
  levels: Array.from({ length: LAST + 1 }, (_, level) => ({ level, size: SIDE / 2 ** level, texture: 512, metresPerPixel: SIDE / 2 ** level / 512, geometricError: 1, roadsFitted: level >= 3 })),
  grid: { originE: 0, originN: 0, rootSize: SIDE, cols: 1, rows: 1, levels: LAST + 1 },
  terrain: { files: 't/{level}/{x}_{y}.bin', tiles: Array.from({ length: LAST + 1 }, (_, l) => grid(l).map(([x, y]): WorldTerrainTile => [l, x, y, 0, 1, l < LAST ? 15 | TILE_FLAG_REFINABLE : 0])).flat() },
  posts: 2,
  roadLines: { level: 3, files: 'l/{x}_{y}.json', tiles: grid(3).map(([x, y]) => [x, y, 0, 1, 1, 0]) },
} as unknown as WorldManifest;
const TERRAIN = new Uint8Array(gzipSync(encodeTerrain({ n: 2, skirt: 1, heights: new Float32Array(9) }))).buffer;
const LINES = new TextEncoder().encode(JSON.stringify({ format: 'yourmap-road-lines', version: 1, lines: [] })).buffer;
const COVER = new Uint8Array(gzipSync(encodeGround({ size: 2, a: new Uint8Array(16), b: new Uint8Array(16), trees: new Uint16Array() }))).buffer;
/** The same square with land cover in its finest tiles. */
const COVERED = {
  ...MANIFEST,
  ground: { files: 'g/{level}/{x}_{y}.bin', size: 2, tiles: 4 ** LAST },
  terrain: { ...MANIFEST.terrain, tiles: MANIFEST.terrain.tiles.map((x) => (x[0] === LAST ? x.with(5, TILE_FLAG_GROUND) : x)) },
} as unknown as WorldManifest;

/** A person who looks along `yaw`. */
function person(x: number, z: number, yaw = 0): WorldView & { camera: PerspectiveCamera } {
  const camera = new PerspectiveCamera(70, 1, 0.2, 60000);
  camera.position.set(x, 3, z);
  camera.rotation.y = yaw;
  camera.updateMatrixWorld();
  return { camera, focus: new Vector3(x, 1, z) };
}

/** The world, with a source that answers each file `frames` frames after it was asked for. */
function world(t: TestContext, o: { frames?: number; budget?: WorldOptions['budget']; manifest?: WorldManifest; /** A file that does not come. */ held?: (file: string) => boolean } = {}) {
  const clock = { now: 1000 };
  t.mock.method(performance, 'now', () => clock.now);
  const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, shadowMap: {}, initTexture: () => undefined, getDrawingBufferSize: (v: { set(x: number, y: number): unknown }) => v.set(1280, 720) } as unknown as WebGLRenderer;
  const aborted: string[] = [];
  const asked: string[] = [];
  let waiting: { file: string; at: number; answer(): void }[] = [];
  let frame = 0;
  const w = new WorldStreamer(o.manifest ?? MANIFEST, {
    renderer,
    loader: {} as WorldOptions['loader'],
    graphics: new Graphics(renderer, new Scene(), 'high'),
    world: new CompositeWorld([]),
    source: {
      fetch: (file, signal) =>
        new Promise((resolve, reject) => {
          asked.push(file);
          signal?.addEventListener('abort', () => {
            aborted.push(file);
            reject(new Error('aborted'));
          });
          waiting.push({ file, at: o.held?.(file) ? Infinity : frame + (o.frames ?? 1), answer: () => resolve(file.startsWith('t/') ? TERRAIN : file.startsWith('g/') ? COVER : LINES) });
        }),
    },
    quality: () => 'high',
    ...(o.budget ? { budget: o.budget } : {}),
  });
  t.after(() => w.dispose());
  const inner = w as unknown as { items: Map<string, { kind: string; id: string; state: string; object?: { visible: boolean }; box: { minX: number; maxX: number; minZ: number; maxZ: number } }>; lastSelection: { bytes: number; tau: number }; loading: number };
  const step = async (views: readonly WorldView[]): Promise<void> => {
    clock.now += 16;
    frame++;
    w.update(views, clock.now);
    const due = waiting.filter((x) => x.at <= frame);
    waiting = waiting.filter((x) => x.at > frame);
    for (const x of due) x.answer();
    const left = waiting.filter((x) => !aborted.includes(x.file)).length;
    for (let i = 0; i < 400 && inner.loading > left; i++) await new Promise((r) => setImmediate(r));
  };
  const run = async (views: readonly WorldView[], frames: number): Promise<void> => {
    for (let i = 0; i < frames; i++) await step(views);
  };
  /** The terrain drawn in x from `from` to `to`. */
  const drawn = (from = 0, to = SIDE): string[] => [...inner.items.values()].filter((i) => i.kind === 'terrain' && i.object?.visible && i.box.minX >= from && i.box.maxX <= to).map((i) => i.id).sort();
  /** How often a point is covered by what is drawn: 1 everywhere, else there is a hole or an overlap. */
  const whole = (): void => {
    const area = [...inner.items.values()].filter((i) => i.kind === 'terrain' && i.object?.visible).reduce((s, i) => s + (i.box.maxX - i.box.minX) * (i.box.maxZ - i.box.minZ), 0);
    assert.equal(area, SIDE * SIDE);
  };
  return { w, inner, run, step, drawn, whole, aborted, asked };
}

test('the ground is there round both, 5 km apart, and both may drive', async (t) => {
  const { w, inner, run, whole } = world(t);
  const [a, b] = [person(1500, 4000), person(6500, 4100, 2)];
  await run([a], 80);
  assert.equal(w.drivableAt(1500, 4000).ok, true);
  assert.equal(w.drivableAt(6500, 4100).ok, false);
  await run([a, b], 80);
  assert.deepEqual([w.drivableAt(1500, 4000).ok, w.drivableAt(6500, 4100, 1).ok], [true, true]);
  whole();
  assert.equal(inner.lastSelection.tau, 1.5, 'inside the budget without less detail');
});

test('in a race each one waits for the land cover at their own place, and both get it', async (t) => {
  const views = [person(1500, 4000), person(6500, 4100, 2)];
  /** Whether each may drive, in a race where the land cover of the tile `held` does not come. */
  const may = async (held?: string, race = true) => {
    const { w, run, asked } = world(t, { manifest: COVERED, held: (file) => file === `g/${LAST}/${held}.bin` });
    w.setObstacles(obstacleRules(race ? 'arcade' : 'free', DEFAULT_OPTIONS), false, race);
    await run(views, 80);
    assert.ok(['3_8', '13_8'].every((x) => asked.includes(`g/${LAST}/${x}.bin`)), 'asked for round both');
    return [w.drivableAt(1500, 4000).ok, w.drivableAt(6500, 4100, 1).ok];
  };
  assert.deepEqual(await may(), [true, true]);
  assert.deepEqual(await may('3_8'), [false, true]);
  assert.deepEqual(await may('13_8'), [true, false]);
  assert.deepEqual(await may('13_8', false), [true, true], 'nobody waits outside a race');
});

test('who joins or leaves cancels no load of the other and changes nothing on their ground', async (t) => {
  const { run, step, drawn, whole, aborted } = world(t, { frames: 12 });
  const [a, b] = [person(1500, 4000), person(6500, 4100, 2)];
  // the second one joins while the first one's files are on their way
  await run([a], 5);
  await run([a, b], 5);
  assert.deepEqual(aborted, []);
  await run([a, b], 300);
  assert.deepEqual(aborted, []);
  await run([a], 100);
  const left = drawn(0, SIDE / 2);
  assert.ok(left.some((id) => id.startsWith(`${LAST}/`)));
  for (const views of [[a, b], [a], [b, a], [a], [a, b]])
    for (let i = 0; i < 30; i++) {
      await step(views);
      whole();
      for (const id of left.filter((x) => x.startsWith(`${LAST}/`))) assert.ok(drawn().includes(id), `${id} is drawn in frame ${i}`);
    }
  // the second leaves while its own files are on their way: only those are cancelled
  const c = person(6500, 1000);
  await run([a, c], 3);
  await run([a], 3);
  assert.ok(aborted.every((file) => !left.some((id) => file === `t/${id}.bin`)));
});

test('a small budget holds for both together', async (t) => {
  const terrainBytes = 15000;
  const { inner, run, whole } = world(t, { budget: { terrainBytes } });
  await run([person(1500, 4000), person(6500, 4100, 2)], 80);
  assert.ok(inner.lastSelection.bytes <= terrainBytes && inner.lastSelection.tau > 1.5);
  whole();
});

test('two views at one place load what one loads', async (t) => {
  const one = world(t);
  await one.run([person(1500, 4000)], 80);
  const two = world(t);
  await two.run([person(1500, 4000), person(1500, 4000)], 80);
  assert.deepEqual(two.asked, one.asked);
  assert.deepEqual(two.drawn(), one.drawn());
});

test('a screen goes when the picture of both is finished', async (t) => {
  const { w, run } = world(t, { frames: 3 });
  const [a, b] = [person(1500, 4000), person(6500, 4100, 2)];
  w.coverView(true);
  for (let i = 0; i < 200 && !w.view.ready; i++) await run([a], 1);
  const alone = w.view.total;
  assert.ok(w.view.ready);
  await run([a, b], 1);
  assert.equal(w.view.ready, false);
  for (let i = 0; i < 200 && !w.view.ready; i++) await run([a, b], 1);
  assert.ok(w.view.ready && w.view.total > alone);
  assert.ok(w.readyAt(1500, 4000) && w.readyAt(6500, 4100));
});

test('one jumps while the other one drives: its own picture is waited for, and nothing hurries', async (t) => {
  const { w, run } = world(t, { frames: 3 });
  const [a, b] = [person(1500, 4000), person(1500, 4100, 2)];
  await run([a, b], 80);
  const far = person(6500, 4100, 2);
  w.watchView(1, true);
  await run([a, far], 1);
  assert.deepEqual([w.viewPicture(1)!.ready, w.viewPicture(0)], [false, undefined]);
  let frames = 0;
  for (; frames < 400 && !w.viewPicture(1)!.ready; frames++) {
    await run([a, far], 1);
    assert.ok(w.drivableAt(1500, 4000, 0).ok, 'the first one drives on');
  }
  const { ready, done, total } = w.viewPicture(1)!;
  assert.ok(ready && done === total && total > 0);
  assert.ok(w.readyAt(6500, 4100));
  assert.ok(frames * 16 > 1100, 'the trees have time');
  assert.equal(w.view.ready, false, 'the screen for all is another thing');
  w.watchView(1, false);
  assert.equal(w.viewPicture(1), undefined);
});

test('who flies far away takes no load from who drives: what is near the driver comes first', async (t) => {
  /** The files asked for in the first frames after the second one is there, by what they are near to. */
  const order = async (flies: boolean) => {
    const { w, run, asked } = world(t, { frames: 2 });
    const [a, b] = [person(1500, 4000), person(6500, 4100, 2)];
    await run([a, { ...b, flies }], 200);
    assert.ok(w.readyAt(1500, 4000) && w.readyAt(6500, 4100), 'both get theirs in the end');
    return asked;
  };
  /** When the finest ground at `x` was asked for. */
  const near = (files: string[], x: number): number => files.findIndex((f) => f.startsWith(`t/${LAST}/${Math.floor((x / SIDE) * 2 ** LAST)}_`));
  const alike = await order(false);
  const flown = await order(true);
  assert.equal(new Set(flown).size, new Set(alike).size, 'nothing is left out');
  assert.ok(near(flown, 1500) >= 0 && near(flown, 1500) < near(flown, 6500), flown.slice(0, 30).join(' '));
});

test('a view yields only while somebody else is on the ground', () => {
  const followed: StreamView[] = [];
  const [a, b] = [person(0, 0), person(1000, 0)];
  const yields = (one: boolean, two: boolean) => (followViews(followed, [{ ...a, flies: one }, { ...b, flies: two }], 720, 0), followed.map((v) => v.yields));
  assert.deepEqual([yields(false, false), yields(false, true), yields(true, true)], [[false, false], [false, true], [false, false]]);
});

test('a view is known again by its camera, and nothing new is made while they stay', () => {
  const followed: StreamView[] = [];
  const [a, b, c] = [person(0, 0), person(1000, 0), person(50, 0)];
  const go = (views: readonly WorldView[], now: number) => followViews(followed, views, 720, now);
  go([a, b], 0);
  const [va, vb] = followed;
  for (let i = 1; i <= 60; i++) {
    a.camera.position.x = i;
    a.camera.updateMatrixWorld();
    go([a, b], i * 20);
  }
  assert.deepEqual(followed, [va, vb]);
  // 50 m/s, 1.5 s ahead
  assert.ok(va!.ahead.x > 60 + 65 && va!.ahead.x < 60 + 76, String(va!.ahead.x));
  assert.equal(vb!.ahead.x, 1000);
  go([c, b, a], 1220);
  assert.ok(followed[1] === vb && followed[2] === va);
  assert.equal(followed[0]!.ahead.x, 50, 'who joins stands still, also beside another one');
  go([b], 1240);
  assert.deepEqual(followed, [vb]);
  // half of the picture: a tile's pixels are half as large
  const whole = followed[0]!.focal;
  go([{ ...b, height: 360 }], 1260);
  assert.equal(followed[0]!.focal, whole / 2);
});

test('each view has street lamps of its own at night, shown when it is drawn, and none are left when it goes', (t) => {
  const { w } = world(t);
  let now = 1000;
  const night = t.mock.getter(Graphics.prototype, 'dark', () => true);
  const [a, b] = [person(500, 500), person(5500, 500)];
  const { lights } = w as unknown as { lights: { aim(on: boolean): void; mesh: { parent: unknown } }[] };
  const at = (...views: WorldView[]) => (w.update(views, (now += 16)), lights.length);
  assert.deepEqual([at(a), at(a, b)], [1, 2]);
  const drawn: boolean[][] = [];
  lights.forEach((l, i) => t.mock.method(l, 'aim', (on: boolean) => void ((drawn.at(-1)![i] = on))));
  drawn.push([]);
  w.aim(1);
  drawn.push([]);
  at(a, b);
  assert.deepEqual(drawn, [[false, true], [true, false]], 'an update ends with the first view');
  assert.deepEqual(w.eyes.map((e) => e.x), [500, 5500]);
  // it leaves by day
  const second = lights[1]!;
  night.mock.mockImplementation(() => false);
  assert.equal(at(a), 1);
  assert.equal(second.mesh.parent, null);
});

test('each vehicle waits for its own ground, and the panel is about the one that waits', (t) => {
  fakePage();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  const clock = { now: 0 };
  t.mock.method(performance, 'now', () => clock.now);
  const seats = [100, 5000].map((x) => ({ dataHold: false, driving: { active: true, vehicle: { position: new Vector3(x, 0, 0) } } })) as unknown as [Seat, Seat];
  const missing = new Set<number>();
  const placed: number[][] = [];
  let ready = 0;
  const said: (string | undefined)[] = [];
  const game = {
    seats,
    races: { dataReady: () => ready++, onLine: () => false },
    worldPkg: { drivableAt: (x: number) => ({ ok: !missing.has(x), failed: false, networkErrors: 0, reason: undefined, lost: [] }), placeObstacles: (x: number, _z: number, seat: number) => placed.push([x, seat]) },
  } as unknown as GameDataWaitHost['game'];
  /** Who is on the way of a teleport of their own. */
  let jumping: Seat | undefined;
  const panel = new FakeNode('div');
  const container = { querySelector: (id: string) => (id === '#data-wait' ? panel : new FakeNode('div')) };
  const wait = makeGameDataWait({ options: { dataMessage: (m) => void said.push(m?.kind) }, container: container as unknown as HTMLElement, game, signal: new AbortController().signal, jumps: (s) => s === jumping });
  const run = (active = true) => {
    for (let i = 0; i < 40; i++) wait((clock.now += 50), active);
    return seats.map((s) => s.dataHold);
  };
  assert.deepEqual(run(), [false, false]);
  missing.add(5000);
  assert.deepEqual(run(), [false, true]);
  assert.deepEqual([said.at(-1), panel.hidden], ['loading', false]);
  missing.clear();
  assert.deepEqual(run(), [false, false]);
  assert.equal(panel.hidden, true);
  assert.deepEqual([placed, ready], [[[5000, 1]], 0], 'what stands around the second seat is placed again, and no race goes on');
  missing.add(100);
  assert.deepEqual(run(), [true, false]);
  assert.deepEqual(run(false), [false, false], 'nobody drives in a pause');
  missing.clear();
  run();
  assert.deepEqual([placed, ready], [[[5000, 1], [100, 0]], 1]);
  // who teleports has a screen of their own: no panel, and what stands there is placed when they drive again
  missing.add(100);
  jumping = seats[0];
  run();
  assert.equal(panel.hidden, true);
  assert.equal(placed.length, 2);
  missing.clear();
  jumping = undefined;
  run();
  assert.deepEqual(placed.at(-1), [100, 0]);
});
