import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MeshLambertMaterial, Vector3 } from 'three';
import { LOCALES } from './i18n.ts';
import { mapDocId } from './map-doc.ts';
import { CATEGORIES, isStrip, lineType, optionsOf, partsOf, plotType, searchObjects, type PlotType } from './object-catalog.ts';
import { asPlaced, checkObjects, OBJECTS_FORMAT, type ObjectItem, type ObjectsDoc, type PlacedObject } from './object-doc.ts';
import { area2, drape, drapeSteps, WATER, type GroundTile } from './object-drape.ts';
import { ObjectLayer } from './object-layer.ts';
import { cleanHeading, cornersOf, headingTo, onPlot, placeOfPlot, plotBetween, plotOf, pullCorner, toLocal, toWorld, type Plot } from './object-plot.ts';
import { ObjectScene, type ObjectGround } from './object-scene.ts';
import { FOOTBALL_PITCH } from './object-sports.ts';
import { OBSTACLES } from './obstacles.ts';
import { MemoryUserStore } from './user-store.ts';
import { HeightField } from './world-package.ts';

// an invented park: no real place
const ORIGIN = { e0: 2_600_000, n0: 1_200_000 };
const pitch = (id: string, more: Partial<PlacedObject> = {}): PlacedObject => ({ id, kind: 'object', type: 'football-pitch', at: [2_600_050, 1_199_950], heading: 30, size: [37, 55], ...more });
const doc = (items: unknown[], more: object = {}): unknown => ({ format: OBJECTS_FORMAT, version: 1, id: 'lv95', revision: 'r-1', items, ...more });
const near = (a: number, b: number, by = 1e-6): void => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);

describe('the document of placed objects', () => {
  it('keeps what it does not know: other kinds, types, fields and options, and broken objects', () => {
    const row = { id: 'o-row', kind: 'row', type: 'street-lamp', line: [[1, 2], [3, 4]], every: 20 };
    const group = { id: 'o-group', kind: 'group', name: 'Invented building site', hidden: true };
    const member = pitch('o-1', { group: 'o-group', options: { goals: false, colour: 'red' } } as Partial<PlacedObject>);
    const later = pitch('o-2', { type: 'rope-pyramid' });
    const broken = { id: 'o-3', kind: 'object', type: 'football-pitch', at: 'nowhere' };
    const read = checkObjects(doc([row, group, member, later, broken], { note: 'from a newer engine' }));
    assert.deepEqual(read, doc([row, group, member, later, broken], { note: 'from a newer engine' }));
    assert.deepEqual(read.items.map((i) => !!asPlaced(i)), [false, false, true, true, false]);
  });

  it('refuses a document that is broken as a whole', () => {
    for (const [bad, why] of [
      [{}, /format/],
      [doc([], { version: 2 }), /version/],
      [doc([], { revision: 5 }), /revision/],
      [doc([{ kind: 'object' }]), /without an id/],
      [doc([pitch('o-1'), pitch('o-1')]), /twice/],
      [{ ...(doc([]) as object), items: 'none' }, /not a list/],
    ] as const)
      assert.throws(() => checkObjects(bad), why);
  });

  it('is one for all Swiss maps and one for each other projection', () => {
    assert.equal(mapDocId(undefined), 'lv95');
    assert.equal(mapDocId({ lat0: 55.5, lon0: -12.25 }), 'local-n55-50000-w12-25000');
  });
});

