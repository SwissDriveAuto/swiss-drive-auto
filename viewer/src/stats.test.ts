import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FrameWindow, Measurement, summarize } from './stats.ts';

describe('stats', () => {
  it('computes average and 1 % low', () => {
    const frames = [...Array<number>(99).fill(1000 / 72), 50];
    const s = summarize(frames);
    assert.equal(s.frames, 100);
    assert.ok(Math.abs(s.low1Fps - 20) < 1e-9);
    assert.equal(s.maxFrameMs, 50);
    assert.ok(s.avgFps > 60 && s.avgFps < 72);
  });

  it('handles no frames', () => {
    assert.equal(summarize([]).avgFps, 0);
  });

  it('keeps a sliding window', () => {
    const w = new FrameWindow(1000);
    for (let i = 0; i < 300; i++) w.push(10);
    assert.equal(w.values.length, 100);
    assert.ok(Math.abs(w.summary().avgFps - 100) < 1e-9);
  });

  it('reports a measurement once after its duration', () => {
    const got: number[] = [];
    const m = new Measurement(100, (s) => got.push(s.frames));
    for (let i = 0; i < 20; i++) m.push(10);
    assert.deepEqual(got, [10]);
    assert.equal(m.progress, 1);
  });
});
