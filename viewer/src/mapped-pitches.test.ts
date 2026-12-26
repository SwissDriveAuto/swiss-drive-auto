import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { MappedPitches, placeOfPitch, type PitchWorld } from './mapped-pitches.ts';
import type { PlacedObject } from './object-doc.ts';
import { drape } from './object-drape.ts';
import { toWorld } from './object-plot.ts';
import { ObjectScene } from './object-scene.ts';
import { HeightField } from './world-package.ts';

// an invented village: x east, z south
const pitch = (more: Partial<MapObject> = {}): MapObject => ({ kind: 'pitch', osm: 'w1', x: 16, z: 16, heading: 0, length: 20, width: 12, sports: ['soccer'], surface: 'grass', ...more });
const colours = (o: MapObject): string[] => [...new Set((placeOfPitch(o)?.parts().ground ?? []).filter((a) => !a.line).map((a) => a.colour.join()))];

describe('what is drawn of a mapped pitch', () => {
  it('is the football pitch of the object designer, along its heading', () => {
    const p = placeOfPitch(pitch({ heading: Math.PI / 2 }))!;
    assert.deepEqual([p.plot.size, p.bare], [[12, 20], 1.5]);
    // the one goal is east of the middle, the other west
    const goals = p.parts().standing![0]!.feet.map((f) => toWorld(p.plot, f.x, f.z).map(Math.round));
    assert.deepEqual(goals.sort((a, b) => a[0]! - b[0]!), [[6, 16], [26, 16]]);
  });

  it('shows what the pitch is made of: only cut grass has stripes, and without a surface there are only lines', () => {
    const [grass, artificial, asphalt] = (['grass', 'artificial', 'asphalt'] as const).map((surface) => colours(pitch({ surface })));
    assert.equal(new Set([grass, artificial, asphalt].map(String)).size, 3);
    const stripes = (o: MapObject): number => placeOfPitch(o)!.parts().ground!.filter((a) => a.stripes).length;
    assert.deepEqual([stripes(pitch()), stripes(pitch({ surface: 'artificial' }))], [1, 0]);
    const { surface: _, ...unknown } = pitch();
    assert.deepEqual([colours(unknown), placeOfPitch(unknown)!.bare, placeOfPitch(unknown)!.parts().ground!.length > 50], [[], undefined, true]);
    assert.deepEqual(colours(pitch({ surface: 'moss' as never })), []);
  });

  it('is only the surface without a sport or without a place for lines, and nothing when that is unknown too', () => {
    const { length: _l, width: _w, ...area } = pitch({ outline: [[0, 0], [10, 0], [10, 5], [5, 5], [5, 10], [0, 10]] });
    const parts = placeOfPitch(area)!.parts();
    assert.deepEqual([parts.standing, parts.ground!.length, parts.ground!.some((a) => a.line)], [undefined, 4, false]);
    const { sports: _s, ...plain } = pitch({ surface: 'clay' });
    assert.deepEqual([placeOfPitch(plain)!.parts().ground!.length, placeOfPitch(plain)!.parts().standing], [1, undefined]);
    const { surface: _, ...bare } = plain;
    assert.equal(placeOfPitch(bare), undefined);
    // a sport that this viewer does not draw; a large one is a piece of land
    const other = placeOfPitch(pitch({ sports: ['quidditch'], surface: 'sand' }))!.parts();
    assert.deepEqual([other.ground!.length, other.standing], [1, undefined]);
    assert.equal(placeOfPitch(pitch({ sports: ['quidditch'], surface: undefined as never })), undefined);
    assert.equal(placeOfPitch(pitch({ sports: ['shooting'], length: 300 })), undefined);
  });
});

