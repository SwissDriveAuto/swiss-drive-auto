/** Lanes from OpenStreetMap: widths, markings, and the tapers where the lanes change, on made-up roads at fictional coordinates. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Rect } from '../lib/geometry.ts';
import type { RoadAttributes as OsmAttributes } from '../osm-additions/format.ts';
import { taperLanes, wideningAt } from './lane-tapers.ts';
import { lanesCode, lanesThatFit } from './road-lanes.ts';
import { roadCentrelines, roadMesh } from './road-mesh.ts';
import { buildRoadNetwork, stationAt, type NetLine } from './road-network.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from './roads.ts';
import { layTunnelLanes, TWO_LANES } from './tunnel-lanes.ts';
import { ROAD_LANES_CODE } from './types.ts';

const [E, N] = [2600000, 1200000];
const area: Rect = { minE: E - 2000, minN: N - 300, maxE: E + 2000, maxN: N + 300 };
const mapped = (over: Partial<OsmAttributes>): OsmAttributes => ({ uuid: 'x', lanes: null, forward: null, width: null, room: null, oneWay: 0, painted: true, share: 1, way: 1, ...over });
const classed = (a: Partial<RoadAttributes>, o?: Partial<OsmAttributes>, measured?: number): Omit<RoadLine, 'points'> => {
  const c = classifyRoad({ uuid: 'x', objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Falsch', ...a }, { tunnels: true, ...(o ? { lanes: new Map([['x', mapped(o)]]) } : {}), ...(measured ? { widths: new Map([['x', { uuid: 'x', width: measured, share: 1, source: 'measured' as const }]]) } : {}) });
  assert.ok(typeof c === 'object');
  return c;
};
const MOTORWAY = { objektart: 'Autobahn', richtungsgetrennt: 'Wahr' };
const RAMP = { objektart: 'Ausfahrt', richtungsgetrennt: 'Wahr' };
const one = (lanes: number, over: Partial<OsmAttributes> = {}): Partial<OsmAttributes> => ({ lanes, oneWay: 1, ...over });
const line = (l: Omit<RoadLine, 'points'>, from: number, to: number): RoadLine => ({ ...l, points: [E + from, N, 500, E + to, N, 500] });

describe('the width of a road with lanes', () => {
  it('a motorway: its lanes and its shoulders, the inner edge where it was', () => {
    assert.deepEqual([1, 2, 3, 4].map((n) => classed(MOTORWAY, one(n))).map((l) => [l.width, l.axisOffset - l.width / 2]), [[7.5, -0.5], [11, -0.5], [14.5, -0.5], [18, -0.5]]);
    const three = classed(MOTORWAY, one(3));
    assert.deepEqual([three.classWidth, three.widthSource, three.lanes], [11, 'lanes', [3, 0]]);
  });

  it('a ramp with one lane keeps its width, with two it gets a lane more', () => {
    assert.deepEqual([classed(RAMP, one(1)).width, classed(RAMP, one(2)).width], [6, 9.5]);
  });

  it('a street gets no wider than its class was measured to be, and no narrower than it is drawn', () => {
    assert.deepEqual([1, 2, 3].map((n) => classed({}, { lanes: n }).width), [7, 7, 8.2]);
    assert.deepEqual([4, 5].map((n) => classed({ objektart: '10m Strasse' }, { lanes: n }).width), [14, 17.5]);
    assert.equal(classed({ objektart: '4m Strasse' }, { lanes: 2 }).width, 6.2);
  });

  it('the survey first, then the width of OpenStreetMap, then the lanes', () => {
    assert.equal(classed({}, { lanes: 3, width: 6.5 }, 7.4).width, 7.4);
    assert.deepEqual([classed({}, { lanes: 3, width: 6.5 }).width, classed({}, { width: 6.5 }).widthSource], [6.5, 'tagged']);
    for (const width of [2, 25]) assert.equal(classed({}, { width }).width, 7, `${width} m is a mistake`);
  });

  it('no wider than there is room beside the next road, and no narrower than its class', () => {
    assert.deepEqual([classed(RAMP, one(2, { room: 7.2 })).width, classed(RAMP, one(2, { room: 4 })).width], [7.2, 6]);
    assert.deepEqual(classed(RAMP, one(2, { room: 4 })).lanes, [2, 0]);
  });

  it('a ring and a track stay as they are', () => {
    for (const a of [{ kreisel: 'Wahr' }, { belagsart: 'Natur' }]) assert.deepEqual(classed(a, { lanes: 4, width: 9 }), classed(a));
  });
});

describe('the lanes painted', () => {
  it('at most as many as fit at 2.5 m each', () => {
    assert.deepEqual(lanesThatFit(mapped(one(4)), 8.2), [3, 0]);
    assert.deepEqual(lanesThatFit(mapped(one(4, { oneWay: -1 })), 20), [0, 4]);
    assert.deepEqual(lanesThatFit(mapped({ lanes: 3, forward: 2 }), 8.2), [2, 1]);
    assert.deepEqual(lanesThatFit(mapped({ lanes: 3, forward: 2 }), 7), [1, 1]);
    assert.deepEqual(lanesThatFit(mapped({ lanes: 3 }), 11), [1, 1], 'nobody says which side the third is on');
    assert.deepEqual(lanesThatFit(mapped({ lanes: 2 }), 4.2), [1, 0]);
  });

  it('a motorway paints 3.75 m lanes: no lane lies beside the road where there is no room to widen it', () => {
    for (const lanes of [1, 2, 3, 4, 5]) for (const room of [null, 11, 13.6]) {
      const l = classed(MOTORWAY, one(lanes, { room }));
      const painted = l.lanes![0] + l.lanes![1];
      assert.ok(painted * 3.75 + 0.6 <= l.width, `${lanes} lanes, room ${room}: ${painted} painted on ${l.width} m`);
      if (!room) assert.equal(painted, lanes);
    }
  });

  it('the markings follow them', () => {
    const of = (a: Partial<RoadAttributes>, o: Partial<OsmAttributes>): string => classed(a, o).markings;
    assert.equal(of({}, { lanes: 2 }), 'centre-dashed-edges');
    assert.equal(of({}, { lanes: 1 }), 'edges');
    assert.equal(of({}, one(2)), 'lanes-edges');
    assert.equal(of({}, one(1)), 'edges', 'no middle line on a one-way road');
    assert.equal(of({}, { lanes: 2, painted: false }), 'edges');
    assert.equal(of({ objektart: '10m Strasse' }, { lanes: 4 }), 'centre-solid-edges');
    assert.equal(of(RAMP, one(2)), 'lanes-edges');
    assert.equal(of(MOTORWAY, one(3)), 'motorway');
  });

  it('the style code names them only where the style does not say it', () => {
    assert.deepEqual([lanesCode('motorway', [2, 0]), lanesCode('motorway', [3, 0]), lanesCode('lanes-edges', [0, 2]), lanesCode('centre-dashed', [1, 1]), lanesCode('centre-solid-edges', [2, 1]), lanesCode('edges', [1, 0]), lanesCode('motorway', undefined)], [0, 3, 0, 0, 10, 0, 0]);
  });

  it('a tunnel has two lanes when OpenStreetMap counts two', () => {
    const tunnel = (a: Partial<RoadAttributes>, o?: Partial<OsmAttributes>): boolean => {
      const l = line(classed({ objektart: '4m Strasse', kunstbaute: 'Tunnel', ...a }, o), 0, 100);
      layTunnelLanes([l]);
      return l.width >= TWO_LANES;
    };
    assert.deepEqual([tunnel({}), tunnel({}, { lanes: 1 }), tunnel({}, { lanes: 2 }), tunnel({ richtungsgetrennt: 'Wahr' }), tunnel({ richtungsgetrennt: 'Wahr' }, one(2))], [true, false, true, false, true]);
  });
});

describe('where the lanes change', () => {
  const build = (lines: RoadLine[]) => buildRoadNetwork(lines, area, { heightAt: () => 500 });
  /** The north coordinates of both edges at E + e. */
  const edgesAt = (l: NetLine, e: number): [left: number, right: number] => {
    let [a, b] = [0, l.length];
    for (let i = 0; i < 50; i++) {
      const m = (a + b) / 2;
      if (stationAt(l, m).c[0] - E < e) a = m;
      else b = m;
    }
    const n = stationAt(l, a).c[1] - N;
    const hw = l.hw + wideningAt(l, a);
    return [n + hw, n - hw];
  };
  const of = (net: { lines: NetLine[] }, from: number): NetLine => net.lines.find((l) => Math.abs(stationAt(l, 0).c[0] - E - from) < 1)!;

  it('a carriageway gets its third lane on the right: the inner edge runs straight on, the outer one without a step', () => {
    const net = build([line(classed(MOTORWAY, one(2)), -800, 0), line(classed(MOTORWAY, one(3)), 0, 800)]);
    const at = (e: number) => edgesAt(of(net, e < 0 ? -800 : 0), e);
    let last = at(-799)[1];
    for (let e = -795; e < 799; e += 5) {
      const [left, right] = at(e);
      assert.ok(Math.abs(left - 0.5) < 0.06, `the inner edge at ${e}: ${left}`);
      assert.ok(right <= last + 0.02 && last - right < 0.45, `the outer edge at ${e}: ${last} to ${right}`);
      last = right;
    }
    assert.ok(Math.abs(at(-700)[1] + 10.5) < 0.05 && Math.abs(at(700)[1] + 14) < 0.05);
  });

  it('a carriageway of a divided street does the same where the survey measured it, and nothing changes without the survey', () => {
    const street = (from: number, to: number, width?: number): RoadLine => {
      const c = classed({ objektart: '6m Strasse', belagsart: 'Hart', kunstbaute: 'Keine', richtungsgetrennt: 'Wahr' });
      return { ...line(c, from, to), ...(width ? { width, classWidth: c.width, widthSource: 'measured' as const } : {}) };
    };
    const net = build([street(-300, 0, 7), street(0, 300, 9)]);
    const at = (e: number) => edgesAt(of(net, e < 0 ? -300 : 0), e);
    let last = at(-299)[1];
    for (let e = -297; e < 299; e += 2) {
      const [left, right] = at(e);
      assert.ok(Math.abs(left) < 0.06, `the inner edge at ${e}: ${left}`);
      assert.ok(right <= last + 0.02 && last - right < 0.25, `the outer edge at ${e}: ${last} to ${right}`);
      last = right;
    }
    assert.ok(Math.abs(at(-100)[1] + 7) < 0.05 && Math.abs(at(100)[1] + 9) < 0.05);
    const wide = { ...street(0, 300), width: 9 };
    assert.ok(build([street(-300, 0), wide]).lines.every((l) => !l.widening));
  });

  it('a bridge keeps one width, so the change is beside it', () => {
    const deck = { ...line(classed(MOTORWAY, one(2)), 0, 300), carried: true };
    const net = build([line(classed(MOTORWAY, one(2)), -800, 0), deck, line(classed(MOTORWAY, one(3)), 300, 900)]);
    const [bridge, after] = [net.lines.find((l) => l.carried)!, of(net, 300)];
    assert.equal(bridge.widening, undefined);
    assert.ok(Math.abs(after.hw + wideningAt(after, 0) - bridge.hw) < 0.01, 'the next road begins as wide as the bridge');
    assert.ok(Math.abs(wideningAt(after, after.length)) < 1e-9);
  });

  describe('a deck that is wider than the road after it', () => {
    const piece = (width: number, from: number, to: number, over: Partial<RoadLine> = {}): RoadLine => ({ ...line({ ...classed({}), width }, from, to), carried: true, ...over });
    const deckOf = (net: { lines: NetLine[] }): NetLine => net.lines.find((l) => l.carried && l.hw === 5.5)!;

    it('gets narrower over the 40 m before its end, 20 m for each metre of an edge', () => {
      for (const carried of [true, false]) {
        const net = build([piece(11, 0, 100), piece(7, 100, 200, { carried })]);
        const by = [0, 59, 80, 100].map((s) => wideningAt(deckOf(net), s));
        assert.ok([0, 0, -1, -2].every((want, i) => Math.abs(by[i]! - want) < 0.02), `${by}`);
        assert.equal(of(net, 100).widening, undefined, 'the narrower one keeps its width');
      }
    });

    it('in whichever direction its line runs, and across the pieces of the deck', () => {
      const back = (l: RoadLine): RoadLine => ({ ...l, points: [...l.points.slice(3), ...l.points.slice(0, 3)] });
      const net = build([piece(11, 0, 80), back(piece(11, 80, 100)), piece(7, 100, 200)]);
      const last = net.lines.find((l) => l.carried && l.length < 21)!;
      assert.ok(Math.abs(wideningAt(last, 0) + 2) < 0.01 && Math.abs(wideningAt(last, 20) + 1) < 0.01);
      assert.ok(Math.abs(wideningAt(of(net, 0), 80) + 1) < 0.01);
    });

    it('keeps its width for 5 m beside a tunnel or a junction', () => {
      const tunnel = build([piece(11, -100, 0, { carried: false, tunnel: true }), piece(11, 0, 25), piece(7, 25, 100)]);
      const crossing = build([piece(11, -100, 0), { ...piece(11, 0, 0), points: [E, N, 500, E, N + 80, 500] }, piece(11, 0, 25), piece(7, 25, 100)]);
      for (const [net, from] of [[tunnel, 0], [crossing, 0]] as const) {
        const deck = net.lines.find((l) => l.carried && l.hw === 5.5 && Math.abs(l.length - 25) < 0.01)!;
        const free = deck.trim[from] + 5;
        assert.ok(Math.abs(wideningAt(deck, deck.trim[from])) < 1e-9 && Math.abs(wideningAt(deck, free - 0.5)) < 0.05, `${wideningAt(deck, free - 0.5)}`);
        assert.ok(Math.abs(wideningAt(deck, 25) + 2) < 0.01);
      }
    });

    it('also with a crumb of another width between the two, as a cut at a border leaves one', () => {
      const net = build([piece(14, 0, 100), piece(11, 100, 100.2), piece(7, 100.2, 200)]);
      const reach = (from: number, s: number): number => of(net, from).hw + wideningAt(of(net, from), s);
      assert.ok(Math.abs(reach(0, 30) - 7) < 0.02 && Math.abs(reach(0, 65) - 5.25) < 0.05, `${reach(0, 30)} ${reach(0, 65)}`);
      for (const at of [reach(0, 100), reach(100, 0), reach(100, 0.2)]) assert.ok(Math.abs(at - 3.5) < 0.01, `${at}`);
    });

    it('but not for a path', () => {
      assert.equal(deckOf(build([piece(11, 0, 100), piece(2, 100, 200)])).widening, undefined);
    });
  });

  it('a change right before a bridge after a long road (its node can lie a rounding error past the end of the taper)', () => {
    for (let k = 0; k < 60; k++) {
      const lengths = [650 + k * 1.313, 727.7 + k * 1.313, 805.4 + k * 1.313];
      const piece = (length: number, i: number, hw: number, carried: boolean) => ({ kind: 'Autobahn', surface: 'paved', hw, length, carried, nodes: [i, i + 1], trim: [0, 0], lanes: [2, 0] });
      const lines = [...lengths.map((l, i) => piece(l, i, 5.5, false)), piece(90, 3, 7.25, true)] as unknown as NetLine[];
      const nodes = [0, 1, 2, 3, 4].map((n) => ({ kind: n % 4 ? 'join' : 'end', ends: [...(n ? [{ line: n - 1, atStart: false }] : []), ...(n < 4 ? [{ line: n, atStart: true }] : [])] }));
      assert.deepEqual(taperLanes({ lines, nodes } as unknown as Parameters<typeof taperLanes>[0]), { tapers: 1, steps: 0 });
      assert.ok(Math.abs(wideningAt(lines[2]!, lengths[2]!) - 1.75) < 1e-9);
    }
  });

  it('also where only a width is mapped, without lanes', () => {
    const { lines } = build([line(classed({}), -300, 0), line(classed({}, { width: 10 }), 0, 300)]);
    const [narrow, wide] = [lines.find((l) => l.hw === 3.5)!, lines.find((l) => l.hw === 5)!];
    assert.deepEqual([narrow.lanes, wide.lanes], [undefined, undefined]);
    assert.ok(Math.abs(3.5 + wideningAt(narrow, narrow.length) - 5 - wideningAt(wide, 0)) < 0.01, 'one width at their node');
    assert.ok(Math.abs(wideningAt(narrow, 0)) < 1e-9 && Math.abs(wideningAt(wide, wide.length)) < 1e-9);
  });

  it('without lanes nothing is widened, and the mesh is the same byte for byte', () => {
    const lines = () => [line(classed(MOTORWAY), -800, 0), line(classed({ ...MOTORWAY, objektart: 'Autostrasse' }), 0, 800)];
    const net = build(lines());
    assert.deepEqual(taperLanes(net), { tapers: 0, steps: 0 });
    assert.ok(net.lines.every((l) => !l.widening && !l.lanes));
    const origin = { e0: E, n0: N };
    const two = lines().map((l) => ({ ...l, lanes: undefined }));
    assert.deepEqual(roadMesh(net, area, origin).mesh, roadMesh(build(two as unknown as RoadLine[]), area, origin).mesh);
  });

  it('the mesh carries the lanes in its style code', () => {
    const codes = (lanes: number): number[] => {
      const { mesh } = roadMesh(build([line(classed(MOTORWAY, one(lanes)), -300, 300)]), area, { e0: E, n0: N });
      return [...new Set(mesh.uvs2.filter((_, i) => i % 2 === 1))].map((c) => Math.floor(c / ROAD_LANES_CODE));
    };
    assert.deepEqual([codes(2).every((c) => c === 0), codes(3).includes(3)], [true, true]);
  });

  it('the road lines say how many lanes are painted, and where the width and the road come from', () => {
    const said = (l: Omit<RoadLine, 'points'>) => {
      const { file } = roadCentrelines(build([line(l, -300, 300)]), area, { e0: E, n0: N });
      const { lanes, widthSource, source, width } = file.lines[0]!;
      return { file: file.source, lanes, widthSource, source, width };
    };
    const plain = { file: 'swisstopo', lanes: undefined, widthSource: undefined, source: undefined };
    assert.deepEqual(said(classed({})), { ...plain, width: 7 });
    assert.deepEqual(said(classed(MOTORWAY, one(3))), { ...plain, lanes: [3, 0], widthSource: 'osm', width: 14.5 });
    assert.deepEqual(said(classed({}, { lanes: 2 }, 7.4)), { ...plain, lanes: [1, 1], widthSource: 'survey', width: 7.4 });
    assert.deepEqual(said({ ...classed({}), osm: true }), { ...plain, source: 'osm', width: 7 });
  });
});
