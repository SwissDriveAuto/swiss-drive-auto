import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BufferGeometry, Float32BufferAttribute, Mesh } from 'three';
import { buildGraph, type GraphLine } from '../../tools/map/world/navmap.ts';
import { NAV_FLAG } from '../../tools/map/world/nav-format.ts';
import { buildRoadNetwork } from '../../tools/map/road-network.ts';
import { roadMesh } from '../../tools/map/road-mesh.ts';
import { ROAD_STYLE_CODES } from '../../tools/map/types.ts';
import type { RoadLine } from '../../tools/map/roads.ts';
import { NavGraph, findRoute } from './route.ts';
import { changePath, DesignLayer, layChanges, selection, type RoadStorage, type Span } from './road-design.ts';
import { mapDocId } from './map-doc.ts';
import { changesOfV1, checkRoads, ROADS_FORMAT, type RoadChange, type StyleChange } from './road-changes.ts';
import { MemoryUserStore, type UserStore } from './user-store.ts';
import { RibbonDesign, updateRibbon } from './road-ribbon.ts';
import { pavingData } from './paving.ts';

const origin = { e0: 0, n0: 0 };
const area = { minE: -200, maxE: 300, minN: -200, maxN: 300 };
const style = { layout: 1, surface: 5, paint: 0 };
const line = (x: number, z: number, x2: number, z2: number, flags = 1): GraphLine => ({ points: [x, -z, 500, x2, -z2, 500], cls: 'road6', flags });
const graph = (...lines: GraphLine[]) => new NavGraph(buildGraph(lines, origin));
const first = line(0, 0, 100, 0, NAV_FLAG.car | NAV_FLAG.oneway);
const g = graph(first, line(100, 0, 200, 0), line(100, 0, 100, 80), line(100, 80, 200, 0), line(0, 8, 100, 8), line(50, -50, 50, 50));
const at = (x: number, z = 0) => g.projections(x, z, 0.1)[0]!;
const path = selection(g, [at(20), at(160)], style)!;
function ribbon(l: GraphLine, over: Partial<RoadLine> = {}, rect = area, others: RoadLine[] = []) {
  const net = buildRoadNetwork(
    [{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, markings: 'centre-dashed-edges', axisOffset: 0, points: l.points, ...over }, ...others],
    area,
    { heightAt: () => 500 },
  );
  const { mesh } = roadMesh(net, rect, origin);
  const geo = new BufferGeometry();
  geo.setIndex(mesh.indices);
  geo.setAttribute('position', new Float32BufferAttribute(mesh.positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(mesh.uvs, 2));
  geo.setAttribute('uv1', new Float32BufferAttribute(mesh.uvs2, 2));
  geo.computeVertexNormals();
  return geo;
}
function painted(geo: BufferGeometry) {
  const s = geo.getAttribute('vtRoadStyle'),
    p = geo.getAttribute('position');
  const xs: number[] = [],
    phase: number[] = [];
  for (let i = 0; i < s.count; i++)
    if (s.getZ(i) > 0) {
      xs.push(p.getX(i));
      phase.push(s.getW(i));
    }
  return [Math.min(...xs), Math.max(...xs), Math.min(...phase), Math.max(...phase)];
}

describe('Road design', () => {
  it('selects both partial edges, routes through a chosen fork and rejects disconnected crossings', () => {
    assert.deepEqual(
      path.map((p) => [p.edge, p.lo, p.hi]),
      [
        [0, 20, 100],
        [1, 0, 60],
      ],
    );
    assert.deepEqual(
      selection(g, [at(20), at(100, 40), at(190)], style)?.map((p) => p.edge),
      [0, 2, 2, 3, 1],
    );
    assert.equal(selection(g, [at(20), at(70, 8)], style), undefined);
    assert.equal(selection(g, [at(20), at(50, 20)], style), undefined);
    assert.equal(g.projections(50, 0, 1).length, 2);
    assert.equal(findRoute(g, at(70), at(20), 'car'), undefined);
    assert.equal(selection(g, [at(70), at(20)], style)?.[0]?.sign, -1);
  });
  it('clips the original triangles across chunk seams, in reverse too, and restores the source', () => {
    const design = new RibbonDesign(g, path);
    const left = ribbon(first, {}, { ...area, maxE: 60 });
    const mesh = new Mesh(left);
    assert.ok(updateRibbon(mesh, design));
    assert.deepEqual(painted(mesh.geometry), [20, 60, 0, 40]);
    assert.deepEqual(painted(design.bind(ribbon(first, {}, { ...area, minE: 60 }))!), [60, 100, 40, 80]);
    updateRibbon(mesh);
    assert.equal(mesh.geometry, left);
    const reverse = line(100, 0, 0, 0);
    assert.deepEqual(painted(design.bind(ribbon(reverse))!), [20, 100, 0, 80]);
    assert.equal(design.bind(ribbon(line(0, 8, 100, 8))), undefined);
    assert.equal(design.bind(ribbon(line(50, -50, 50, 50))), undefined);
  });
  it('does not guess between overlapping lines, or paint a tunnel above ground', () => {
    for (const other of [line(0, 0, 100, 0), line(0, 1, 100, 1)]) {
      const ambiguous = graph(first, other);
      assert.equal(new RibbonDesign(ambiguous, path).bind(ribbon(first)), undefined);
    }
    const tunnel = line(0, 0, 100, 0, NAV_FLAG.car | NAV_FLAG.tunnel);
    const stack = graph(tunnel, first);
    const design = new RibbonDesign(stack, path.slice(0, 1));
    assert.equal(design.bind(ribbon(first)), undefined);
    assert.ok(design.bind(ribbon(tunnel, { tunnel: true })));
    const bridge = ribbon(first, { carried: true });
    const s = new RibbonDesign(g, path).bind(bridge)!.getAttribute('vtRoadStyle');
    for (let i = 0; i < s.count; i++) if (s.getY(i) >= 32) assert.equal(s.getZ(i), 0);
  });
  it('undoes the motorway axis offset and never selects the opposite carriageway', () => {
    const a = { ...first, cls: 'motorway' as const },
      b = { ...line(100, 0, 0, 0, 3), cls: 'motorway' as const };
    const roads = graph(a, b);
    const over = { width: 11, axisOffset: 5, markings: 'motorway' as const };
    const design = new RibbonDesign(roads, path.slice(0, 1));
    assert.deepEqual(painted(design.bind(ribbon(a, over))!), [20, 100, 0, 80]);
    assert.equal(design.bind(ribbon(b, over)), undefined);
  });
  it('follows an expressway beside its line, and a carriageway on its way back to the line, also in packages from before', () => {
    const roads = (cls: GraphLine['cls'], ramp = false) => graph({ ...first, cls }, { ...line(100, 0, 0, 0, 3), cls }, ...(ramp ? [{ ...line(100, 0, 200, 0, 3), cls: 'ramp' as const }] : []));
    const expressway = { kind: 'Autostrasse', width: 9, markings: 'lanes-edges' as const };
    // moved 4 m to the right, as the build does now, or drawn on its line as before
    for (const axisOffset of [4, 0]) {
      const design = new RibbonDesign(roads('expressway'), path.slice(0, 1));
      assert.deepEqual(painted(design.bind(ribbon(first, { ...expressway, axisOffset }))!), [20, 100, 0, 80], `offset ${axisOffset}`);
      assert.equal(design.skipped, false);
    }
    assert.equal(new RibbonDesign(roads('expressway'), path.slice(0, 1)).bind(ribbon(line(100, 0, 0, 0, 3), { ...expressway, axisOffset: 4 })), undefined, 'not the opposite carriageway');
    // both come back to their line at x = 100, where a ramp goes on
    for (const [cls, over] of [['expressway', { ...expressway, axisOffset: 4 }], ['motorway', { kind: 'Autobahn', width: 11, axisOffset: 5, markings: 'motorway' as const }]] as const) {
      const design = new RibbonDesign(roads(cls, true), path.slice(0, 1));
      const ramp: RoadLine = { kind: 'Ausfahrt', surface: 'paved', width: 6, carried: false, markings: 'edges', axisOffset: 0, points: line(100, 0, 200, 0).points };
      const [from, to, start, end] = painted(design.bind(ribbon(first, over, area, [ramp]))!) as [number, number, number, number];
      assert.ok(Math.abs(from - 20) < 0.4 && Math.abs(to - 100) < 0.05 && start < 0.01 && Math.abs(end - 80) < 0.01, `${cls}: ${[from, to, start, end]}`);
      assert.equal(design.skipped, false, cls);
    }
  });
  it('takes a wide one-way road of an older package for itself, not for the expressway beside it', () => {
    // the expressway 4 m to the left of the road, where a moved carriageway has its line
    const road = { ...line(0, 4, 100, 4, 3), cls: 'road8' as const };
    const roads = graph({ ...first, cls: 'expressway' }, road);
    const wide = ribbon(road, { kind: '10m Strasse', width: 9, markings: 'lanes-edges' });
    assert.equal(new RibbonDesign(roads, path.slice(0, 1)).bind(wide), undefined, 'the style of the expressway');
    assert.deepEqual(painted(new RibbonDesign(roads, [{ ...path[0]!, edge: 1 }]).bind(wide)!), [20, 100, 0, 80]);
  });
  it('covers a divided street and a ramp beside their line, and in the middle in packages from before', () => {
    for (const [cls, over] of [['road6', { width: 7, markings: 'edges' as const }], ['ramp', { kind: 'Ausfahrt', width: 6, markings: 'edges' as const }], ['ramp', { kind: 'Ausfahrt', width: 9.5, markings: 'lanes-edges' as const }], ['road10', { kind: '10m Strasse', width: 11, markings: 'edges' as const }]] as const) {
      // the opposite direction 2 m to the left, and a two-way road to the right
      const road = { ...first, cls };
      const roads = graph(road, { ...line(100, -2, 0, -2, 3), cls }, line(0, 14, 100, 14));
      for (const axisOffset of [over.width / 2, 0]) {
        const said = `${cls}, ${over.width} m, offset ${axisOffset}`;
        const design = new RibbonDesign(roads, path.slice(0, 1));
        assert.deepEqual(painted(design.bind(ribbon(road, { ...over, axisOffset }))!), [20, 100, 0, 80], said);
        assert.equal(design.skipped, false, said);
        assert.equal(design.bind(ribbon({ ...line(100, -2, 0, -2, 3), cls }, { ...over, axisOffset })), undefined, `${said}: the opposite direction`);
      }
    }
  });
  it('tells two ramps half a width apart by what the build did with the others', () => {
    const ramp = (z: number): GraphLine => ({ ...line(0, z, 100, z, 3), cls: 'ramp' });
    // two in the same direction, 3 m apart, and the start of a third that nothing is beside
    const roads = graph(ramp(0), ramp(3), ramp(40));
    const drawnAs = (offset: number): BufferGeometry => {
      const make = (z: number): RoadLine => ({ kind: 'Ausfahrt', surface: 'paved', width: 6, carried: false, markings: 'edges', axisOffset: offset, points: ramp(z).points });
      return ribbon(ramp(0), { kind: 'Ausfahrt', width: 6, markings: 'edges', axisOffset: offset }, area, [make(3), make(40)]);
    };
    const across = (geo: BufferGeometry, edge: number): number => {
      const out = new RibbonDesign(roads, [{ ...path[0]!, edge }]).bind(geo)!;
      const [p, s] = [out.getAttribute('position'), out.getAttribute('vtRoadStyle')];
      const zs = Array.from({ length: s.count }, (_, i) => i).filter((i) => s.getZ(i) > 0).map((i) => p.getZ(i));
      return (Math.min(...zs) + Math.max(...zs)) / 2;
    };
    const design = (offset: number, edge: number): number => Math.round(across(drawnAs(offset), edge));
    assert.deepEqual([design(3, 0), design(3, 1), design(3, 2)], [3, 6, 43], 'moved');
    assert.deepEqual([design(0, 0), design(0, 1), design(0, 2)], [0, 3, 40], 'on their lines');
  });
  it('gives the strips where roads merge the road\'s surface, without its lines', () => {
    for (const [cls, over] of [['road6', {}], ['motorway', { width: 11, axisOffset: 5, markings: 'motorway' as const }], ['expressway', { width: 9, axisOffset: 4, markings: 'lanes-edges' as const }]] as const) {
      const road = { ...first, cls };
      const net = buildRoadNetwork([{ kind: '6m Strasse', surface: 'paved', width: 7, carried: false, markings: 'centre-dashed-edges', axisOffset: 0, points: road.points, ...over }], area, { heightAt: () => 500 });
      const l = net.lines[0]!;
      l.openings = [{ s0: 30, s1: 50, u0: -l.ext, u1: 0.5 - l.hw, side: -1 }];
      const { mesh } = roadMesh(net, area, origin);
      const geo = new BufferGeometry();
      geo.setIndex(mesh.indices);
      geo.setAttribute('position', new Float32BufferAttribute(mesh.positions, 3));
      geo.setAttribute('uv', new Float32BufferAttribute(mesh.uvs, 2));
      geo.setAttribute('uv1', new Float32BufferAttribute(mesh.uvs2, 2));
      geo.computeVertexNormals();
      const design = new RibbonDesign(graph(road), [{ ...path[0]!, paint: 3 }]);
      const s = design.bind(geo)!.getAttribute('vtRoadStyle');
      const code = (cls === 'motorway' ? ROAD_STYLE_CODES['opening-motorway'] : ROAD_STYLE_CODES.opening) * 4;
      const strips = Array.from({ length: s.count }, (_, i) => i).filter((i) => s.getY(i) === code && s.getZ(i) > 0);
      assert.ok(strips.length > 0, cls);
      for (const i of strips) assert.equal(s.getZ(i), 1 + style.surface, 'the surface, no paint');
      assert.equal(design.skipped, false);
    }
  });
  it('makes four different filtered paving patterns and reports narrow roads', () => {
    const pixels = pavingData(64);
    assert.equal(new Set([0, 1, 2, 3].map((k) => pixels.filter((_, i) => i % 4 === k).join(','))).size, 4);
    const design = new RibbonDesign(
      g,
      path.map((p) => ({ ...p, paint: 6 })),
    );
    design.bind(ribbon(first));
    assert.ok(design.narrow);
  });
});

const everywhere = () => true;
const lay = (graph: NavGraph, changes: readonly RoadChange[], o = origin) => layChanges(graph, o, changes, everywhere);
const pieces = (spans: Span[]) => spans.map((p) => [p.edge, p.lo, p.hi]);
/** A browser storage that can list its keys. */
class Shelf implements Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'> {
  readonly docs = new Map<string, string>();
  get length() {
    return this.docs.size;
  }
  key = (i: number) => [...this.docs.keys()][i] ?? null;
  getItem = (key: string) => this.docs.get(key) ?? null;
  setItem = (key: string, v: string) => void this.docs.set(key, v);
}
const frame = { origin };
const signatureOf = (n: NavGraph, e: number) => {
  const key = [n.flags[e], n.cls[e], n.length[e]];
  for (let i = n.start[e]!; i < n.start[e + 1]!; i++) key.push(n.px[i], n.pz[i], n.py[i]);
  return key.join(',');
};
/** A layer as version 1 kept it in the browser. */
const v1 = (n: NavGraph, spans: Span[]) => JSON.stringify({ version: 1, spans: spans.map((s) => ({ ...s, signature: signatureOf(n, s.edge) })) });