describe('a court of the map', () => {
  const parts = (sports: string[], more: Partial<MapObject> = {}) => placeOfPitch(pitch({ sports, surface: 'asphalt', length: 28, width: 15, border: 1.5, ...more }))!.parts();
  /** How many of each thing stand there, by their height above the ground. */
  const things = (p: ReturnType<typeof parts>): string[] =>
    (p.standing ?? []).filter((s) => s.material === 'solid').map(({ geometry, feet }) => {
      geometry.computeBoundingBox();
      return `${feet.length} × ${geometry.boundingBox!.max.y.toFixed(1)}`;
    }).sort();
  const [BASKET, GOAL, TENNIS, VOLLEY] = ['4.0', '2.1', '1.1', '2.5'];
  const colours = (p: ReturnType<typeof parts>): number => new Set(p.ground!.filter((a) => a.line).map((a) => a.colour.join())).size;
  /** From the first to the last line, across and along. */
  const reach = (p: ReturnType<typeof parts>): number[] => [0, 1].map((i) => {
    const v = p.ground!.filter((a) => a.line).flatMap((a) => a.ring.map((q) => q[i]!));
    return Math.round((Math.max(...v) - Math.min(...v)) * 100) / 100;
  });

  it('has the lines and the equipment of all its sports', () => {
    assert.deepEqual(things(parts(['basketball'])), [`2 × ${BASKET}`]);
    assert.deepEqual(things(parts(['multi'])), [`2 × ${GOAL}`, `2 × ${BASKET}`]);
    assert.deepEqual(things(parts(['soccer', 'basketball', 'volleyball'])), [`1 × ${VOLLEY}`, `2 × ${GOAL}`, `2 × ${BASKET}`]);
    assert.deepEqual([colours(parts(['basketball'])), colours(parts(['multi']))], [1, 2]);
    // on a lawn nobody knows which sports these are
    assert.deepEqual([things(parts(['multi'], { surface: 'grass' })), parts(['multi'], { surface: 'grass' }).ground!.length], [[], 1]);
  });

  it('has a floor that goes on beyond the lines, or none without a surface', () => {
    const floor = parts(['basketball']).ground![0]!;
    assert.deepEqual([floor.line, Math.max(...floor.ring.map((p) => p[0])), Math.max(...floor.ring.map((p) => p[1]))], [undefined, 9, 15.5]);
    assert.ok(parts(['basketball'], { surface: undefined as never }).ground!.every((a) => a.line));
  });

  it('for basketball: the size of the rules at most, two across a large place, one basket on a small one, and as many as are mapped', () => {
    assert.deepEqual([reach(parts(['basketball'])), reach(parts(['basketball'], { length: 24, width: 13 })), reach(parts(['basketball'], { length: 29.5, width: 17 }))], [[15, 28], [13, 24], [15, 28]]);
    const large = parts(['basketball'], { length: 40, width: 24 });
    assert.deepEqual(things(large), [`4 × ${BASKET}`]);
    // the baskets stand at the long sides
    assert.deepEqual([...new Set(large.standing![0]!.feet.map((f) => Math.abs(f.x)))], [12]);
    assert.deepEqual(things(parts(['basketball'], { length: 40, width: 24, hoops: 2 })), [`2 × ${BASKET}`]);
    assert.deepEqual([12, 14].map((length) => things(parts(['basketball'], { length, width: 11 }))), [[`1 × ${BASKET}`], [`1 × ${BASKET}`]]);
    assert.deepEqual([things(parts(['basketball'], { hoops: 1 })), things(parts(['basketball'], { hoops: 0 }))], [[`1 × ${BASKET}`], []]);
  });

  it('for tennis and beach volleyball: the size of the rules, several side by side, and a smaller one where there is no room', () => {
    const tennis = (length: number, width: number) => parts(['tennis'], { surface: 'clay', length, width });
    assert.deepEqual([reach(tennis(23.77, 10.97)), things(tennis(23.77, 10.97))], [[10.97, 23.77], [`1 × ${TENNIS}`]]);
    assert.deepEqual([reach(tennis(34, 16)), things(tennis(33, 31)), things(tennis(50, 34))], [[10.97, 23.77], [`2 × ${TENNIS}`], [`3 × ${TENNIS}`]]);
    assert.deepEqual([reach(tennis(23.8, 8.23)), reach(tennis(14, 7))], [[8.23, 23.77], [6.46, 14]]);
    assert.equal(things(tennis(5, 3)).length, 0);
    const beach = (length: number, width: number) => things(parts(['beachvolleyball'], { surface: 'sand', length, width }));
    assert.deepEqual([beach(16, 8), beach(24, 21), beach(41, 22)], [[`1 × ${VOLLEY}`], [`2 × ${VOLLEY}`], [`4 × ${VOLLEY}`]]);
    assert.deepEqual(things(parts(['volleyball'], { surface: 'sand', length: 18, width: 9 })), things(parts(['beachvolleyball'], { surface: 'sand', length: 18, width: 9 })));
  });

  it('for handball: 40 × 20 m in the middle of a larger place, with its two goals', () => {
    const p = parts(['handball'], { length: 44, width: 26 });
    assert.deepEqual([reach(p), things(p)], [[20, 40], [`2 × ${GOAL}`]]);
    // the goals look at each other
    assert.deepEqual(p.standing![0]!.feet.map((f) => [f.z, f.turn]), [[-20, 180], [20, 0]]);
  });

  it('has a fence only as an object of its own, along its line', () => {
    const fence = placeOfPitch({ kind: 'pitch-fence', x: 0, z: 0, height: 4, paths: [[-15, -8, 15, -8, 15, 8]] })!;
    const [posts, net] = fence.parts().standing!;
    assert.deepEqual([posts!.feet.length, net!.material, posts!.feet[0]!.z, posts!.feet.at(-1)!.x], [16, 'net', -8, 15]);
    assert.equal(placeOfPitch({ kind: 'pitch-fence', x: 0, z: 0, height: 4, paths: [] }), undefined);
  });
});

