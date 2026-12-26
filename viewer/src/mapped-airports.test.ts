import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { describe, it } from 'node:test';
import { BoxGeometry, Vector3 } from 'three';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { AirportGround } from './airport-ground.ts';
import { holdingLines, runwayMarks, taxiLines, type Mark } from './airport-markings.ts';
import { MappedAirports, placeOfAirport, runwayPlaces, type AirportWorld } from './mapped-airports.ts';
import { toWorld } from './object-plot.ts';
import { HeightField } from './world-package.ts';

// an invented airport: x east, z south. The runway runs from south to north.
const runway = (more: Partial<MapObject> = {}): MapObject => ({ kind: 'runway', osm: 'w1', x: 0, z: 0, heading: 0, length: 2600, width: 45, surface: 'asphalt', names: ['36', '18'], displaced: [0, 0], stopway: [0, 0], ...more });
const boxOf = (m: Mark) => {
  const [xs, zs] = [m.shape.map((p) => p[0]), m.shape.map((p) => p[1])];
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
};
const boxes = (o: MapObject) => runwayMarks(o).map(boxOf);
/** The bars of the threshold at the first end, which is in the south. */
const bars = (o: MapObject) => boxes(o).filter((b) => Math.abs(b.z1 - (o.length! / 2 - o.displaced![0] - 6)) < 0.01 && Math.abs(b.z1 - b.z0 - 30) < 0.01 && b.x1 - b.x0 < 2);
const area = (m: Mark): number => m.shape.reduce((s, p, i) => s + p[0] * m.shape[(i + 1) % m.shape.length]![1] - m.shape[(i + 1) % m.shape.length]![0] * p[1], 0) / 2;

describe('the paint of a runway', () => {
  it('has as many bars at the threshold as its width asks for', () => {
    for (const [width, n] of [[18, 4], [23, 6], [30, 8], [45, 12], [60, 16]] as const) assert.equal(bars(runway({ width })).length, n, `${width} m`);
    assert.equal(bars(runway({ width: 12 })).length, 0);
  });

  it('stays on the paving, and all shapes are convex with a size', () => {
    for (const o of [runway(), runway({ width: 18, length: 700, names: ['08L', '26R'] }), runway({ displaced: [450, 60] }), runway({ surface: 'grass', width: 30, length: 700 })])
      for (const m of runwayMarks(o)) {
        const b = boxOf(m);
        assert.ok(b.x0 >= -o.width! / 2 - 0.01 && b.x1 <= o.width! / 2 + 0.01 && b.z0 >= -o.length! / 2 - 0.01 && b.z1 <= o.length! / 2 + 0.01, JSON.stringify(b));
        assert.ok(Math.abs(area(m)) > 0.05, JSON.stringify(m.shape));
        const turns = m.shape.map((p, i) => {
          const [q, r] = [m.shape[(i + 1) % m.shape.length]!, m.shape[(i + 2) % m.shape.length]!];
          return Math.sign(Math.round(((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0])) * 1e6));
        });
        assert.ok(!turns.includes(1) || !turns.includes(-1), `not convex: ${JSON.stringify(m.shape)}`);
      }
  });

  it('is the same from both ends, but for the names', () => {
    const marks = boxes(runway({ names: ['', ''] })).map((b) => [b.x0, b.x1, b.z0, b.z1].map((v) => Math.sign(v) * Math.round(Math.abs(v) * 10 + 1e-6) || 0));
    const turned = marks.map(([x0, x1, z0, z1]) => [-x1! || 0, -x0! || 0, -z1! || 0, -z0! || 0].join());
    assert.deepEqual(turned.sort(), marks.map((m) => m.join()).sort());
  });

  it('has the number at the end where one lands, readable from there, and the letter before it', () => {
    /** The marks between the bars and the centre line at the first end. */
    const names = (names: [string, string]) => boxes(runway({ names })).filter((b) => b.z1 < 1300 - 37 && b.z0 > 1300 - 90 && b.x0 > -20 && b.x1 < 20);
    // a 1 is narrow, so 11 is less wide than 00; the first digit is on the left for one who looks north
    const [one, four] = [names(['14', '32']).filter((b) => b.x1 < 0), names(['41', '23']).filter((b) => b.x1 < 0)];
    assert.ok(one.length < four.length);
    const [plain, letter] = [names(['14', '32']), names(['14L', '32R'])];
    const near = (list: typeof plain) => Math.max(...list.map((b) => b.z1));
    const middle = letter.filter((b) => b.x0 < 0 && b.x1 > 0);
    assert.equal(near(plain), near(letter));
    assert.ok(middle.length && Math.min(...middle.map((b) => b.z0)) > Math.max(...letter.filter((b) => !middle.includes(b) && b.x0 > 3).map((b) => b.z1)), 'the letter is nearer to the threshold');
  });

  it('begins the landing marks at a displaced threshold, with arrows before it', () => {
    const o = runway({ displaced: [300, 0] });
    assert.equal(bars(o).length, 12);
    const line = boxes(o).filter((b) => b.x1 - b.x0 > 40);
    assert.deepEqual(line.map((b) => Math.round(b.z0)), [1000]);
    assert.ok(boxes(o).filter((b) => b.z0 > 1005 && b.x0 > -3 && b.x1 < 3).length >= 10);
  });

  it('has yellow arrows on a stopway, which is beyond the end', () => {
    const marks = runwayMarks(runway({ stopway: [100, 0] }));
    const beyond = marks.filter((m) => boxOf(m).z1 > 1301);
    assert.ok(beyond.length >= 4 && beyond.every((m) => m.colour[2] < 0.1));
    assert.ok(Math.max(...beyond.map((m) => boxOf(m).z1)) < 1402);
  });

  it('leaves the place free where a longer runway crosses', () => {
    // from 100 to 160 m ahead of the middle, which is north
    const free = boxes(runway({ gaps: [[100, 160]] })).filter((b) => b.z0 < -100.01 && b.z1 > -159.99);
    assert.deepEqual(free, []);
    const sides = boxes(runway({ gaps: [[100, 160]] })).filter((b) => b.x1 > 22.4).reduce((s, b) => s + b.z1 - b.z0, 0);
    assert.ok(Math.abs(sides - 2540) < 0.1, 'the side lines go on beside it');
  });

  it('of grass has corners and marks along the edges, and nothing else but the names', () => {
    const marks = runwayMarks(runway({ surface: 'grass', width: 30, length: 600, names: ['', ''] }));
    assert.equal(marks.length, 8 + 2 * 9);
    assert.ok(marks.every((m) => Math.max(...m.shape.map((p) => Math.abs(p[0]))) === 15));
  });
});

