import assert from 'node:assert/strict';
import { it } from 'node:test';
import { bedRow, REPEAT } from './rail-bed.ts';

const N = 256;
const ACROSS = 5.2;

it('draws stones with eight sleepers across them, that repeat without a seam', () => {
  const data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) bedRow(data, N, j, ACROSS);
  const light = (x: number, along: number): number => {
    const [i, j] = [Math.floor((x / ACROSS + 0.5) * N), Math.floor((along / REPEAT) * N)];
    return data[4 * (j * N + i) + 1]!;
  };
  const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
  const xs = Array.from({ length: 40 }, (_, k) => -0.4 + k * 0.02);
  // on a sleeper, and between two
  for (let k = 0; k < 8; k++) {
    const [on, off] = [mean(xs.map((x) => light(x, (k + 0.5) * 0.6))), mean(xs.map((x) => light(x, k * 0.6 + 0.02)))];
    assert.ok(on > off + 25, `sleeper ${k}: ${on.toFixed(0)} and ${off.toFixed(0)}`);
  }
  // beyond the ends of the sleepers there are only stones, dark and bright ones
  const beside = Array.from({ length: 200 }, (_, k) => light(1.9, (k / 200) * REPEAT));
  assert.ok(Math.max(...beside) - Math.min(...beside) > 70);
  // the last row goes on in the first one no worse than two rows in the middle
  const step = (a: number, b: number): number => mean(Array.from({ length: N }, (_, i) => Math.abs(data[4 * (a * N + i) + 1]! - data[4 * (b * N + i) + 1]!)));
  assert.ok(step(N - 1, 0) < 1.5 * step(40, 41));
});