describe('the plot of an object', () => {
  const p: Plot = { x: 10, z: 20, heading: 90, size: [4, 10] };

  it('looks along its heading, clockwise from north', () => {
    // the front of what looks east is east of its middle
    const [x, z] = toWorld(p, 0, -5);
    near(x, 15);
    near(z, 20);
    const [lx, lz] = toLocal(p, x, z);
    near(lx, 0);
    near(lz, -5);
    assert.ok(onPlot(p, 14.9, 21.9) && !onPlot(p, 14.9, 22.1) && onPlot(p, 14.9, 22.1, 0.5));
    assert.equal(headingTo(p, 20, 20), 90);
    assert.equal(headingTo(p, 10, 30.4, true), 180);
    assert.equal(cleanHeading(-30), 330);
    assert.equal(cleanHeading(359.99), 0);
  });

  it('is the same place from every start block', () => {
    const o = pitch('o-1');
    const here = plotOf(o, ORIGIN);
    assert.deepEqual([here.x, here.z], [50, 50]);
    const other = { e0: ORIGIN.e0 + 16_000, n0: ORIGIN.n0 - 16_000 };
    assert.deepEqual(placeOfPlot(plotOf(o, other), other), placeOfPlot(here, ORIGIN));
  });

  it('keeps the opposite corner when one is pulled, also at the limits', () => {
    const limits = { width: [2, 8], length: [5, 12] } as const;
    const before = cornersOf(p);
    const [x, z] = toWorld(p, 3, 7);
    const pulled = pullCorner(p, [1, 1], x, z, limits);
    assert.deepEqual(pulled.size, [5, 12]);
    const wide = pullCorner(p, [1, 1], 500, 500, limits);
    for (const q of [pulled, wide]) cornersOf(q)[0]!.forEach((v, i) => near(v, before[0]![i]!));
  });

  it('lies between two corners, its longer side along its length', () => {
    const limits = { width: [1, 100], length: [1, 100] } as const;
    const tall = plotBetween({ x: 0, z: 0 }, { x: 20, z: -40 }, 0, limits, true);
    assert.deepEqual(tall, { x: 10, z: -20, heading: 0, size: [20, 40] });
    const flat = plotBetween({ x: 0, z: 0 }, { x: 40, z: 20 }, 0, limits, true);
    assert.equal(flat.heading, 90);
    assert.deepEqual(flat.size, [20, 40]);
    near(flat.x, 20);
    near(flat.z, 10);
  });
});

