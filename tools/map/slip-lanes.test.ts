/** The slip lanes and gores of made-up motorway exits and entries at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pointInPolygon } from '../house/geometry.ts';
import type { Rect } from '../lib/geometry.ts';
import { wideningAt } from './lane-tapers.ts';
import { roadCentrelines, roadMesh } from './road-mesh.ts';
import { buildRoadNetwork, pointAt, projectOnLine, surfaceAt, type P2, type RoadNetwork } from './road-network.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from './roads.ts';
import { laneRight, laySlipLanes } from './slip-lanes.ts';
import { ROAD_LANES_CODE, ROAD_STYLE_CODES } from './types.ts';

const [E, N] = [2600000, 1200000];
const area: Rect = { minE: E - 1500, minN: N - 300, maxE: E + 1500, maxN: N + 300 };
type XY = readonly [number, number];
type Runs = readonly (readonly [number, number])[];
const ramp = 10;

/** A line through points from the centre; with `lanes` as OpenStreetMap would count them. */
function road(objektart: string, points: readonly XY[], lanes?: number, runs?: Runs, over: Partial<RoadAttributes> = {}): RoadLine {
  const known = { uuid: 'x', lanes: lanes ?? null, forward: null, width: null, room: null, oneWay: 1 as const, painted: true, share: 1, way: 1, ...(runs ? { runs } : {}) };
  const c = classifyRoad({ uuid: 'x', objektart, belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Wahr', ...over }, { tunnels: true, ...(lanes ? { lanes: new Map([['x', known]]) } : {}) });
  assert.ok(typeof c === 'object');
  return { ...c, points: points.flatMap(([x, y]) => [E + x, N + y, 500]) };
}
const tie = (from: XY, to: XY): RoadLine => road('Verbindung', [from, to], undefined, undefined, { belagsart: 'k_W', richtungsgetrennt: 'Falsch' });
const RAMP: XY[] = [[0, -ramp], [100, -ramp - 3], [300, -ramp - 25], [500, -ramp - 80]];
/** An eastbound motorway with an exit at the centre; `mirrored`: an entry there. */
function junction({ lanes = 2, runs = undefined as Runs | undefined, mirrored = false, rampLanes = 1 } = {}): RoadLine[] {
  const m = (p: readonly XY[]): XY[] => (mirrored ? p.map(([x, y]) => [-x, y] as const).reverse() : [...p]);
  const lines = [road('Autobahn', m([[-1200, 0], [0, 0]]), lanes, runs), road('Autobahn', m([[0, 0], [1200, 0]]), lanes)];
  return [...lines, tie([0, 0], [0, -ramp]), road(mirrored ? 'Einfahrt' : 'Ausfahrt', m(RAMP), lanes && rampLanes)];
}
// a slope along the road and one across it
const heightAt = (e: number, n: number): number => 500 + 0.02 * (e - E) + 0.03 * (n - N);
const build = (lines: RoadLine[]): RoadNetwork => buildRoadNetwork(lines, area, { heightAt });

/** The heights of all that is drawn at a place. */
function heightsAt(net: RoadNetwork, p: P2): number[] {
  const out = net.lines.flatMap((l) => {
    const at = projectOnLine(l, p);
    return at.s > 0 && at.s < l.length && at.d < l.hw + wideningAt(l, at.s) ? [surfaceAt(l, at.s, at.u)] : [];
  });
  for (const n of net.nodes) if (n.kind === 'gore' && pointInPolygon(p, n.patch!.map((q) => q.p))) out.push(n.h + heightAt(...p) - heightAt(...n.p));
  return out;
}

describe('the plan of a slip lane', () => {
  it('without lanes from OpenStreetMap all stays as it is', () => {
    const lines = junction({ lanes: 0 });
    assert.deepEqual(laySlipLanes(lines).lines, lines);
    assert.ok(build(lines).nodes.every((n) => n.kind !== 'gore'));
  });

  it('an exit: the lane ends at the tip of the gore, before the ramp, and has a usual length', () => {
    const { lines, slips } = laySlipLanes(junction());
    assert.equal(slips, 1);
    const [before, slip, beside] = lines as [RoadLine, RoadLine, RoadLine];
    assert.deepEqual([before.lanes, slip.lanes, slip.slip, beside.lanes, beside.slip], [[2, 0], [3, 0], { at: 'exit', lanes: 1 }, [2, 0], undefined]);
    assert.deepEqual([slip.change, beside.change, slip.axisOffset - slip.width / 2], [1, 1, -0.5]);
    const { length, across } = lines.find((l) => l.gore)!.gore![0]!;
    assert.equal(across, laneRight(2.5));
    assert.ok(Math.abs(beside.points[0]! - (E - length)) < 0.01 && length >= 20 && length <= 220);
    assert.ok(Math.abs(slip.points[slip.points.length - 3]! - slip.points[0]! - 150) < 0.01);
  });

  it('it begins where OpenStreetMap has the first metre of its lane', () => {
    const { lines } = laySlipLanes(junction({ runs: [[0, 2], [900, 3], [1150, 2]] }));
    assert.ok(Math.abs(lines.find((l) => l.slip)!.points[0]! - (E - 300)) <= 5);
  });

  it('a lane of the motorway that ends at the exit is a slip lane over its last metres only', () => {
    const { lines } = laySlipLanes(junction({ runs: [[0, 3], [1150, 2]] }));
    const [long, slip] = lines as [RoadLine, RoadLine];
    assert.deepEqual([long.lanes![0], long.slip, slip.lanes![0], slip.slip?.at], [3, undefined, 3, 'exit']);
    assert.ok(slip.points[slip.points.length - 3]! - slip.points[0]! < 260);
  });

  it('an entry is the same the other way round', () => {
    const exit = laySlipLanes(junction()).lines.find((l) => l.slip)!;
    const entry = laySlipLanes(junction({ mirrored: true })).lines.find((l) => l.slip)!;
    assert.deepEqual([entry.slip, entry.width], [{ at: 'entry', lanes: 1 }, exit.width]);
    assert.ok(Math.abs(entry.points[0]! - E + (exit.points[exit.points.length - 3]! - E)) < 0.01);
  });

  it('there is none on or beside another road at another height, nor right behind a tunnel', () => {
    const path = { ...road('2m Weg', [[-400, -11], [0, -11]], undefined, undefined, { belagsart: 'Natur', richtungsgetrennt: 'Falsch' }) };
    path.points = path.points.map((v, i) => (i % 3 === 2 ? v - 1.5 : v));
    assert.deepEqual([laySlipLanes([...junction(), path]).slips, laySlipLanes([...junction(), path]).none], [0, 1]);
    const [first, ...rest] = junction();
    const tunnel = { ...first!, tunnel: true, points: [E - 1200, N, 500, E - 150, N, 500] };
    const open = { ...first!, points: [E - 150, N, 500, E, N, 500] };
    assert.equal(laySlipLanes([tunnel, open, ...rest]).slips, 0);
  });
});

for (const mirrored of [false, true]) describe(mirrored ? 'an entry as it is built' : 'an exit as it is built', () => {
  const net = build(junction({ mirrored }));
  const at = (x: number, y: number): P2 => [E + (mirrored ? -x : x), N + y];
  const gore = net.nodes.filter((n) => n.kind === 'gore');

  it('there is no gap and no step from the left lane to the edge of the ramp', () => {
    const { length } = laySlipLanes(junction({ mirrored })).lines.find((l) => l.gore)!.gore!.find((g) => g)!;
    let worst = 0;
    for (let x = -451; x < -0.5; x += 2.5) {
      // up to the middle of the ramp or, before it, of the slip lane
      const beside = net.lines.filter((l) => l.gore).map((l) => projectOnLine(l, at(x, -ramp))).filter((p) => p.d < 8);
      const to = x < -length - 90 ? 10 : beside.length ? 9.5 : 9.4;
      for (let y = 0; y <= to; y += 0.5) {
        const hs = heightsAt(net, at(x, -y));
        assert.ok(hs.length, `a hole at ${x}, ${-y}`);
        worst = Math.max(worst, Math.max(...hs) - Math.min(...hs));
      }
    }
    assert.ok(worst < 0.04, `${worst.toFixed(3)} m`);
  });

  it('the inner edge runs straight on where the road gets wider', () => {
    for (const l of net.lines.filter((l) => l.kind === 'Autobahn')) for (let s = 0; s <= l.length; s += 5) {
      const p = pointAt(l, s);
      if (Math.abs(p[0] - E) > 1000) continue;
      const inner = p[1] - N + l.hw + wideningAt(l, s);
      assert.ok(Math.abs(inner - 0.5) < 0.05, `${inner} at ${p[0] - E}`);
    }
  });

  it('the gore lies on the surface of the carriageway and widens towards the ramp', () => {
    assert.ok(gore.length > 3);
    const wide = gore.map((n) => [Math.abs(n.p[0] - E), Math.max(...n.patch!.map((q) => q.hw))] as const).sort((a, b) => b[0] - a[0]).map(([, w]) => w);
    assert.deepEqual(wide, [...wide].sort((a, b) => a - b));
    for (const n of gore) assert.ok(Math.abs(n.h - Math.max(...heightsAt(net, [n.p[0], n.p[1]]))) < 0.05);
  });

  it('the mesh has the bars and the slip lane, and the driving surface the gore', () => {
    const { mesh } = roadMesh(net, area, { e0: E, n0: N });
    const codes = new Set(mesh.uvs2.filter((_, i) => i % 2 === 1));
    assert.ok(codes.has(ROAD_STYLE_CODES.gore * 4));
    assert.ok(codes.has(ROAD_STYLE_CODES.motorway * 4 + ROAD_LANES_CODE * (mirrored ? 1 + 8 * 2 : 2 + 8)));
    const { file } = roadCentrelines(net, area, { e0: E, n0: N });
    assert.equal(file.junctions!.length, gore.length);
    assert.ok(file.lines.some((l) => l.lanes?.[0] === 3 && l.lanes[1] === 0));
  });
});

it('a ramp of two lanes takes over two', () => {
  const { lines } = laySlipLanes(junction({ rampLanes: 2, runs: [[0, 2], [800, 4], [1150, 2]] }));
  assert.deepEqual(lines.find((l) => l.slip)!.slip, { at: 'exit', lanes: 2 });
  assert.equal(lines.find((l) => l.gore)!.gore![0]!.across, laneRight(3));
});
