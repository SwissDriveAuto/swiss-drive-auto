/** Landmarks in the place of plain buildings, and the extra objects of a host, with an invented model and invented buildings. Without a GPU. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { BufferAttribute, Box3, BoxGeometry, BufferGeometry, Group, Mesh, MeshBasicMaterial, type MeshLambertMaterial, PerspectiveCamera, Scene, Vector3, type WebGLRenderer } from 'three';
import { KINDS } from '../../tools/object/standard.ts';
import { MakeNode, writeGlb, type MakeMaterial } from '../../tools/object/write-glb.ts';
import { encodeTerrain } from '../../tools/map/world/terrain-format.ts';
import { TILE_FLAG_REFINABLE, type WorldManifest } from '../../tools/map/world/types.ts';
import { garageOf } from './object-garage.ts';
import { checkExtraObject, checkPluginObject } from './extra-object-file.ts';
import { checkObjectJson } from '../../tools/object/object-json.ts';
import { Findings } from '../../tools/object/report.ts';
import { OBJECT_AREA, objectCredits, type ExtraObject, type ExtraObjects, type ObjectArea, type PluginObject } from './extra-objects.ts';
import { encodeGhost, GhostRecorder } from './ghost.ts';
import { agrees, BUDGET, LANDMARK_AHEAD, landmarkFolder, type LandmarkEntry, type LandmarkSource } from './landmark-layer.ts';
import { LoadError } from './load-failure.ts';
import { LIST_TIMES } from './model-folder.ts';
import { entryOf } from './try-object.ts';
import { matchReplaced } from './landmarks.ts';
import { Graphics } from './lighting.ts';
import type { WorldView } from './stream-view.ts';
import { Vehicle } from './vehicle.ts';
import { WorldStreamer, type WorldOptions } from './world-package.ts';
import { CompositeWorld } from './world.ts';

const E0 = 2_600_000;
const N0 = 1_200_000;

// ---------------------------------------------------------------- which building is it

const box = (ref: string | undefined, x: number, z: number, w = 10, d = 10) => ({ ...(ref ? { ref } : {}), x, z, w, d });

test('a building is found by its number, else by its place and its size', () => {
  const there = [box('a', 0, 0), box('b', 20, 0), box('c', 40, 0, 12, 8)];
  assert.deepEqual(matchReplaced([box('b', 21, 0), box('a', 0, 1)], there), [1, 0], 'by number');
  assert.deepEqual(matchReplaced([box('new', 41, 1, 12, 8)], there), [2], 'by place');
  assert.deepEqual(matchReplaced([box('new', 45, 0, 12, 8)], there), [-1], 'too far off');
  assert.deepEqual(matchReplaced([box('new', 40, 0, 30, 8)], there), [-1], 'another size: another building');
  assert.deepEqual(matchReplaced([box('b', 500, 0)], there), [-1], 'the number of a building that stands elsewhere');
  assert.deepEqual(matchReplaced([box('x', 0, 0), box('y', 0, 1)], there), [0, -1], 'none is taken twice');
  assert.deepEqual(matchReplaced([box('b2', 1, 0), box('a', 0, 0)], [box('a', 0, 0)]), [-1, 0], 'who has the number comes first');
});

// ---------------------------------------------------------------- in the world

interface House { id: string; x: number; z: number; w: number; d: number; h: number }
/** Two parts of the landmark and a neighbour that touches one of them. */
const TOWER: House = { id: 'tower', x: 450, z: 450, w: 10, d: 10, h: 30 };
const HALL: House = { id: 'hall', x: 470, z: 450, w: 30, d: 10, h: 12 };
const NEIGHBOUR: House = { id: 'neighbour', x: 490, z: 450, w: 10, d: 10, h: 8 };

/** A building tile as the loader gives it: boxes, their walls and their roofs in two meshes. */
function tile(houses: readonly House[], egid?: Record<string, number>): Group {
  const parts = { walls: { pos: [] as number[], index: [] as number[] }, roofs: { pos: [] as number[], index: [] as number[] } };
  const buildings = houses.map((b) => {
    const g = new BoxGeometry(b.w, b.h, b.d).translate(b.x, b.h / 2, b.z).toNonIndexed();
    const p = Array.from(g.getAttribute('position').array);
    const ranges = {} as Record<'walls' | 'roofs', [number, number]>;
    // (the sides of a BoxGeometry: ±x, ±y, ±z, two triangles each)
    for (const [name, sides] of [['walls', [0, 1, 4, 5]], ['roofs', [2]]] as const) {
      const { pos, index } = parts[name];
      ranges[name] = [index.length / 3, sides.length * 2];
      for (const s of sides) for (let v = 0; v < 6; v++) {
        index.push(pos.length / 3);
        pos.push(...p.slice((s * 6 + v) * 3, (s * 6 + v) * 3 + 3));
      }
    }
    return { id: b.id, ...ranges, ...(egid?.[b.id] ? { egid: egid[b.id] } : {}) };
  });
  const root = new Group();
  root.userData = { kind: 'buildings', buildings, groups: [{ walls: [0, parts.walls.index.length / 3], roofs: [0, parts.roofs.index.length / 3], min: [0, 0, 0], max: [2000, 100, 1000] }] };
  for (const name of ['walls', 'roofs'] as const) {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(parts[name].pos), 3));
    g.setIndex(new BufferAttribute(new Uint32Array(parts[name].index), 1));
    const mesh = new Mesh(g, new MeshBasicMaterial());
    mesh.name = name;
    root.add(mesh);
  }
  return root;
}

/** Drawn triangles of a building: those that are more than a point. */
function drawn(w: WorldStreamer, id: string): number {
  let n = 0;
  w.root.traverse((o) => {
    const extras = o.userData as { kind?: string; buildings?: { id: string; walls: [number, number]; roofs: [number, number] }[] };
    if (extras.kind !== 'buildings' || !o.visible) return;
    const b = extras.buildings!.find((x) => x.id === id);
    if (!b) return;
    for (const name of ['walls', 'roofs'] as const) {
      const index = (o.getObjectByName(name) as Mesh<BufferGeometry>).geometry.index!;
      for (let t = b[name][0]; t < b[name][0] + b[name][1]; t++) if (index.getX(t * 3) !== index.getX(t * 3 + 1)) n++;
    }
  });
  return n;
}
/** All 10 triangles of the building are drawn (a wall has 8, a roof 2). */
const WHOLE = 10;

const manifest = (tiles: number): WorldManifest => ({
  format: 'yourmap-world', version: 2, origin: { e0: E0, n0: N0 }, area: { minX: 0, maxX: tiles * 1000, minZ: 0, maxZ: 1000 }, attribution: 'invented', sources: [],
  levels: [{ level: 0, size: 1000, metresPerPixel: 1, geometricError: 1, roadsFitted: true }],
  grid: { originE: E0, originN: N0, rootSize: 1000, cols: tiles, rows: 1, levels: 1 },
  terrain: { files: 't/{level}/{x}_{y}.bin', tiles: Array.from({ length: tiles }, (_, x) => [0, x, 0, 0, 1, 0, 0]) },
  posts: 2,
  buildings: { level: 0, files: 'b/{x}_{y}.glb', tiles: Array.from({ length: tiles }, (_, x) => [x, 0, 0, 40, 3, 1]) },
}) as unknown as WorldManifest;

const ID = 'old-mill';
const replaced = (b: House) => ({ id: b.id, at: [E0 + b.x, N0 - b.z], size: [b.w, b.d] });
const record = (more: object = {}, place: object = {}) => ({
  format: 'yourmap-object', version: 1, id: ID, kind: 'landmark', name: 'Old Mill', size: { width: 4, length: 2, height: 6 }, author: 'A test', licence: 'CC0-1.0', sources: [], real: true, collision: 'replaced',
  place: { map: 'lv95', at: [E0 + 460, N0 - 450], heading: 90, height: 5, replaces: [replaced(TOWER), replaced(HALL)], ...place },
  ...more,
});
/** 4 m wide, 6 m high, 2 m long. */
function model(look: Partial<MakeMaterial> = {}): Uint8Array {
  const node = new MakeNode('mill', new Vector3());
  const g = new BoxGeometry(4, 6, 2).translate(0, 3, 0);
  g.deleteAttribute('uv');
  node.surface('stone', g);
  return writeGlb([node], { stone: { colour: 0x888888, ...look } }, 'test');
}
const enc = new TextEncoder();
const answer = (body: Uint8Array | object): Response => new Response(body instanceof Uint8Array ? body.slice() : enc.encode(JSON.stringify(body)));

function source(o: { json?: object; glb?: () => Promise<Response>; list?: unknown; listed?: () => Promise<unknown> } = {}): LandmarkSource & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    list: async () => (o.listed ? await o.listed() : o.list ?? [{ id: ID, at: [E0 + 460, N0 - 450] }]) as LandmarkEntry[],
    fetch: async (id, file) => {
      asked.push(`${id}/${file}`);
      return file === 'object.json' ? answer(o.json ?? record()) : (o.glb ?? (async () => answer(model())))();
    },
  };
}