describe('the catalogue', () => {
  it('has types with their own ids, a standard size within the limits and parts for every size and option', () => {
    const types = CATEGORIES.flatMap((c) => c.types);
    assert.equal(new Set(types.map((x) => x.id)).size, types.length);
    for (const type of types) {
      assert.match(type.id, /^[a-z0-9-]+$/);
      if (isStrip(type)) continue;
      for (const [w, l] of type.presets) if (type.limits) assert.ok(w >= type.limits.width[0] && w <= type.limits.width[1] && l >= type.limits.length[0] && l <= type.limits.length[1], type.id);
      for (const size of [...type.presets, ...(type.limits ? [[type.limits.width[0], type.limits.length[0]] as const] : [])]) {
        const parts = partsOf(type, size, undefined);
        assert.equal(!!(parts.ground?.length || parts.standing?.length), !type.tree, `${type.id}: a tree is drawn by the forest`);
        for (const a of parts.ground ?? []) assert.ok(a.ring.flat().every(Number.isFinite));
      }
    }
  });

  it('finds types by name and category without case and accents', async () => {
    assert.ok(LOCALES.length > 1);
    const names = (key: string): string => ({ 'edit.object.type.footballPitch': 'Terrain de foot béni', 'edit.object.group.sports': 'Sport' })[key] ?? key;
    assert.deepEqual(searchObjects('BENI sport', names).flatMap((c) => c.types.map((x) => x.id)), ['football-pitch']);
    assert.deepEqual(searchObjects('zeppelin', names), []);
    assert.equal(searchObjects('', names).length, CATEGORIES.length);
  });

  it('gives a pitch its goals unless they were removed, small ones on a small pitch', () => {
    const goals = (size: readonly [number, number], options?: PlacedObject['options']) => partsOf(FOOTBALL_PITCH, size, options).standing;
    assert.equal(goals([64, 100])![0]!.feet.length, 2);
    assert.equal(goals([64, 100], { goals: false }), undefined);
    assert.notEqual(goals([64, 100])![0]!.geometry, goals([27, 37])![0]!.geometry);
    // equal goals are one shape, which is drawn as instances
    assert.equal(goals([64, 100])![0]!.geometry, goals([60, 90])![0]!.geometry);
    assert.deepEqual(optionsOf(FOOTBALL_PITCH, { goals: 'maybe' }), { goals: true });
  });

  it('has pools whose ladders can be taken away, with water that covers the size and an edge without grass beside it', () => {
    for (const id of ['public-pool', 'private-pool'] as const) {
      const type = plotType(id)!;
      for (const size of type.presets) {
        const { ground, standing } = partsOf(type, size, undefined);
        const cover = (water: boolean): number => ground!.filter((a) => !a.line && !!a.water === water).reduce((sum, a) => sum + Math.abs(area2(a.ring)) / 2, 0);
        const [w, l] = size;
        near(cover(true), w * l);
        near(cover(false), (w + 2 * type.bare!) * (l + 2 * type.bare!) - w * l);
        const feet = (parts: typeof standing): number => (parts ?? []).reduce((n, p) => n + p.feet.length, 0);
        assert.equal(feet(standing) - feet(partsOf(type, size, { ladders: false }).standing), id === 'public-pool' ? 4 : 1);
      }
    }
    // a pool on the ground is its size, wherever its wall has posts
    const frame = plotType('frame-pool')!;
    for (const size of frame.presets) {
      const { geometry } = partsOf(frame, size, { ladders: false }).standing![0]!;
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      assert.ok(Math.abs(max.x - min.x - size[0]) < 0.15 && Math.abs(max.z - min.z - size[1]) < 0.15, `${size}`);
    }
  });

  it('has a pitch that cannot be a line, and a fence that cannot stand alone', () => {
    assert.ok(plotType('football-pitch') && !lineType('football-pitch'));
    assert.ok(lineType('wooden-fence') && !plotType('wooden-fence'));
    assert.ok(plotType('bench') && lineType('bench'));
    assert.ok(!plotType('time-machine') && !lineType('time-machine'));
  });

  it('gives an object its colour, and the standard one for a colour that the type does not have', () => {
    for (const type of CATEGORIES.flatMap((c) => c.types))
      for (const option of type.options) {
        if (option.sort !== 'colour') continue;
        const ids = option.colours.map((c) => c.id);
        assert.ok(ids.includes(option.standard) && new Set(ids).size === ids.length, type.id);
        for (const id of ids) assert.equal(optionsOf(type, { [option.id]: id })[option.id], id);
        for (const odd of ['octarine', 7, true]) assert.equal(optionsOf(type, { [option.id]: odd })[option.id], option.standard);
      }
    const bench = plotType('bench')!;
    const shape = (colour?: string) => partsOf(bench, [1.8, 0.6], colour ? { colour } : undefined).standing![0]!.geometry;
    // equal ones are one shape, which is drawn as instances
    assert.equal(shape('wood'), shape());
    assert.equal(shape('octarine'), shape());
    assert.notEqual(shape('white'), shape());
  });

  it('makes the parts of equal objects once, and others for another size or option', () => {
    const parts = (size: readonly [number, number], options?: PlacedObject['options']) => partsOf(FOOTBALL_PITCH, size, options);
    assert.equal(parts([64, 100]), parts([64, 100], { goals: true }));
    assert.notEqual(parts([64, 100]), parts([64, 90]));
    assert.notEqual(parts([64, 100]), parts([64, 100], { goals: false }));
  });

  it('shows a box for a type whose file is not there', () => {
    const type: PlotType = { ...FOOTBALL_PITCH, id: 'slide', builder: { sort: 'file', file: 'slide', height: 2 } };
    const [box] = partsOf(type, [1, 3], undefined).standing!;
    box!.geometry.computeBoundingBox();
    const { min, max } = box!.geometry.boundingBox!;
    assert.deepEqual([max.x - min.x, max.y - min.y, max.z - min.z, min.y], [1, 2, 3, 0]);
    // equal boxes are one shape, which is drawn as instances
    assert.equal(partsOf(type, [1, 3], {}).standing![0]!.geometry, box!.geometry);
    assert.notEqual(partsOf(type, [1, 4], {}).standing![0]!.geometry, box!.geometry);
  });

  it('is not among the obstacles: placed objects never stop anybody', () => {
    for (const kind of Object.keys(OBSTACLES)) assert.ok(!/object|pitch/i.test(kind), kind);
  });
});

/** A hilly tile of 32 × 32 m from (x0, z0) with posts `step` m apart. */
const hill = (x: number, z: number): number => 500 + 3 * Math.sin(x / 7) + 2 * Math.cos(z / 5) + 0.3 * x;
function tile(x0: number, z0: number, step: number): HeightField {
  const n = 32 / step;
  const h = new Float32Array((n + 1) ** 2);
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) h[j * (n + 1) + i] = hill(x0 + i * step, z0 + j * step);
  return new HeightField(x0, z0, step, step, n, h);
}

