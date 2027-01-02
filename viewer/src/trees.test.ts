import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GROUND_SIZE, type GroundTile } from '../../tools/map/world/ground-format.ts';
import { impostorAtlas } from './tree-impostors.ts';
import { clearanceField, type ClearLine } from '../../tools/map/world/ground.ts';
import { Vector3, type InstancedBufferGeometry, type Mesh } from 'three';
import { CellSet, BAND, CLEARANCE_MARGIN, DENSITY_GLSL, IMPOSTOR_FALLOFF, PICTURE_BUDGETS, CROWN_RADIUS, FADE_MS, STRIDE, ROADSIDE, TREE_BUDGETS, TRUNK_RADIUS, TreeLayer, TrunkCollision, boxDist, cardsFrom, coniferShare, quarterOf, countBelow, plantTrees, representative, treeDensity, treeGrowth, treeSpread, TREE_HEIGHT, visibleCount, type Box2, type TreeBudget, type Planted, type Species, type TreeEdits, type TreeSource, type TreeView } from './trees.ts';
import { SMALL } from './tree-shaders.ts';

/** A 200 m ground tile: forest in the west half, with a strip of water in it, open grass in the east. */
function tile(): GroundTile {
  const n = GROUND_SIZE;
  const a = new Uint8Array(n * n * 4);
  const b = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n / 2; x++) {
      const k = (y * n + x) * 4;
      if (y >= n / 2 && y < n / 2 + 16) b[k] = 255;
      else a[k] = 255;
    }
  return { size: n, a, b, trees: new Uint16Array([49152, 16384]) };
}

const box = { minX: 0, maxX: 200, minZ: 0, maxZ: 200 };

test('plantTrees fills the forest only, deterministically, and keeps the single trees', () => {
  const plant = () => plantTrees({ box, ground: tile(), heightAt: () => 500 })!;
  const p = plant();
  const all = [...p.broadleaf, ...p.conifer];
  assert.deepEqual(plant(), p);
  const xs: number[] = [];
  const zs: number[] = [];
  for (const list of [p.broadleaf, p.conifer])
    for (let i = 0; i < list.length; i += STRIDE) {
      xs.push(list[i]!);
      zs.push(list[i + 2]!);
      assert.equal(list[i + 1], 500);
    }
  assert.ok(all.length / STRIDE > 300, `${all.length / STRIDE} trees`);
  // in the east only the single tree at (150, 50)
  const east = xs.map((x, i) => [x, zs[i]!]).filter(([x]) => x! > 100);
  assert.equal(east.length, 1);
  assert.ok(Math.abs(east[0]![0]! - 150) < 0.01 && Math.abs(east[0]![1]! - 50) < 0.01);
  // none in the water
  assert.ok(!xs.some((x, i) => x < 100 && zs[i]! > 101 && zs[i]! < 112));
  // sorted by rank
  for (const list of [p.broadleaf, p.conifer]) for (let i = STRIDE; i < list.length; i += STRIDE) assert.ok(list[i + 5]! >= list[i - STRIDE + 5]!);
});

test('plantTrees waits for the terrain and keeps out of blocked ground', () => {
  assert.equal(plantTrees({ box, ground: tile(), heightAt: () => undefined }), undefined);
  const p = plantTrees({ box, ground: tile(), heightAt: () => 500, blocked: (x) => x < 50 })!;
  for (const list of [p.broadleaf, p.conifer]) for (let i = 0; i < list.length; i += STRIDE) assert.ok(list[i]! >= 50);
});

test('conifers grow higher up, and trees thin out with distance', () => {
  assert.ok(coniferShare(400) < 0.1 && coniferShare(1600) > 0.9);
  const p = plantTrees({ box, ground: tile(), heightAt: () => 500 })!;
  const b = TREE_BUDGETS.high;
  const n = p.broadleaf.length / STRIDE;
  assert.equal(visibleCount(p.broadleaf, 10, b), n);
  assert.ok(visibleCount(p.broadleaf, b.full * 2, b) < n / 2);
  assert.equal(visibleCount(p.broadleaf, b.radius, b), 0);
});

test('every tree level keeps all trees within 100 m of the camera, so the trunks near the car are the same', () => {
  for (const b of Object.values(TREE_BUDGETS)) for (let d = 0; d <= 100; d += 5) assert.equal(treeDensity(d, b), 1, `${d} m`);
});

/** The trees of a planting as "x,z,rank" strings. */
const keys = (p: Planted): string[] =>
  [p.broadleaf, p.conifer]
    .flatMap((list) => Array.from({ length: list.length / STRIDE }, (_, i) => `${list[i * STRIDE]!.toFixed(3)},${list[i * STRIDE + 2]!.toFixed(3)},${list[i * STRIDE + 5]!.toFixed(6)}`))
    .sort();

test('a sparse planting is exactly the low ranks of the full one, and cells split anywhere plant the same trees', () => {
  const full = plantTrees({ box, ground: tile(), heightAt: () => 500 })!;
  for (const r of [0.25, 0.05, 0.004]) {
    const sparse = plantTrees({ box, ground: tile(), heightAt: () => 500, maxRank: r })!;
    const want = keys(full).filter((k) => Number(k.split(',')[2]) < r);
    assert.deepEqual(keys(sparse), want, `rank ${r}`);
    assert.equal(countBelow(full.broadleaf, r) + countBelow(full.conifer, r), want.length);
  }
  // the same square as pieces of land cover, and as two cells: the same trees
  const g = tile();
  const halves = [
    { minX: 0, maxX: 200, minZ: 0, maxZ: 73 },
    { minX: 0, maxX: 200, minZ: 73, maxZ: 200 },
  ].map((b) => plantTrees({ box: b, ground: [{ box, ground: g }], heightAt: () => 500 })!);
  assert.deepEqual([...keys(halves[0]!), ...keys(halves[1]!)].sort(), keys(full));
});