function world(t: TestContext, o: { tiles?: (House[] | undefined)[]; landmarks?: LandmarkSource[]; extraObjects?: ExtraObjects; ownObjects?: boolean; egid?: Record<string, number>; more?: object; ground?: number | ((file: string) => number | undefined); /** These files of the ground come when `late` says so. */ late?(file: string): boolean } = {}) {
  const tiles = o.tiles ?? [[TOWER, HALL, NEIGHBOUR]];
  const warn = t.mock.method(console, 'warn', () => undefined);
  const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, shadowMap: {}, getDrawingBufferSize: (v: { set(x: number, y: number): unknown }) => v.set(800, 600) } as unknown as WebGLRenderer;
  const solid = new CompositeWorld([]);
  const files = new Map<ArrayBuffer, number>();
  const terrain = (height: number): ArrayBuffer => new Uint8Array(gzipSync(encodeTerrain({ n: 2, skirt: 1, heights: new Float32Array(9).fill(height) }))).buffer;
  /** Each call gives a file that `o.late` holds back. */
  const late: (() => void)[] = [];
  /** The files that were held back and are not wanted any more. */
  const stopped: string[] = [];
  const w = new WorldStreamer({ ...manifest(tiles.length), ...o.more } as WorldManifest, {
    renderer,
    loader: { parseAsync: async (b: ArrayBuffer) => ({ scene: tile(tiles[files.get(b)!]!, o.egid) }) } as unknown as WorldOptions['loader'],
    graphics: new Graphics(renderer, new Scene(), 'low'),
    world: solid,
    source: {
      fetch: async (file, signal) => {
        if (o.late?.(file))
          await new Promise<void>((give, stop) => {
            late.push(give);
            signal?.addEventListener('abort', () => (stopped.push(file), stop(signal.reason as Error)));
          });
        const height = !file.startsWith('t/') ? undefined : typeof o.ground === 'function' ? o.ground(file) : o.ground;
        if (height !== undefined) return terrain(height);
        const x = /^b\/(\d+)_/.exec(file);
        if (!x || !tiles[Number(x[1])]) return undefined;
        const b = new ArrayBuffer(8);
        files.set(b, Number(x[1]));
        return b;
      },
    },
    quality: () => 'low',
    ...(o.landmarks ? { landmarks: o.landmarks } : {}),
    ...(o.extraObjects ? { extraObjects: o.extraObjects } : {}),
    ownObjects: !!o.ownObjects,
  });
  if (o.egid) w.hideEgids(Object.values(o.egid));
  const at = new Vector3(500, 10, 500);
  const camera = new PerspectiveCamera();
  /** Who else is at the screen. */
  const others: WorldView[] = [];
  const frame = (): void => {
    camera.position.copy(at);
    camera.updateMatrixWorld();
    w.update([{ camera, focus: at }, ...others], performance.now());
  };
  /** Frames until it is so. In each one either the landmark or all its buildings are drawn: never both, never none. */
  const until = async (so: () => boolean): Promise<void> => {
    for (let i = 0; i < 400; i++) {
      frame();
      whole();
      if (so()) return;
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.fail('it did not happen');
  };
  const whole = (): void => {
    const parts = [TOWER, HALL].map((b) => drawn(w, b.id));
    const shown = !!w.landmarks?.ready.some((l) => l.root.visible && l.replaces.length);
    if (shown) assert.deepEqual(parts, [0, 0], 'the landmark is there, so its buildings are not');
  };
  const frames = async (n = 10): Promise<void> => {
    for (let i = 0; i < n; i++) {
      frame();
      whole();
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  t.after(() => w.dispose());
  const push = (x: number, z: number, y = 1) => solid.pushOut(new Vector3(x, y, z), new Vector3(x, y + 1, z), 0.4);
  return { w, late, stopped, at, others, frames, until, push, shown: () => w.landmarks?.shown ?? [], plain: () => [TOWER, HALL, NEIGHBOUR].map((b) => drawn(w, b.id)), warnings: () => warn.mock.calls.map((c) => String(c.arguments[0])).filter((m) => /^(landmarks|extra objects)/.test(m)), solid };
}
const PLAIN = [WHOLE, WHOLE, WHOLE];
const SWAPPED = [0, 0, WHOLE];

test('the plain buildings stay until the model is there; then it stands in their place, and the neighbour stays', async (t) => {
  let give: (r: Response) => void = () => undefined;
  const { w, frames, until, shown, plain, push } = world(t, { landmarks: [source({ glb: () => new Promise((r) => (give = r)) })] });
  await until(() => plain()[0] === WHOLE);
  await frames();
  assert.deepEqual([shown(), plain()], [[], PLAIN]);
  const before = [push(444.8, 450), push(484.8, 446), push(462, 430)];
  assert.ok(before[0] && before[1] && !before[2]);
  give(answer(model()));
  await until(() => shown().length > 0);
  assert.deepEqual([shown(), plain()], [[ID], SWAPPED]);
  // the place, the height, the size, and its front to the east: 4 m wide from north to south
  const b = new Box3().setFromObject(w.landmarks!.ready[0]!.root);
  assert.deepEqual([...b.min.toArray(), ...b.max.toArray()].map((v) => Math.round(v * 100) / 100), [459, 5, 448, 461, 11, 452]);
  assert.deepEqual(w.landmarks!.ready[0]!.root.localToWorld(new Vector3(0, 0, 1)).toArray().map((v) => Math.round(v)), [461, 5, 450]);
  // solid as before, and the player still points at the building
  assert.deepEqual([push(444.8, 450), push(484.8, 446), push(462, 430)], before);
  assert.equal(w.buildingAt(470, 450)?.ref, 'hall');
  assert.equal(w.pickBuilding(new Vector3(470, 5, 400), new Vector3(0, 0, 1), 100)?.ref, 'hall');
  // a teleport goes over the highest point of all of it, also from its low part; the neighbour is its own object
  const [hall, tower] = [w.buildingAt(470, 450)!.max.y, w.buildingAt(444.8 + 2, 450)?.max.y ?? 0];
  assert.equal(w.objectTopAt(470, 450), Math.max(hall, tower, b.max.y));
  assert.equal(w.objectTopAt(462, 430), undefined, 'beside it');
  assert.deepEqual([w.insideBuilding(470.3, 6, 450.4), w.insideBuilding(470.3, hall + 0.5, 450.4), w.insideBuilding(462, 6, 430)], [true, false, false]);
  // it has no shapes: its model counts, also where it goes over the plain buildings
  const inModel = (x: number, y: number, z: number) => w.landmarks!.solidAt(x, y, z);
  assert.deepEqual([inModel(460.2, 6, 451.3), inModel(460.2, 11.5, 451.3), inModel(460.2, 6, 453)], [true, false, false]);
});

test('without the option, or on a map with other coordinates, nothing is asked and nothing changes', async (t) => {
  const none = world(t);
  await none.until(() => none.plain()[0] === WHOLE);
  assert.equal(none.w.landmarks, undefined);
  const s = source();
  const abroad = world(t, { landmarks: [s], more: { crs: { horizontal: 'local', projection: { lat: 10, lon: 10 } } } });
  assert.equal(abroad.w.landmarks, undefined);
  assert.deepEqual(s.asked, []);
});

for (const [name, o, problem] of [
  ['a missing model', { glb: async () => new Response('', { status: 404 }) }, /HTTP 404/],
  ['a model that is none', { glb: async () => answer(enc.encode('<html>')) }, /model\.glb/],
  ['a record with a height that is none', { json: record({}, { height: 'high' }) }, /height/],
  ['a record with too many buildings', { json: record({}, { replaces: Array.from({ length: 40 }, () => replaced(TOWER)) }) }, /list/],
  ['a record with shapes that are not in the list', { json: record({ collision: [{ shape: 'box', at: [0, 0], width: 4, length: 2, height: 6 }] }, { replaces: undefined }) }, /do not agree/],
  ['a building that is made up', { json: record({ real: false, reality: { outside: 'made-up' } }) }, /made-up building.*extra object/],
  ['a building that is gone', { json: record({ real: false, sources: [{ use: 'measure', title: 'A postcard' }], reality: { outside: 'former', note: 'Until 1962.' } }) }, /former building.*extra object/],
  ['another object than the list says', { json: record({ id: 'new-mill' }) }, /do not agree/],
  ['another place than the list says', { list: [{ id: ID, at: [E0 + 900, N0 - 450] }] }, /do not agree/],
] as const)
  test(`${name}: the plain buildings stay, one note, and nothing is asked again`, async (t) => {
    const s = source(o);
    const { frames, until, shown, plain, warnings } = world(t, { landmarks: [s] });
    await until(() => plain()[0] === WHOLE && warnings().length > 0);
    await frames(20);
    assert.deepEqual([shown(), plain()], [[], PLAIN]);
    assert.equal(s.asked.length, 2);
    assert.equal(warnings().length, 1);
    assert.match(warnings()[0]!, problem);
  });

test('a list with entries that are not valid: they are left out', async (t) => {
  const s = source({ list: [{ id: '../../etc', at: [E0, N0] }, { id: 'nowhere', at: [1, 2] }, { id: 'no-place' }, null, { id: ID, at: [E0 + 460, N0 - 450] }] });
  const { until, shown, warnings } = world(t, { landmarks: [s] });
  await until(() => shown().length > 0);
  assert.equal(warnings().length, 4);
  assert.deepEqual([...new Set(s.asked.map((a) => a.split('/')[0]))], [ID]);
});

test('new numbers in the data: the buildings are found by their place; a changed building keeps the plain ones', async (t) => {
  const renamed = world(t, { landmarks: [source({ json: record({}, { replaces: [{ ...replaced(TOWER), id: 'old-1' }, { ...replaced(HALL), id: 'old-2' }] }) })] });
  await renamed.until(() => renamed.shown().length > 0);
  assert.deepEqual(renamed.plain(), SWAPPED);
  const changed = world(t, { landmarks: [source({ json: record({}, { replaces: [replaced(TOWER), { ...replaced(HALL), id: 'old', size: [60, 10] }] }) })] });
  await changed.until(() => changed.plain()[0] === WHOLE && changed.w.landmarks!.ready.length > 0);
  await changed.frames();
  assert.deepEqual([changed.shown(), changed.plain()], [[], PLAIN]);
});

test('what shines does so by night only, and no snow lies on what is under a roof', async (t) => {
  for (const [look, night, snow] of [[{ shines: 0xffffff }, 1, true], [{ sheltered: true }, 1, false]] as const) {
    const { w, until, shown } = world(t, { landmarks: [source({ glb: async () => answer(model(look)) })] });
    const { graphics } = w['opts'];
    const snowed = t.mock.method(graphics, 'snowOn');
    await until(() => shown().length > 0);
    const { material } = w.landmarks!.ready[0]!.root.children[0] as Mesh<BufferGeometry, MeshLambertMaterial>;
    const shines = 'shines' in look;
    assert.equal(material.emissive.getHex(), shines ? 0xffffff : 0);
    if (shines) assert.equal(material.emissiveIntensity, 0, 'by day');
    graphics.setLook('sunny', true);
    assert.equal(material.emissiveIntensity, night);
    graphics.setLook('sunny', false);
    if (shines) assert.equal(material.emissiveIntensity, 0);
    assert.equal(snowed.mock.calls.some((c) => c.arguments[0] === material), snow);
  }
});

test('a removed building takes the landmark away, and brings it back when it is restored', async (t) => {
  const { w, frames, until, shown, plain, push } = world(t, { landmarks: [source()] });
  await until(() => shown().length > 0);
  w.setBuildingRemovals([{ key: 'r1', x: TOWER.x, z: TOWER.z, w: 10, d: 10, ref: 'tower' }]);
  // at once, not one frame later
  assert.deepEqual([shown(), plain()], [[], [0, WHOLE, WHOLE]]);
  assert.equal(push(444.8, 450), undefined, 'one can walk there');
  await frames();
  assert.deepEqual([shown(), plain()], [[], [0, WHOLE, WHOLE]]);
  w.setBuildingRemovals([]);
  assert.deepEqual([shown(), plain()], [[ID], SWAPPED]);
  assert.ok(push(444.8, 450));
  // the neighbour alone does not matter
  w.setBuildingRemovals([{ key: 'r2', x: NEIGHBOUR.x, z: NEIGHBOUR.z, w: 10, d: 10, ref: 'neighbour' }]);
  assert.deepEqual([shown(), plain()], [[ID], [0, 0, 0]]);
  await frames();
  w.setBuildingRemovals([]);
  assert.deepEqual([shown(), plain()], [[ID], SWAPPED]);
});

test("the player's house in the place of one of the buildings: no landmark", async (t) => {
  const { frames, until, shown, plain, w } = world(t, { landmarks: [source()], egid: { hall: 7 } });
  await until(() => w.landmarks!.ready.length > 0 && plain()[0] === WHOLE);
  await frames();
  assert.deepEqual([shown(), plain()], [[], [WHOLE, 0, WHOLE]]);
});

test('its buildings in two tiles: it waits for both', async (t) => {
  const FAR: House = { ...HALL, x: 1010 };
  const at = [E0 + 730, N0 - 450] as const;
  const options = { json: record({}, { at, replaces: [replaced(TOWER), replaced(FAR)] }), list: [{ id: ID, at }] };
  const both = world(t, { tiles: [[TOWER, NEIGHBOUR], [FAR]], landmarks: [source(options)] });
  await both.until(() => both.shown().length > 0);
  assert.deepEqual([drawn(both.w, 'tower'), drawn(both.w, 'hall'), drawn(both.w, 'neighbour')], [0, 0, WHOLE]);
  // the second tile is not there: the first keeps its building
  const one = world(t, { tiles: [[TOWER, NEIGHBOUR], undefined], landmarks: [source(options)] });
  await one.until(() => one.w.landmarks!.ready.length > 0 && drawn(one.w, 'tower') === WHOLE);
  await one.frames();
  assert.deepEqual([one.shown(), drawn(one.w, 'tower')], [[], WHOLE]);
});

test('far away nothing is loaded, near it is, and far away it is let go; no request after the end', async (t) => {
  const s = source();
  const { w, at, frames, until, shown } = world(t, { landmarks: [s] });
  at.set(460 + 1200 + LANDMARK_AHEAD + 10, 10, 450);
  await frames();
  assert.deepEqual(s.asked, []);
  at.set(500, 10, 500);
  await until(() => shown().length > 0);
  at.set(9000, 10, 450);
  await frames();
  assert.deepEqual([w.landmarks!.ready, w.landmarks!.root.children.length], [[], 0]);
  at.set(500, 10, 500);
  await until(() => shown().length > 0);
  assert.equal(s.asked.length, 4);
  w.dispose();
  assert.deepEqual(w.landmarks!.ready, []);
});

// ---------------------------------------------------------------- one that replaces nothing

/** An invented column on free ground, 4 m wide from north to south as its front looks to the east, with a step to its south. */
const AT = [E0 + 600, N0 - 600] as const;
const SHAPES = [{ shape: 'box', at: [0, 0], width: 4, length: 2, height: 6 }, { shape: 'cylinder', at: [-5, 0], radius: 1, height: 0.5 }];
const column = (place: object = {}, more: object = {}) => record({ collision: SHAPES, ...more }, { at: AT, height: undefined, replaces: undefined, ...place });
const listed = (more: object = {}) => [{ id: ID, at: AT, heading: 90, collision: SHAPES, ...more }];
const drawnShapes = (w: WorldStreamer) => w.landmarks!.root.children.filter((c) => c.visible && c.name.startsWith('shapes')).length;

for (const [name, glb, end] of [
  ['its model is there', async () => answer(model()), (w: WorldStreamer) => w.landmarks!.shown.length === 1],
  ['its model still loads', () => new Promise<Response>(() => undefined), (w: WorldStreamer) => drawnShapes(w) === 1],
  ['its model is missing', async () => new Response('', { status: 404 }), (w: WorldStreamer) => drawnShapes(w) === 1],
] as const)
  test(`on free ground, ${name}: it is solid by its shapes, and something is drawn there`, async (t) => {
    const s = source({ glb, json: column(), list: listed() });
    const { w, at, until, frames, push, shown } = world(t, { landmarks: [s], ground: 20 });
    await until(() => s.asked.length === 2 && end(w));
    await frames();
    assert.equal(shown().length + drawnShapes(w), 1, 'the model or the shapes, never both');
    const b = new Box3().setFromObject(w.landmarks!.root.children.find((c) => c.visible)!);
    assert.equal(Math.round(b.max.y * 100) / 100, 26, 'on the ground at 20 m');
    assert.deepEqual([push(598.7, 600, 21), push(600, 601.7, 21), push(603, 600, 21)].map((p) => !!p), [true, true, false]);
    assert.deepEqual([push(600, 605.7, 20.1), push(600, 594.3, 20.1)].map((p) => !!p), [true, false], 'its front to the east: x = −5 of the model is south');
    assert.equal(push(600, 600, 27), undefined, 'above it');
    assert.ok(w.heightBound(600, 600)! >= 6);
    // far away nothing of it is drawn
    at.set(9000, 10, 450);
    await frames();
    assert.equal(w.landmarks!.root.children.length, 0);
  });

test('on free ground with a height of its own; the end takes the shapes away', async (t) => {
  const { w, until, push } = world(t, { landmarks: [source({ json: column({ height: 50 }), list: listed({ height: 50 }) })], ground: 20 });
  await until(() => w.landmarks!.shown.length === 1);
  assert.equal(w.landmarks!.ready[0]!.root.position.y, 50);
  assert.deepEqual([push(598.7, 600, 51), push(598.7, 600, 30)].map((p) => !!p), [true, false]);
  assert.deepEqual([w.heightBound(600, 600), w.heightBound(700, 600)], [56, 40], 'a teleport knows its top');
  assert.deepEqual([w.objectTopAt(600, 601.5), w.objectTopAt(600, 605.5), w.objectTopAt(600, 603), w.objectTopAt(600, 594.5)], [56, 56, undefined, undefined], 'on each of its shapes the top of all, turned as it stands');
  assert.deepEqual([w.insideBuilding(600, 52, 601.5), w.insideBuilding(600, 57, 601.5), w.insideBuilding(600, 52, 603), w.insideBuilding(600, 35, 601.5)], [true, false, false, false], 'not in the air far below it either');
  w.dispose();
  assert.equal(push(598.7, 600, 51), undefined);
});

test('what is gone from the map is neither drawn nor solid as soon as the list is there; the neighbour stays, and so does what stands elsewhere', async (t) => {
  let give: (list: unknown) => void = () => undefined;
  const clears = { buildings: [replaced(TOWER), { ...replaced(HALL), at: [E0 + HALL.x, N0 - 700] }], pitches: [{ at: [E0 + 300, N0 - 300], size: [40, 20] }] };
  const { w, until, push, plain, shown } = world(t, { landmarks: [source({ json: column({ clears }), list: listed({ clears }), listed: () => new Promise((r) => (give = () => r(listed({ clears })))) })], ground: 20 });
  await until(() => plain()[0] === WHOLE);
  assert.ok(push(444.8, 450));
  const pitches = [{ kind: 'pitch', x: 315, z: 305 }, { kind: 'pitch', x: 300, z: 311 }];
  (w as unknown as { allPitches: object[] }).allPitches = pitches;
  assert.equal(w.pitches.length, 2);
  const version = w.pitchesVersion;
  give(0);
  await until(() => plain()[0] === 0);
  assert.deepEqual([plain(), push(444.8, 450)], [[0, WHOLE, WHOLE], undefined]);
  assert.deepEqual(w.pitches, [pitches[1]]);
  assert.ok(w.pitchesVersion > version, 'they are drawn again');
  await until(() => shown().length === 1);
  // the list of the player's own removals changes nothing of it
  w.setBuildingRemovals([{ key: 'r', x: NEIGHBOUR.x, z: NEIGHBOUR.z, w: 10, d: 10, ref: 'neighbour' }]);
  w.setBuildingRemovals([]);
  assert.deepEqual(plain(), [0, WHOLE, WHOLE]);
});

test('a list and a file that do not agree about what is gone', () => {
  const clears = { buildings: [replaced(TOWER)] } as unknown as NonNullable<LandmarkEntry['clears']>;
  const place = { map: 'lv95', at: AT, heading: 90 } as const;
  const entry = { id: ID, at: AT } as const;
  assert.deepEqual([agrees({ ...entry, clears }, { place: { ...place, clears }, collision: 'none' }), agrees(entry, { place: { ...place, clears }, collision: 'none' })], [true, false]);
});

test('a ramp: one walks up its slope, to the side that it names, and not through its high end', async (t) => {
  for (const [up, high, low] of [['+x', [600, 595.5], [600, 604.5]], ['-x', [600, 604.5], [600, 595.5]], ['+z', [604.5, 600], [595.5, 600]], ['-z', [595.5, 600], [604.5, 600]]] as const) {
    const collision = [{ shape: 'ramp', at: [0, 0], width: 10, length: 10, low: 1, height: 5, up }];
    const { w, until } = world(t, { landmarks: [source({ list: listed({ collision, height: 20 }) })], ground: 20 });
    await until(() => w.landmarks!.known);
    // (its front looks to the east: x of the model goes to the north, z to the east)
    const at = ([x, z]: readonly [number, number]) => Math.round(w.landmarks!['o'].world.groundAt(x, z, 30, 20)! * 10) / 10;
    assert.deepEqual([at(high), at(low)], [24.8, 21.2], up);
  }
});

for (const [name, more] of [['other shapes', { collision: SHAPES.slice(1) }], ['another direction', { heading: 0 }], ['another height', { height: 3 }]] as const)
  test(`the list and the file say ${name}: the list is what is solid, and its shapes are drawn`, async (t) => {
    const { w, until, frames, shown, warnings } = world(t, { landmarks: [source({ json: column(), list: listed(more) })], ground: 20 });
    await until(() => warnings().length > 0);
    await frames();
    assert.match(warnings()[0]!, /simple shapes.*do not agree/);
    assert.deepEqual([shown(), drawnShapes(w)], [[], 1]);
  });

test('a vehicle waits for the list, and drives on when it does not come', async (t) => {
  const { limit, pause } = LIST_TIMES;
  t.after(() => Object.assign(LIST_TIMES, { limit, pause }));
  // no clock ends the wait for the list that comes, however slow the computer is
  Object.assign(LIST_TIMES, { limit: 2 ** 30, pause: 1 });
  let give: (list: unknown) => void = () => undefined;
  const waits = world(t, { landmarks: [source({ json: column(), listed: () => new Promise((r) => (give = r)) })], ground: 20 });
  await waits.until(() => !!waits.w.terrainHeightAt(600, 600));
  assert.equal(waits.w.drivableAt(600, 600).ok, false);
  give(listed());
  await waits.until(() => waits.w.drivableAt(600, 600).ok);
  assert.ok(waits.push(598.7, 600, 21), 'solid at once');
  for (const [reason, limit, never] of [[/in time/, 1, () => new Promise<never>(() => undefined)], [/not there/, 2 ** 30, async () => { throw new Error('not there'); }]] as const) {
    LIST_TIMES.limit = limit;
    let asked = 0;
    const { w, until, warnings } = world(t, { landmarks: [source({ listed: () => (asked++, never()) })], ground: 20 });
    await until(() => w.drivableAt(600, 600).ok);
    assert.deepEqual([asked, warnings().length], [3, 1]);
    assert.match(warnings()[0]!, reason);
  }
});

test('a folder on a web server gives the list and the files', async (t) => {
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    asked.push(url);
    return answer([{ id: ID, at: [E0, N0] }]);
  });
  const folder = landmarkFolder('https://example.org/landmarks');
  const { signal } = new AbortController();
  assert.deepEqual(await folder.list(signal), [{ id: ID, at: [E0, N0] }]);
  await folder.fetch(ID, 'model.glb', signal);
  assert.deepEqual(asked, ['https://example.org/landmarks/index.json', `https://example.org/landmarks/${ID}/model.glb`]);
});