describe('laying areas on the ground', () => {
  const lift = { area: 0.02, line: 0.03 };
  const ring = [[5, 6], [40, 10], [36, 29], [8, 25]] as const;
  const plan = ring.reduce((s, [x, z], i) => s + (x * ring[(i + 1) % 4]![1] - ring[(i + 1) % 4]![0] * z) / 2, 0);

  it('covers the area exactly, on the ground at every point, across tiles of different detail', () => {
    const tiles: GroundTile[] = [tile(0, 0, 2), tile(32, 0, 4)];
    const { position: p, normal, index } = drape([{ ring, colour: [1, 1, 1] }], tiles, 20, 15, lift);
    let covered = 0;
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => 3 * index[i + k]!).map((k) => [p[k]! + 20, p[k + 1]!, p[k + 2]! + 15] as const) as [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
      const twice = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      assert.ok(twice > 0, 'looks up');
      covered += twice / 2;
      // the middle of the triangle, not only its corners: it lies on one plane of the ground
      const [x, y, z] = [0, 1, 2].map((k) => (a[k]! + b[k]! + c[k]!) / 3) as [number, number, number];
      near(y, tiles[x < 32 ? 0 : 1]!.at(x, z)! + lift.area, 2e-3);
    }
    near(covered, Math.abs(plan), 1e-2);
    for (let i = 0; i < normal.length; i += 3) assert.ok(normal[i + 1]! > 0.7 && Math.abs(Math.hypot(normal[i]!, normal[i + 1]!, normal[i + 2]!) - 1) < 1e-5);
  });

  it('can be done in steps, each a few rows of cells', () => {
    const steps = drapeSteps([{ ring, colour: [1, 0, 0] }], [tile(0, 0, 2), tile(32, 0, 2)], 0, 0, lift);
    let [n, step] = [0, steps.next()];
    for (; !step.done; step = steps.next()) n++;
    assert.ok(n >= 3 && n <= 10, String(n));
    assert.deepEqual(step.value, drape([{ ring, colour: [1, 0, 0] }], [tile(0, 0, 2), tile(32, 0, 2)], 0, 0, lift));
  });

  it('marks water, so that it gets another look than grass', () => {
    const marks = (water: boolean): Set<number> => new Set(drape([{ ring, colour: [0, 0, 1], water }], [tile(0, 0, 2)], 0, 0, lift).paint.filter((_, i) => i % 2));
    assert.deepEqual([...marks(true)], [WATER]);
    assert.ok(!marks(false).has(WATER));
  });

  it('makes each corner between whole cells once, and adds lines to the areas that were laid before', () => {
    const t = tile(0, 0, 1);
    const turf = { ring: [[2, 2], [30, 2], [30, 30], [2, 30]], colour: [0, 1, 0] } as const;
    const line = { ring: [[4, 15], [28, 15], [28, 15.2], [4, 15.2]], colour: [1, 1, 1], line: true } as const;
    const laid = drape([turf], [t], 0, 0, lift);
    assert.ok(laid.position.length / 3 < laid.index.length / 4, `${laid.position.length / 3} corners for ${laid.index.length / 3} triangles`);
    const copy = structuredClone(laid);
    const steps = drapeSteps([line], [t], 0, 0, lift, laid);
    let step = steps.next();
    while (!step.done) step = steps.next();
    assert.deepEqual(step.value, drape([turf, line], [t], 0, 0, lift));
    assert.deepEqual(laid, copy);
  });

  it('is the same whichever way round the outline goes, and leaves out what has no ground', () => {
    const t = tile(0, 0, 2);
    const one = drape([{ ring, colour: [1, 0, 0], line: true }], [t], 0, 0, lift);
    const other = drape([{ ring: [...ring].reverse(), colour: [1, 0, 0], line: true }], [t], 0, 0, lift);
    assert.equal(one.position.length, other.position.length);
    assert.ok(one.position.every((v, i) => i % 3 !== 0 || v <= 32));
    assert.ok(one.paint.every((v, i) => v === (i % 2 ? 0.5 : 1)));
    for (const tiles of [[], [tile(-64, 0, 2)], [tile(64, 64, 2)]]) assert.equal(drape([{ ring, colour: [1, 0, 0] }], tiles, 0, 0, lift).position.length, 0);
  });
});

