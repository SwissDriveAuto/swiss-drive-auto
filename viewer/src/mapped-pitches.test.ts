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
    // a sport that this viewer does not draw
    assert.equal(placeOfPitch(pitch({ sports: ['quidditch'] })), undefined);
  });
});

describe('the stripes of a mower', () => {
  it('begin at the edge and run across the length', () => {
    const d = drape([{ ring: [[2, 2], [30, 2], [30, 30], [2, 30]], colour: [0, 1, 0], stripes: [0, 0.25, -0.5] }], [new HeightField(0, 0, 2, 2, 16, new Float32Array(17 * 17))], 0, 0, { area: 0, line: 0 });
    for (let i = 0; i < d.position.length / 3; i++) assert.ok(Math.abs(d.paint[2 * i + 1]! - (d.position[3 * i + 2]! / 4 - 0.5)) < 1e-5);
  });
});

describe('mapped pitches among the placed objects', () => {
  const field = new HeightField(0, 0, 2, 2, 32, new Float32Array(33 * 33));
  const world = (pitches: MapObject[], pitchesVersion: number): PitchWorld => ({ pitches, pitchesVersion, drawnGround: () => [{ id: 'a', heights: field }], drawnVersion: 1, terrainHeightAt: (x, z) => field.at(x, z) });
  const eye = new Vector3(16, 10, 16);
  const draw = (m: MappedPitches, w: PitchWorld, placed?: ObjectScene): number[] => {
    do m.update(eye, w, placed);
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
    assert.ok(m.scene.bare(16, 16) && !m.scene.bare(40, 16));
    const mesh = m.scene.root.children.find((c) => c.name === 'pitch areas');
    assert.deepEqual(draw(m, world([one, two, pitch({ sports: ['tennis'] })], 2)), [2, 2, 8]);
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
    // a pitch beside it, and a bench on it, leave it there
    assert.equal(draw(m, w, placedScene(pitchAt(30), { ...pitchAt(16), id: 'o-2', type: 'bench', size: [1.8, 0.6] }))[0], 1);
  });
});