// ---------------------------------------------------------------- extra objects of a host

const GLB = model();
const hash = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
/** A well at (600, 600), 4 m wide from north to south. */
const extra = (more: Partial<ExtraObject> = {}): ExtraObject => ({
  id: 'well', kind: 'fountain', name: 'Well', size: { width: 4, length: 2, height: 6 }, author: 'A test', licence: 'CC-BY-4.0', sources: [], collision: 'box', model: 'https://example.org/well.glb', sha256: hash(GLB),
  place: { map: 'lv95', at: AT, heading: 90 }, ...more,
});
const placed = (x: number, z: number) => ({ map: 'lv95', at: [E0 + x, N0 - z] as const, heading: 90 });
/** The web server of the models; returns what was asked. */
function web(t: TestContext, give: (url: string) => Response | Promise<Response> = () => answer(GLB)): string[] {
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => (asked.push(url), give(url)));
  return asked;
}
const names = (w: WorldStreamer) => w.landmarks!.extrasShown(500, 500).map((o) => o.id);

test('extra objects: a normal one is solid, a preview is not and is hidden for a race', async (t) => {
  const asked = web(t);
  const { w, frames, until, push, warnings } = world(t, { extraObjects: [extra(), extra({ id: 'new-well', state: 'preview', place: placed(700, 600) }), extra({ id: 'elsewhere', place: { map: 'local', at: [0, 0], heading: 0 } }), extra({ id: 'abroad', place: { map: 'wgs84', at: [7.3586, 48.0779], heading: 0 } })], ground: 20 });
  await until(() => names(w).length === 2);
  assert.deepEqual([names(w), asked.length, warnings()], [['well', 'new-well'], 2, []], 'what stands on another map is left out, the others are there');
  const b = new Box3().setFromObject(w.landmarks!.root.children[0]!);
  assert.deepEqual([b.min.y, b.max.y].map(Math.round), [20, 26], 'on the ground');
  assert.deepEqual([push(598.7, 600, 21), push(698.7, 600, 21), push(700, 600, 21)].map((p) => !!p), [true, false, false]);
  w.landmarks!.previews = false;
  await frames(1);
  assert.deepEqual(names(w), ['well']);
  w.landmarks!.previews = true;
  await frames(1);
  assert.deepEqual([names(w).length, asked.length], [2, 2], 'back without loading again');
});

const mill = (more: Partial<ExtraObject> = {}, replaces = [TOWER, HALL]): ExtraObject =>
  extra({ id: 'new-mill', kind: 'landmark', collision: 'replaced', place: { ...placed(460, 450), height: 5, replaces: replaces.map(replaced) as never }, ...more });

test('a preview in the place of buildings: they stay solid, and are drawn again during a race', async (t) => {
  web(t);
  const { w, frames, until, push, plain } = world(t, { extraObjects: [mill({ state: 'preview' })] });
  await until(() => plain()[0] === WHOLE);
  const before = [push(444.8, 450), push(484.8, 446), push(462, 430)];
  assert.ok(before[0] && before[1] && !before[2]);
  await until(() => names(w).length === 1);
  assert.deepEqual([plain(), [push(444.8, 450), push(484.8, 446), push(462, 430)]], [SWAPPED, before]);
  w.landmarks!.previews = false;
  await frames(1);
  assert.deepEqual([names(w), plain()], [[], PLAIN]);
});

/** Levels of ground: 1 km, and `fine` more, each half as large, for a picture from very near only. `only`: the tiles of these that there are. */
function levels(fine: number, only?: (x: number, y: number) => boolean) {
  const all = Array.from({ length: fine + 1 }, (_, level) => level);
  // (a tile is refined only when all of its parts are there)
  const flags = (level: number): number => (level < fine && !only ? TILE_FLAG_REFINABLE : 0);
  return {
    levels: all.map((level) => ({ level, size: 1000 / 2 ** level, metresPerPixel: 0.01 / 2 ** level, geometricError: level === fine ? 0 : 0.01 / 2 ** level, roadsFitted: true })),
    grid: { originE: E0, originN: N0, rootSize: 1000, cols: 1, rows: 1, levels: fine + 1 },
    terrain: { files: 't/{level}/{x}_{y}.bin', tiles: all.flatMap((level) => Array.from({ length: 4 ** level }, (_, i) => [level, i % 2 ** level, Math.floor(i / 2 ** level), 0, 30, flags(level), 0] as const)).filter(([level, x, y]) => !level || !only || only(x, y)) },
  };
}
const loose = (place: object = {}): ExtraObject => mill({ place: { ...placed(460, 450), replaces: [TOWER, HALL].map(replaced), ...place } as never });
const looseLandmark = (place: object = {}, more: object = {}) => ({ landmarks: [source({ json: record({}, { height: undefined, ...place }), ...more })] });
/** The fine tiles of the ground that the game itself has. */
const fineTiles = (w: WorldStreamer): string[] => [...(w['items'] as Map<string, unknown>).keys()].filter((key) => /^terrain:[1-9]/.test(key));
const heightOf = (w: WorldStreamer): number | undefined => w.landmarks!.ready[0]?.root.position.y;

for (const kind of ['a landmark', 'an extra object'] as const)
  test(`${kind} in the place of buildings, without a height: on the finest ground, taken once, apart from the ground of the game`, async (t) => {
    web(t);
    const give = kind === 'a landmark' ? looseLandmark() : { extraObjects: [loose()] };
    const { w, late, at, frames, until, push, shown, plain, warnings } = world(t, { ...give, more: levels(1), ground: (file) => (file.startsWith('t/0/') ? 20 : 23), late: (file) => file.startsWith('t/1/') });
    at.set(500, 600, 500);
    await until(() => plain()[0] === WHOLE && late.length > 0);
    await frames();
    // the fine ground is on its way: the plain buildings stay, and the picture is not finished
    assert.deepEqual([shown(), plain(), w.landmarks!.comingNear(500, 500, 600)], [[], PLAIN, true]);
    const before = [push(444.8, 450), push(484.8, 446), push(462, 430)];
    for (const send of late.splice(0)) send();
    await until(() => shown().length > 0);
    await frames();
    assert.deepEqual([heightOf(w), plain(), w.landmarks!.comingNear(500, 500, 600)], [23, SWAPPED, false]);
    assert.deepEqual([push(444.8, 450), push(484.8, 446), push(462, 430)], before, 'solid as before');
    // what one drives on is what it would be without the object
    assert.deepEqual([w.terrainHeightAt(460, 450), fineTiles(w)], [20, []]);
    // away and back: nothing is asked again
    at.set(9000, 600, 500);
    await frames();
    assert.equal(w.landmarks!.ready.length, 0);
    at.set(500, 600, 500);
    await until(() => shown().length > 0);
    assert.deepEqual([heightOf(w), late.length, warnings()], [23, 0, []]);
  });

test('the finest ground cannot be read: the next finer one counts, also when it comes late, not the coarse one that is there', async (t) => {
  web(t);
  const { w, late, at, frames, until, shown, plain } = world(t, { extraObjects: [loose()], more: levels(2), ground: (file) => (file.startsWith('t/0/') ? 20 : file.startsWith('t/1/') ? 23 : undefined), late: (file) => file.startsWith('t/1/') });
  at.set(500, 600, 500);
  await until(() => plain()[0] === WHOLE && w.terrainHeightAt(460, 450) === 20 && late.length > 0);
  await frames();
  assert.deepEqual([shown(), plain()], [[], PLAIN]);
  for (const send of late.splice(0)) send();
  await until(() => shown().length > 0);
  assert.equal(heightOf(w), 23);
});

test('fine ground that is never drawn, as its neighbours are not there, does not count', async (t) => {
  web(t);
  const { w, at, until, shown } = world(t, { extraObjects: [loose()], more: levels(1, (x, y) => !x && !y), ground: (file) => (file.startsWith('t/0/') ? 20 : 23) });
  at.set(500, 600, 500);
  await until(() => shown().length > 0);
  assert.deepEqual([heightOf(w), w.terrainHeightAt(460, 450)], [20, 20]);
});

for (const kind of ['a landmark', 'an extra object'] as const)
  test(`${kind} without a height whose middle is beside the map: the plain building stays, and nothing waits for it`, async (t) => {
    web(t);
    const EDGE: House = { ...HALL, x: 980 };
    const place = { at: [E0 + 1005, N0 - 450], replaces: [replaced(EDGE)] };
    const give = kind === 'a landmark' ? looseLandmark(place, { list: [{ id: ID, at: place.at }] }) : { extraObjects: [loose(place)] };
    const { w, frames, until, shown, warnings } = world(t, { ...give, tiles: [[TOWER, EDGE]], ground: 20 });
    await until(() => drawn(w, 'hall') === WHOLE && w.landmarks!.known);
    await until(() => !w.landmarks!.comingNear(960, 450, 600));
    await frames(20);
    assert.deepEqual([shown(), drawn(w, 'hall'), w.landmarks!.comingNear(960, 450, 600), warnings()], [[], WHOLE, false, []]);
  });

test('a landmark without a height stands on the ground of the place in its file, not of the one in the list', async (t) => {
  const { w, until, shown } = world(t, { ...looseLandmark({}, { list: [{ id: ID, at: [E0 + 505, N0 - 450] }] }), more: levels(1), ground: (file) => (file.startsWith('t/1/0_') ? 23 : 25) });
  await until(() => shown().length > 0);
  assert.equal(heightOf(w), 23);
});

