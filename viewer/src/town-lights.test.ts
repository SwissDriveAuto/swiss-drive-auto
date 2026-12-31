import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packAirport } from '../../tools/map/airport-style.ts';
import { FACADE_MATERIALS, FACADE_UNIT, GRAND_CODE, grandStoreyCode, packStyle, roomForWindows } from '../../tools/map/facade-style.ts';
import { homeLight, windowSpill } from './town-lights.ts';

test('most houses have lit windows, some are dark, sheds always; the same house every time', () => {
  const plaster = FACADE_MATERIALS.indexOf('plaster');
  const all = Array.from({ length: 512 }, (_, seed) => homeLight(plaster, seed));
  const dark = all.filter((v) => v === 0).length / all.length;
  assert.ok(dark > 0.03 && dark < 0.2, `${dark}`);
  assert.ok(all.every((v) => v >= 0 && v < 1));
  assert.deepEqual(all, Array.from({ length: 512 }, (_, seed) => homeLight(plaster, seed)));
  assert.equal(homeLight(FACADE_MATERIALS.indexOf('shed'), 7), 0);
});

/** A wall 10 m long along x at z = 0, facing +z, from `foot` to `foot` + `height`, of a house as busy as most. */
function wall({ foot = 5, height = 9, material = 0, length = 10 } = {}) {
  const u = (m: number): number => m / FACADE_UNIT;
  const code = material + (1 << 7);
  const corners = [[0, 0], [length, 0], [length, height], [0, height]] as const;
  return {
    position: corners.flatMap(([x, y]) => [x, foot + y, 0]),
    facade: corners.flatMap(([x, y]) => [u(x), u(y), 0, u(length)]),
    shape: corners.flatMap(() => [u(height), 0, u(height), code]),
    index: [0, 1, 2, 0, 2, 3],
  };
}
const spillOf = (w: ReturnType<typeof wall>, terrain: number | undefined = 5): Float32Array => windowSpill(w.position, w.facade, w.shape, w.index, () => terrain);

test('a wall with lit windows lights the ground before it', () => {
  const s = spillOf(wall());
  assert.equal(s.length, 8);
  assert.deepEqual([...s.slice(0, 7)].map((v) => Math.round(v * 10) / 10 + 0), [0, 0, 10, 0, 5, 0, 1]);
  assert.ok(s[7]! > 0);
  // the terrain is not loaded yet: nobody knows whether the wall stands on a roof
  assert.equal(windowSpill(wall().position, wall().facade, wall().shape, wall().index, () => undefined).length, 0);
});

test('a wall that reaches into the ground lights the terrain, where a window is left above it', () => {
  const at = (foot: number, height = 9): number[] => [...spillOf(wall({ foot, height }))];
  // as in swissBUILDINGS3D: 3 m and more of the wall are in the ground
  assert.equal(at(2)[4], 5);
  assert.equal(at(-1)[4], 5);
  assert.equal(at(2).length, 8);
  assert.deepEqual(at(0, 5.5), [], 'the ground covers its windows');
});

test('the walls of airports throw no light on the ground', () => {
  const w = wall();
  assert.equal(spillOf({ ...w, shape: w.shape.map((v, i) => (i % 4 === 3 ? packAirport({ look: 'terminal' }, 1) : v)) }).length, 0);
});

test('no light on the ground from a wall on a roof, a low or short one, a shed or a hidden house', () => {
  assert.equal(spillOf(wall({ foot: 20 })).length, 0);
  assert.equal(spillOf(wall({ height: 2 })).length, 0);
  assert.equal(spillOf(wall({ length: 1.5 })).length, 0);
  assert.equal(spillOf(wall({ material: FACADE_MATERIALS.indexOf('shed') })).length, 0);
  assert.equal(spillOf({ ...wall(), index: [0, 0, 0, 0, 0, 0] }).length, 0);
});

test('no light on the ground from a church, whose walls have a negative length', () => {
  const w = wall();
  assert.equal(spillOf({ ...w, facade: w.facade.map((v, i) => (i % 4 === 3 ? -v : v)) }).length, 0);
});

test('a representative building lights the ground before it, though its walls have a negative length too', () => {
  const grand = (height: number, length = 10): number => {
    const w = wall({ height, length });
    const code = packStyle(FACADE_MATERIALS.indexOf('town'), grandStoreyCode(height, Math.max(1, Math.floor(height / 4.3))), 1);
    return spillOf({ ...w, facade: w.facade.map((v, i) => (i % 4 === 3 ? -v : v)), shape: w.shape.map((v, i) => (i % 4 === 3 ? code : v)) }).length;
  };
  assert.deepEqual([grand(13), grand(5)], [8, 8]);
  // too narrow or too low for its windows
  assert.deepEqual([grand(13, 2), grand(2.6)], [0, 0]);
  // its walls without a facade
  const w = wall({ height: 13 });
  assert.equal(spillOf({ ...w, facade: w.facade.map((v, i) => (i % 4 === 3 ? -1 : v)), shape: w.shape.map((v, i) => (i % 4 === 3 ? packStyle(7, GRAND_CODE, 1) : v)) }).length, 0);
});

test('light only beside walls that have room for a window, as the shader lays them out', () => {
  const m = (name: (typeof FACADE_MATERIALS)[number]): number => FACADE_MATERIALS.indexOf(name);
  // a hall has its band of windows only where the eaves are higher than 4.5 m
  assert.equal(spillOf(wall({ material: m('industrial'), height: 4 })).length, 0);
  assert.equal(spillOf(wall({ material: m('industrial'), height: 5 })).length, 8);
  // too low, or too narrow, for the smallest window of the material
  assert.equal(spillOf(wall({ height: 2.9 })).length, 0);
  assert.equal(spillOf(wall({ height: 3.1 })).length, 8);
  assert.equal(spillOf(wall({ material: m('modern'), length: 3 })).length, 0);
  assert.equal(spillOf(wall({ material: m('stone'), length: 3 })).length, 8);
  // a gable has room above its eaves, where it is wide enough
  assert.equal(roomForWindows(0, 10, 2.5, 6, 0), true);
  assert.equal(roomForWindows(0, 10, 2.5, 3.05, 0), false);
  // the wooden barns have no windows
  assert.equal(roomForWindows(m('wood') + (4 << 7), 10, 6, 6, 0), false);
  assert.equal(roomForWindows(m('wood') + (5 << 7), 10, 6, 6, 0), true);
  // ground up to the eaves
  assert.equal(roomForWindows(0, 10, 6, 6, 5), false);
});