describe('the yellow lines', () => {
  it('are a third of a metre wide along their points', () => {
    const lines = taxiLines([[0, 0, 10, 0, 10, 10], [5, 5]]);
    assert.equal(lines.length, 2);
    assert.ok(Math.abs(Math.abs(area({ shape: lines[0]!.ring, colour: [0, 0, 0] })) - 3) < 1e-9);
  });

  it('of a place to hold: full lines first, the broken ones on the side of the runway', () => {
    const lines = holdingLines(20, 'runway');
    const wide = (a: (typeof lines)[number]) => a.ring[1]![0] - a.ring[0]![0];
    assert.deepEqual(lines.filter((a) => wide(a) === 20).map((a) => a.ring[0]![1] > 0), [true, true]);
    assert.ok(lines.filter((a) => wide(a) < 20).every((a) => a.ring[2]![1] < 0));
    assert.ok(holdingLines(20, 'ils').length > 4);
    assert.ok(holdingLines(20, 'intermediate').every((a) => wide(a) < 1.1));
  });
});

describe('the paved ground', () => {
  const paving: MapObject = { kind: 'paving', x: 300, z: 300, paths: [[-100, -100, 100, -100, 100, 100, -100, 100], [-10, -10, 10, -10, 10, 10, -10, 10]] };
  it('is there while its tile is loaded, without its holes', () => {
    const g = new AirportGround();
    assert.equal(g.pavedAt(210, 210), false);
    g.addTile('a', [paving, { kind: 'bench', x: 0, z: 0 }]);
    assert.deepEqual([[210, 210], [300, 300], [195, 300], [399, 201]].map(([x, z]) => g.pavedAt(x!, z!)), [true, false, false, true]);
    assert.deepEqual([g.objects.length, g.version], [0, 1]);
    g.addTile('b', [{ kind: 'bench', x: 0, z: 0 }]);
    assert.equal(g.version, 1);
    g.removeTile('a');
    assert.deepEqual([g.pavedAt(210, 210), g.version], [false, 2]);
  });
});