test('the ranks are spread evenly: a block of 4 × 4 grid points holds at most one tree of the top two bands', () => {
  const full = plantTrees({ box, ground: tile(), heightAt: () => 500 })!;
  const seen = new Map<string, number>();
  for (const list of [full.broadleaf, full.conifer])
    for (let i = 0; i < list.length; i += STRIDE) {
      if (list[i + 5]! >= 1 / 16) continue;
      const k = `${Math.floor(list[i]! / 6.3 / 4)},${Math.floor(list[i + 2]! / 6.3 / 4)}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
  assert.ok(seen.size > 10);
  assert.ok([...seen.values()].every((n) => n === 1));
  // the representative of a block lies inside it
  const [gx, gz] = representative(3, -5, 7);
  assert.ok(gx >= -40 && gx < -32 && gz >= 56 && gz < 64);
});

test('the density continues smoothly from the 3D trees into the cards and ends at the cards\' radius', () => {
  const b = TREE_BUDGETS.high;
  const at = (d: number) => treeDensity(d, b);
  assert.equal(at(10), 1);
  assert.ok(Math.abs(at(b.radius - 0.01) - at(b.radius + 0.01)) < 1e-4);
  // from twice the radius on only those stand there that the cover needs
  assert.ok(Math.abs(at(b.radius * 2) - (b.full / b.radius) ** 2 / 2) < 1e-9 && at(b.radius * 2) < at(b.radius));
  assert.equal(at(b.impostors), 0);
  // without cards the 3D trees thin out to nothing at their radius, as before
  const none = { ...b, impostors: 0 };
  assert.equal(treeDensity(b.radius, none), 0);
  assert.ok(treeDensity(b.radius * BAND, none) > 0);
});

/** The functions of `DENSITY_GLSL` as they are, for a budget. */
function shader(b: TreeBudget) {
  const body = DENSITY_GLSL.slice(DENSITY_GLSL.indexOf('float vtTreeShare'), DENSITY_GLSL.indexOf('// the tree\'s own variation'))
    .replace(/float (\w+)\(([^)]*)\) \{/g, (_, name: string, args: string) => `function ${name}(${args.replaceAll('float ', '')}) {`)
    .replaceAll('float ', 'let ');
  const clamp = (x: number, a: number, z: number) => Math.min(z, Math.max(a, x));
  const mix = (a: number, z: number, t: number) => a + (z - a) * t;
  const smoothstep = (a: number, z: number, x: number) => {
    const t = clamp((x - a) / (z - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const make = new Function('vtTreeBudget', 'vtTreeSolidTo', 'vtTreeSolidFrom', 'clamp', 'mix', 'smoothstep', 'min', 'max', 'pow', `${body}; return { growth: vtTreeGrowth, solid: vtTreeSolid, card: vtTreeCard };`);
  return make({ x: b.full, y: b.radius, z: b.impostors, w: IMPOSTOR_FALLOFF }, b.solid, cardsFrom(b), clamp, mix, smoothstep, Math.min, Math.max, Math.pow) as { growth(d: number, rank: number): number; solid(d: number): number; card(d: number): number };
}
const ranks = Array.from({ length: 200 }, (_, i) => (i + 0.5) / 200);

test('the shaders let a tree grow as treeGrowth says, and it is drawn exactly where treeDensity counts it', () => {
  for (const b of Object.values(TREE_BUDGETS)) {
    const { growth } = shader(b);
    for (let d = 5; d < b.impostors * 1.2; d *= 1.07)
      for (const r of [0, 1e-7, ...ranks]) {
        assert.ok(Math.abs(growth(d, r) - treeGrowth(d, r, b)) < 1e-9, `${d} m, rank ${r}`);
        assert.equal(treeGrowth(d, r, b) > 0, r < treeDensity(d, b), `${d} m, rank ${r}`);
      }
  }
});

test('a large cell is planted over several frames, and has the same trees as one planted at once', () => {
  const ground = tile();
  const box = { minX: 0, maxX: 1000, minZ: 0, maxZ: 1000 };
  const src: TreeSource = { cellsNear: () => [{ id: 'c', box, ground: [{ box, ground }], groundLevel: 5 }], heights: () => ({ at: () => 500, level: 5 }), version: () => 0 };
  const view: TreeView = { eyes: [{ x: 500, z: 500, ahead: { x: 500, z: 500 } }], now: 0 };
  const cells = new CellSet('card', () => [], () => {});
  const frames = () => {
    let n = 0;
    for (; !cells.cells.has('c') || cells.planting; n++) {
      assert.ok(n < 1000);
      cells.update(view, 1000, () => 1, src, 1e-6);
    }
    return n;
  };
  assert.ok(frames() > 20);
  assert.deepEqual(cells.cells.get('c')!.planted, plantTrees({ box, ground: [{ box, ground }], heightAt: () => 500, maxRank: 1 }));
  // what is planted from old rules is given up
  cells.clear();
  cells.update(view, 1000, () => 1, src, 1e-6);
  const rules = { ...src, blocked: () => true };
  cells.replant();
  for (let n = 0; n < 1000; n++) cells.update(view, 1000, () => 1, rules, 1e-6);
  assert.equal(cells.cells.get('c')!.planted.broadleaf.length, 0);
  // but not for a change somewhere else
  const work = () => (cells as unknown as { work?: object }).work;
  cells.clear();
  cells.update(view, 1000, () => 1, src, 1e-6);
  const begun = work();
  cells.replant({ minX: 2000, maxX: 2100, minZ: 0, maxZ: 100 });
  assert.ok(begun && work() === begun);
  // after a teleport nothing far away is finished first, and at another quality it starts again with what that needs
  const far = { x: 9000, z: 0 };
  const there: string[] = [];
  cells.update({ eyes: [{ ...far, ahead: far }], now: 0 }, 1000, () => 1, { ...src, cellsNear: () => (there.push('looked'), []) }, 1e-6);
  assert.deepEqual([work(), there.length, cells.cells.size], [undefined, 1, 0]);
  cells.update(view, 1000, () => 0.1, src, 1e-6);
  while (cells.planting) cells.update(view, 1200, () => 1, src, 1e-6);
  assert.equal(cells.cells.get('c')!.rank, 1);
});

/** A cell of cards with coarse land cover without single trees, and finer quarters (bits) with two each. */
function quartered() {
  const bare = (): GroundTile => ({ size: GROUND_SIZE, a: new Uint8Array(GROUND_SIZE ** 2 * 4), b: new Uint8Array(GROUND_SIZE ** 2 * 4), trees: new Uint16Array() });
  const box = { minX: 0, maxX: 1000, minZ: 0, maxZ: 1000 };
  const quarter = (i: number) => ({ box: { minX: (i % 2) * 500, maxX: (i % 2) * 500 + 500, minZ: i < 2 ? 0 : 500, maxZ: i < 2 ? 500 : 1000 }, ground: { ...bare(), trees: new Uint16Array([20000, 30000, 40000, 50000]) } });
  const state = { fine: 0, terrain: 0, version: 0 };
  const src: TreeSource = {
    cellsNear: () => [{ id: 'c', box, ground: [...[0, 1, 2, 3].filter((i) => state.fine & (1 << i)).map(quarter), ...(state.fine < 15 ? [{ box, ground: bare() }] : [])], groundLevel: state.fine < 15 ? 4 : 5, fineQuarters: state.fine }],
    heights: () => ({ at: (x, z) => (state.terrain & (1 << ((x >= 500 ? 1 : 0) + (z >= 500 ? 2 : 0))) ? 501 : 500), level: 4, fineQuarters: state.terrain }),
   
    version: () => state.version,
  };
  const cells = new CellSet('card', () => [], () => {});
  /** Loads these quarters, and gives the quarters that have trees then. */
  const at = (now: number, fine: number, terrain = 0, rank = 1) => {
    if (fine !== state.fine || terrain !== state.terrain) state.version++;
    Object.assign(state, { fine, terrain });
    // (all ranks from the start, as far away as the land cover is still coarse)
    cells.update({ eyes: [{ x: 500, z: 500, ahead: { x: 500, z: 500 } }], now }, 1000, () => rank, src, Infinity);
    const { broadleaf, conifer } = cells.cells.get('c')!.planted;
    let have = 0;
    for (const list of [broadleaf, conifer]) for (let i = 0; i < list.length; i += STRIDE) have |= 1 << ((list[i]! >= 500 ? 1 : 0) + (list[i + 2]! >= 500 ? 2 : 0));
    return have;
  };
  return { cells, at };
}

test('a cell with cards gets every single tree of the finer land cover, quarter by quarter, also where the terrain is no finer', () => {
  const { cells, at } = quartered();
  for (const [i, fine] of [0, 1, 3, 7, 15].entries()) assert.equal(at(i * 2000, fine), fine);
  // (what is loaded no more stays planted)
  const planted = cells.cells.get('c');
  for (const [i, fine] of [7, 0, 15, 2].entries()) assert.equal(at(10000 + i * 2000, fine), 15);
  assert.equal(cells.cells.get('c'), planted);
});

test('the trees of a cell go up and down with the terrain that is loaded, without being planted again', () => {
  const { cells, at } = quartered();
  at(0, 15);
  const planted = cells.cells.get('c');
  // (also when fine terrain leaves, and without the land cover it was planted from: no tree goes)
  for (const [i, [fine, terrain]] of ([[15, 1], [15, 9], [2, 15], [2, 6], [0, 0]] as const).entries()) {
    assert.equal(at(2000 + i * 100, fine, terrain), 15);
    const { broadleaf, conifer } = cells.cells.get('c')!.planted;
    let trees = 0;
    for (const list of [broadleaf, conifer]) for (let k = 0; k < list.length; k += STRIDE, trees++) assert.equal(list[k + 1], terrain & quarterOf({ minX: 0, maxX: 1000, minZ: 0, maxZ: 1000 }, list[k]!, list[k + 2]!) ? 501 : 500);
    assert.equal(trees, 8);
  }
  assert.equal(cells.cells.get('c'), planted);
});

test('the single trees of a quarter stay also while more ranks come, until its own land cover is back', () => {
  const { cells, at } = quartered();
  // (single trees have the lowest ranks: all of them are there from the start)
  assert.equal(at(0, 1, 0, 0.25), 1);
  assert.equal(at(2000, 2, 0, 1), 3);
  assert.equal(at(4000, 4, 0, 1), 7);
  const before = cells.cells.get('c');
  assert.equal(at(6000, 1, 0, 1), 7);
  assert.notEqual(cells.cells.get('c'), before, 'planted again with all ranks');
});

/** A layer with a dense wood in one cell, on ground whose height and level the test sets. */
function woodOn() {
  const box = { minX: 0, maxX: 500, minZ: 0, maxZ: 500 };
  const a = new Uint8Array(GROUND_SIZE ** 2 * 4);
  for (let i = 0; i < a.length; i += 4) a[i] = 255;
  const tile = { size: GROUND_SIZE, a, b: new Uint8Array(GROUND_SIZE ** 2 * 4), trees: new Uint16Array() };
  const state = { height: 500, level: 5, version: 0 };
  const src: TreeSource = { cellsNear: () => [{ id: 'c', box, ground: [{ box, ground: tile }], groundLevel: 5 }], heights: () => ({ at: () => state.height, level: state.level }), version: () => state.version };
  const layer = new TreeLayer();
  return {
    layer,
    update: (now: number, budget = Infinity) => layer.update({ eyes: [{ x: 250, z: 250, ahead: { x: 250, z: 250 } }], now }, TREE_BUDGETS.high, src, budget),
    ground: (height: number, level: number) => Object.assign(state, { height, level, version: state.version + 1 }),
    /** The heights at which its trunks stop a vehicle. */
    feet() {
      const set = new Set<number>();
      layer.trunksNear(250, 250, 60, (_x, _z, y0) => set.add(Math.round(y0 + 0.3)));
      return [...set];
    },
    /** The heights at which its trees are drawn. */
    drawn: () => [...new Set(layer.root.children.filter((m): m is Mesh => m.name.startsWith('trees/')).flatMap((m) => Array.from({ length: m.geometry.getAttribute('vtTree').count }, (_, i) => m.geometry.getAttribute('vtTree').getY(i))))],
  };
}

test('a trunk stops a vehicle where its tree stands, when fine terrain goes and when it comes', () => {
  const wood = woodOn();
  wood.update(0);
  assert.deepEqual(wood.feet(), [500]);
  wood.ground(480, 4);
  wood.update(1000);
  assert.deepEqual(wood.feet(), [480]);
  wood.ground(500, 5);
  wood.update(1100);
  assert.deepEqual(wood.feet(), [500]);
  wood.layer.dispose();
  // at once also in a cell that still fades in, and is planted again only after that
  const late = woodOn();
  late.ground(480, 4);
  late.update(0);
  assert.deepEqual(late.feet(), [480]);
  late.ground(500, 5);
  late.update(100);
  assert.deepEqual(late.feet(), [500]);
  late.layer.dispose();
});

test('trees that were on their way to another height when their meshes were made again get there', () => {
  const wood = woodOn();
  wood.update(0);
  wood.ground(480, 4);
  // (one portion only)
  wood.update(1000, 1e-6);
  assert.equal(new Set(wood.drawn()).size, 2);
  wood.layer.setBare(true);
  wood.ground(500, 5);
  for (let i = 0; i < 3; i++) wood.update(2000 + i * 1000);
  assert.deepEqual(wood.drawn(), [500]);
  assert.deepEqual(wood.feet(), [500]);
  wood.layer.dispose();
});

test('the meshes of a cell follow the terrain too, and can still be culled', () => {
  const box = { minX: 0, maxX: 500, minZ: 0, maxZ: 500 };
  const ground = { size: GROUND_SIZE, a: new Uint8Array(GROUND_SIZE ** 2 * 4), b: new Uint8Array(GROUND_SIZE ** 2 * 4), trees: new Uint16Array([20000, 30000, 40000, 50000]) };
  const state = { height: 500, version: 0 };
  const src: TreeSource = { cellsNear: () => [{ id: 'c', box, ground: [{ box, ground }], groundLevel: 5 }], heights: () => ({ at: () => state.height, level: state.height > 500 ? 5 : 4 }), version: () => state.version };
  const layer = new TreeLayer();
  const view = (now: number): TreeView => ({ eyes: [{ x: 250, z: 250, ahead: { x: 250, z: 250 } }], now });
  layer.update(view(0), TREE_BUDGETS.high, src, Infinity);
  Object.assign(state, { height: 700, version: 1 });
  layer.update(view(2000), TREE_BUDGETS.high, src, Infinity);
  Object.assign(state, { height: 400, version: 2 });
  layer.update(view(4000), TREE_BUDGETS.high, src, Infinity);
  const meshes = layer.root.children.filter((m): m is Mesh => m.name.startsWith('trees/'));
  assert.ok(meshes.length > 0);
  for (const mesh of meshes) {
    const at = mesh.geometry.getAttribute('vtTree');
    for (let i = 0; i < at.count; i++) assert.equal(at.getY(i), 400);
    assert.ok(Math.abs(mesh.geometry.boundingSphere!.center.y - 400) < 30);
  }
  layer.dispose();
});

test('finer land cover in one quarter takes no tree from another one whose own has gone', () => {
  const { cells, at } = quartered();
  assert.equal(at(0, 1), 1);
  assert.equal(at(2000, 8), 9);
  const both = cells.cells.get('c');
  assert.equal(at(4000, 9), 9);
  assert.equal(cells.cells.get('c'), both, 'nothing new in it');
  assert.equal(at(6000, 6), 15);
  const { broadleaf, conifer } = cells.cells.get('c')!.planted;
  assert.equal((broadleaf.length + conifer.length) / STRIDE, 8);
  for (const list of [broadleaf, conifer]) for (let i = STRIDE; i < list.length; i += STRIDE) assert.ok(list[i + 5]! >= list[i - STRIDE + 5]!);
});

test('a cell with cards is planted again for another finer quarter, also when one goes as it comes', () => {
  const { at } = quartered();
  assert.equal(at(0, 1), 1);
  assert.equal(at(2000, 8) & 8, 8);
});

test('finer quarters that come one after the other wait for the fade: the trees that one sees stay', () => {
  const { cells, at } = quartered();
  at(0, 0);
  const seen = cells.cells.get('c')!;
  assert.equal(at(2000, 1), 1);
  const { changes } = cells;
  for (const [now, fine] of [[2070, 3], [2140, 7], [2300, 15], [2600, 15]] as const) {
    assert.equal(at(now, fine), 1);
    assert.equal(cells.leaving.get('c')!.cell, seen);
    assert.ok(cells.planting);
  }
  assert.equal(cells.changes, changes);
  // (then all of them at once, without anything else that changes)
  assert.equal(at(2000 + FADE_MS, 15), 15);
  assert.equal(at(5000, 15), 15);
  assert.ok(!cells.planting);
});

test('the trees of a cell are in the order of their ranks as they are stored', () => {
  const ground = tile();
  const box = { minX: 0, maxX: 1000, minZ: 0, maxZ: 1000 };
  const placed = Array.from({ length: 4000 }, (_, i) => ({ x: (i * 37.0625) % 1000, z: (i * 11.1875) % 1000, species: 'broadleaf' as const }));
  const list = plantTrees({ box, ground: [{ box, ground }], heightAt: () => 500, edits: { removed: [], placed } })!.broadleaf;
  for (let i = STRIDE; i < list.length; i += STRIDE) assert.ok(list[i + 5]! >= list[i - STRIDE + 5]!);
});

test('a tree that comes is small: under 14 pixels high on a screen with 1080 rows', () => {
  const focal = 540 / Math.tan((35 * Math.PI) / 180);
  for (const q of ['medium', 'high'] as const) {
    const b = PICTURE_BUDGETS[q];
    // (the last fifth of the trees stays small anyway: `SMALL`)
    for (const r of ranks.filter((r) => r < 1 - SMALL)) {
      let d = b.impostors;
      while (treeGrowth(d, r, b) < 0.5) d -= 10;
      assert.ok((14 * focal) / d < 14, `${q}, rank ${r}: ${d} m`);
    }
  }
});

test('no tree grows in a jump as one comes nearer, and the wood covers as much as it did with fewer and quicker ones', () => {
  for (const q of ['medium', 'high'] as const) {
    const b = TREE_BUDGETS[q];
    for (let d = 110; d < b.radius; d += 10) {
      // a quarter of a second at 130 km/h
      for (const r of ranks) assert.ok(treeGrowth(d, r, b) - treeGrowth(d + 9, r, b) < 0.13, `${q}, ${d} m, rank ${r}`);
      const cover = (grown: (r: number) => number) => ranks.reduce((n, r) => n + grown(r) ** 2, 0) / ranks.length;
      const density = Math.min(1, (b.full / d) ** 2);
      const before = cover((r) => Math.min(1, Math.max(0, (density - r) / (density * 0.2))));
      assert.ok(Math.abs(cover((r) => treeGrowth(d, r, b)) / before - 1) < 0.12, `${q}, ${d} m`);
    }
  }
});

test('close to the camera every tree has the size that its rank gives it', () => {
  for (const q of ['low', 'medium', 'high'] as const) for (const d of [0, 20, 60, 80]) for (const r of ranks) assert.ok(Math.abs(treeGrowth(d, r, TREE_BUDGETS[q]) - Math.min(1, (1 - r) / SMALL)) < 1e-9, `${q}, ${d} m`);
});

test('a tree is never see-through between its card and its 3D shape: one of the two is whole', () => {
  for (const b of [...Object.values(TREE_BUDGETS), ...Object.values(PICTURE_BUDGETS)]) {
    const { solid, card } = shader(b);
    for (let d = 0; d < b.solid * 1.2; d += 0.5) assert.ok(Math.max(solid(d), card(d)) > 1 - 1e-9, `${d} m`);
    assert.deepEqual([solid(b.solid), card(b.solid), solid(cardsFrom(b)), card(cardsFrom(b))], [0, 1, 1, 0]);
  }
});

test('the card pictures cover their trees, at every mip level', () => {
  const atlas = impostorAtlas(32);
  assert.equal(atlas.size, 64);
  assert.equal(atlas.colour.length, 7);
  for (const level of atlas.colour.slice(0, 4)) {
    const s = Math.sqrt(level.length / 4);
    const c = s / 2;
    for (const [cx, cy] of [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ]) {
      let covered = 0;
      for (let j = 0; j < c; j++) for (let i = 0; i < c; i++) if (level[((cy! * c + j) * s + cx! * c + i) * 4 + 3]! > 127) covered++;
      const share = covered / (c * c);
      assert.ok(share > 0.08 && share < 0.95, `cell ${cx},${cy} at ${s} px: ${share}`);
    }
  }
});

/** All forest, 200 m, with the clearance of a 5 m road (shoulders to 2.95 m) along z = 100 (the tile's north-south middle), a 1.2 m path along x = 150 and a 10 m building at x 20–30, z 20–30. */
function clearedTile(): GroundTile {
  const n = GROUND_SIZE;
  const a = new Uint8Array(n * n * 4);
  for (let k = 0; k < a.length; k += 4) a[k] = 255;
  // the frame of the build: E east (x), N north (−z); the tile's north-west corner at E 0, N 200
  const rect = { minE: 0, minN: 0, maxE: 200, maxN: 200 };
  const road: ClearLine = { points: [-50, 100, 0, 250, 100, 0], hw: 2.5, ext: 2.95, narrow: false };
  const path: ClearLine = { points: [150, -50, 0, 150, 250, 0], hw: 0.6, ext: 0.85, narrow: true };
  const building = { c: [20, 170, 30, 170, 30, 180, 20, 180] };
  return { size: n, a, b: new Uint8Array(n * n * 4), trees: new Uint16Array([16384, 32768]), clearance: clearanceField(rect, n, [road, path], [building]) };
}

/** Every planted tree with its species. */
const each = (p: Planted): { s: Species; x: number; z: number; scale: number; turn: number }[] =>
  (['broadleaf', 'conifer'] as const).flatMap((s) => Array.from({ length: p[s].length / STRIDE }, (_, i) => ({ s, x: p[s][i * STRIDE]!, z: p[s][i * STRIDE + 2]!, scale: p[s][i * STRIDE + 3]!, turn: p[s][i * STRIDE + 4]! })));

test('generated trees keep their crown off roads and buildings and their trunk off paths; mapped trees stay', () => {
  const p = plantTrees({ box, ground: clearedTile(), heightAt: () => 900 })!;
  const trees = each(p);
  assert.ok(trees.length > 400, `${trees.length} trees`);
  let nearRoad = 0;
  let overPath = 0;
  for (const t of trees) {
    const single = Math.abs(t.x - 50) < 0.01 && Math.abs(t.z - 100) < 0.01;
    if (single) continue;
    const crown = CROWN_RADIUS[t.s] * t.scale * treeSpread(t.turn);
    // the road's edge is 2.95 m off its line (z = 100); the building's plan x 20–30, z 20–30
    const road = Math.abs(t.z - 100) - 2.95;
    assert.ok(road >= crown + CLEARANCE_MARGIN - 0.1, `crown ${crown.toFixed(2)} at ${road.toFixed(2)} m from the road`);
    const dx = Math.max(20 - t.x, 0, t.x - 30);
    const dz = Math.max(20 - t.z, 0, t.z - 30);
    assert.ok(Math.hypot(dx, dz) >= crown + CLEARANCE_MARGIN - 0.1, 'clear of the building');
    const path = Math.abs(t.x - 150) - 0.85;
    assert.ok(path >= TRUNK_RADIUS[t.s] * t.scale + CLEARANCE_MARGIN - 0.1, 'trunk off the path');
    if (road < crown + 3) nearRoad++;
    if (path < crown) overPath++;
  }
  assert.ok(nearRoad > 5, 'the forest reaches up to the clearance');
  assert.ok(overPath > 5, 'crowns may close over a narrow path');
  // the mapped single tree in the road (x 50, z 100) is kept: the build moves mapped trees, the viewer does not
  assert.ok(trees.some((t) => Math.abs(t.x - 50) < 0.01 && Math.abs(t.z - 100) < 0.01));
});

test('the clearance plants the same trees whatever the rank or the cell split (3D and card steps agree)', () => {
  const g = clearedTile();
  const full = plantTrees({ box, ground: g, heightAt: () => 900 })!;
  const sparse = plantTrees({ box, ground: g, heightAt: () => 900, maxRank: 0.05 })!;
  assert.deepEqual(keys(sparse), keys(full).filter((k) => Number(k.split(',')[2]) < 0.05));
  const west = plantTrees({ box: { ...box, maxX: 97 }, ground: [{ box, ground: g }], heightAt: () => 900 })!;
  const east = plantTrees({ box: { ...box, minX: 97 }, ground: [{ box, ground: g }], heightAt: () => 900 })!;
  assert.deepEqual([...keys(west), ...keys(east)].sort(), keys(full));
});

test('beside a road the generated trees have a smaller size for free drives, uneven; mapped and placed trees do not', () => {
  const ground = clearedTile();
  const at = [160, 107] as const;
  const p = plantTrees({ box, ground, heightAt: () => 900, edits: { removed: [], placed: [{ x: at[0], z: at[1], species: 'conifer' }] } })!;
  const near: number[] = [];
  let far = 0;
  for (const s of ['broadleaf', 'conifer'] as const)
    for (let i = 0; i < p[s].length; i += STRIDE) {
      const [x, , z, scale, , , low] = p[s].subarray(i, i + STRIDE) as unknown as number[];
      const hand = (Math.abs(x! - 50) < 0.01 && Math.abs(z! - 100) < 0.01) || (x === at[0] && z === at[1]);
      const off = Math.min(Math.abs(z! - 100) - 2.95, Math.hypot(Math.max(20 - x!, 0, x! - 30), Math.max(20 - z!, 0, z! - 30)));
      if (hand) assert.equal(low, 1, 'mapped or placed');
      else if (off > ROADSIDE + 0.2) assert.equal(low, 1, `${off.toFixed(1)} m off`), far++;
      else if (off < 15.8) near.push(low!), assert.ok(low! >= 0.4 && low! < 0.9, `${low} of its size`);
      assert.ok(scale! > 0.7, 'the planted size stays, and with it the trunk');
    }
  assert.ok(near.length > 50 && far > 50, `${near.length} near, ${far} far`);
  assert.ok(Math.max(...near) - Math.min(...near) > 0.15, 'no even hedge');
});

test('edits: removed spots take any tree out, placed trees stand even on the road', () => {
  const g = clearedTile();
  const before = each(plantTrees({ box, ground: g, heightAt: () => 900 })!);
  const victim = before.find((t) => t.x > 60 && t.x < 140 && t.z > 120)!;
  const edits = {
    removed: [
      { x: victim.x + 0.4, z: victim.z },
      { x: 50, z: 100 }, // the mapped tree
    ],
    placed: [
      { x: 80, z: 100, species: 'conifer' as const, scale: 1.2 },
      { x: 500, z: 500, species: 'broadleaf' as const }, // outside the box: ignored
    ],
  };
  const after = each(plantTrees({ box, ground: g, heightAt: () => 900, edits })!);
  assert.ok(!after.some((t) => Math.abs(t.x - victim.x) < 0.01 && Math.abs(t.z - victim.z) < 0.01), 'removed');
  assert.ok(!after.some((t) => Math.abs(t.x - 50) < 0.01 && Math.abs(t.z - 100) < 0.01), 'the mapped tree removed too');
  const placed = after.filter((t) => t.x === 80 && t.z === 100);
  assert.equal(placed.length, 1);
  assert.equal(placed[0]!.s, 'conifer');
  assert.ok(Math.abs(placed[0]!.scale - 1.2) < 1e-6);
  assert.equal(after.length, before.length - 2 + 1);
  // deterministic: the same edits give the same trees
  assert.deepEqual(each(plantTrees({ box, ground: g, heightAt: () => 900, edits })!), after);
});

test('trunks push a vertical capsule out sideways, only the trunk, only when switched on', () => {
  let on = true;
  const trunks = new TrunkCollision({ trunksNear: (_x, _z, _r, visit) => visit(10, 20, 100, 105, 0.3) }, () => on);
  const at = (x: number, z: number, y0: number, y1: number, r: number) => trunks.pushOut(new Vector3(x, y0, z), new Vector3(x, y1, z), r);
  const push = at(10.5, 20, 100.5, 101.5, 0.4)!;
  assert.ok(Math.abs(push.x - 0.2) < 1e-9 && push.z === 0, JSON.stringify(push));
  assert.equal(at(11, 20, 100.5, 101.5, 0.4), undefined, 'clear of it');
  assert.equal(at(10.5, 20, 106, 107, 0.4), undefined, 'above the trunk: the crown does not collide');
  on = false;
  assert.equal(at(10.5, 20, 100.5, 101.5, 0.4), undefined, 'switched off');
  assert.equal(trunks.groundAt(), undefined);
});

/** A source of one 200 m cell (the test tile) whose land cover level can be changed. */
function oneCell(level: { ground: number }): TreeSource {
  let version = 0;
  return {
    cellsNear: () => [{ id: 'c', box, ground: [{ box, ground: tile() }], groundLevel: level.ground }],
    heights: () => ({ at: () => 500, level: 5 }),
   
    version: () => version++,
  };
}
const view = (x: number, z: number, now: number): TreeView => ({ eyes: [{ x, z, ahead: { x, z } }], now });

test('the 3D trees: a new cell fades in, more ranks fade in alone, finer inputs crossfade, trunks collide as drawn', () => {
  const layer = new TreeLayer();
  const b = TREE_BUDGETS.high;
  const level = { ground: 4 };
  const src = oneCell(level);
  // far away (1100 m): only the low ranks are planted
  layer.update(view(-1100, 100, 0), b, src, Infinity);
  const cells = (layer as unknown as { cells: { cells: Map<string, { rank: number; fade: Float32Array; meshes: unknown[] }>; leaving: Map<string, { cell: { fade: Float32Array } }> } }).cells;
  const c0 = cells.cells.get('c')!;
  assert.ok(c0.rank < 1);
  assert.equal(c0.fade[0], 0, 'fades in from nothing');
  layer.update(view(-1100, 100, FADE_MS / 2), b, src, Infinity);
  assert.ok(Math.abs(c0.fade[0]! - 0.5) < 1e-6);
  layer.update(view(-1100, 100, FADE_MS), b, src, Infinity);
  assert.equal(c0.fade[0], 1);
  // close: planted again with all ranks; the old ones stay shown, the new ones fade in
  layer.update(view(50, 100, 2000), b, src, Infinity);
  const c1 = cells.cells.get('c')!;
  assert.notEqual(c1, c0);
  assert.equal(c1.rank, 1);
  assert.deepEqual([...c1.fade], [0, c0.rank]);
  assert.equal(cells.leaving.size, 0);
  layer.update(view(50, 100, 2000 + FADE_MS), b, src, Infinity);
  assert.deepEqual([...c1.fade], [1, 0]);
  // finer land cover: planted again, the old planting fades out as the new one fades in
  level.ground = 5;
  layer.update(view(50, 100, 5000), b, src, Infinity);
  const c2 = cells.cells.get('c')!;
  assert.notEqual(c2, c1);
  assert.equal(c2.fade[0], 0);
  assert.equal(cells.leaving.get('c')!.cell, c1);
  layer.update(view(50, 100, 5000 + FADE_MS * 0.25), b, src, Infinity);
  assert.ok(Math.abs(c1.fade[0]! + 0.75) < 1e-6, 'leaving: negative fade');
  layer.update(view(50, 100, 5000 + FADE_MS), b, src, Infinity);
  assert.equal(cells.leaving.size, 0);
  assert.equal(c1.meshes.length, 0, 'disposed');
  // trunks: the drawn trees near a point
  let n = 0;
  layer.trunksNear(50, 100, 10, () => n++);
  assert.ok(n > 0 && n < 50, `${n} trunks`);
  layer.dispose();
});

test('the lower trees beside a road grow to their full size for a race, and no trunk changes', () => {
  const layer = new TreeLayer();
  const b = TREE_BUDGETS.high;
  const src: TreeSource = { ...oneCell({ ground: 5 }), cellsNear: () => [{ id: 'c', box, ground: [{ box, ground: clearedTile() }], groundLevel: 5 }] };
  const trunks = () => {
    const out: number[][] = [];
    layer.trunksNear(100, 100, 100, (...t) => out.push(t));
    return out;
  };
  const low = () => layer.uniforms.vtTreeLow.value;
  layer.update(view(100, 100, 0), b, src, Infinity);
  layer.update(view(100, 100, FADE_MS), b, src, Infinity);
  assert.equal(low(), 1, 'a free drive');
  const free = trunks();
  assert.ok(free.length > 400);
  layer.lowRoadside = false;
  layer.update(view(100, 100, FADE_MS * 1.5), b, src, Infinity);
  assert.ok(Math.abs(low() - 0.5) < 1e-6, 'on the way');
  assert.deepEqual(trunks(), free);
  layer.update(view(100, 100, FADE_MS * 2), b, src, Infinity);
  assert.equal(low(), 0, 'a race');
  assert.deepEqual(trunks(), free);
  layer.lowRoadside = true;
  layer.update({ ...view(100, 100, FADE_MS * 2 + 1), covered: true }, b, src, Infinity);
  assert.equal(low(), 1, 'at once behind a loading screen');
  layer.dispose();
});

test('trees stand around two cameras: each cell once, for the one that needs it most, and gone with it', () => {
  // the same wood every 200 m
  const at = (i: number): Box2 => ({ ...box, minX: box.minX + i * 200, maxX: box.maxX + i * 200 });
  const src: TreeSource = {
    ...oneCell({ ground: 5 }),
    version: () => 0,
    cellsNear: (x, z, radius) => Array.from({ length: 81 }, (_, k) => k - 40).filter((i) => boxDist(at(i), { x, z }) <= radius).map((i) => ({ id: `${i}`, box: at(i), ground: [{ box: at(i), ground: tile() }], groundLevel: 5 })),
  };
  const b = TREE_BUDGETS.low;
  const both = (...xs: number[]) => (now: number): TreeView => ({ eyes: xs.map((x) => ({ x, z: 100, ahead: { x, z: 100 } })), now, covered: true });
  const shown = (layer: TreeLayer) => layer.root.children.filter((m) => m.visible).map((m) => [m.name, ((m as Mesh).geometry as InstancedBufferGeometry).instanceCount] as const);
  /** The trees that the cells draw, and those around the cameras, which are drawn together. */
  const drawn = (layer: TreeLayer) => shown(layer).filter(([name]) => name.startsWith('trees/')).map(([name, n]) => `${name} ${n}`).sort();
  const around = (...layers: TreeLayer[]) => {
    const sum: Record<string, number> = {};
    for (const [name, n] of layers.flatMap(shown)) if (name.startsWith('trees-near/')) sum[name] = (sum[name] ?? 0) + n;
    return sum;
  };
  const trunks = (layer: TreeLayer, x: number) => {
    const out: string[] = [];
    layer.trunksNear(x, 100, 20, (...t) => out.push(t.join(' ')));
    return out.sort();
  };
  const stand = (...xs: number[]) => {
    const layer = new TreeLayer();
    for (let i = 0; i < 3; i++) layer.update(both(...xs)(i * 1000), b, src, Infinity);
    return layer;
  };
  const [one, other, two] = [stand(50), stand(5050), stand(50, 5050)];
  assert.deepEqual(drawn(two), [...drawn(one), ...drawn(other)].sort(), 'far apart: what each of them has alone');
  assert.ok(Object.values(around(one)).every((n) => n > 10));
  assert.deepEqual(around(two), around(one, other));
  assert.ok(trunks(one, 50).length > 3);
  assert.deepEqual([trunks(two, 50), trunks(two, 5050)], [trunks(one, 50), trunks(other, 5050)]);
  assert.deepEqual(trunks(one, 5050), []);
  assert.deepEqual([drawn(stand(50, 50)), around(stand(50, 50))], [drawn(one), around(one)], 'at one place: nothing twice');
  // near each other: every cell as the nearer of them needs it
  const near = stand(50, 650);
  const count = (layer: TreeLayer, name: string) => layer.root.children.filter((m) => m.visible && m.name.startsWith(name)).reduce((n, m) => n + ((m as Mesh).geometry as InstancedBufferGeometry).instanceCount, 0);
  for (const i of [-2, 0, 1, 3, 5]) assert.equal(count(near, `trees/${i}/`), Math.max(count(one, `trees/${i}/`), count(stand(650), `trees/${i}/`)), `cell ${i}`);
  // the shaders take the camera of the view that is drawn, the trunks stay those of both
  two.aim({ x: 5050, y: 7, z: 100 });
  assert.deepEqual(two.uniforms.vtTreeEye.value.toArray(), [5050, 7, 100]);
  assert.deepEqual(trunks(two, 50), trunks(one, 50));
  // the first one drives away: the trees of the second stay as they are; then the second leaves
  const kept = () => two.root.children.filter((m) => /^trees\/2\d\//.test(m.name));
  const before = kept();
  assert.ok(before.length > 10);
  two.update(both(-3000, 5050)(4000), b, src, Infinity);
  assert.deepEqual(kept(), before);
  two.update(both(-3000)(5000), b, src, Infinity);
  assert.deepEqual([kept(), trunks(two, 5050)], [[], []]);
  for (const layer of [one, other, two, near]) layer.dispose();
});

test('a tree is picked by a ray, and a removal at its trunk plants it away', () => {
  const layer = new TreeLayer();
  const b = TREE_BUDGETS.high;
  let edits: TreeEdits = { removed: [], placed: [] };
  const src: TreeSource = { ...oneCell({ ground: 4 }), edits: () => edits };
  layer.update(view(50, 100, 0), b, src, Infinity);
  // straight down onto the forest: the tallest crown over the point
  const down = new Vector3(0, -1, 0);
  const from = new Vector3(40, 600, 100);
  const hit = layer.pickTree(from, down, 1000)!;
  assert.ok(hit, 'a tree under the ray');
  assert.ok(Math.hypot(hit.x - 40, hit.z - 100) <= CROWN_RADIUS[hit.species] * hit.scale);
  assert.ok(Math.abs(hit.distance - (600 - hit.y - TREE_HEIGHT[hit.species] * hit.scale)) < 1e-3, 'enters through the top');
  assert.equal(layer.pickTree(new Vector3(150, 600, 150), down, 1000), undefined, 'open grass');
  assert.equal(layer.pickTree(from, down, 50), undefined, 'out of reach');
  // removed: planted again without it, the ray finds another tree or none
  edits = { removed: [{ x: hit.x, z: hit.z, r: 0.75 }], placed: [] };
  layer.replant();
  layer.update(view(50, 100, 10), b, src, Infinity);
  const again = layer.pickTree(from, down, 1000);
  assert.ok(!again || again.x !== hit.x || again.z !== hit.z);
  let trunks = 0;
  layer.trunksNear(hit.x, hit.z, 0.1, (x, z) => (trunks += x === hit.x && z === hit.z ? 1 : 0));
  assert.equal(trunks, 0, 'its trunk no longer collides');
  layer.dispose();
});

test('a tree placed by hand is a picture only: no trunk to drive into, and the tool that removes trees does not find it', () => {
  const layer = new TreeLayer();
  const b = TREE_BUDGETS.high;
  let edits: TreeEdits = { removed: [], placed: [] };
  const src: TreeSource = { ...oneCell({ ground: 4 }), edits: () => edits };
  const trunks = () => {
    const out: string[] = [];
    layer.trunksNear(100, 100, 1000, (...t) => out.push(t.join(' ')));
    return out.sort();
  };
  layer.update(view(50, 100, 0), b, src, Infinity);
  const [before, count] = [trunks(), layer.count];
  assert.ok(before.length > 100);
  // on open grass, the first with a place that its list cannot hold exactly; and one in the wood
  const placed = [{ x: 150.123456789, z: 150.1, species: 'broadleaf' as const }, { x: 170, z: 120, species: 'conifer' as const, scale: 2 }, { x: 40, z: 60, species: 'conifer' as const }];
  edits = { removed: [], placed };
  layer.replant();
  layer.update({ ...view(50, 100, FADE_MS + 1), covered: true }, b, src, Infinity);
  layer.update({ ...view(50, 100, 2 * FADE_MS + 2), covered: true }, b, src, Infinity);
  assert.equal(layer.count, count + 3, 'they are drawn');
  assert.deepEqual(trunks(), before, 'the trunks of the map, and no other');
  const collision = new TrunkCollision(layer, () => true);
  for (const { x, z } of placed.slice(0, 2)) {
    assert.equal(collision.pushOut(new Vector3(x + 0.05, 500, z), new Vector3(x + 0.05, 502, z), 1), undefined);
    assert.equal(layer.pickTree(new Vector3(x, 600, z), new Vector3(0, -1, 0), 1000), undefined);
  }
  layer.dispose();
});

test('trees placed by hand change no other tree, and without them nothing is another than before', () => {
  const plain = { box, ground: tile(), heightAt: (x: number, z: number) => 700 + x + z / 3 };
  const p = plantTrees(plain)!;
  assert.deepEqual(plantTrees({ ...plain, edits: { removed: [], placed: [] } }), p);
  const byHand = [{ x: 150, z: 150, species: 'broadleaf' as const }, { x: 40, z: 60, species: 'conifer' as const }];
  const q = plantTrees({ ...plain, edits: { removed: [], placed: byHand } })!;
  for (const s of ['broadleaf', 'conifer'] as const) {
    const rows = (list: Float32Array) => Array.from({ length: list.length / STRIDE }, (_, i) => list.slice(i * STRIDE, (i + 1) * STRIDE).join(' '));
    const hand = byHand.find((t) => t.species === s)!;
    const others = rows(q[s]).filter((r) => !(r.startsWith(`${hand.x} `) && r.split(' ')[2] === String(hand.z)));
    assert.equal(others.length, rows(q[s]).length - 1);
    assert.deepEqual(others, rows(p[s]));
  }
});