describe('rinks, skateparks and running tracks of the map', () => {
  const parts = (more: Partial<MapObject>) => placeOfPitch(pitch({ surface: 'asphalt', length: 40, width: 20, border: 0, ...more }))!.parts();
  type Parts = ReturnType<typeof parts>;
  const feet = (p: Parts) => (p.standing ?? []).flatMap((s) => s.feet);

  it('a rink has boards all round with round corners, and two goals that look at each other', () => {
    const p = parts({ sports: ['ice_hockey'] });
    const [boards, goals] = [p.standing![0]!.feet, p.standing![1]!.feet];
    assert.deepEqual([Math.max(...boards.map((f) => f.x)), Math.max(...boards.map((f) => f.z))].map(Math.round), [10, 20]);
    // none in the corner of the rectangle, and no gap
    assert.ok(boards.every((f) => Math.hypot(Math.abs(f.x) - 10, Math.abs(f.z) - 20) > 1.5));
    assert.ok(boards.every((f) => boards.some((g) => g !== f && Math.hypot(f.x - g.x, f.z - g.z) < 2.1)));
    assert.deepEqual(goals.map((f) => [Math.sign(f.z), f.turn]), [[-1, 180], [1, 0]]);
    // the floor and the lines stay within the boards
    for (const a of p.ground!) for (const [x, z] of a.ring) assert.ok(Math.abs(x) <= 10.01 && Math.abs(z) <= 20.01 && Math.hypot(Math.abs(x) - 10, Math.abs(z) - 20) > 1.5, `${x},${z}`);
  });

  it('a skatepark has the same ramps every time, all within its outline, and none on a lawn', () => {
    const outline: [number, number][] = [[-10, -20], [10, -20], [10, 5], [0, 20], [-10, 20]];
    const park = (more: Partial<MapObject> = {}) => {
      const { length: _, width: __, ...o } = pitch({ sports: ['skateboard'], surface: 'concrete', outline, ...more });
      return placeOfPitch(o)!.parts();
    };
    assert.ok(feet(park()).length >= 3);
    assert.deepEqual(feet(park()), feet(park()));
    const seen = new Set(Array.from({ length: 8 }, (_, i) => JSON.stringify(feet(park({ osm: `w${i + 1}` })))));
    assert.ok(seen.size > 4, 'another place has others');
    for (const { x, z } of feet(park())) assert.ok(Math.abs(x) < 9.5 && Math.abs(z) < 19 && (z < 5 || x < 10 - ((z - 5) * 10) / 15), `${x},${z}`);
    assert.equal(feet(park({ surface: 'grass' })).length, 0);
    // a free shape is mostly a bowl
    assert.equal(feet(park({ outline: [[-10, -20], [10, -20], [10, -12], [-2, -12], [-2, 20], [-10, 20]] })).length, 0);
    assert.equal(feet(parts({ sports: ['skateboard'], length: 8, width: 5 })).length, 0);
  });

  const outer = [-30, -60, 30, -60, 30, 60, -30, 60];
  const hole = [-24, -54, 24, -54, 24, 54, -24, 54];
  const ring = (more: Partial<MapObject> = {}): MapObject => ({ kind: 'running-track', osm: 'r1', x: 16, z: 16, heading: 0, length: 120, width: 60, round: true, lanes: 4, surface: 'tartan', paths: [outer, hole], ...more });

  it('a running track lies under all others, on its mapped ground, with one line more than lanes', () => {
    const { ground } = placeOfPitch(ring())!.parts();
    assert.ok(ground!.every((a) => a.under));
    const area = (r: readonly (readonly [number, number])[]) => Math.abs(r.reduce((s, [x, z], i) => { const [a, b] = r[(i + 1) % r.length]!; return s + x * b - a * z; }, 0)) / 2;
    assert.equal(Math.round(ground!.filter((a) => !a.line).reduce((s, a) => s + area(a.ring), 0)), 60 * 120 - 48 * 108);
    /** Where the lines cross the x axis on the right. */
    const across = (o: MapObject) => [...new Set(placeOfPitch(o)!.parts().ground!.filter((a) => a.line && a.ring.some((q) => q[1] > 0) && a.ring.some((q) => q[1] < 0) && a.ring[0]![0] > 0).map((a) => Math.max(...a.ring.map((q) => q[0])).toFixed(1)))];
    assert.deepEqual(across(ring()).length, 5);
    assert.equal(placeOfPitch(ring({ round: undefined as never, paths: undefined as never, width: 5, length: 100 }))!.parts().ground!.filter((a) => a.line).length, 5);
  });

  it('a running track keeps the grass off only where its ground is', () => {
    const p = placeOfPitch(ring())!;
    assert.deepEqual([p.on!(27, 0), p.on!(0, 0), p.on!(27, 57), p.on!(31, 0)], [true, false, true, false]);
    const { paths: _, ...line } = ring();
    const q = placeOfPitch(line)!;
    assert.deepEqual([q.on!(27, 0), q.on!(0, 0), q.on!(29, 59)], [true, false, false]);
  });
});