describe('Road changes', () => {
  it('lays a saved change on the same pieces, with its pattern, in both directions', () => {
    assert.deepEqual(lay(g, changePath(g, origin, [], path)).spans, path);
    const back = selection(g, [at(70), at(20)], style)!;
    assert.deepEqual(lay(g, changePath(g, origin, [], back)).spans, back);
  });
  it('cuts a reset out of a change, keeps the pattern on both sides, and leaves the other changes alone', () => {
    const one = changePath(g, origin, [], path);
    const two = changePath(g, origin, one, selection(g, [at(100, 20), at(100, 60)], { ...style, surface: 2 })!);
    const reset = changePath(g, origin, two, selection(g, [at(30), at(60)], style)!, true);
    assert.equal(reset.length, 2);
    assert.equal(reset[1], two[1]);
    assert.equal(reset[0]!.id, one[0]!.id);
    assert.deepEqual(pieces(lay(g, reset.slice(0, 1)).spans), [[0, 20, 30], [0, 60, 100], [1, 0, 60]]);
    assert.ok(lay(g, reset).spans.filter((s) => s.edge === 0).every((s) => s.offset === path[0]!.offset));
    // a style over all of it leaves nothing of the first change
    const over = changePath(g, origin, one, path.map((p) => ({ ...p, surface: 1 })));
    assert.equal(over.length, 1);
    assert.ok(lay(g, over).spans.every((s) => s.surface === 1));
  });
  it('finds a road again in another start block, with other edge numbers, cut by a new junction and a little moved', () => {
    const saved = changePath(g, origin, [], path);
    const o = { e0: 1000, n0: -500 };
    const moved = (x: number, z: number, x2: number, z2: number, flags = 1): GraphLine => ({ points: [x, -z, 500, x2, -z2, 500], cls: 'road6', flags });
    const rebuilt = new NavGraph(buildGraph([moved(50, 1, 50, 60), line(0, 8, 100, 8), moved(0, 1, 50, 1, 3), moved(50, 1, 100, 0, 3), line(100, 0, 200, 0)], o));
    const { spans, gone } = lay(rebuilt, saved, o);
    assert.equal(gone.size, 0);
    assert.deepEqual(spans.map((s) => s.edge), [2, 3, 4]);
    const length = spans.reduce((d, s) => d + s.hi - s.lo, 0);
    assert.ok(Math.abs(length - 140) < 0.5, `${length} m`);
    // the pattern goes on over the new junction
    const [a, b] = spans as [Span, Span];
    assert.ok(Math.abs(a.offset + a.hi - (b.offset + b.lo)) < 0.1);
  });
  it('says when a road is gone, and not when its place is outside the world', () => {
    const saved = changePath(g, origin, [], path);
    // only the parallel road 8 m beside is left, and a footpath and a bridge at the same place
    const without = graph(line(0, 8, 100, 8), line(0, 0, 200, 0, NAV_FLAG.foot), { ...line(0, 0, 200, 0), points: [0, 0, 508, 200, 0, 508] });
    const { spans, gone } = lay(without, saved);
    assert.deepEqual([spans.length, gone.size], [0, 2]);
    assert.equal(layChanges(without, origin, saved, () => false).gone.size, 0);
    // half of the road is left: it keeps the style, and the rest stays in the saved change
    const half = lay(graph(line(0, 0, 60, 0)), saved);
    assert.deepEqual([pieces(half.spans), half.gone.size], [[[0, 20, 60]], 1]);
  });
  it('finds a short stretch, the place of a crossing, and a ring from any point', () => {
    const [short] = lay(graph(line(200, 0, 0, 0)), changePath(g, origin, [], selection(g, [at(48), at(52)], style)!)).spans;
    assert.deepEqual([short!.lo, short!.hi, short!.sign], [148, 152, -1]);
    const ring: GraphLine = { cls: 'road6', flags: 3, points: [0, 1, 2, 3, 4, 5, 6, 7, 8].flatMap((i) => [Math.round(200 * Math.cos((i * Math.PI) / 4)) / 10, Math.round(200 * Math.sin((i * Math.PI) / 4)) / 10, 500]) };
    const r = graph(ring);
    const whole = [{ ...style, edge: 0, lo: 0, hi: r.planLength[0]!, offset: 0, sign: 1 }];
    const [found] = lay(r, changePath(r, origin, [], whole)).spans;
    assert.ok(found!.lo === 0 && Math.abs(found!.hi - r.planLength[0]!) < 0.05);
  });
  it('keeps changes of a kind or with a surface it does not know, and does not draw them', async () => {
    const crossing = { id: 'c-1', kind: 'crossing', at: { line: [[48, 0, 500], [52, 0, 500]], cls: 'road6', flags: 1 } };
    const later = { ...(changePath(g, origin, [], path)[0] as StyleChange), surface: 99 };
    const layer = await DesignLayer.open({ store: new MemoryUserStore() }, frame);
    const changes = changePath(g, origin, [crossing, later], path.slice(0, 1));
    assert.ok(await layer.save(changes));
    assert.deepEqual(layer.changes[0], crossing);
    assert.equal((layer.changes[1] as StyleChange).surface, 99);
    assert.deepEqual(lay(g, layer.changes).spans, path.slice(0, 1));
  });
  it('saves, undoes and redoes, in a store and in a storage, one document per map', async () => {
    const storage = new Shelf();
    const store = new MemoryUserStore();
    for (const options of [{ store }, { mapId: 'sample', storage }]) {
      const load = () => DesignLayer.open(options, frame);
      const layer = await load();
      const one = changePath(g, origin, [], path);
      const two = changePath(g, origin, one, path.slice(0, 1), true);
      assert.ok(await layer.save(one));
      assert.ok(await layer.save(two));
      assert.ok(await layer.save(layer.undo.at(-1)!, 'undo'));
      assert.deepEqual((await load()).changes, one);
      assert.ok(await layer.save(layer.redo.at(-1)!, 'redo'));
      assert.deepEqual((await load()).changes, two);
    }
    assert.equal((await DesignLayer.open({ mapId: 'other', storage }, frame)).changes.length, 0);
    const reader = await DesignLayer.open({ mapId: 'sample', storage: { getItem: storage.getItem } }, frame);
    assert.deepEqual([reader.changes.length, reader.writable, await reader.save([])], [1, false, false]);
    const abroad = { origin, projection: { kind: 'tmerc' as const, lat0: 40, lon0: -30.5, e0: 0, n0: 0 } };
    assert.equal(mapDocId(abroad.projection), 'local-n40-00000-w30-50000');
    assert.equal((await DesignLayer.open({ store }, abroad)).changes.length, 0);
  });
  it('does not overwrite what another tab saved, also when the store does not compare', async () => {
    const memory = new MemoryUserStore();
    // a host's store that writes whatever it gets
    const docs = new Map<string, unknown>();
    const careless: UserStore = { list: async () => [...docs.keys()].map((id) => ({ id, bytes: 0, modified: 0 })), get: async <T>(_: string, id: string) => docs.get(id) as T | undefined, put: async (_, id, doc) => void docs.set(id, doc), remove: async () => {} };
    for (const options of [{ store: memory }, { store: careless }, { mapId: 'sample', storage: new Shelf() }]) {
      const [a, b] = [await DesignLayer.open(options, frame), await DesignLayer.open(options, frame)];
      const mine = changePath(g, origin, [], path);
      assert.ok(await a.save(mine));
      assert.equal(await b.save([]), false);
      assert.deepEqual([b.conflict, a.conflict], [true, false]);
      assert.deepEqual((await DesignLayer.open(options, frame)).changes, mine);
    }
    const layer = await DesignLayer.open({ store: memory }, frame);
    await assert.rejects(memory.put('roads', 'lv95', { format: ROADS_FORMAT, version: 2, id: 'lv95', revision: 'r-x', copied: [], changes: [] }), /changed meanwhile/);
    assert.equal(layer.changes.length, 1);
  });
  it('asks a store only for a document that its list names', async () => {
    const store = new MemoryUserStore();
    const get = store.get.bind(store);
    let asked = 0;
    store.get = async <T>(...args: Parameters<UserStore['get']>) => {
      asked++;
      return get<T>(...args);
    };
    const layer = await DesignLayer.open({ store }, frame);
    assert.ok(await layer.save(changePath(g, origin, [], path)));
    assert.equal(asked, 0, 'nothing there: nothing asked for');
    assert.equal((await DesignLayer.open({ store }, frame)).changes.length, 1);
  });
  it('knows a save whose answer was lost, and keeps its state when one fails', async () => {
    const store = new MemoryUserStore();
    const layer = await DesignLayer.open({ store }, frame);
    const put = store.put.bind(store);
    const mine = changePath(g, origin, [], path);
    store.put = () => Promise.reject(new Error('no space'));
    assert.equal(await layer.save(mine), false);
    assert.deepEqual([layer.conflict, layer.changes.length, layer.undo.length], [false, 0, 0]);
    store.put = async (...args) => {
      await put(...args);
      throw new Error('connection lost');
    };
    assert.ok(await layer.save(mine));
    assert.deepEqual(layer.changes, mine);
  });
  it('is not in conflict with a save of its own whose answer was lost while the store was away', async () => {
    const store = new MemoryUserStore();
    const layer = await DesignLayer.open({ store }, frame);
    const [get, put] = [store.get.bind(store), store.put.bind(store)];
    const mine = changePath(g, origin, [], path);
    const away = () => Promise.reject(new Error('no connection'));
    store.put = async (...args) => {
      await put(...args);
      store.get = away;
      return away();
    };
    assert.equal(await layer.save(mine), false);
    Object.assign(store, { get, put });
    assert.ok(await layer.save(mine));
    assert.deepEqual([layer.conflict, (await get<{ changes: unknown[] }>('roads', 'lv95'))!.changes.length], [false, 1]);
  });
  it('does not touch a document it cannot read', async () => {
    const storage = new Shelf();
    const key = 'yourmap.roads.["sample","lv95"]';
    storage.setItem(key, JSON.stringify({ format: ROADS_FORMAT, version: 3 }));
    storage.setItem('yourmap.roads.["sample",0,0]', v1(g, path));
    const before = storage.getItem(key);
    const layer = await DesignLayer.open({ mapId: 'sample', storage }, frame);
    assert.ok(layer.error);
    assert.deepEqual([layer.writable, await layer.save([]), storage.getItem(key)], [false, false, before]);
    assert.throws(() => checkRoads({ format: ROADS_FORMAT, version: 2, id: 'lv95', revision: 'r-1', copied: [], changes: [{ id: 'c-1', kind: 'style', layout: 0, surface: 0, paint: 0, parts: [{ line: [[0, 0, 0]] }] }] }), /line.*phase|phase.*line/);
  });
});