test('no ground under an object can be read: the plain buildings stay, with one note', async (t) => {
  web(t);
  const { w, until, shown, plain, warnings } = world(t, { extraObjects: [loose()] });
  await until(() => plain()[0] === WHOLE && warnings().length > 0);
  assert.deepEqual([shown(), plain(), w.landmarks!.comingNear(500, 500, 600)], [[], PLAIN, false]);
  assert.match(warnings()[0]!, /ground/);
});

test('an own object in the place of buildings, without a height: on the ground of each place where it goes', async (t) => {
  web(t);
  const { w, frames, until, plain } = world(t, { ownObjects: true, more: levels(1), ground: (file) => (file.startsWith('t/0/') ? 20 : file.startsWith('t/1/1_') ? 25 : 23) });
  const own = (place: object = {}): PluginObject => ({ ...loose(place), id: 'own-new' });
  const y = () => w.landmarks!.ownRoot('own-new')!.position.y;
  w.landmarks!.setOwn([own()]);
  await until(() => ownDrawn(w));
  assert.deepEqual([y(), plain()], [23, SWAPPED]);
  w.landmarks!.moveOwn('own-new', placed(520, 450));
  await until(() => ownDrawn(w) && y() === 25);
  w.landmarks!.setOwn([own({ height: 7 })]);
  await frames(2);
  assert.equal(y(), 7);
  w.landmarks!.setOwn([own()]);
  await until(() => ownDrawn(w) && y() === 23);
  assert.deepEqual(plain(), SWAPPED);
});

/** The own object in the place of the two buildings, without a height; and where its model is. */
const ownLoose = (place: object = {}): PluginObject => ({ ...loose(place), id: 'own-new' });
const ownHeight = (w: WorldStreamer): number | undefined => w.landmarks!.ownRoot('own-new')?.position.y;
/** Two fine tiles beside each other: the west one has the first place, the east one this one. */
const EAST = placed(520, 450);
const WEST_FILE = 't/1/0_0.bin';

test('an own object whose ground could not be read is shown as soon as it stands where it can, or has a height', async (t) => {
  web(t);
  const { w, frames, until, plain, warnings } = world(t, { ownObjects: true, more: levels(1), ground: (file) => (file.startsWith('t/1/1_') ? 25 : undefined) });
  w.landmarks!.setOwn([ownLoose()]);
  await until(() => plain()[0] === WHOLE && warnings().length > 0);
  await frames();
  assert.deepEqual([ownDrawn(w), plain(), w.landmarks!.comingNear(500, 500, 600)], [false, PLAIN, false]);
  w.landmarks!.moveOwn('own-new', EAST);
  await until(() => ownDrawn(w));
  assert.deepEqual([ownHeight(w), plain()], [25, SWAPPED]);
  w.landmarks!.setOwn([ownLoose()]);
  await frames();
  assert.deepEqual([ownDrawn(w), plain()], [false, PLAIN]);
  w.landmarks!.setOwn([ownLoose({ height: 7 })]);
  await until(() => ownDrawn(w));
  assert.deepEqual([ownHeight(w), warnings().length], [7, 1], 'told once');
});

test('an own object that is moved while its first ground is read: only the new place counts', async (t) => {
  web(t);
  const { w, late, at, frames, until, plain, warnings } = world(t, { ownObjects: true, more: levels(1), ground: (file) => (file.startsWith('t/0/') ? undefined : file === WEST_FILE ? undefined : 25), late: (file) => file.startsWith('t/1/') });
  at.set(500, 600, 500);
  w.landmarks!.setOwn([ownLoose()]);
  await until(() => plain()[0] === WHOLE && late.length > 0);
  w.landmarks!.moveOwn('own-new', EAST);
  late.shift()!();
  await frames();
  for (const send of late.splice(0)) send();
  await until(() => ownDrawn(w));
  assert.deepEqual([ownHeight(w), plain(), warnings()], [25, SWAPPED, []]);
});

test('objects that wait for their ground hold back no other model', async (t) => {
  web(t);
  const second = record({ id: 'new-tower' }, { at: [EAST.at[0], EAST.at[1]], replaces: [replaced(TOWER), replaced(HALL)] });
  const { w, until } = world(t, {
    landmarks: [...looseLandmark().landmarks, source({ json: second, list: [{ id: 'new-tower', at: EAST.at }] })],
    extraObjects: [...Array.from({ length: 4 }, (_, i) => ({ ...loose(), id: `mill-${i}` })), extra()],
    more: levels(1),
    ground: (file) => { if (file === WEST_FILE) throw new TypeError('no answer'); return 20; },
  });
  await until(() => names(w).includes('well') && w.landmarks!.shown.includes('new-tower'));
  assert.deepEqual(w.landmarks!.shown.sort(), ['new-tower', 'well'], 'the others wait');
});

for (const status of [500, 403])
  test(`a fine ground file that always answers ${status}: after some tries the next coarser one counts`, async (t) => {
    web(t);
    const wait = globalThis.setTimeout;
    t.mock.method(globalThis, 'setTimeout', (f: () => void, ms = 0) => wait(f, ms >= 1000 ? 1 : ms));
    let asked = 0;
    const { w, at, until } = world(t, { extraObjects: [loose()], more: levels(1), ground: (file) => { if (file !== WEST_FILE) return 20; asked++; throw new LoadError(file, { status }); } });
    at.set(500, 600, 500);
    await until(() => w.landmarks!.shown.length > 0);
    assert.deepEqual([heightOf(w), asked], [20, 3]);
  });

/** Lets the tests decide how late it is, and shortens the pauses between two tries. */
function clock(t: TestContext): { later(ms: number): void } {
  const wait = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (f: () => void, ms = 0) => wait(f, ms >= 1000 ? 1 : ms));
  const real = performance.now.bind(performance);
  let more = 0;
  t.mock.method(performance, 'now', () => real() + more);
  return { later: (ms) => void (more += ms) };
}
const PAUSE = 301_000;

for (const kind of ['a landmark', 'an extra object', 'an own object'] as const)
  for (const how of ['after the pause', 'at once on "Retry"'] as const) {
    const give = () => (kind === 'a landmark' ? looseLandmark() : kind === 'an extra object' ? { extraObjects: [loose()] } : { ownObjects: true });
    const again = (w: WorldStreamer, late: { later(ms: number): void }): void => (how === 'after the pause' ? late.later(PAUSE) : w.retryFailed());

    test(`${kind}: the server refuses all ground for a while; it is shown ${how}`, async (t) => {
      web(t);
      const late = clock(t);
      let refuses = true;
      let asked = 0;
      const { w, at, frames, until, plain, warnings } = world(t, { ...give(), more: levels(1), ground: (file) => { if (file === WEST_FILE) asked++; if (refuses) throw new LoadError(file, { status: 403 }); return file.startsWith('t/0/') ? 20 : 23; } });
      at.set(500, 600, 500);
      if (kind === 'an own object') w.landmarks!.setOwn([ownLoose()]);
      await until(() => plain()[0] === WHOLE && warnings().length > 0);
      await frames(20);
      assert.deepEqual([w.landmarks!.shown, plain(), asked, w.landmarks!.comingNear(500, 500, 600)], [[], PLAIN, 3, false], 'no endless asking');
      // still refused: three tries more, and nothing new to tell
      again(w, late);
      await until(() => asked === 6);
      await frames(20);
      assert.deepEqual([w.landmarks!.shown, asked, warnings().length], [[], 6, 1]);
      refuses = false;
      again(w, late);
      await until(() => w.landmarks!.shown.length > 0);
      assert.deepEqual([heightOf(w), plain()], [23, SWAPPED]);
    });

    test(`${kind}: the server refuses the fine ground for a while; it goes from the coarser to the fine one ${how}`, async (t) => {
      web(t);
      const late = clock(t);
      let refuses = true;
      const { w, at, frames, until, plain } = world(t, { ...give(), more: levels(1), ground: (file) => { if (file.startsWith('t/0/')) return 20; if (refuses) throw new LoadError(file, { status: 500 }); return 23; } });
      at.set(500, 600, 500);
      if (kind === 'an own object') w.landmarks!.setOwn([ownLoose()]);
      await until(() => w.landmarks!.shown.length > 0);
      await frames();
      assert.equal(heightOf(w), 20);
      refuses = false;
      again(w, late);
      await until(() => (assert.equal(w.landmarks!.shown.length, 1, 'it stays drawn'), heightOf(w) === 23));
      assert.deepEqual(plain(), SWAPPED);
    });
  }

test('an object whose ground is refused holds back no other one with what it would cost to draw', async (t) => {
  web(t);
  const late = clock(t);
  let refuses = true;
  const before = BUDGET.triangles;
  t.after(() => Object.assign(BUDGET, { triangles: before }));
  // (room for the most that one can have, and not for one that is there beside it)
  Object.assign(BUDGET, { triangles: KINDS.landmark.triangles });
  const { w, until, warnings, frames } = world(t, { ownObjects: true, more: levels(1), ground: (file) => { if (refuses && (file === WEST_FILE || file.startsWith('t/0/'))) throw new LoadError(file, { status: 403 }); return 23; } });
  const first = { ...ownLoose({ replaces: [replaced(NEIGHBOUR)] }), id: 'own-first' };
  w.landmarks!.setOwn([first]);
  await until(() => warnings().length > 0);
  w.landmarks!.setOwn([first, ownLoose({ at: EAST.at })]);
  await until(() => ownDrawn(w));
  // it gets its ground: there is room for both, and none goes in and out
  refuses = false;
  late.later(PAUSE);
  await until(() => w.landmarks!.shown.length === 2);
  const there = [...w.landmarks!.ready];
  await frames(20);
  assert.deepEqual(w.landmarks!.ready, there);
});

test('an own object in the place of an extra object is moved: that one stays hidden while the ground is read, and comes back when it cannot be', async (t) => {
  web(t);
  const { w, late, at, frames, until } = world(t, { extraObjects: [extra()], ownObjects: true, more: levels(1), ground: (file) => (file.startsWith('t/0/') ? undefined : file === WEST_FILE ? 23 : undefined), late: (file) => file === 't/1/1_0.bin' });
  at.set(500, 600, 500);
  const all = () => w.landmarks!.extrasShown(500, 500, true).map((o) => o.id);
  const well = () => w.landmarks!.ready.some((l) => l.id === 'well');
  w.landmarks!.setOwn([{ ...ownLoose(), insteadOf: 'well' }]);
  await until(() => ownDrawn(w) && well());
  assert.deepEqual(w['landmarks']!.isCovered(w.landmarks!.ready.find((l) => l.id === 'well')!), true);
  w.landmarks!.moveOwn('own-new', EAST);
  await frames();
  assert.deepEqual([all(), late.length, w.landmarks!.isCovered(w.landmarks!.ready.find((l) => l.id === 'well')!)], [[], 1, true]);
  for (const send of late.splice(0)) send();
  await until(() => !w.landmarks!.isCovered(w.landmarks!.ready.find((l) => l.id === 'well')!));
  assert.equal(ownDrawn(w), false);
});

for (const [name, fault] of [['no network', () => new TypeError('no answer')], ['503', () => new LoadError('busy', { status: 503 })]] as const)
  test(`an own object in the place of an extra object is moved, and its ground does not come (${name}): that one is back after a short time`, async (t) => {
    web(t);
    const late = clock(t);
    let there = false;
    const { w, at, frames, until } = world(t, { extraObjects: [extra()], ownObjects: true, more: levels(1), ground: (file) => { if (file === WEST_FILE) return 23; if (!there && file === 't/1/1_0.bin') throw fault(); return 20; } });
    at.set(500, 600, 500);
    const all = () => w.landmarks!.extrasShown(500, 500, true).map((o) => o.id);
    w.landmarks!.setOwn([{ ...ownLoose(), insteadOf: 'well' }]);
    await until(() => ownDrawn(w) && w.landmarks!.ready.length === 2);
    w.landmarks!.moveOwn('own-new', EAST);
    await frames();
    assert.deepEqual(all(), []);
    // (moved on meanwhile: the time does not begin again)
    late.later(2000);
    w.landmarks!.moveOwn('own-new', placed(521, 450));
    late.later(1500);
    await until(() => all().join() === 'well');
    there = true;
    await until(() => all().join() === 'own-new');
    assert.equal(ownHeight(w), 20);
  });

test('an own object that is moved is hidden until the ground of its new place is known, and the plain buildings are there', async (t) => {
  web(t);
  const { w, late, at, frames, until, plain } = world(t, { ownObjects: true, more: levels(1), ground: (file) => (file.startsWith('t/1/1_1') ? undefined : file.startsWith('t/0/') ? undefined : file === WEST_FILE ? 23 : 25), late: (file) => file === 't/1/1_0.bin' });
  at.set(500, 600, 500);
  w.landmarks!.setOwn([ownLoose()]);
  await until(() => ownDrawn(w));
  w.landmarks!.moveOwn('own-new', EAST);
  await frames();
  assert.deepEqual([ownDrawn(w), plain(), w.buildingsUnder('own-new')], [false, PLAIN, undefined]);
  for (const send of late.splice(0)) send();
  await until(() => ownDrawn(w));
  assert.deepEqual([ownHeight(w), plain()], [25, SWAPPED]);
  // a place whose ground cannot be read at all
  w.landmarks!.moveOwn('own-new', placed(520, 700));
  await frames();
  assert.deepEqual([ownDrawn(w), plain()], [false, PLAIN]);
});

