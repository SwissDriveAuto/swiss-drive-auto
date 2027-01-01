import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WAVE_PEAK, waveSlopes } from './water-waves.ts';

const SIZE = 64;
const waves = waveSlopes(SIZE);
const at = (x: number, y: number) => {
  const i = (((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)) * 4;
  return { sx: (waves[i]! / 255) * 2 - 1, sy: (waves[i + 1]! / 255) * 2 - 1, square: (waves[i + 3]! / 255) * 2 };
};
const mean = (f: (x: number, y: number) => number): number => {
  let sum = 0;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) sum += f(x, y);
  return sum / SIZE ** 2;
};

test('from afar the water is level, but known to be rough', () => {
  assert.ok(Math.abs(mean((x, y) => at(x, y).sx)) < 0.01);
  assert.ok(Math.abs(mean((x, y) => at(x, y).sy)) < 0.01);
  // the mean of the squares is that of a slope of 1 / WAVE_PEAK
  const square = mean((x, y) => at(x, y).square);
  assert.ok(Math.abs(square * WAVE_PEAK ** 2 - 1) < 0.08, `${square}`);
});

test('the square of each spot belongs to its slopes', () => {
  for (const [x, y] of [[0, 0], [13, 40], [63, 5]] as const) {
    const { sx, sy, square } = at(x, y);
    assert.ok(Math.abs(square - (sx * sx + sy * sy)) < 0.03);
  }
});

test('the square repeats without a seam', () => {
  const step = (x0: number, x1: number) => mean((_, y) => Math.abs(at(x0, y).sx - at(x1, y).sx));
  const inside = (step(20, 21) + step(40, 41) + step(9, 10)) / 3;
  assert.ok(step(SIZE - 1, 0) < inside * 2, 'at its edge the slope changes as much as inside');
});

test('most waves run with the wind', () => {
  assert.ok(mean((x, y) => at(x, y).sx ** 2) > 1.5 * mean((x, y) => at(x, y).sy ** 2));
});
