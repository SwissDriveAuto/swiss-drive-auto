import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import { PARK_KINDS, PLAY_ITEMS, PLAY_SIZES, type MapObject } from '../../tools/map/world/objects-format.ts';
import type { Quality } from './graphics.ts';
import { placeOfPark } from './mapped-parks.ts';
import { isPitch, MappedPitches, type PitchWorld } from './mapped-pitches.ts';
import { CATEGORIES, optionsOf, partsOf, type PlotType } from './object-catalog.ts';
import { playParts } from './object-playground.ts';
import { HeightField } from './world-package.ts';

// an invented village: x east, z south
const swing: MapObject = { kind: 'play-item', osm: 'n1', item: 'swing', x: 20, z: 20, heading: 0, width: 3.4, seats: 2 };
const ground: MapObject = { kind: 'park-ground', x: 20, z: 20, grounds: [{ surface: 'chips', pieces: [[-5, -5, 5, -5, 5, 5, -5, 5]] }, { surface: 'lava' as never, pieces: [[10, 10, 20, 10, 20, 20]] }] };
const bed: MapObject = { kind: 'flower-bed', osm: 'w77', x: 60, z: 20, pieces: [[-4, -2, 4, -2, 4, 2, -4, 2]] };

describe('what is drawn of a park', () => {
  it('has one version of each piece of equipment: that of the object designer', () => {
    const types = CATEGORIES.find((c) => c.id === 'playground')!.types as PlotType[];
    assert.deepEqual(types.map((t) => t.id).sort(), [...PLAY_ITEMS].sort());
    const red = types.find((t) => t.id === 'seesaw')!;
    assert.equal(partsOf(red, red.presets[0]!, optionsOf(red, {})).standing![0]!.geometry, playParts('seesaw', [...PLAY_SIZES.seesaw], [0.35, 0.03, 0.025]).standing![0]!.geometry);
  });

  it('is equipment of its size, whose feet go into the ground on a slope', () => {
    for (const item of PLAY_ITEMS) {
      const [w, l] = PLAY_SIZES[item];
      const { geometry } = playParts(item, [w, l], [0, 0, 0]).standing![0]!;
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      assert.ok(min.y < -0.2 && min.y > -0.8 && max.y > 0.04 && max.y < 6, `${item}: ${min.y} … ${max.y}`);
      for (const [size, a, b] of [[w, min.x, max.x], [l, min.z, max.z]] as const) assert.ok(Math.max(-a, b) < size / 2 + 0.45 && b - a > size * 0.5, `${item}: ${a} … ${b} of ${size}`);
      assert.ok(geometry.getAttribute('position').count < 6000, item);
    }
  });

  it('is nothing for what this viewer does not know', () => {
    assert.ok(PARK_KINDS.every((kind) => isPitch({ kind, x: 0, z: 0 })));
    assert.equal(placeOfPark({ ...swing, item: 'hovercraft' as never }), undefined);
    assert.equal(placeOfPark({ kind: 'park-ground', x: 0, z: 0, grounds: [ground.grounds![1]!] }), undefined);
    assert.equal(placeOfPark(ground)!.parts().ground!.length, 1);
  });

  it('keeps the grass off the soft ground, not beside it', () => {
    const on = placeOfPark(ground)!.on!;
    assert.deepEqual([on(4, 4), on(6, 0), on(12, 12)], [true, false, false]);
  });

  it('plants a flower bed the same way every time, only in the bed, with a limit', () => {
    const feet = (o: MapObject) => placeOfPark(o)!.parts().standing!.flatMap((s) => s.feet);
    assert.ok(feet(bed).length > 60 && feet(bed).every((f) => Math.abs(f.x) <= 4 && Math.abs(f.z) <= 2));
    assert.deepEqual(feet(bed), feet(bed));
    assert.ok(feet({ ...bed, pieces: [[-40, -40, 40, -40, 40, 40, -40, 40]] }).length < 250);
  });
});

it('the small things are drawn near the camera, nearer on a lower quality', () => {
  const field = new HeightField(0, 0, 2, 2, 32, new Float32Array(33 * 33));
  const world: PitchWorld = { pitches: [ground, swing, bed], pitchesVersion: 1, drawnGround: () => [{ id: 'a', heights: field }], drawnVersion: 1, terrainHeightAt: (x, z) => field.at(x, z) };
  const at = (quality: Quality, away: number): number => {
    const m = new MappedPitches(() => {});
    const eye = new Vector3(20 + away, 10, 20);
    do m.update([eye], world, undefined, quality);
    while (m.scene.count.waiting);
    return m.scene.count.standing;
  };
  // the swing alone, without the flowers
  assert.deepEqual([at('medium', 180), at('low', 180), at('lowest', 180), at('low', 110), at('medium', 300), at('high', 300)], [1, 0, 0, 1, 0, 1]);
  assert.ok(at('medium', 60) > 1);
});
