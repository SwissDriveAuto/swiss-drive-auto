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
import { DesignLayer, selection, edit } from './road-design.ts';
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
  it('preserves both sides on reset, isolates maps and detects a reused graph index', () => {
    const cut = selection(g, [at(30), at(60)], style)!;
    const result = edit(path, cut, true);
    assert.deepEqual(
      result.map((p) => [p.lo, p.hi]),
      [
        [20, 30],
        [60, 100],
        [0, 60],
      ],
    );
    const docs = new Map<string, string>();
    const storage = {
      getItem: (key: string) => docs.get(key) ?? null,
      setItem: (key: string, v: string) => {
        docs.set(key, v);
      },
    };
    const load = (mapId = 'sample') => new DesignLayer({ mapId, storage }, origin);
    const layer = load();
    assert.ok(layer.save(path));
    assert.ok(layer.save(result));
    assert.ok(layer.save(layer.undo.at(-1)!, 'undo'));
    assert.deepEqual(load().current(g), path);
    assert.ok(layer.save(layer.redo.at(-1)!, 'redo'));
    assert.deepEqual(load().current(g), result);
    assert.equal(load('other').spans.length, 0);
    assert.equal(load().current(graph(line(0, 1, 100, 1))).length, 0);
    assert.equal(new DesignLayer({ mapId: 'sample', storage: { getItem: storage.getItem } }, origin).save([]), false);
    assert.ok(layer.save([]));
    assert.equal(load().spans.length, 0);
    // a second tab saved meanwhile: this one refuses to overwrite it
    const other = load();
    assert.ok(other.save(path));
    assert.equal(layer.save(result), false);
    assert.ok(layer.conflict);
    assert.deepEqual(load().spans, path);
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