const whole = (n: NavGraph, edge: number, sign = 1): Span => ({ ...style, edge, lo: 0, hi: n.planLength[edge]!, offset: sign > 0 ? 0 : n.planLength[edge]!, sign });
const styled = (n: NavGraph, ...spans: Span[]) => changePath(n, origin, [], spans);
const way = (z: number, back = false): GraphLine => ({ ...(back ? line(200, z, 0, z, 3) : line(0, z, 200, z, 3)), cls: 'motorway' });

describe('Finding a road again after a rebuild', () => {
  it('stays on its carriageway, also when both have the same line or moved, in the pattern\'s direction or against it', () => {
    const same = graph(way(0), way(0, true));
    const before = graph(way(0), way(1.7, true));
    // both 1 m to the side: the other one is nearer now
    const moved = graph(way(-1), way(0.7, true));
    for (const edge of [0, 1])
      for (const sign of [1, -1])
        for (const [from, to] of [[same, same], [before, before], [before, moved]] as const) {
          const [found, ...more] = lay(to, styled(from, whole(from, edge, sign))).spans;
          assert.deepEqual([found?.edge, found?.sign, more.length], [edge, sign, 0]);
          const [old] = lay(to, changesOfV1(v1(from, [whole(from, edge, sign)]), origin).changes).spans;
          assert.deepEqual([old?.edge, old?.sign], [edge, sign], 'from version 1');
        }
    // its own carriageway gone: not on the opposite one
    assert.equal(lay(graph(way(1.7, true)), styled(before, whole(before, 0))).gone.size, 1);
    const opposite = changePath(before, origin, styled(before, whole(before, 0, -1)), [], true) as StyleChange[];
    assert.equal(opposite[0]!.parts[0]!.against, true);
    assert.throws(() => checkRoads({ format: ROADS_FORMAT, version: 2, id: 'lv95', revision: 'r-1', copied: [], changes: [{ ...opposite[0], parts: [{ ...opposite[0]!.parts[0], against: 'yes' }] }] }), /against/);
  });
  it('styles a short link between two new junctions, and nothing of a new ring', () => {
    const road = graph(line(0, 0, 200, 0));
    const saved = styled(road, whole(road, 0));
    for (const len of [0.5, 1, 2, 3]) {
      const links = graph(line(0, 0, 100, 0), line(100, 0, 100 + len, 0), line(100 + len, 0, 200, 0), line(100, 0, 100, 60), line(100 + len, 0, 100 + len, -60));
      assert.deepEqual(pieces(lay(links, saved).spans).map(([e, lo, hi]) => [e, lo, Math.round(hi! * 10) / 10]), [[0, 0, 100], [1, 0, len], [2, 0, 100 - len]]);
    }
    const arc = (a: number): GraphLine => ({ cls: 'road6', flags: 35, points: Array.from({ length: 9 }, (_, i) => a + (Math.PI * i) / 8).flatMap((t) => [100 + 12 * Math.cos(t), 12 * Math.sin(t), 500]) });
    const ring = graph(line(0, 0, 88, 0), line(112, 0, 200, 0), arc(Math.PI), arc(0));
    assert.deepEqual(pieces(lay(ring, saved).spans), [[0, 0, 88], [1, 0, 88]]);
  });
  it('leaves nothing behind when a road that got a little shorter is styled again or reset', () => {
    const saved = styled(graph(line(0, 0, 100, 0)), whole(graph(line(0, 0, 100, 0)), 0));
    const shorter = graph(line(0, 0, 98, 0));
    assert.deepEqual(changePath(shorter, origin, saved, [whole(shorter, 0)], true), []);
    const again = changePath(shorter, origin, saved, [{ ...whole(shorter, 0), surface: 2 }]);
    assert.deepEqual([again.length, lay(shorter, again).gone.size], [1, 0]);
    // a longer stretch without a road is kept: it may come back
    const half = graph(line(0, 0, 50, 0));
    assert.equal(changePath(half, origin, saved, [whole(half, 0)], true).length, 1);
  });
  it('follows a road that a newer build draws up to 10 m beside, when no other road like it is near', () => {
    const saved = styled(graph(line(0, 0, 200, 0)), whole(graph(line(0, 0, 200, 0)), 0));
    const styledEdges = (...lines: GraphLine[]) => lay(graph(...lines), saved).spans.map((s) => s.edge);
    assert.deepEqual(styledEdges(line(0, 8, 200, 8)), [0]);
    assert.deepEqual(styledEdges(line(0, 12, 200, 12)), []);
    assert.deepEqual(styledEdges(line(0, 8, 200, 8), line(0, -6, 200, -6)), [], 'which of the two?');
    assert.deepEqual(styledEdges({ ...line(0, 8, 200, 8), cls: 'road3' }), [], 'another kind of road');
    // the road itself is there: a parallel one near it changes nothing
    assert.deepEqual(styledEdges(line(0, 8, 200, 8), line(0, 0, 200, 0)), [1]);
  });
  it('asks the graph once for each stretch while neither changes', () => {
    const n = graph(line(0, 0, 100, 0));
    const saved = styled(n, whole(n, 0));
    let asked = 0;
    const real = n.projections.bind(n);
    n.projections = (...args) => (asked++, real(...args));
    const first = lay(n, saved);
    assert.ok(asked > 0);
    asked = 0;
    assert.deepEqual(lay(n, saved).spans, first.spans);
    assert.equal(asked, 0);
  });
});

