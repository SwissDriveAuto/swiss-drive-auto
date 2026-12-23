import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import type { MapObject } from '../../tools/map/world/objects-format.ts';
import { placeOfPitch } from './mapped-pitches.ts';
import type { PlacedObject } from './object-doc.ts';
import { drape } from './object-drape.ts';
import { toWorld } from './object-plot.ts';
import { ObjectScene, type ObjectGround } from './object-scene.ts';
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
  const ground: ObjectGround = { drawnGround: () => [{ id: 'a', heights: field }], drawnVersion: 1, terrainHeightAt: (x, z) => field.at(x, z) };
  const eye = new Vector3(16, 10, 16);
  const draw = (s: ObjectScene): void => {
    do s.update(eye, ground);
    while (s.count.waiting);
  };
  const seen = (s: ObjectScene): string[] => s.root.children.filter((m) => m.visible && m.name.endsWith('areas')).map((m) => m.name);
  const placed = (e: number): PlacedObject => ({ id: 'o-1', kind: 'object', type: 'football-pitch', at: [e, -16], heading: 0, size: [12, 20] });

  it('stay in a race, which hides those of the player, and keep the grass off', () => {
    const s = new ObjectScene(() => {});
    s.setMapped([pitch()]);
    s.set([placed(48)], { e0: 0, n0: 0 });
    draw(s);
    assert.deepEqual(seen(s).sort(), ['football-pitch areas', 'pitch areas']);
    assert.ok(s.bare(16, 16) && s.bare(48, 16));
    s.shown = false;
    draw(s);
    assert.deepEqual([seen(s), s.root.visible, s.count.standing], [['pitch areas'], true, 4]);
    assert.ok(s.bare(16, 16) && !s.bare(48, 16));
    s.shown = true;
    draw(s);
    assert.equal(seen(s).length, 2);
    s.setMapped([]);
    draw(s);
    assert.deepEqual(seen(s), ['football-pitch areas']);
    s.dispose();
    assert.equal(s.root.children.length, 0);
  });

  it('are not drawn under a placed one, but come back when it is gone or hidden', () => {
    const s = new ObjectScene(() => {});
    const mapped = [pitch()];
    s.setMapped(mapped);
    s.set([placed(18)], { e0: 0, n0: 0 });
    draw(s);
    assert.deepEqual([seen(s), s.count.standing], [['football-pitch areas'], 4]);
    s.shown = false;
    draw(s);
    assert.deepEqual(seen(s), ['pitch areas']);
    s.shown = true;
    s.set([], { e0: 0, n0: 0 });
    draw(s);
    assert.deepEqual(seen(s), ['pitch areas']);
  });
});
