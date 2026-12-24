/** Landmarks in the place of plain buildings, with an invented model and invented buildings. Without a GPU. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import { Box3, BoxGeometry, BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial, type MeshLambertMaterial, PerspectiveCamera, Scene, Vector3, type WebGLRenderer } from 'three';
import { MakeNode, writeGlb, type MakeMaterial } from '../../tools/object/write-glb.ts';
import { encodeTerrain } from '../../tools/map/world/terrain-format.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { agrees, LANDMARK_AHEAD, landmarkFolder, LIST_TIMES, type LandmarkEntry, type LandmarkSource } from './landmark-layer.ts';
import { matchReplaced } from './landmarks.ts';
import { Graphics } from './lighting.ts';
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

function world(t: TestContext, o: { tiles?: (House[] | undefined)[]; landmarks?: LandmarkSource[]; egid?: Record<string, number>; more?: object; ground?: number } = {}) {
  const tiles = o.tiles ?? [[TOWER, HALL, NEIGHBOUR]];
  const warn = t.mock.method(console, 'warn', () => undefined);
  const renderer = { capabilities: { getMaxAnisotropy: () => 1 }, shadowMap: {}, getDrawingBufferSize: (v: { set(x: number, y: number): unknown }) => v.set(800, 600) } as unknown as WebGLRenderer;
  const solid = new CompositeWorld([]);
  const files = new Map<ArrayBuffer, number>();
  const w = new WorldStreamer({ ...manifest(tiles.length), ...o.more } as WorldManifest, {
    renderer,
    loader: { parseAsync: async (b: ArrayBuffer) => ({ scene: tile(tiles[files.get(b)!]!, o.egid) }) } as unknown as WorldOptions['loader'],
    graphics: new Graphics(renderer, new Scene(), 'low'),
    world: solid,
    source: {
      fetch: async (file) => {
        if (o.ground !== undefined && file.startsWith('t/')) return new Uint8Array(gzipSync(encodeTerrain({ n: 2, skirt: 1, heights: new Float32Array(9).fill(o.ground) }))).buffer;
        const x = /^b\/(\d+)_/.exec(file);
        if (!x || !tiles[Number(x[1])]) return undefined;
        const b = new ArrayBuffer(8);
        files.set(b, Number(x[1]));
        return b;
      },
    },
    quality: () => 'low',
    ...(o.landmarks ? { landmarks: o.landmarks } : {}),
  });
  if (o.egid) w.hideEgids(Object.values(o.egid));
  const at = new Vector3(500, 10, 500);
  const camera = new PerspectiveCamera();
  const frame = (): void => {
    camera.position.copy(at);
    camera.updateMatrixWorld();
    w.update(camera, at, performance.now());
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
  return { w, at, frames, until, push, shown: () => w.landmarks?.shown ?? [], plain: () => [TOWER, HALL, NEIGHBOUR].map((b) => drawn(w, b.id)), warnings: () => warn.mock.calls.map((c) => String(c.arguments[0])).filter((m) => m.startsWith('landmarks')) };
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
  ['a record without a height', { json: record({}, { height: undefined }) }, /height/],
  ['a record with too many buildings', { json: record({}, { replaces: Array.from({ length: 40 }, () => replaced(TOWER)) }) }, /list/],
  ['a record with shapes that are not in the list', { json: record({ collision: [{ shape: 'box', at: [0, 0], width: 4, length: 2, height: 6 }] }, { replaces: undefined }) }, /do not agree/],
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