describe('Road styles of version 1 in the browser', () => {
  const key = (e0: number, n0: number, mapId = '/map/') => `yourmap.roads.${JSON.stringify([mapId, e0, n0])}`;
  it('reads the spans without the graph, one change per selection', () => {
    const back = selection(g, [at(180), at(150)], style)!;
    const { changes, lost } = changesOfV1(v1(g, [...path, ...back]), origin);
    assert.equal(lost, 0);
    assert.deepEqual(changes.map((c) => c.parts.length), [2, 1]);
    assert.deepEqual(lay(g, changes.slice(0, 1)).spans, path);
    assert.deepEqual(lay(g, changes.slice(1)).spans, back);
    assert.throws(() => changesOfV1('{"version":2,"spans":[]}', origin));
  });
  it('copies the layers of every start block into the file once, under newer changes, and leaves them in the browser', async () => {
    const storage = new Shelf();
    // the same road, saved in a world that starts elsewhere
    const o = { e0: 1000, n0: -500 };
    const elsewhere = new NavGraph(buildGraph([first, line(100, 0, 200, 0)], o));
    storage.setItem(key(0, 0), v1(g, path.slice(0, 1)));
    storage.setItem(key(o.e0, o.n0), v1(elsewhere, path.slice(1)));
    storage.setItem(key(0, 0, '/other/'), v1(g, path));
    storage.setItem(key(5_500_000, 5_200_000), v1(g, path));
    storage.setItem(key(7, 7), 'not json');
    const before = new Map(storage.docs);
    const store = new MemoryUserStore();
    const copyFrom: RoadStorage = { mapId: '/map/', storage };
    const layer = await DesignLayer.open({ store, copyFrom }, frame);
    assert.deepEqual(pieces(lay(g, layer.changes).spans).sort(), pieces(path));
    assert.deepEqual(storage.docs, before);
    // reset in the file: not copied again
    assert.ok(await layer.save([]));
    assert.equal((await DesignLayer.open({ store, copyFrom }, frame)).changes.length, 0);
    // another browser with other styles adds them, under the ones made since
    assert.ok(await layer.save(changePath(g, origin, [], path.map((p) => ({ ...p, surface: 1 })))));
    const second = new Shelf();
    second.setItem(key(0, 0), v1(g, [{ ...path[0]!, lo: 0 }]));
    const both = await DesignLayer.open({ store, copyFrom: { mapId: '/map/', storage: second } }, frame);
    assert.deepEqual(lay(g, both.changes).spans.map((s) => [s.edge, s.lo, s.hi, s.surface]), [[0, 0, 20, 5], [0, 20, 100, 1], [1, 0, 60, 1]]);
  });
  it('two tabs that copy at the same time keep both layers, once', async () => {
    const store = new MemoryUserStore();
    const tabs = await Promise.all([0, 1].map((i) => {
      const storage = new Shelf();
      storage.setItem(key(0, 0), v1(g, path.slice(i, i + 1)));
      return DesignLayer.open({ store, copyFrom: { mapId: '/map/', storage } }, frame);
    }));
    assert.ok(tabs.every((l) => !l.error));
    const now = await DesignLayer.open({ store }, frame);
    assert.deepEqual(pieces(lay(g, now.changes).spans).sort(), pieces(path));
  });
  it('a host keeps its storage: read-only ones show the old layer, others move on with it', async () => {
    const storage = new Shelf();
    storage.setItem(key(0, 0), v1(g, path));
    const reader = await DesignLayer.open({ mapId: '/map/', storage: { getItem: storage.getItem } }, frame);
    assert.deepEqual([lay(g, reader.changes).spans.length, storage.docs.size], [2, 1]);
    // only getItem and setItem, as a host may give
    const layer = await DesignLayer.open({ mapId: '/map/', storage: { getItem: storage.getItem, setItem: storage.setItem } }, frame);
    assert.ok(await layer.save(changePath(g, origin, layer.changes, path.slice(0, 1), true)));
    assert.equal(storage.getItem(key(0, 0)), v1(g, path));
    // the same map from another start block
    const elsewhere = await DesignLayer.open({ mapId: '/map/', storage }, { origin: { e0: 1000, n0: -500 } });
    assert.deepEqual(elsewhere.changes, layer.changes);
  });
  it('shows after the copy what was shown before: the layer of this start block is on top', async () => {
    const o = { e0: 1000, n0: 0 };
    const elsewhere = new NavGraph(buildGraph([first], o));
    for (const turn of [0, 1]) {
      const storage = new Shelf();
      const texts = [[key(0, 0), v1(g, [{ ...path[0]!, surface: 1 }])], [key(o.e0, o.n0), v1(elsewhere, [{ ...path[0]!, surface: 2 }])]] as const;
      for (const [k, text] of turn ? [...texts].reverse() : texts) storage.setItem(k, text);
      const layer = await DesignLayer.open({ store: new MemoryUserStore(), copyFrom: { mapId: '/map/', storage } }, frame);
      assert.deepEqual(lay(g, layer.changes).spans.map((s) => s.surface), [1]);
    }
  });
  it('copies the spans it can read and says that some are lost, once', async () => {
    const storage = new Shelf();
    const text = JSON.parse(v1(g, path)) as { spans: object[] };
    storage.setItem(key(0, 0), JSON.stringify({ ...text, spans: [text.spans[0], { ...text.spans[1], hi: null }, null] }));
    const options = { store: new MemoryUserStore(), copyFrom: { mapId: '/map/', storage } };
    const layer = await DesignLayer.open(options, frame);
    assert.deepEqual([pieces(lay(g, layer.changes).spans), layer.notice !== '', layer.writable], [pieces(path.slice(0, 1)), true, true]);
    assert.equal((await DesignLayer.open(options, frame)).notice, '');
  });
  it('a host that moves from a storage to a store takes its styles along, once', async () => {
    const storage = new Shelf();
    storage.setItem(key(0, 0), v1(g, path.slice(1)));
    const crossing = { id: 'c-9', kind: 'crossing', at: { line: [[48, 0, 500], [52, 0, 500]], cls: 'road6', flags: 1 } };
    const before = await DesignLayer.open({ mapId: '/map/', storage }, frame);
    // the old layer was reset in the meantime
    assert.ok(await before.save([crossing, ...changePath(g, origin, [], path.slice(0, 1))]));
    const options = { store: new MemoryUserStore(), copyFrom: { mapId: '/map/', storage } };
    const kept = new Map(storage.docs);
    const layer = await DesignLayer.open(options, frame);
    assert.deepEqual(layer.changes, before.changes);
    assert.ok(await layer.save([]));
    assert.equal((await DesignLayer.open(options, frame)).changes.length, 0);
    assert.deepEqual(storage.docs, kept);
  });
  it('keeps two maps with other projections apart under one map id, and refuses the document of another map', async () => {
    const storage = new Shelf();
    const at = (lat0: number) => ({ origin, projection: { kind: 'tmerc' as const, lat0, lon0: 10, e0: 5_500_000, n0: 5_200_000 } });
    const one = await DesignLayer.open({ mapId: 'm', storage }, at(50));
    assert.ok(await one.save(changePath(g, origin, [], path)));
    assert.equal((await DesignLayer.open({ mapId: 'm', storage }, at(60))).changes.length, 0);
    assert.equal((await DesignLayer.open({ mapId: 'm', storage }, at(50))).changes.length, 1);
    const wrong: UserStore = new MemoryUserStore();
    wrong.list = async () => [{ id: mapDocId(at(50).projection), bytes: 0, modified: 0 }];
    wrong.get = async <T>() => ({ format: ROADS_FORMAT, version: 2, id: 'lv95', revision: 'r-1', copied: [], changes: [] }) as T;
    assert.equal((await DesignLayer.open({ store: wrong }, at(50))).writable, false);
  });
});