describe('the stripes of a mower', () => {
  it('begin at the edge and run across the length', () => {
    const d = drape([{ ring: [[2, 2], [30, 2], [30, 30], [2, 30]], colour: [0, 1, 0], stripes: [0, 0.25, -0.5] }], [new HeightField(0, 0, 2, 2, 16, new Float32Array(17 * 17))], 0, 0, { area: 0, line: 0 });
    for (let i = 0; i < d.position.length / 3; i++) assert.ok(Math.abs(d.paint[2 * i + 1]! - (d.position[3 * i + 2]! / 4 - 0.5)) < 1e-5);
  });
});

describe('what lies under the others', () => {
  it('is lower and has its own level, its lines too', () => {
    const square = [[2, 2], [6, 2], [6, 6], [2, 6]] as const;
    const at = (more: { under?: boolean; line?: boolean }) => {
      const d = drape([{ ring: square, colour: [1, 0, 0], ...more }], [new HeightField(0, 0, 2, 2, 16, new Float32Array(17 * 17))], 0, 0, { under: 1, underLine: 2, area: 3, line: 4 });
      return [d.position[1], d.paint[0]];
    };
    assert.deepEqual([at({ under: true }), at({ under: true, line: true }), at({}), at({ line: true })], [[1, -1], [2, -0.5], [3, 0], [4, 1]]);
  });
});

