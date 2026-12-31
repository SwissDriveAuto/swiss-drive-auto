import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PictureOptions, PictureRecipe, RecipeVehicle } from './picture-recipe.ts';
import { pictureOptions } from './picture-recipe.ts';
import { mapDifferences, missingBlock, mustMove, onGround, sameCoordinates, SCENE_OPTIONS, VEHICLE_ROOM, viewOptions } from './picture-view.ts';
import { DEFAULT_OPTIONS } from './settings.ts';

const mine: PictureOptions = { ...pictureOptions(DEFAULT_OPTIONS), quality: 1, shadows: false, night: false, trees: true };
const recipe: Partial<PictureOptions> = { quality: 0, treeDetail: 2, night: true, trees: false, carModel: 'x', carPaint: 5, ghostCar: false };

describe('the options of an opened picture', () => {
  it('as in the picture, with the own graphics, or the best ones; the scene stays that of the picture', () => {
    const [picture, own, best] = (['picture', 'mine', 'best'] as const).map((g) => viewOptions(recipe, mine, g, {}));
    assert.deepEqual([picture!.quality, picture!.treeDetail, picture!.shadows], [0, 2, undefined], 'what is newer than the picture is not said');
    assert.deepEqual([own!.quality, own!.treeDetail, own!.shadows], [1, mine.treeDetail, false]);
    assert.deepEqual([best!.quality, best!.treeDetail, best!.shadows], [3, 0, true]);
    for (const o of [picture, own, best]) assert.deepEqual([o!.night, o!.trees], [true, false]);
  });

  it('what the player changes is over all, and the vehicle of the player is never touched', () => {
    const o = viewOptions(recipe, mine, 'best', { night: false, snowing: true });
    assert.deepEqual([o.night, o.snowing, o.trees], [false, true, false]);
    for (const k of ['carModel', 'carPaint', 'ghostCar'] as const) assert.ok(!(k in o), k);
    assert.ok(SCENE_OPTIONS.every((k) => k in mine));
  });

  it('a picture from before the evening sun keeps its daylight, whatever the player has chosen', () => {
    const evening = { ...mine, evening: true };
    assert.equal(viewOptions(recipe, evening, 'mine', {}).evening, false);
    assert.equal(viewOptions({ ...recipe, evening: true }, mine, 'picture', {}).evening, true);
    assert.equal(viewOptions(recipe, evening, 'picture', { evening: true }).evening, true);
  });
});