describe('the layer of placed objects', () => {
  it('saves every change and gives it back, with names, sizes and options', async () => {
    const store = new MemoryUserStore();
    const a = await ObjectLayer.open({ store });
    a.add(pitch('o-1'));
    a.add(pitch('o-2', { size: [64, 100] }));
    a.update('o-1', { name: 'Invented park', size: [30, 41.5], options: { goals: false } });
    await a.settled();
    const b = await ObjectLayer.open({ store });
    assert.deepEqual(b.objects, [pitch('o-1', { name: 'Invented park', size: [30, 41.5], options: { goals: false } }), pitch('o-2', { size: [64, 100] })]);
    // the goals come back, and the name goes
    b.update('o-1', { options: { goals: true }, name: undefined });
    b.remove('o-2');
    await b.settled();
    assert.deepEqual((await ObjectLayer.open({ store })).objects, [pitch('o-1', { size: [30, 41.5], options: { goals: true } })]);
  });

  it('takes changes back and makes them again, and saves that too', async () => {
    const store = new MemoryUserStore();
    const layer = await ObjectLayer.open({ store });
    layer.add(pitch('o-1'));
    layer.update('o-1', { heading: 90 });
    layer.undo();
    assert.equal(layer.objects[0]!.heading, 30);
    layer.undo();
    assert.deepEqual([layer.objects.length, layer.canUndo, layer.canRedo], [0, false, true]);
    layer.redo();
    layer.redo();
    assert.equal(layer.objects[0]!.heading, 90);
    layer.undo();
    layer.update('o-1', { heading: 10 });
    assert.equal(layer.canRedo, false);
    await layer.settled();
    assert.equal((await ObjectLayer.open({ store })).objects[0]!.heading, 10);
  });

  it('keeps items it cannot draw through a save', async () => {
    const store = new MemoryUserStore();
    const strange = [{ id: 'o-row', kind: 'row', line: [1] }, pitch('o-x', { type: 'time-machine' })];
    await store.put('objects', 'lv95', doc(strange, { extra: 7 }));
    const layer = await ObjectLayer.open({ store });
    layer.add(pitch('o-1'));
    await layer.settled();
    const saved = (await store.get<ObjectsDoc & { extra: number }>('objects', 'lv95'))!;
    assert.deepEqual(saved.items, [...strange, pitch('o-1')] as ObjectItem[]);
    assert.deepEqual([saved.extra, saved.replaces], [7, 'r-1']);
  });

  it('does not overwrite what another tab saved', async () => {
    const store = new MemoryUserStore();
    const [a, b] = [await ObjectLayer.open({ store }), await ObjectLayer.open({ store })];
    a.add(pitch('o-a'));
    await a.settled();
    b.add(pitch('o-b'));
    await b.settled();
    assert.deepEqual([b.state, b.writable], ['conflict', false]);
    assert.deepEqual((await ObjectLayer.open({ store })).objects.map((o) => o.id), ['o-a']);
    // also when the store itself has to notice
    const stored = (await store.get<ObjectsDoc>('objects', 'lv95'))!;
    await assert.rejects(store.put('objects', 'lv95', { ...stored, revision: 'r-x', replaces: 'r-old' }), /changed meanwhile/);
  });

  it('tries again with the next change after a failed save, and notices a save whose answer got lost', async () => {
    const store = new MemoryUserStore();
    let fail: 'before' | 'after' | undefined = 'before';
    const shaky = {
      get: store.get.bind(store),
      async put(...args: Parameters<MemoryUserStore['put']>) {
        if (fail !== 'before') await store.put(...args);
        if (fail) throw new Error('no connection');
      },
    };
    const layer = await ObjectLayer.open({ store: shaky });
    layer.add(pitch('o-1'));
    await layer.settled();
    assert.deepEqual([layer.state, layer.objects.length], ['failed', 1]);
    fail = 'after';
    layer.update('o-1', { heading: 5 });
    await layer.settled();
    assert.equal(layer.state, 'ok');
    assert.equal((await store.get<ObjectsDoc>('objects', 'lv95'))!.items.length, 1);
  });

  it('tries a failed save again after a while, when asked and with fewer and fewer requests, until it works', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const store = new MemoryUserStore();
    let [offline, puts] = [true, 0];
    const shaky = {
      get: store.get.bind(store),
      async put(...args: Parameters<MemoryUserStore['put']>) {
        puts++;
        if (offline) throw new Error('no connection');
        await store.put(...args);
      },
    };
    const layer = await ObjectLayer.open({ store: shaky });
    const after = async (seconds: number): Promise<number> => {
      t.mock.timers.tick(seconds * 1000);
      await layer.settled();
      return puts;
    };
    layer.add(pitch('o-1'));
    await layer.settled();
    assert.deepEqual([await after(4), await after(1), await after(14), await after(1), await after(59), await after(1), await after(59)], [1, 2, 2, 3, 3, 4, 4]);
    assert.equal(layer.state, 'failed');
    offline = false;
    layer.retry();
    await layer.settled();
    assert.deepEqual([layer.state, puts, (await store.get<ObjectsDoc>('objects', 'lv95'))!.items.length], ['ok', 5, 1]);
    // nothing more to do
    layer.retry();
    assert.equal(await after(600), 5);
    offline = true;
    layer.remove('o-1');
    await layer.settled();
    layer.close();
    assert.equal(await after(600), 6);
  });

  it('is not in conflict with a save of its own whose answer got lost', async () => {
    const store = new MemoryUserStore();
    let mode: 'ok' | 'lose' | 'off' = 'ok';
    const reach = (): void => {
      if (mode === 'off') throw new Error('no connection');
    };
    const shaky = {
      async get<T>(...args: Parameters<MemoryUserStore['get']>) {
        reach();
        return store.get<T>(...args);
      },
      async put(...args: Parameters<MemoryUserStore['put']>) {
        reach();
        await store.put(...args);
        if (mode === 'lose') {
          mode = 'off';
          reach();
        }
      },
    };
    const layer = await ObjectLayer.open({ store: shaky });
    layer.add(pitch('o-1'));
    await layer.settled();
    mode = 'lose';
    layer.add(pitch('o-2'));
    await layer.settled();
    layer.retry();
    await layer.settled();
    assert.equal(layer.state, 'failed');
    mode = 'ok';
    layer.add(pitch('o-3'));
    await layer.settled();
    assert.deepEqual([layer.state, (await store.get<ObjectsDoc>('objects', 'lv95'))!.items.length], ['ok', 3]);
    layer.close();
  });

  it('only shows the objects of a host without put, and leaves a document alone that it cannot read', async () => {
    const store = new MemoryUserStore();
    await store.put('objects', 'lv95', doc([pitch('o-1')]));
    const shown = await ObjectLayer.open({ store: { get: store.get.bind(store) } });
    shown.add(pitch('o-2'));
    assert.deepEqual([shown.editable, shown.objects.length], [false, 1]);
    let puts = 0;
    const newer = { get: async <T>() => doc([], { version: 9 }) as T, put: async () => void puts++ };
    const layer = await ObjectLayer.open({ store: newer });
    layer.add(pitch('o-1'));
    await layer.settled();
    assert.deepEqual([layer.state, layer.objects.length, puts], ['unreadable', 0, 0]);
  });
});