describe('what is drawn of an airport', () => {
  const field = new HeightField(-2048, -2048, 64, 64, 64, new Float32Array(65 * 65));
  const world = (airports: AirportGround): AirportWorld => ({ airports, drawnGround: () => [{ id: 'a', heights: field }], drawnVersion: 1, terrainHeightAt: (x, z) => field.at(x, z) });
  const settle = (m: MappedAirports, w: AirportWorld, eye = new Vector3(0, 10, 0)) => {
    do m.update([eye], w);
    while (m.scene.count.waiting);
    return m.scene.count;
  };
  const models = { small: new BoxGeometry(), medium: new BoxGeometry(), large: new BoxGeometry() };

  it('cuts a runway into pieces that hold all its marks', () => {
    const o = runway({ heading: Math.PI / 2, stopway: [100, 0] });
    const places = runwayPlaces(o);
    assert.equal(places.length, 10);
    assert.equal(places.reduce((s, p) => s + p.parts().ground!.length, 0), runwayMarks(o).length);
    for (const p of places) for (const a of p.parts().ground!) for (const [x, z] of a.ring) assert.ok(Math.abs(x) <= p.plot.size[0] / 2 + 0.01 && Math.abs(z) <= p.plot.size[1] / 2 + 0.01);
    // the first end, with the stopway, is in the west
    const [x, z] = toWorld(places.at(-1)!.plot, 0, 0);
    assert.ok(x < -1000 && Math.abs(z) < 1e-6);
    assert.ok(runwayPlaces(runway({ surface: 'grass' })).every((p) => p.bare === 0 && p.parts().ground!.some((a) => !a.line)));
  });

  it('draws a runway of two tiles once, and keeps it while one of them is there', () => {
    const g = new AirportGround();
    g.addTile('a', [runway()]);
    g.addTile('b', [runway(), { kind: 'taxi-lines', osm: 'w2', x: 0, z: 0, paths: [[0, 0, 30, 0]] }, { kind: 'holding-line', osm: 'n1', x: 0, z: 50, heading: 0, width: 20, holding: 'runway' }]);
    const m = new MappedAirports(() => {}, async () => models);
    const count = settle(m, world(g));
    assert.deepEqual([count.objects, count.lines > 5], [12, true]);
    const meshes = new Set(m.scene.root.children);
    g.removeTile('b');
    assert.equal(settle(m, world(g)).objects, 10);
    assert.ok(m.scene.root.children.every((c) => meshes.has(c)));
    g.removeTile('a');
    assert.equal(settle(m, world(g)).objects, 0);
    m.dispose();
  });

  it('asks for the models of the aircraft only when there is one, and draws nothing of them without the file', async () => {
    let asked = 0;
    const load = async () => (asked++, models);
    const m = new MappedAirports(() => {}, load);
    const g = new AirportGround();
    g.addTile('a', [runway()]);
    settle(m, world(g));
    assert.equal(asked, 0);
    g.addTile('b', [{ kind: 'aircraft', osm: 'w3', x: 800, z: 0, heading: 1, size: 'medium' }, { kind: 'aircraft', osm: 'w4', x: 800, z: 100, heading: 1, size: 'small' }, { kind: 'aircraft', osm: 'w5', x: 0, z: 100, heading: 1, size: 'giant' as never }]);
    assert.equal(settle(m, world(g)).standing, 0);
    await new Promise((r) => setTimeout(r));
    // the small one is too far away
    assert.deepEqual([asked, settle(m, world(g)).standing, settle(m, world(g), new Vector3(500, 10, 0)).standing], [1, 1, 2]);
    const none = new MappedAirports(() => {}, async () => Promise.reject(new Error('404')));
    settle(none, world(g));
    await new Promise((r) => setTimeout(r));
    assert.equal(settle(none, world(g)).standing, 0);
    m.dispose();
    none.dispose();
  });

  it('draws a boarding bridge from the door to the gate, and bridges of one length as one shape', () => {
    const bridge = (more: Partial<MapObject> = {}): MapObject => ({ kind: 'boarding-bridge', osm: 'w3', x: 100, z: 50, heading: Math.PI / 2, length: 20.3, size: 'medium', ...more });
    const place = placeOfAirport(bridge())!;
    // to the east: the cab is at the door in the west
    assert.deepEqual(toWorld(place.plot, 0, 10.15).map((v) => Math.round(v * 100) / 100), [100, 50]);
    const [part] = place.parts().standing!;
    part!.geometry.computeBoundingBox();
    const { min, max } = part!.geometry.boundingBox!;
    assert.ok(min.y < 0 && max.y > 6 && max.y < 8 && Math.abs(max.z - 10.25) < 0.1, JSON.stringify([min, max]));
    assert.equal(placeOfAirport(bridge({ length: 19.8 }))!.parts().standing![0]!.geometry, part!.geometry);
    assert.notEqual(placeOfAirport(bridge({ size: 'large' }))!.parts().standing![0]!.geometry, part!.geometry);
    for (const o of [bridge({ length: undefined }), bridge({ size: 'small' })]) assert.equal(placeOfAirport(o), undefined);
  });

  it('ignores what it does not know', () => {
    assert.equal(placeOfAirport({ kind: 'paving', x: 0, z: 0, paths: [[0, 0, 1, 0, 1, 1]] }), undefined);
    assert.equal(placeOfAirport({ kind: 'aircraft', x: 0, z: 0, size: 'small' }), undefined);
    assert.deepEqual(runwayPlaces({ kind: 'runway', x: 0, z: 0 }), []);
    assert.ok(existsSync(new URL('../public/models/aircraft.glb', import.meta.url)));
  });
});
