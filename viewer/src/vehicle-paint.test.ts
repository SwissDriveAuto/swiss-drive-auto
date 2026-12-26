/** The paint of the vehicles: only the painted parts take the player's colour, and the model's own comes back. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Mesh, MeshPhongMaterial, Object3D } from 'three';
import { BikeModel } from './bike-model.ts';
import { KartModel } from './kart-model.ts';
import { CarModel } from './car.ts';
import { GhostCar } from './race-scene.ts';
import { BIKE_LOOKS, DEFAULT_OPTIONS, MODEL_COLOUR } from './settings.ts';
import { MODEL_PAINT, modelPaint, PAINT, otherPaint, paintOf, paintVehicle } from './vehicle-paint.ts';

/** The materials under `root` that have a colour, with it. */
function colours(root: Object3D): Map<MeshPhongMaterial, number> {
  const out = new Map<MeshPhongMaterial, number>();
  root.traverse((c) => {
    const m = (c as Mesh).material as MeshPhongMaterial | undefined;
    if (m?.color) out.set(m, m.color.getHex());
  });
  return out;
}

const MODELS = { car: () => new CarModel(), motocross: () => new BikeModel('motocross'), naked: () => new BikeModel('naked'), kart: () => new KartModel() };

describe('the paint of the vehicles', () => {
  for (const [name, make] of Object.entries(MODELS) as [keyof typeof MODELS, () => CarModel | BikeModel | KartModel][]) {
    it(`changes the painted parts of the ${name} model and nothing else, and back`, () => {
      const { root } = make();
      const before = colours(root);
      const painted = [...before.keys()].filter((m) => m.name === PAINT);
      assert.equal(painted.length, 1, 'one paint material');
      assert.equal(before.get(painted[0]!), MODEL_PAINT[name]);
      paintVehicle(root, 0x20c040);
      for (const [m, colour] of colours(root)) assert.equal(colour, m.name === PAINT ? 0x20c040 : before.get(m));
      paintVehicle(root, MODEL_PAINT[name]);
      assert.deepEqual(colours(root), before);
    });
  }

  it('keeps white below a glare and black above nothing, so the shape shows', () => {
    const { root } = new CarModel();
    const paint = [...colours(root).keys()].find((m) => m.name === PAINT)!;
    paintVehicle(root, 0xffffff);
    assert.ok(paint.color.r > 0.5 && paint.color.r < 0.7 && paint.color.r === paint.color.b, 'a neutral white');
    paintVehicle(root, 0x000000);
    assert.ok(paint.color.r > 0.005 && paint.color.r < 0.02 && paint.color.r === paint.color.b, 'a neutral black');
  });

  it('is the colour of the model until the player chooses one, the motorbike\'s with its look', () => {
    assert.equal(paintOf('carPaint', DEFAULT_OPTIONS), MODEL_PAINT.car);
    BIKE_LOOKS.forEach((look) => {
      assert.equal(modelPaint('bikePaint', { bikeModel: look }), MODEL_PAINT[look]);
      assert.equal(paintOf('bikePaint', { ...DEFAULT_OPTIONS, bikeModel: look, bikePaint: MODEL_COLOUR }), MODEL_PAINT[look]);
      assert.equal(paintOf('bikePaint', { ...DEFAULT_OPTIONS, bikeModel: look, bikePaint: 0 }), 0, 'black is a choice');
    });
  });

  it('gives a second vehicle a colour that is not like the first one', () => {
    assert.equal(otherPaint(MODEL_PAINT.car), otherPaint(0xffffff));
    assert.notEqual(otherPaint(otherPaint(MODEL_PAINT.car)), otherPaint(MODEL_PAINT.car));
    assert.notEqual(otherPaint(MODEL_PAINT.motocross), MODEL_PAINT.motocross);
  });

  it('leaves the ghost as it is', () => {
    const ghost = new GhostCar();
    const before = colours(ghost.model.root);
    paintVehicle(new CarModel().root, 0x00ff00);
    assert.deepEqual(colours(ghost.model.root), before);
  });
});
