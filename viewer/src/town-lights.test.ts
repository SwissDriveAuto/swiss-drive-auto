import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FACADE_MATERIALS, FACADE_UNIT } from '../../tools/map/facade-style.ts';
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
    shape: corners.flatMap(() => [u(height), 0, 0, code]),
    index: [0, 1, 2, 0, 2, 3],
  };
}
const spillOf = (w: ReturnType<typeof wall>, terrain: number | undefined = 5): Float32Array => windowSpill(w.position, w.facade, w.shape, w.index, () => terrain);

test('a wall with lit windows lights the ground before it', () => {
  const s = spillOf(wall());
  assert.equal(s.length, 8);
  assert.deepEqual([...s.slice(0, 7)].map((v) => Math.round(v * 10) / 10 + 0), [0, 0, 10, 0, 5, 0, 1]);
  assert.ok(s[7]! > 0);
  // the terrain is not loaded yet: the wall's own foot counts
  assert.equal(windowSpill(wall().position, wall().facade, wall().shape, wall().index, () => undefined).length, 8);
});

test('no light on the ground from a wall on a roof, a low or short one, a shed or a hidden house', () => {
  assert.equal(spillOf(wall({ foot: 20 })).length, 0);
  assert.equal(spillOf(wall({ height: 2 })).length, 0);
  assert.equal(spillOf(wall({ length: 1.5 })).length, 0);
  assert.equal(spillOf(wall({ material: FACADE_MATERIALS.indexOf('shed') })).length, 0);
  assert.equal(spillOf({ ...wall(), index: [0, 0, 0, 0, 0, 0] }).length, 0);
});