describe('mapped pitches among the placed objects', () => {
  const field = new HeightField(0, 0, 2, 2, 32, new Float32Array(33 * 33));
  const world = (pitches: MapObject[], pitchesVersion: number): PitchWorld => ({ pitches, pitchesVersion, drawnGround: () => [{ id: 'a', heights: field }], drawnVersion: 1, terrainHeightAt: (x, z) => field.at(x, z) });
  const eye = new Vector3(16, 10, 16);
  const draw = (m: MappedPitches, w: PitchWorld, placed?: ObjectScene): number[] => {
    do m.update([eye], w, placed);
    while (m.scene.count.waiting);
    const { objects, laid, standing } = m.scene.count;
    return [objects, laid, standing];
  };
  const pitchAt = (e: number): PlacedObject => ({ id: 'o-1', kind: 'object', type: 'football-pitch', at: [e, -16], heading: 0, size: [12, 20] });
  const placedScene = (...items: PlacedObject[]): ObjectScene => {
    const s = new ObjectScene(() => {});
    s.set(items, { e0: 0, n0: 0 });
    return s;
  };

  it('come and go with the tiles, keep what is drawn, and keep the grass off', () => {
    const m = new MappedPitches(() => {});
    const [one, two] = [pitch(), pitch({ x: 40 })];
    assert.deepEqual(draw(m, world([one], 1)), [1, 1, 4]);
    // near the camera the floor and its lines are one draw
    assert.equal(m.scene.root.children.filter((c) => c.visible && /areas|lines/.test(c.name)).length, 1);
    assert.ok(m.scene.bare(16, 16) && !m.scene.bare(40, 16));
    const mesh = m.scene.root.children.find((c) => c.name === 'pitch areas');
    assert.deepEqual(draw(m, world([one, two, pitch({ sports: ['quidditch'], surface: undefined as never })], 2)), [2, 2, 8]);
    assert.ok(m.scene.root.children.includes(mesh!));
    const { version } = m.scene;
    draw(m, world([one, two], 2));
    assert.equal(m.scene.version, version);
    assert.deepEqual(draw(m, world([], 3)), [0, 0, 0]);
    m.scene.dispose();
    assert.equal(m.scene.root.children.length, 0);
  });

  it('are not drawn under a placed pitch, but come back when that is gone or hidden in a race', () => {
    const m = new MappedPitches(() => {});
    const w = world([pitch()], 1);
    const placed = placedScene(pitchAt(18));
    assert.deepEqual(draw(m, w, placed), [0, 0, 0]);
    placed.shown = false;
    assert.deepEqual(draw(m, w, placed), [1, 1, 4]);
    placed.shown = true;
    assert.equal(draw(m, w, placed)[0], 0);
    placed.set([], { e0: 0, n0: 0 });
    assert.equal(draw(m, w, placed)[0], 1);
    // nor does a track round it
    assert.equal(draw(m, w, placedScene({ ...pitchAt(16), id: 'o-3', type: 'running-track', size: [50, 90] }))[0], 1);
    // a pitch beside it, and a bench on it, leave it there
    assert.equal(draw(m, w, placedScene(pitchAt(30), { ...pitchAt(16), id: 'o-2', type: 'bench', size: [1.8, 0.6] }))[0], 1);
  });
});