test('dragging an own object reads a ground file once, and it stays drawn; a read for the place before is stopped', async (t) => {
  web(t);
  const asked: string[] = [];
  const { w, late, stopped, at, frames, until } = world(t, { ownObjects: true, more: levels(1), ground: (file) => (asked.push(file), file.startsWith('t/0/') ? 20 : file === WEST_FILE ? 23 : 25), late: (file) => file === 't/1/1_0.bin' });
  at.set(500, 600, 500);
  w.landmarks!.setOwn([ownLoose(), { ...ownLoose(), id: 'own-z' }]);
  await until(() => ownDrawn(w));
  for (let x = 459; x > 450; x--) {
    w.landmarks!.moveOwn('own-new', placed(x, 450));
    await frames(1);
    assert.ok(ownDrawn(w), `at ${x}`);
  }
  assert.equal(asked.filter((f) => f === WEST_FILE).length, 1, 'also for two objects at the same time');
  // over a tile whose file is on its way: one read, which goes on
  for (let x = 520; x < 525; x++) w.landmarks!.moveOwn('own-new', placed(x, 450));
  await frames();
  assert.deepEqual([late.length, stopped], [1, []]);
  w.landmarks!.moveOwn('own-new', placed(460, 450));
  await frames(1);
  assert.deepEqual([ownDrawn(w), ownHeight(w), stopped], [true, 23, ['t/1/1_0.bin']]);
});

test('an object with its middle exactly on the edge of two tiles, or of the map, stands on the ground there', async (t) => {
  web(t);
  const { w, until } = world(t, { ownObjects: true, more: levels(1), ground: (file) => (file.startsWith('t/0/') ? 20 : 23) });
  w.landmarks!.setOwn([ownLoose(placed(500, 450))]);
  await until(() => ownDrawn(w));
  for (const [x, z] of [[500, 500], [1000, 450], [0, 0], [1000, 1000]] as const) {
    w.landmarks!.moveOwn('own-new', placed(x, z));
    await until(() => ownDrawn(w) && ownHeight(w) === 23);
  }
});

test('on the island of a roundabout: the ground of the map, whatever was loaded first, also while the islands are level', async (t) => {
  web(t);
  const arc = (from: number, to: number) => Array.from({ length: 13 }, (_, i) => ((from + ((to - from) * i) / 12) * Math.PI) / 180).map((a) => [500 + 12 * Math.cos(a), 500 + 12 * Math.sin(a)]);
  // (a road that lies 10 m under the ground of the map)
  const road = (points: number[][]) => ({ surface: 'paved', width: 7, carried: false, points: points.flatMap(([x, z]) => [x!, 10, z!]), profile: points.flatMap((_, i) => [i && (i * Math.hypot(points[1]![0]! - points[0]![0]!, points[1]![1]! - points[0]![1]!)), 10, 0]) });
  const lines = [road(arc(0, 90)), road(arc(90, 180)), road(arc(180, 360)), road([[512, 500], [560, 500]]), road([[500, 512], [500, 560]]), road([[440, 500], [488, 500]])];
  const { w, until } = world(t, { ownObjects: true, ground: 20 });
  assert.equal(w['islands'].addTile('roads', lines as never).length, 1);
  w['setIslands'](false);
  const own = (id: string): PluginObject => ({ ...ownLoose(placed(500, 500)), id });
  w.landmarks!.setOwn([own('own-new')]);
  await until(() => w.landmarks!.ownRoot('own-new')?.position.y === 20);
  await until(() => w.terrainHeightAt(500, 500) !== undefined);
  assert.ok(w.terrainHeightAt(500, 500)! < 11, 'one drives over level ground');
  w.landmarks!.setOwn([own('own-new'), own('own-late')]);
  await until(() => !!w.landmarks!.ownRoot('own-late'));
  assert.deepEqual([ownHeight(w), w.landmarks!.ownRoot('own-late')!.position.y], [20, 20]);
  assert.ok(w.terrainHeightAt(500, 500)! < 11);
});

test('two models for one building: a preview is drawn before a landmark, a landmark before an extra object', async (t) => {
  web(t);
  const { w, frames, until, shown } = world(t, { landmarks: [source()], extraObjects: [mill({}, [TOWER]), mill({ id: 'newer-mill', state: 'preview' })] });
  await until(() => w.landmarks!.ready.length === 3);
  await frames();
  assert.deepEqual(shown(), ['newer-mill']);
  w.landmarks!.previews = false;
  await frames(1);
  assert.deepEqual(shown(), [ID]);
});

const linked = (): Uint8Array => {
  const text = JSON.stringify({ asset: { version: '2.0' }, buffers: [{ byteLength: 0, uri: 'https://example.org/x.bin' }] });
  const json = enc.encode(text.padEnd(Math.ceil(text.length / 4) * 4));
  const out = new Uint8Array(20 + json.length);
  new Uint32Array(out.buffer, 0, 5).set([0x46546c67, 2, out.length, json.length, 0x4e4f534a]);
  out.set(json, 20);
  return out;
};
for (const [name, bytes, sha, problem] of [
  ['another file than the list says', GLB, 'a'.repeat(64), /SHA-256/],
  ['a file that is too large', new Uint8Array(2 * 1024 * 1024 + 1), undefined, /more than/],
  ['a file that is no model', enc.encode('<html>'), undefined, /not a GLB/],
  ['a model with an outside link', linked(), undefined, /links to another file/],
] as const)
  test(`extra objects: ${name} is left out with one note, and its shapes stay solid`, async (t) => {
    const asked = web(t, () => answer(bytes));
    const { w, at, until, frames, push, warnings } = world(t, { extraObjects: [extra({ sha256: sha ?? hash(bytes) })], ground: 20 });
    await until(() => warnings().length > 0);
    at.set(9000, 10, 500);
    await frames();
    at.set(500, 10, 500);
    await until(() => drawnShapes(w) === 1);
    await frames();
    assert.match(warnings()[0]!, problem);
    assert.deepEqual([names(w), warnings().length, asked.length], [[], 1, 1]);
    assert.ok(push(598.7, 600, 21));
  });

test('extra objects: entries that are not good are left out, each with a note', async (t) => {
  web(t);
  const bad: unknown[] = [null, {}, extra({ id: '../x' }), extra({ id: 'a', model: 'javascript:alert(1)' }), extra({ id: 'b', sha256: 'x' }), extra({ id: 'c', kind: 'vehicle' }), extra({ id: 'd', licence: 'CC-BY-ND-4.0' }), extra({ id: 'e', state: 'live' as never }), extra({ id: 'g', kind: 'landmark', collision: 'none', place: { ...placed(460, 450), clears: { buildings: [replaced(TOWER)] } } as never }), { ...extra({ id: 'f' }), place: undefined }, extra()];
  const { w, until, warnings, plain, push } = world(t, { extraObjects: [extra(), ...bad] as ExtraObject[], ground: 20 });
  await until(() => names(w).length > 0 && plain()[0] === WHOLE);
  assert.deepEqual([names(w), warnings().length], [['well'], bad.length]);
  assert.ok(warnings().some((m) => /"g" is left out.*clears/.test(m)));
  assert.deepEqual([plain(), !!push(444.8, 450)], [PLAIN, true], 'no extra object takes a building away');
});

test('extra objects: a ramp is solid as that of a landmark, and not in a preview', async (t) => {
  web(t);
  const collision = [{ shape: 'ramp', at: [0, 0], width: 4, length: 2, low: 0, height: 4, up: '+x' }] as const;
  const { w, until } = world(t, { extraObjects: [extra({ collision }), extra({ id: 'new-well', state: 'preview', collision, place: placed(700, 600) })], ground: 20 });
  await until(() => names(w).length === 2);
  // (x of the model goes to the north)
  const top = (x: number, z: number) => w.landmarks!['o'].world.groundAt(x, z, 30, 20);
  assert.deepEqual([top(600, 599), top(600, 601), top(700, 599)].map((y) => y && Math.round(y)), [23, 21, 20], 'the ground is at 20');
});

test('extra objects: only the areas around the player are asked for, and a vehicle waits for its own', async (t) => {
  web(t);
  const asked: ObjectArea[] = [];
  let give: () => void = () => undefined;
  const ready = new Promise<void>((r) => (give = r));
  const { w, at, until, frames, push } = world(t, { extraObjects: async (area) => (asked.push(area), await ready, [extra()]), ground: 20 });
  await until(() => !!w.terrainHeightAt(600, 600) && asked.length > 0);
  assert.equal(w.drivableAt(600, 600).ok, false);
  give();
  await until(() => w.drivableAt(600, 600).ok);
  assert.ok(push(598.7, 600, 21), 'solid at once');
  await until(() => names(w).length === 1);
  assert.ok(asked.length <= 4, `${asked.length} areas`);
  for (const a of asked) assert.deepEqual([a.minE % OBJECT_AREA, a.minN % OBJECT_AREA, a.maxE - a.minE, a.maxN - a.minN], [0, 0, OBJECT_AREA, OBJECT_AREA]);
  at.set(20_000, 10, 500);
  await frames();
  assert.deepEqual([names(w), push(598.7, 600, 21)], [[], undefined], 'far away it is forgotten');
});

test('extra objects: they come around the second player too, whose vehicle waits for its own', async (t) => {
  web(t);
  const { w, at, others, until, frames, push } = world(t, { extraObjects: [extra(), extra({ id: 'far-well', place: placed(9600, 600) })], ground: 20, tiles: Array.from({ length: 10 }, () => undefined) });
  await until(() => names(w).length === 1);
  assert.deepEqual([w.landmarks!.knownAt(9600, 600), push(9598.7, 600, 21)], [false, undefined]);
  const camera = new PerspectiveCamera();
  camera.position.set(9500, 10, 500);
  camera.updateMatrixWorld();
  others.push({ camera, focus: camera.position });
  w.coverView(true);
  await until(() => w.view.ready);
  assert.deepEqual([w.drivableAt(9600, 600, 1).ok, !!push(9598.7, 600, 21)], [true, true]);
  assert.deepEqual(names(w), ['well', 'far-well'], 'the screen goes when the models of both are there');
  // the first one goes away, the second one keeps theirs
  at.set(5000, 10, 500);
  await frames();
  assert.deepEqual(names(w).at(-1), 'far-well');
  others.length = 0;
  at.set(500, 10, 500);
  await until(() => names(w).join() === 'well');
  assert.equal(push(9598.7, 600, 21), undefined);
});

test('extra objects: a vehicle drives on when the host does not answer', async (t) => {
  const { limit, pause } = LIST_TIMES;
  t.after(() => Object.assign(LIST_TIMES, { limit, pause }));
  Object.assign(LIST_TIMES, { limit: 2 ** 30, pause: 1 });
  let asked = 0;
  const { w, until, warnings } = world(t, { extraObjects: () => { asked++; throw new Error('no server'); }, ground: 20 });
  await until(() => w.drivableAt(600, 600).ok);
  assert.equal(asked % 3, 0, 'each area three times');
  assert.deepEqual(warnings(), ['extra objects: the objects of an area did not come: no server']);
});

test('extra objects: of thousands only the nearest are loaded, within the budget', async (t) => {
  web(t);
  const many = Array.from({ length: 4000 }, (_, i) => extra({ id: `bench-${i}`, kind: 'bench', collision: 'none', place: placed(100 + i * 5, 500) }));
  const { w, at, until, frames } = world(t, { extraObjects: many, ground: 20 });
  at.set(100, 10, 500);
  await until(() => names(w).length === BUDGET.objects);
  await frames();
  assert.deepEqual(w.landmarks!.extrasShown(100, 500).map((o) => o.id), many.slice(0, BUDGET.objects).map((o) => o.id));
  at.set(600, 10, 500);
  await until(() => w.landmarks!.extrasShown(600, 500).some((o) => o.id === 'bench-130'));
  await frames(40);
  assert.ok(names(w).length <= BUDGET.objects);
});

test('a race time and a ghost are the same with and without a preview object on the course', async (t) => {
  web(t);
  /** A run from west to east through the place of the object: its time and its ghost. */
  const run = async (extraObjects?: ExtraObjects) => {
    const { w, until, solid } = world(t, { ...(extraObjects ? { extraObjects } : {}), ground: 20 });
    await until(() => w.drivableAt(600, 600).ok && names2(w) === (extraObjects ? 1 : 0));
    if (w.landmarks) w.landmarks.previews = false;
    const v = new Vehicle({ groundAt: (x, z) => w.terrainHeightAt(x, z), surfaceAt: () => 'paved', obstacles: solid } as ConstructorParameters<typeof Vehicle>[0]);
    v.place(540, 600, -Math.PI / 2);
    const ghost = new GhostRecorder();
    let time = 0;
    for (; time < 20 && v.position.x < 700; time += 1 / 60) {
      v.update(1 / 60, { throttle: 1, steer: 0, handbrake: false });
      ghost.push(time, { x: v.position.x, y: v.position.y, z: v.position.z, yaw: v.yaw, pitch: v.pitch, roll: v.roll });
    }
    return { time, ghost: encodeGhost(ghost.samples) };
  };
  const names2 = (w: WorldStreamer): number => (w.landmarks ? names(w).length : 0);
  const plain = await run();
  assert.ok(plain.time < 20, 'it arrives');
  assert.deepEqual(await run([extra({ state: 'preview' })]), plain);
  assert.notDeepEqual(await run([extra()]), plain, 'a normal one stands in the way');
});

test('the credits of extra objects: each work once, with the works that are in it', () => {
  const sources = [{ use: 'measure', title: 'My photos' }, { use: 'model', title: 'Old well', author: 'Somebody', url: 'https://example.org/old', licence: 'CC-BY-4.0' }] as const;
  assert.deepEqual(objectCredits([extra({ sources }), extra({ id: 'well-2', sources })]), [
    { title: 'Well', author: 'A test', licence: 'CC BY 4.0', licenceUrl: 'https://spdx.org/licenses/CC-BY-4.0.html', object: 'well' },
    { title: 'Old well', author: 'Somebody', licence: 'CC BY 4.0', licenceUrl: 'https://spdx.org/licenses/CC-BY-4.0.html', url: 'https://example.org/old' },
  ]);
});

test('the garage of an extra object: checked, and kept in the entry', () => {
  const place = { map: 'lv95', at: [2_717_569, 1_095_982], heading: 0, height: 272 } as const;
  const garage = { parapet: 1, floors: [{ depth: 3.2, clear: 2.5, outline: [[-20, -10], [20, -10], [20, 10], [-20, 10]] }], ways: [{ shape: 'straight', from: [42, 0], to: [20, 0], width: 5, floor: 0 }] } as const;
  const building = extra({ kind: 'landmark', collision: 'none', place, garage });
  const checked = checkExtraObject(building);
  assert.ok(typeof checked === 'object', String(checked));
  assert.deepEqual(checked.entry.garage, garage);
  assert.match(String(checkExtraObject({ ...building, garage: { ...garage, ways: [] } })), /garage\.ways/);
  assert.match(String(checkExtraObject({ ...building, reality: { outside: 'made-up' } })), /left out/);
  assert.ok(!('garage' in (checkExtraObject(extra()) as { entry: object }).entry), 'nothing new without the field');
});