describe('drawing placed objects', () => {
  const field = tile(0, 0, 2);
  const ground = (id = 'a'): ObjectGround & { drawnVersion: number } => ({ drawnGround: () => [{ id, heights: field }], drawnVersion: 1, terrainHeightAt: (x, z) => field.at(x, z) });
  const small = pitch('o-1', { at: [2_600_016, 1_199_984], heading: 0, size: [12, 20] });
  const make = (): ObjectScene => new ObjectScene(() => {});
  /** As many frames as it needs. */
  const draw = (s: ObjectScene, eye: Vector3, g: ObjectGround): number => {
    let frames = 0;
    do s.update([eye], g);
    while (++frames < 500 && s.count.waiting);
    return frames;
  };

  it('lays a pitch on the ground once, and again on other tiles', () => {
    const s = make();
    s.set([small], ORIGIN);
    const g = ground();
    const eye = new Vector3(0, 500, 0);
    const turf = () => s.root.getObjectByName('football-pitch areas');
    draw(s, eye, g);
    assert.deepEqual(s.count, { objects: 1, near: 1, laid: 1, lines: 1, strips: 0, standing: 4, waiting: 0 });
    const first = turf();
    g.drawnVersion++;
    draw(s, eye, g);
    assert.equal(turf(), first);
    draw(s, eye, { ...ground('b'), drawnVersion: 9 });
    assert.ok(turf() && turf() !== first);
    s.set([], ORIGIN);
    draw(s, eye, g);
    assert.equal(s.root.children.length, 0);
    s.dispose();
  });

  it('stand and are laid around two cameras, each for the nearest', () => {
    const s = make();
    s.set([small, { ...small, id: 'o-far', at: [2_605_016, 1_199_984] } as ObjectItem], ORIGIN);
    const eyes = [new Vector3(0, 500, 0), new Vector3(5000, 500, 0)];
    const there = tile(5000, 0, 2);
    const g: ObjectGround & { drawnVersion: number } = { drawnGround: ({ minX }) => [minX < 2500 ? { id: 'a', heights: field } : { id: 'b', heights: there }], drawnVersion: 1, terrainHeightAt: (x, z) => (x < 2500 ? field : there).at(x, z) };
    const settle = (e: Vector3[]) => {
      do s.update(e, g);
      while (s.count.waiting);
      const { near, laid, lines, standing } = s.count;
      return [near, laid, lines, standing];
    };
    const one = settle([eyes[0]!]);
    assert.ok(one[0] === 1 && one[3]! > 0);
    assert.deepEqual(settle(eyes), one.map((n) => 2 * n));
    assert.deepEqual(settle([eyes[0]!, eyes[0]!]), one);
    assert.deepEqual(settle([eyes[1]!]), one);
    s.dispose();
  });

  it('lays over several frames with a little work in each, and shows the old picture until then', (t) => {
    // a clock that runs 1 ms each time it is read: the budget is a count of steps
    let now = 0;
    t.mock.method(performance, 'now', () => ++now);
    const s = make();
    s.set([pitch('o-1', { at: small.at, heading: 0, size: [28, 28] })], ORIGIN);
    const eye = new Vector3(0, 500, 0);
    s.update([eye], ground());
    assert.ok(s.count.waiting > 0 && now < 10, `${now} steps in one frame`);
    assert.ok(draw(s, eye, ground()) > 2);
    const turf = s.root.getObjectByName('football-pitch areas');
    s.update([eye], { ...ground('b'), drawnVersion: 2 });
    assert.ok(s.count.waiting > 0);
    assert.equal(s.root.getObjectByName('football-pitch areas'), turf);
  });

  it('lays more in each frame when the frames are slow, up to a limit, but not after a pause', (t) => {
    /** The time laid in a frame that comes `gap` ms after the last one; each step takes 0.5 ms. */
    const laidIn = (gap: number): number => {
      let now = 1000;
      const clock = t.mock.method(performance, 'now', () => (now += 0.5));
      const s = make();
      s.set(Array.from({ length: 40 }, (_, i) => pitch(`o-${i}`, { at: small.at, size: [28, 28] })), ORIGIN);
      s.update([new Vector3(0, 500, 0)], ground());
      now += gap;
      const from = now;
      s.update([new Vector3(0, 500, 0)], ground());
      clock.mock.restore();
      assert.ok(s.count.waiting > 0);
      return now - from;
    };
    const [fast, slow, stuck, pause] = [laidIn(16), laidIn(60), laidIn(500), laidIn(5000)];
    assert.ok(fast < 4.5 && slow > 7 && slow < 10 && stuck > 9 && stuck < 12 && pause < 4.5, `${fast} ${slow} ${stuck} ${pause}`);
  });

  it('does not lay the turf again when only the lines come or go', () => {
    const s = make();
    s.set([small], ORIGIN);
    const turf = () => s.root.getObjectByName('football-pitch areas');
    const at = (x: number): [number, unknown] => {
      draw(s, new Vector3(x, 500, 16), ground());
      return [s.count.lines, turf()];
    };
    const [lines, first] = at(900);
    assert.equal(lines, 0);
    assert.deepEqual(at(450), [1, first]);
    // (they stay a little longer than where they came)
    assert.deepEqual(at(550), [1, first]);
    assert.deepEqual(at(700), [0, first]);
  });

  it('stands thousands of small things over several frames, and again only where other terrain is drawn', (t) => {
    let now = 0;
    const clock = t.mock.method(performance, 'now', () => ++now);
    const s = make();
    // 40 × 50 benches over two squares of the map
    s.set(Array.from({ length: 2000 }, (_, i) => pitch(`o-${i}`, { type: 'bench', size: [1.8, 0.6], at: [2_600_000 + 100 + (i % 40) * 2.5, 1_199_998 - Math.floor(i / 40) * 2] })), ORIGIN);
    let asked = 0;
    let west = 'a';
    const g: ObjectGround & { drawnVersion: number } = { drawnGround: ({ minX }) => [{ id: minX < 0 ? west : 'east', heights: field }], drawnVersion: 1, terrainHeightAt: () => (asked++, 500) };
    const eye = new Vector3(150, 500, 50);
    s.update([eye], g);
    assert.ok(asked > 0 && asked < 1000, `${asked} in the first frame`);
    assert.ok(s.laying);
    // (what waits does not hold up a race, which hides it)
    s.shown = false;
    assert.ok(!s.laying);
    s.shown = true;
    assert.ok(draw(s, eye, g) > 3);
    assert.deepEqual([asked, s.count.standing, s.laying], [2000, 2000, false]);
    // other terrain, but not here
    g.drawnVersion++;
    draw(s, eye, g);
    assert.equal(asked, 2000);
    west = 'b';
    g.drawnVersion++;
    draw(s, eye, g);
    assert.equal(asked, 3000);
    clock.mock.restore();
    s.set([], ORIGIN);
    assert.equal(s.root.children.length, 0);
  });

  it('asks only the objects near a point about the grass', () => {
    const s = make();
    const many = Array.from({ length: 3000 }, (_, i) => pitch(`o-${i}`, { at: [2_600_000 + (i % 60) * 200, 1_200_000 - Math.floor(i / 60) * 200], size: [37, 55] }));
    s.set(many, ORIGIN);
    const asked = new Set<object>();
    const { entries } = s as unknown as { entries: { plot: Plot; box: object }[] };
    for (const e of entries) for (const key of ['plot', 'box'] as const) {
      const value = e[key];
      Object.defineProperty(e, key, { get: () => (asked.add(e), value) });
    }
    assert.ok(s.bare(400, 600) && !s.bare(500, 700) && s.bare(11_800, 9800));
    assert.ok(asked.size <= 6, `${asked.size} objects asked`);
  });

  it('keeps the grass off, but not while the objects are hidden in a race', () => {
    const s = make();
    s.set([small, pitch('o-2', { type: 'time-machine' })], ORIGIN);
    assert.ok(s.bare(16, 16) && s.bare(16, 27) && !s.bare(16, 28));
    const { version } = s;
    s.shown = false;
    assert.ok(!s.bare(16, 16) && s.version > version && !s.root.visible);
    s.shown = true;
    assert.ok(s.bare(16, 16));
    s.set([], ORIGIN);
    assert.ok(!s.bare(16, 16));
  });

  it('draws nothing far away or where no terrain is loaded', () => {
    const s = make();
    s.set([small], ORIGIN);
    draw(s, new Vector3(9000, 500, 0), ground());
    assert.equal(s.count.near, 0);
    draw(s, new Vector3(0, 500, 0), { drawnGround: () => [], drawnVersion: 1, terrainHeightAt: () => undefined });
    assert.deepEqual([s.count.laid, s.count.standing], [0, 0]);
  });

  it('gives every material to the look of the world', () => {
    const seen = new Set<unknown>();
    new ObjectScene((m) => seen.add(m));
    assert.equal(seen.size, 5);
    assert.ok([...seen].every((m) => m instanceof MeshLambertMaterial));
  });
});

describe('the football pitch', () => {
  it('has lines that stay on the turf, and corners with their arcs inside', () => {
    for (const size of FOOTBALL_PITCH.presets) {
      const { ground } = partsOf(plotType('football-pitch')!, size, {});
      for (const a of ground!.filter((x) => x.line)) for (const [x, z] of a.ring) assert.ok(Math.abs(x) <= size[0] / 2 + 1e-6 && Math.abs(z) <= size[1] / 2 + 1e-6, `${x} ${z}`);
    }
  });
});