describe('another version of the map', () => {
  type Blocks = PictureRecipe['versions']['map']['blocks'];
  const compare = (a: Blocks, b: Blocks, why?: 'other' | 'gone') => mapDifferences({ data: 'x', blocks: a }, { data: 'y', blocks: b }, () => why);
  it('is told by the layers, or else by the revision', () => {
    const a = { x: { revision: '1', layers: { roads: 'r1' } } };
    assert.deepEqual(compare(a, a), { other: false, gone: false });
    assert.deepEqual(compare(a, { x: { revision: '2', layers: { roads: 'r1' } } }), { other: false, gone: false }, 'only published again');
    assert.deepEqual(compare(a, { x: { revision: '1', layers: { roads: 'r2' } } }), { other: true, gone: false });
    assert.deepEqual(compare(a, { x: { revision: '1', layers: { roads: 'r1', trees: 't' } } }), { other: true, gone: false });
    assert.deepEqual(compare({ x: { revision: '1' } }, { x: { revision: '2' } }), { other: true, gone: false });
    assert.deepEqual(compare(a, {}, 'gone'), { other: false, gone: true });
    assert.deepEqual(compare(a, {}, 'other'), { other: true, gone: false });
    assert.deepEqual(compare({}, a), { other: false, gone: false }, 'the picture does not say it');
    assert.deepEqual(compare({}, {}), { other: true, gone: false }, 'a map without ids: other data');
    assert.deepEqual(mapDifferences({ data: 'x', blocks: {} }, { data: 'x', blocks: {} }, () => undefined), { other: false, gone: false });
  });

  it('is not told by blocks that are open in one of them only: a published map opens them one after the other', () => {
    const a = { x: { layers: { roads: 'r1' } } };
    const b = { ...a, y: { layers: { roads: 'r7' } } };
    assert.deepEqual(compare(b, a), { other: false, gone: false }, 'not open yet');
    assert.deepEqual(compare(a, b), { other: false, gone: false }, 'it was not open in the picture');
    assert.deepEqual(compare(b, { x: { layers: { roads: 'r2' } } }), { other: true, gone: false });
  });

  it('is told by a block that is missing only when the map there surely is another one, or there is none', () => {
    const [id, own] = ['2592-1200', '2601-1203'];
    const area = { minE: 2_592_000, minN: 1_200_000, maxE: 2_608_000, maxN: 1_216_000 };
    const nowhere = { minE: 0, minN: 0, maxE: 1, maxN: 1 };
    assert.equal(missingBlock(id, [{ id, area }], () => 'here'), undefined, 'open, but behind the camera');
    assert.equal(missingBlock(id, [{ id }], () => 'here'), undefined, 'the same without a race build');
    assert.equal(missingBlock(id, [{ id: '2608-1200', area: nowhere }], () => 'far'), undefined, 'not open yet');
    assert.equal(missingBlock(id, [], () => 'here'), undefined, 'a map without ids does not tell');
    assert.equal(missingBlock(id, [{ id: '2608-1200', area: nowhere }], () => 'here'), undefined, 'the map there has no id');
    assert.equal(missingBlock(id, [{ id: '2608-1200', area: nowhere }], () => 'none'), 'gone');
    assert.equal(missingBlock(id, [{ id: own, area }], () => 'here'), 'other', 'another package of the same place');
    assert.equal(missingBlock(own, [{ id, area }], () => 'here'), 'other', 'a picture on such a package');
  });

  it('the same coordinates', () => {
    const lv95 = { horizontal: 'EPSG:2056', vertical: 'LN02' } as const;
    const local = (lat0: number) => ({ horizontal: 'local', vertical: 'm', projection: { kind: 'transverse-mercator', lat0, lon0: 1, e0: 0, n0: 0 } }) as never;
    assert.ok(sameCoordinates(lv95, lv95) && sameCoordinates(local(1), local(1)));
    assert.ok(!sameCoordinates(lv95, local(1)) && !sameCoordinates(local(1), local(2)));
  });
});

describe('a vehicle where the ground has changed', () => {
  const car: RecipeVehicle = { e: 0, n: 0, height: 500, kind: 'car', paint: 0, heading: 90, pitch: 0, roll: 0, driven: true, speed: 3, steer: 1, wheels: 2, braking: false, grounded: true } as RecipeVehicle;
  it('moves only when it is in the ground, or stood on it and is in the air', () => {
    const at = (height: number, grounded = true) => mustMove({ height, grounded }, 500);
    assert.deepEqual([at(500), at(500 - VEHICLE_ROOM.below), at(500 + VEHICLE_ROOM.above)], [false, false, false]);
    assert.deepEqual([at(499), at(501)], [true, true]);
    assert.deepEqual([at(503, false), at(499, false)], [false, true], 'a jump stays in the air');
    assert.equal(mustMove({ height: 1, grounded: true }, undefined), false, 'no ground is known');
  });

  it('stands on it in its slope, at the same place, and all else stays', () => {
    // it looks east, and the ground rises to the east and to the north
    const v = onGround(car, (e, n) => 510 + 0.1 * e + 0.05 * n);
    assert.equal(v.height, 510);
    assert.ok(Math.abs(v.pitch - 5.7106) < 1e-3, `${v.pitch}`);
    // (its left is in the north, and higher)
    assert.ok(Math.abs(Math.abs(v.roll) - 2.8624) < 1e-3, `${v.roll}`);
    const { height: _, pitch: __, roll: ___, ...rest } = v;
    const { height: _a, pitch: _b, roll: _c, ...before } = car;
    assert.deepEqual(rest, before);
  });
});