test('a made-up building: checked, kept in the entry, named in the credits, and behind a real one', async (t) => {
  const reality = { outside: 'made-up' } as const;
  const checked = checkExtraObject({ ...mill({ reality }), real: true });
  assert.ok(typeof checked === 'object');
  assert.deepEqual(checked.entry.reality, reality);
  assert.match(String(checkExtraObject({ ...mill(), reality: { outside: 'invented' } })), /not a word/);
  assert.match(String(checkExtraObject({ ...mill(), reality: 'made-up' })), /not a list of fields/);
  assert.ok(!('reality' in (checkExtraObject(mill()) as { entry: object }).entry), 'nothing new without the field');
  // the same name and author: two entries, and only one is made up
  assert.deepEqual(objectCredits([mill(), mill({ id: 'other', reality })]).map((c) => [c.object, c.reality]), [['new-mill', undefined], ['other', reality]]);

  web(t);
  const { w, until, shown } = world(t, { extraObjects: [mill({ id: 'a-made-up', reality }), mill({ id: 'b-real' })] });
  await until(() => w.landmarks!.ready.length === 2 && shown().length > 0);
  assert.deepEqual(shown(), ['b-real']);
});

test('a made-up building of a host on free ground keeps its mark; the standard for everybody refuses it', () => {
  const free = mill({ reality: { outside: 'made-up' }, collision: 'none', place: placed(600, 600) });
  const checked = checkExtraObject(free);
  assert.ok(typeof checked === 'object', String(checked));
  assert.deepEqual(checked.entry.reality, { outside: 'made-up' });
  assert.match(String(checkExtraObject({ ...free, reality: null })), /not a list of fields/);
  const out = new Findings();
  const { model: _m, sha256: _s, ...fields } = free;
  assert.equal(checkObjectJson({ format: 'yourmap-object', version: 1, ...fields, real: false }, true, out), undefined);
  assert.deepEqual(out.problems.map((p) => p.where), ['object.json: place.replaces']);
});

test('a real and a made-up building at one place: the real one is loaded first, and takes over when it comes late', async (t) => {
  let send: (() => void) | undefined;
  const asked = web(t, async (url) => {
    if (url.includes('real')) await new Promise<void>((give) => (send = give));
    return answer(GLB);
  });
  const reality = { outside: 'made-up' } as const;
  const { w, frames, until, shown, plain } = world(t, { extraObjects: [mill({ id: 'a-made-up', reality, model: 'https://example.org/invented.glb' }), mill({ id: 'b-real', model: 'https://example.org/real.glb' })] });
  await until(() => shown().length > 0);
  await frames();
  assert.deepEqual([asked[0], shown(), plain(), w.landmarks!.extrasShown(500, 500)[0]!.reality], ['https://example.org/real.glb', ['a-made-up'], SWAPPED, reality]);
  send!();
  await until(() => shown()[0] === 'b-real');
  assert.deepEqual([shown(), plain()], [['b-real'], SWAPPED]);
});

test('the credits name OpenStreetMap when a model was measured with it', () => {
  const osm = { use: 'measure', title: 'OpenStreetMap', author: 'OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', licence: 'ODbL-1.0' } as const;
  const credit = { title: 'OpenStreetMap', author: 'OpenStreetMap contributors', licence: 'ODbL 1.0', licenceUrl: 'https://spdx.org/licenses/ODbL-1.0.html', url: osm.url };
  const others = [{ use: 'measure', title: 'My photos', author: 'Me', licence: 'CC-BY-4.0' }, { use: 'measure', title: 'A plan', licence: 'my words' }] as const;
  assert.deepEqual(objectCredits([extra({ sources: [osm, ...others] })]).slice(1), [credit]);
  // a second one without its address leaves the link of the first
  const { url: _, ...bare } = osm;
  assert.deepEqual(objectCredits([extra({ sources: [osm] }), extra({ id: 'well-2', sources: [bare] })]).slice(1), [credit]);
  assert.equal(objectCredits([extra({ sources: [{ use: 'measure', title: 'OSM', licence: 'ODbL-1.0' }] })])[1]!.author, 'OSM');
});

test('the object of the example host is good, and its hash is that of its file', () => {
  const examples = new URL('../../examples/', import.meta.url);
  const object = JSON.parse(readFileSync(new URL('objects/wooden-fountain/object.json', examples), 'utf8')) as ExtraObject;
  const { sha256 } = JSON.parse(readFileSync(new URL('custom-host/fountain-hash.json', examples), 'utf8')) as { sha256: string };
  assert.equal(hash(readFileSync(new URL('objects/wooden-fountain/model.glb', examples))), sha256);
  assert.equal(typeof checkExtraObject({ ...object, place: placed(0, 0), model: 'model.glb', sha256 }), 'object');
});

// ---------------------------------------------------------------- objects of the player's own

test('own objects: always previews, moved without loading again, gone when they are taken away', async (t) => {
  const asked = web(t);
  const { w, frames, until, push } = world(t, { ownObjects: true, ground: 20 });
  const all = () => w.landmarks!.extrasShown(500, 500, true).map((o) => o.id);
  const own = (more: Partial<ExtraObject> = {}) => extra({ id: 'own-1', state: 'normal', ...more });
  w.landmarks!.setOwn([own()]);
  await until(() => all().length === 1);
  assert.deepEqual([names(w), !!push(598.7, 600, 21), w.landmarks!.extrasShown(500, 500, true)[0]!.state], [[], false, 'preview'], 'not in the list of the host');
  const root = w.landmarks!.ownRoot('own-1')!;
  assert.ok(w.landmarks!.moveOwn('own-1', { ...placed(640, 620), heading: 90 }));
  assert.deepEqual([root.position.x, root.position.z], [640, 620]);
  w.landmarks!.setOwn([own({ place: placed(650, 620) }), own({ id: 'own-2', place: placed(700, 600) })]);
  await until(() => all().length === 2);
  assert.deepEqual([w.landmarks!.ownRoot('own-1') === root, root.position.x, asked.length], [true, 650, 2], 'the first model was kept');
  w.landmarks!.previews = false;
  await frames(1);
  assert.deepEqual(all(), []);
  w.landmarks!.previews = true;
  w.landmarks!.setOwn([own({ id: 'own-2', place: placed(700, 600) })]);
  await frames(1);
  assert.deepEqual([all(), w.landmarks!.ownRoot('own-1'), w.landmarks!.moveOwn('own-1', placed(1, 1))], [['own-2'], undefined, false]);
});

const instead = (insteadOf: string, more: Partial<ExtraObject> = {}): PluginObject => extra({ id: 'own-new', collision: 'none', insteadOf, ...more } as Partial<PluginObject>);

test('an own object in the place of an extra object: that one is neither drawn nor solid until it goes, and in a race it is there', async (t) => {
  const asked = web(t);
  const { w, frames, until, push } = world(t, { extraObjects: [extra(), extra({ id: 'other', place: placed(700, 600) })], ownObjects: true, ground: 20 });
  const all = () => w.landmarks!.extrasShown(500, 500, true).map((o) => o.id).sort();
  const solid = () => [push(598.7, 600, 21), push(698.7, 600, 21)].map((p) => !!p);
  const old = { all: ['other', 'well'], solid: [true, true] };
  const now = () => ({ all: all(), solid: solid() });
  await until(() => all().length === 2);
  assert.deepEqual(now(), old);
  w.landmarks!.setOwn([instead('well')]);
  // never none in between: the old one stays until the new one is drawn
  await until(() => (assert.ok(all().includes('well') !== all().includes('own-new')), all().includes('own-new')));
  const swapped = { all: ['other', 'own-new'], solid: [false, true] };
  assert.deepEqual(now(), swapped);
  assert.deepEqual(names(w), ['other'], 'not in the credits');
  assert.equal(w.landmarks!.topAt(600, 600, () => undefined), undefined, 'a teleport does not arrive above it');
  // a race: solid at once, before the next frame, because the vehicle is put on the line then
  w.landmarks!.previews = false;
  assert.deepEqual(solid(), old.solid);
  await frames(1);
  assert.deepEqual(now(), old);
  w.landmarks!.previews = true;
  await frames(2);
  assert.deepEqual(now(), swapped);
  // moved away it still stands for it
  w.landmarks!.moveOwn('own-new', placed(650, 650));
  await frames(1);
  assert.deepEqual(now(), swapped);
  // the list changes: it stands for the other one now, then for none, then it is gone
  w.landmarks!.setOwn([instead('other')]);
  await frames(2);
  assert.deepEqual(now(), { all: ['own-new', 'well'], solid: [true, false] });
  w.landmarks!.setOwn([instead('not-there')]);
  await frames(1);
  assert.deepEqual(now(), { all: ['other', 'own-new', 'well'], solid: [true, true] });
  w.landmarks!.setOwn([instead('well')]);
  await frames(2);
  assert.deepEqual(now(), swapped);
  w.landmarks!.setOwn([]);
  await frames(1);
  assert.deepEqual(now(), old);
  assert.equal(asked.length, 3, 'no model was loaded twice');
});

test('an own object in the place of an extra object that comes later, or whose own model cannot be shown', async (t) => {
  web(t, (url) => (url.includes('bad') ? new Response(null, { status: 404 }) : answer(GLB)));
  let give: (list: ExtraObject[]) => void = () => undefined;
  const list = new Promise<ExtraObject[]>((r) => (give = r));
  const late = world(t, { extraObjects: () => list, ownObjects: true, ground: 20 });
  const all = (w: WorldStreamer) => w.landmarks!.extrasShown(500, 500, true).map((o) => o.id);
  late.w.landmarks!.setOwn([instead('well', { place: placed(640, 600) })]);
  await late.until(() => all(late.w).length === 1);
  give([extra()]);
  await late.until(() => late.w.landmarks!.ready.length === 2);
  await late.frames(3);
  assert.deepEqual([all(late.w), !!late.push(598.7, 600, 21)], [['own-new'], false]);

  const bad = world(t, { extraObjects: [extra()], ownObjects: true, ground: 20 });
  bad.w.landmarks!.setOwn([instead('well', { model: 'https://example.org/bad.glb', sha256: 'b'.repeat(64) })]);
  await bad.until(() => all(bad.w).length === 1 && bad.warnings().length === 1);
  await bad.frames(3);
  assert.deepEqual([all(bad.w), !!bad.push(598.7, 600, 21)], [['well'], true]);
});

test('an own object in the place of an extra object that replaces buildings: they do not come back, and stay solid', async (t) => {
  web(t);
  for (const [name, own] of [['on free ground', instead('new-mill', { place: { ...placed(460, 450), height: 5 } as never })], ['in the place of one of them', mill({ id: 'own-new', insteadOf: 'new-mill' } as Partial<PluginObject>, [TOWER])]] as const) {
    const { w, frames, until, push, plain, shown } = world(t, { extraObjects: [mill()], ownObjects: true, ground: 0 });
    const solid = () => [push(444.8, 450), push(484.8, 446)].map((p) => !!p);
    await until(() => shown().includes('new-mill'));
    assert.deepEqual([plain(), solid()], [SWAPPED, [true, true]]);
    w.landmarks!.setOwn([own]);
    await until(() => shown().includes('own-new'));
    await frames(1);
    assert.deepEqual([shown(), plain(), solid()], [['own-new'], SWAPPED, [true, true]], name);
    w.landmarks!.previews = false;
    await frames(1);
    assert.deepEqual([shown(), plain()], [['new-mill'], SWAPPED], name);
    w.landmarks!.previews = true;
    w.landmarks!.setOwn([]);
    await frames(1);
    assert.deepEqual([shown(), plain()], [['new-mill'], SWAPPED], name);
  }
});

/** An own object that hides what it stands on; its model is 4 by 2 m. */
const hiding = (x: number, z: number, more: Partial<PluginObject> = {}): PluginObject => ({ ...extra({ id: 'own-new', collision: 'none', place: placed(x, z) }), hidesBuildings: true, ...more });
const ownDrawn = (w: WorldStreamer): boolean => w.landmarks!.extrasShown(500, 500, true).some((o) => o.id === 'own-new');
const under = (w: WorldStreamer) => w.buildingsUnder('own-new')?.map((b) => b.id).sort();

test('an own object hides the plain buildings that it stands on, wherever it goes, and they stay solid', async (t) => {
  web(t);
  const { w, frames, until, plain, push } = world(t, { ownObjects: true, ground: 0 });
  await until(() => plain()[0] === WHOLE);
  assert.equal(under(w), undefined, 'there is no such object');
  w.landmarks!.setOwn([hiding(470, 450)]);
  // never none of the two in between
  await until(() => (assert.ok(ownDrawn(w) !== (plain()[1] === WHOLE)), ownDrawn(w)));
  const hidden = [WHOLE, 0, WHOLE];
  assert.deepEqual([plain(), under(w)], [hidden, ['hall']]);
  assert.ok(push(484.8, 446), 'solid');
  assert.equal(w.pickBuilding(new Vector3(470, 5, 400), new Vector3(0, 0, 1), 100)?.ref, 'hall');
  const [hall] = w.buildingsUnder('own-new')!;
  assert.deepEqual({ ...hall, share: 0 }, { ...replaced(HALL), height: 12, share: 0 });
  assert.ok(Math.abs(hall!.share - 8 / 300) < 0.003, `${hall!.share}`);
  // moved: at once, and what it left is back
  for (const [x, z, there, ids] of [[450, 452, [0, WHOLE, WHOLE], ['tower']], [485, 450, [WHOLE, 0, 0], ['hall', 'neighbour']], [600, 600, PLAIN, []]] as const) {
    w.landmarks!.moveOwn('own-new', placed(x, z));
    await frames(1);
    assert.deepEqual([plain(), under(w)], [there, ids], `at ${x}`);
  }
  w.landmarks!.moveOwn('own-new', placed(470, 450));
  await frames(1);
  // a race
  w.landmarks!.previews = false;
  await frames(1);
  assert.deepEqual([ownDrawn(w), plain(), under(w)], [false, PLAIN, undefined]);
  w.landmarks!.previews = true;
  await frames(1);
  assert.deepEqual([ownDrawn(w), plain()], [true, hidden]);
  w.landmarks!.setOwn([]);
  await frames(1);
  assert.deepEqual([ownDrawn(w), plain(), under(w)], [false, PLAIN, undefined]);
});

/** A building of the host at (600, 600) on free ground, 4 m wide from north to south and 2 m long. */
const house = (more: Partial<ExtraObject> = {}): ExtraObject => extra({ id: 'old-house', kind: 'landmark', collision: [{ shape: 'box', at: [0, 0], width: 4, length: 2, height: 6 }], ...more });

/** What "Try an object" shows of a dropped file of this kind at (x, z); its model is 4 by 2 m. */
function dropped(kind: ExtraObject['kind'], x: number, z: number, replaces?: ExtraObject['place']['replaces']): PluginObject {
  const checked = checkPluginObject(entryOf({ id: 'own-new', kind, name: 'Dropped', size: { width: 4, length: 2, height: 6 }, sources: [], place: { ...placed(x, z), ...(replaces ? { height: 20, replaces } : {}) }, sha256: hash(GLB), glb: new ArrayBuffer(0), added: '' }, 'https://example.org/well.glb'));
  return typeof checked === 'string' ? assert.fail(checked) : checked;
}

test('a dropped file of a building takes the place of what stands there, and any other object does not', async (t) => {
  web(t);
  const { w, frames, until, plain } = world(t, { extraObjects: [house()], ownObjects: true, ground: 20 });
  const all = () => w.landmarks!.extrasShown(500, 500, true).map((o) => o.id).sort();
  await until(() => plain()[0] === WHOLE && all().length === 1);
  for (const [kind, building] of [['landmark', true], ['structure', true], ['bench', false], ['garden', false], ['other', false]] as const) {
    // over a plain building of the map, then over a building object
    w.landmarks!.setOwn([dropped(kind, 470, 450)]);
    await until(() => ownDrawn(w));
    await frames(1);
    assert.deepEqual([plain(), all()], [building ? [WHOLE, 0, WHOLE] : PLAIN, ['old-house', 'own-new']], kind);
    w.landmarks!.setOwn([dropped(kind, 600, 600)]);
    await frames(2);
    assert.deepEqual([plain(), all()], [PLAIN, building ? ['own-new'] : ['old-house', 'own-new']], kind);
    w.landmarks!.setOwn([]);
    await frames(2);
    assert.deepEqual([plain(), all()], [PLAIN, ['old-house']], kind);
  }
  // one that names its buildings takes those, and nothing else under it
  w.landmarks!.setOwn([dropped('landmark', 600, 600, [TOWER, HALL].map(replaced) as never)]);
  await until(() => ownDrawn(w));
  await frames(1);
  assert.deepEqual([plain(), all()], [SWAPPED, ['old-house', 'own-new']]);
});

test('an own object that hides buildings also takes the place of an extra object that is a building under it', async (t) => {
  web(t);
  for (const kind of ['landmark', 'structure'] as const) {
    const { w, frames, until, push } = world(t, { extraObjects: [house({ kind })], ownObjects: true, ground: 20 });
    const all = () => w.landmarks!.extrasShown(500, 500, true).map((o) => o.id).sort();
    const now = () => [all(), !!push(598.7, 600, 21)];
    const [old, swapped, both] = [[['old-house'], true], [['own-new'], false], [['old-house', 'own-new'], true]];
    await until(() => all().length === 1);
    assert.deepEqual(now(), old);
    w.landmarks!.setOwn([hiding(600, 600)]);
    // never none in between, and never both
    await until(() => (assert.equal(all().length, 1), ownDrawn(w)));
    assert.deepEqual(now(), swapped);
    assert.deepEqual(names(w), [], 'not in the credits');
    assert.equal(w.landmarks!.topAt(600, 600, () => undefined), undefined, 'a teleport does not arrive above it');
    // a race: solid before the next frame
    w.landmarks!.previews = false;
    assert.ok(push(598.7, 600, 21));
    await frames(1);
    assert.deepEqual(now(), old);
    w.landmarks!.previews = true;
    await frames(2);
    assert.deepEqual(now(), swapped);
    // moved (4 m from north to south, 2 m from west to east): it counts where it is now
    for (const [x, z, there, why] of [[600, 601, swapped, 'most of it is under it'], [600, 603, both, 'a quarter of it is'], [602, 600, both, 'side by side'], [650, 650, both, 'away'], [600, 600, swapped, 'back']] as const) {
      w.landmarks!.moveOwn('own-new', placed(x, z));
      await frames(2);
      assert.deepEqual(now(), there, why);
    }
    w.landmarks!.setOwn([hiding(600, 600, { hidesBuildings: false })]);
    await frames(2);
    assert.deepEqual(now(), both, 'without the option');
    w.landmarks!.setOwn([hiding(600, 600)]);
    await frames(2);
    assert.deepEqual(now(), swapped);
    w.landmarks!.setOwn([]);
    await frames(1);
    assert.deepEqual(now(), old);
  }
});

test('an own object that hides buildings leaves the small things under it, and a building when its own model cannot be shown', async (t) => {
  web(t, (url) => (url.includes('bad') ? new Response(null, { status: 404 }) : answer(GLB)));
  for (const kind of ['bench', 'fountain', 'garden'] as const) {
    const { w, until, frames, push } = world(t, { extraObjects: [house({ kind })], ownObjects: true, ground: 20 });
    w.landmarks!.setOwn([hiding(600, 600)]);
    await until(() => ownDrawn(w) && names(w).length === 1);
    await frames(2);
    assert.deepEqual([names(w), !!push(598.7, 600, 21)], [['old-house'], true], kind);
  }
  const bad = world(t, { extraObjects: [house()], ownObjects: true, ground: 20 });
  bad.w.landmarks!.setOwn([hiding(600, 600, { model: 'https://example.org/bad.glb', sha256: 'b'.repeat(64) })]);
  await bad.until(() => names(bad.w).length === 1 && bad.warnings().length === 1);
  await bad.frames(3);
  assert.deepEqual([names(bad.w), !!bad.push(598.7, 600, 21)], [['old-house'], true]);
});

test('an own object over an extra object that replaces buildings: they do not come back, and stay solid', async (t) => {
  web(t);
  const { w, frames, until, push, plain, shown } = world(t, { extraObjects: [mill()], ownObjects: true, ground: 0 });
  await until(() => shown().includes('new-mill'));
  w.landmarks!.setOwn([hiding(460, 450)]);
  await until(() => shown().includes('own-new'));
  await frames(1);
  assert.deepEqual([shown(), plain(), !!push(444.8, 450)], [['own-new'], SWAPPED, true]);
  w.landmarks!.previews = false;
  await frames(1);
  assert.deepEqual([shown(), plain()], [['new-mill'], SWAPPED]);
  w.landmarks!.previews = true;
  w.landmarks!.moveOwn('own-new', placed(600, 600));
  await frames(2);
  assert.deepEqual([shown().sort(), plain()], [['new-mill', 'own-new'], SWAPPED]);
});

test('an own object over an extra object that replaces buildings: no other model for them comes in its place, and a teleport does not arrive above the hidden one', async (t) => {
  web(t);
  const tall = mill({ place: { ...placed(460, 450), height: 50, replaces: [TOWER, HALL].map(replaced) as never } });
  const other = mill({ id: 'made-up', reality: { outside: 'made-up' }, place: { ...placed(475, 450), height: 5, replaces: [TOWER, HALL].map(replaced) as never } });
  const { w, frames, until, plain, shown } = world(t, { extraObjects: [tall, other], ownObjects: true, ground: 0 });
  await until(() => w.landmarks!.ready.length === 2 && shown().join() === 'new-mill');
  assert.equal(w.objectTopAt(470, 450), 56);
  w.landmarks!.setOwn([hiding(460, 450)]);
  await until(() => shown().includes('own-new'));
  await frames(1);
  assert.deepEqual([shown(), plain()], [['own-new'], SWAPPED]);
  assert.equal(w.objectTopAt(470, 450), TOWER.h, 'the plain buildings stay solid');
  w.landmarks!.previews = false;
  await frames(1);
  assert.deepEqual([shown(), w.objectTopAt(470, 450)], [['new-mill'], 56]);
});

test('own objects that are not drawn, or far from an extra object, are not compared with it', async (t) => {
  web(t, (url) => (url.includes('bad') ? new Response(null, { status: 404 }) : answer(GLB)));
  const { w, frames, until, warnings } = world(t, { extraObjects: [house()], ownObjects: true, ground: 20 });
  const compared = t.mock.method(w.landmarks! as unknown as { standsFor(): boolean }, 'standsFor').mock;
  const looked = t.mock.method(w.landmarks!['under'], 'get').mock;
  w.landmarks!.setOwn([hiding(600, 600, { id: 'own-bad', model: 'https://example.org/bad.glb', sha256: 'b'.repeat(64) })]);
  await until(() => names(w).length === 1 && warnings().length === 1);
  await frames(3);
  assert.equal(compared.callCount(), 0, 'not drawn');
  w.landmarks!.setOwn([hiding(650, 650)]);
  await until(() => ownDrawn(w));
  await frames(3);
  assert.deepEqual([compared.callCount() > 0, looked.callCount()], [true, 0], 'far away');
});

test('an own object that is shown again with the same model follows a changed "hidesBuildings" and "replaces"', async (t) => {
  const asked = web(t);
  const { w, frames, until, plain } = world(t, { ownObjects: true, ground: 0 });
  const naming = (list: House[], height = 5) => hiding(470, 450, { place: { ...placed(470, 450), height, ...(list.length ? { replaces: list.map(replaced) } : {}) } as never });
  w.landmarks!.setOwn([hiding(470, 450, { hidesBuildings: false })]);
  await until(() => ownDrawn(w) && plain()[0] === WHOLE);
  assert.deepEqual([plain(), under(w)], [PLAIN, ['hall']], 'the question is answered without the option, too');
  const root = w.landmarks!.ownRoot('own-new')!;
  for (const [own, there, y] of [
    [hiding(470, 450), [WHOLE, 0, WHOLE], 0],
    [hiding(470, 450, { hidesBuildings: false }), PLAIN, 0],
    [naming([TOWER, HALL]), SWAPPED, 5],
    [naming([TOWER, HALL, NEIGHBOUR], 7), [0, 0, 0], 7],
    [hiding(470, 450), [WHOLE, 0, WHOLE], 0],
  ] as const) {
    w.landmarks!.setOwn([own]);
    await frames(2);
    assert.deepEqual([ownDrawn(w), plain(), root.position.y], [true, there, y]);
  }
  assert.ok(w.landmarks!.ownRoot('own-new') === root && asked.length === 1, 'the model was kept');
});

test('an own object in the place of buildings has its last height again when it was far away, also after it was moved', async (t) => {
  web(t);
  const { w, at, frames, until } = world(t, { ownObjects: true, ground: 0 });
  const own = (height: number) => hiding(470, 450, { place: { ...placed(470, 450), height, replaces: [TOWER, HALL].map(replaced) } as never });
  const y = () => w.landmarks!.ownRoot('own-new')?.position.y;
  const again = async () => {
    at.set(9000, 10, 500);
    await frames();
    assert.equal(y(), undefined);
    at.set(500, 10, 500);
    await until(() => ownDrawn(w));
  };
  w.landmarks!.setOwn([own(5)]);
  await until(() => ownDrawn(w));
  w.landmarks!.setOwn([own(7)]);
  await frames(1);
  await again();
  assert.equal(y(), 7);
  w.landmarks!.moveOwn('own-new', placed(472, 450));
  await again();
  assert.deepEqual([y(), w.landmarks!.ownRoot('own-new')!.position.x], [7, 472]);
});

test('the buildings under an own object are not known as soon as a race begins, nor when their tile cannot be read', async (t) => {
  web(t);
  const { w, until } = world(t, { ownObjects: true, ground: 0 });
  w.landmarks!.setOwn([hiding(470, 450)]);
  await until(() => !!under(w)?.length);
  w.landmarks!.previews = false;
  assert.equal(under(w), undefined, 'before the next frame');
  const lost = world(t, { tiles: [undefined], ownObjects: true, ground: 0 });
  lost.w.landmarks!.setOwn([hiding(470, 450)]);
  await lost.until(() => ownDrawn(lost.w) && lost.w['isLost']('buildings:0_0'));
  assert.equal(under(lost.w), undefined);
});

test('an own object on a building that goes far beyond its tile', async (t) => {
  web(t);
  // (its middle is in the first tile, its end 290 m beyond it)
  const { w, at, until } = world(t, { tiles: [[{ ...HALL, x: 990, z: 500, w: 600 }], [NEIGHBOUR]], ownObjects: true, ground: 0 });
  at.set(1100, 10, 500);
  w.landmarks!.setOwn([hiding(1250, 500)]);
  await until(() => under(w) !== undefined);
  assert.deepEqual([under(w), drawn(w, 'hall')], [['hall'], 0]);
});

test('an own object that hides buildings, but whose model cannot be shown: they stay', async (t) => {
  web(t, () => new Response(null, { status: 404 }));
  const { w, frames, until, plain, warnings } = world(t, { ownObjects: true, ground: 0 });
  w.landmarks!.setOwn([hiding(470, 450)]);
  await until(() => warnings().length === 1 && plain()[0] === WHOLE);
  await frames(3);
  assert.deepEqual([plain(), under(w)], [PLAIN, undefined]);
});

test('an own object on a removed building: that one stays gone, and is hidden when it is restored', async (t) => {
  web(t);
  const { w, frames, until, plain, push } = world(t, { ownObjects: true, ground: 0 });
  const hidden = [0, WHOLE, WHOLE];
  w.landmarks!.setOwn([hiding(450, 450)]);
  await until(() => plain().join() === hidden.join());
  w.setBuildingRemovals([{ key: 'r1', x: TOWER.x, z: TOWER.z, w: 10, d: 10, ref: 'tower' }]);
  await frames(1);
  assert.deepEqual([plain(), push(444.8, 450), under(w)], [hidden, undefined, []]);
  w.landmarks!.setOwn([]);
  await frames(1);
  assert.deepEqual(plain(), hidden);
  w.landmarks!.setOwn([hiding(450, 450)]);
  await until(() => ownDrawn(w));
  w.setBuildingRemovals([]);
  assert.deepEqual([plain(), !!push(444.8, 450), under(w)], [hidden, true, ['tower']]);
});

test('an own object that hides buildings takes none from a landmark', async (t) => {
  web(t);
  const { w, frames, until, plain, shown } = world(t, { landmarks: [source()], ownObjects: true, ground: 0 });
  w.landmarks!.setOwn([hiding(485, 450)]);
  await until(() => shown().length === 2);
  await frames(1);
  assert.deepEqual([shown().sort(), plain()], [[ID, 'own-new'].sort(), [0, 0, 0]]);
  w.landmarks!.setOwn([]);
  await frames(1);
  assert.deepEqual([shown(), plain()], [[ID], SWAPPED]);
});

test('an own object at the edge of two tiles: both buildings go, also when the second tile comes later, or goes and comes again', async (t) => {
  web(t);
  // (each belongs to the tile of its middle; the first goes beyond its own)
  const WEST: House = { ...TOWER, x: 995, z: 500, w: 14 };
  const EAST: House = { ...HALL, x: 1012, z: 500, w: 18 };
  const { w, at, frames, until } = world(t, { tiles: [[WEST], [EAST]], ownObjects: true, ground: 0 });
  const plain = () => ['tower', 'hall'].map((id) => drawn(w, id));
  const files = w['opts'].source!;
  const fetch = files.fetch.bind(files);
  let give: () => void = () => undefined;
  const second = new Promise<void>((r) => (give = r));
  t.mock.method(files, 'fetch', async (...a: Parameters<typeof fetch>) => {
    if (a[0].startsWith('b/1_')) await second;
    return fetch(...a);
  });
  at.set(900, 10, 500);
  w.landmarks!.setOwn([hiding(1002.5, 500, { place: { ...placed(1002.5, 500), heading: 0 } })]);
  await until(() => ownDrawn(w) && w['items'].get('buildings:0_0')?.state === 'ready');
  assert.deepEqual([plain()[0], under(w)], [0, undefined], 'not known: the second tile is not there');
  give();
  await until(() => under(w) !== undefined);
  assert.deepEqual([plain(), under(w)], [[0, 0], ['hall', 'tower']]);
  at.set(9000, 10, 500);
  await frames();
  assert.equal(under(w), undefined);
  at.set(900, 10, 500);
  await until(() => under(w) !== undefined);
  assert.deepEqual([plain(), under(w)], [[0, 0], ['hall', 'tower']]);
});

test('the check of what a plugin shows: "hidesBuildings" is true or false', () => {
  assert.equal((checkPluginObject(hiding(0, 0)) as PluginObject).hidesBuildings, true);
  assert.ok(!('hidesBuildings' in (checkPluginObject(extra()) as PluginObject)));
  assert.match(checkPluginObject(hiding(0, 0, { hidesBuildings: 1 as never })) as string, /hidesBuildings/);
});

test('the check of what a plugin shows: "insteadOf" is an id', () => {
  assert.equal((checkPluginObject(instead('well')) as PluginObject).insteadOf, 'well');
  assert.ok(!('insteadOf' in (checkPluginObject(extra()) as PluginObject)));
  for (const wrong of ['Not an id', 5, null]) assert.match(checkPluginObject(instead(wrong as string)) as string, /insteadOf/);
});

// ---------------------------------------------------------------- garages of objects

/** One hall in front of a building at (600, 600) that looks to the south, 3.2 m under it, and a ramp down from the east. */
const HALL_GARAGE = { parapet: 1, floors: [{ depth: 3.2, clear: 2.5, outline: [[-20, 10], [20, 10], [20, 30], [-20, 30]] }], ways: [{ shape: 'straight', from: [42, 20], to: [20, 20], width: 5, floor: 0 }] } as const;
const garaged = (more: Partial<ExtraObject> = {}, place: object = {}): ExtraObject =>
  extra({ id: 'house', kind: 'landmark', collision: 'none', garage: HALL_GARAGE, place: { map: 'lv95', at: AT, heading: 180, height: 20, ...place } as ExtraObject['place'], ...more });
const IN_HALL = { x: 600, y: 16.8, z: 620 };
const ON_RAMP = { x: 635, y: 20, z: 620 };
/** How many garages there are, and whether the ground is open over the ramp. */
const opened = (w: WorldStreamer): [string[], boolean] => [w.garages!.list.map((g) => g.id), w.garages!.hidesTerrain(ON_RAMP.x, ON_RAMP.z)];

test('the garage of an extra object is open from the start, and the building over it does not fill it', async (t) => {
  web(t);
  // the building stands over the hall: its shapes go 10 m into the ground
  const { w, until, push } = world(t, { ground: 20, extraObjects: [garaged({ size: { width: 40, length: 60, height: 6 }, collision: [{ shape: 'box', at: [0, 15], width: 30, length: 20, height: 6 }] })] });
  await until(() => opened(w)[1]);
  assert.deepEqual(opened(w), [['house'], true]);
  assert.equal(w.garages!.groundAt(IN_HALL.x, IN_HALL.z, IN_HALL.y, 20)!.toFixed(2), '16.80');
  assert.ok(push(600 - 14.8, 620, 21), 'solid above the ground');
  assert.equal(push(600 - 14.8, 620, 17.2), undefined, 'and not in the hall');
  assert.ok(push(600 - 19.8, 620, 17.2), 'the wall of the hall is solid');
});

test('the garage of an own object comes and goes with it, never under or around somebody', async (t) => {
  web(t);
  const { w, frames, until } = world(t, { ownObjects: true, ground: 20 });
  let somebody = { x: 500, y: 20, z: 500 };
  w.garages!.people = () => [somebody];
  await until(() => w.landmarks!.known);
  assert.deepEqual(opened(w), [[], false]);
  somebody = ON_RAMP;
  w.landmarks!.setOwn([garaged()]);
  await until(() => names2(w).includes('house'));
  await frames(3);
  assert.deepEqual(opened(w), [[], false], 'somebody stands where the ramp will be');
  somebody = { ...ON_RAMP, z: 600 };
  await frames(2);
  assert.deepEqual(opened(w), [['house'], true]);
  somebody = IN_HALL;
  w.landmarks!.setOwn([]);
  await frames(3);
  assert.deepEqual(opened(w), [['house'], true], 'somebody is in it');
  // (the middle of a car just outside, its rear wheels still on the ramp)
  somebody = { x: 643.5, y: 20, z: ON_RAMP.z };
  await frames(3);
  assert.deepEqual(opened(w), [['house'], true], 'half out');
  somebody = { ...ON_RAMP, z: 600 };
  await frames(2);
  assert.deepEqual(opened(w), [[], false]);
});

const names2 = (w: WorldStreamer) => w.landmarks!.extrasShown(500, 500, true).map((o) => o.id);

test('a new version with only another garage shows; in a race and while it is moved the garage of a preview is gone', async (t) => {
  const asked = web(t);
  const { w, frames, until } = world(t, { ownObjects: true, ground: 20 });
  w.garages!.people = () => [];
  w.landmarks!.setOwn([garaged()]);
  await until(() => opened(w)[1]);
  const deeper = { ...HALL_GARAGE, floors: [{ ...HALL_GARAGE.floors[0], depth: 3.6 }] };
  w.landmarks!.setOwn([garaged({ garage: deeper })]);
  await frames(2);
  assert.equal(w.garages!.groundAt(IN_HALL.x, IN_HALL.z, 16.4, 20)!.toFixed(2), '16.40');
  assert.equal(asked.length, 1, 'the model is not loaded again');
  const [{ key } = {}] = w.garages!.list;
  w.landmarks!.previews = false;
  await frames(2);
  assert.deepEqual(opened(w), [[], false]);
  w.landmarks!.previews = true;
  await frames(2);
  assert.equal(w.garages!.list[0]!.key, key);
  const place = { map: 'lv95', heading: 180 } as const;
  w.landmarks!.moveOwn('house', { ...place, at: [AT[0] + 3, AT[1]] });
  await frames(2);
  assert.deepEqual(opened(w), [[], false]);
  w.landmarks!.moveOwn('house', { ...place, at: AT });
  await frames(2);
  assert.deepEqual(opened(w), [['house'], true], 'back where it was');
  // one in the place of plain buildings keeps its height while it is moved: no garage goes along
  const replaces = [{ id: 'B1', at: AT, size: [12, 8] as [number, number] }];
  w.landmarks!.setOwn([garaged({ collision: 'replaced' }, { replaces })]);
  await until(() => opened(w)[1]);
  w.landmarks!.moveOwn('house', { ...place, at: [AT[0] + 3, AT[1]], replaces });
  await frames(2);
  assert.deepEqual(opened(w), [[], false], 'moved, in the place of a building');
});

test('an own object over an extra object with a garage: that one goes when the own object has one, never around somebody', async (t) => {
  web(t);
  const { w, frames, until } = world(t, { extraObjects: [garaged()], ownObjects: true, ground: 20 });
  let somebody = { x: 500, y: 20, z: 500 };
  w.garages!.people = () => [somebody];
  const own = (more: Partial<PluginObject> = {}): PluginObject => ({ ...garaged({ id: 'own-new', garage: { ...HALL_GARAGE, floors: [{ ...HALL_GARAGE.floors[0], depth: 3.6 }] } as never }), hidesBuildings: true, ...more });
  const now = () => [names2(w).sort(), opened(w)[0]];
  const swapped = [['own-new'], ['own-new']];
  await until(() => opened(w)[1] && names2(w).length === 1);
  w.landmarks!.setOwn([own()]);
  await until(() => names2(w).includes('own-new'));
  await frames(2);
  assert.deepEqual(now(), swapped);
  w.landmarks!.previews = false;
  await frames(2);
  assert.deepEqual(now(), [['house'], ['house']], 'a race');
  w.landmarks!.previews = true;
  await frames(2);
  assert.deepEqual(now(), swapped);
  w.landmarks!.moveOwn('own-new', { map: 'lv95', at: [AT[0] + 100, AT[1]], heading: 180 });
  await frames(2);
  assert.deepEqual(now(), [['house', 'own-new'], ['house']], 'moved away');
  // moved a little: still over the other one, but its own garage is closed while it is moved
  w.landmarks!.moveOwn('own-new', { map: 'lv95', at: [AT[0] + 0.5, AT[1]], heading: 180 });
  await frames(2);
  assert.deepEqual(now(), [['own-new'], ['house']], 'moved a little');
  w.landmarks!.moveOwn('own-new', own().place);
  await frames(2);
  assert.deepEqual(now(), swapped);
  // the host leaves one of the two out: at once, not a frame later
  w.allowGarages(['house']);
  assert.deepEqual(now(), [['own-new'], ['house']], 'the host allows only the old one');
  await frames(2);
  assert.deepEqual(now(), [['own-new'], ['house']]);
  w.allowGarages(['own-new']);
  await frames(2);
  assert.deepEqual(now(), swapped);
  w.allowGarages('all');
  // without a garage of its own it leaves the other one open
  const { garage: _, ...plain } = own();
  w.landmarks!.setOwn([plain]);
  await frames(2);
  assert.deepEqual(now(), [['own-new'], ['house']]);
  // somebody is in the old one: it stays until they are out
  somebody = IN_HALL;
  w.landmarks!.setOwn([own()]);
  await frames(3);
  assert.deepEqual(now(), [['own-new'], ['house']]);
  somebody = { x: 500, y: 20, z: 500 };
  await frames(3);
  assert.deepEqual(now(), swapped);
  w.landmarks!.setOwn([]);
  await frames(2);
  assert.deepEqual(now(), [['house'], ['house']], 'closed');
});

test('the host says which garages are open', async (t) => {
  web(t);
  const { w, until } = world(t, { ground: 20, extraObjects: [garaged()] });
  w.garages!.people = () => [];
  await until(() => opened(w)[1]);
  const { key } = w.garages!.list[0]!;
  const after = (which: 'all' | string[]): number => (w.garages!.allow(which), w.garages!.list.length);
  assert.deepEqual([after([]), after(['house']), after(['other']), after([key!]), after([]), after('all')], [0, 1, 0, 1, 0, 1]);
});

test('walls of the map that are loaded already are cut where a garage opens, and whole again when it has gone', async (t) => {
  const { w, frames } = world(t, { ownObjects: true, ground: 20 });
  await frames(1);
  // a wall across the ramp, from z 610 to 630, seen from the east
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([635, 19, 630, 635, 19, 610, 635, 21, 610, 635, 21, 630]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const mesh = new Mesh(geometry);
  const wall = { id: 'x', key: 'walls:x', kind: 'walls', state: 'ready', box: { minX: 630, maxX: 640, minZ: 600, maxZ: 640, minY: 0, maxY: 30 }, barriers: [{ extras: { kind: 'walls', walls: 'wall', sides: 1 }, mesh }], object: new Group(), bytes: 0, textures: [] };
  (w as unknown as { items: Map<string, unknown> }).items.set(wall.key, wall);
  const barriers = (w as unknown as { barriers: { addTile(id: string, list: unknown): void; push(x: number, y: number, z: number, r: number): unknown } }).barriers;
  barriers.addTile('x', wall.barriers);
  const stops = (z: number): boolean => !!barriers.push(635.3, 20, z, 0.6);
  assert.deepEqual([stops(620), stops(612)], [true, true]);
  w.garages!.want([{ id: 'house', key: 'a', garage: garageOf('house', HALL_GARAGE, { at: AT, heading: 180, height: 20 }) }]);
  assert.deepEqual([stops(620), stops(612)], [false, true]);
  w.garages!.want([]);
  assert.deepEqual([stops(620), stops(612)], [true, true]);
  assert.equal(mesh.geometry, geometry);
});
