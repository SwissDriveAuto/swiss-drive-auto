import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AUTO_SHARES, AutoResolution } from './auto-resolution.ts';

/** Plays `seconds` on a computer that needs `still` ms for a frame and `pixels` ms more for all pixels; no frame is shorter than `least`. */
function play(auto: AutoResolution, seconds: number, { still, pixels, least = 1000 / 60 }: { still: number; pixels: number; least?: number }): { changes: number; seen: number[]; ms: number } {
  let changes = 0;
  const seen = [auto.share];
  let ms = 0;
  for (let t = 0; t < seconds * 1000; t += ms) {
    ms = Math.max(least, still + pixels * auto.share ** 2);
    if (!auto.frame(ms)) continue;
    changes++;
    seen.push(auto.share);
  }
  return { changes, seen, ms };
}

describe('automatic resolution', () => {
  it('leaves a quick computer alone', () => {
    const auto = new AutoResolution();
    assert.deepEqual(play(auto, 120, { still: 4, pixels: 10 }).seen, [1]);
  });

  it('draws fewer pixels until the game runs well, and does not swing', () => {
    const auto = new AutoResolution();
    const first = play(auto, 20, { still: 12, pixels: 20 });
    assert.ok(first.ms <= 1000 / 45, `${first.ms} ms`);
    assert.ok(auto.share < 1 && auto.share > AUTO_SHARES.at(-1)!, 'and no fewer than it needs');
    assert.equal(play(auto, 120, { still: 12, pixels: 20 }).changes, 0);
  });

  it('tries again less and less often where a step up is too much', () => {
    const auto = new AutoResolution();
    // quick at 70 %, slow at 85 %
    const load = { still: 5, pixels: 25 };
    play(auto, 20, load);
    const [soon, later] = [play(auto, 60, load), play(auto, 60, load)];
    assert.ok(soon.changes > 0, 'it tried');
    assert.ok(later.changes <= 2 && later.changes < soon.changes, `${soon.changes}, then ${later.changes} changes in a minute`);
  });

  it('comes back to the whole resolution when there is time again', () => {
    const auto = new AutoResolution();
    play(auto, 20, { still: 8, pixels: 60 });
    assert.ok(auto.share < 0.7);
    play(auto, 60, { still: 4, pixels: 8 });
    assert.equal(auto.share, 1);
  });

  it('keeps the sharp picture where fewer pixels do not help', () => {
    for (const load of [{ still: 40, pixels: 0.5 }, { still: 10, pixels: 6, least: 1000 / 30 }]) {
      const auto = new AutoResolution();
      const { changes } = play(auto, 60, load);
      assert.equal(auto.share, 1);
      assert.ok(changes <= 2, `${changes} changes`);
    }
  });

  it('takes no notice of a pause of the browser', () => {
    const auto = new AutoResolution();
    for (let i = 0; i < 100; i++) assert.equal(auto.frame(3000), false);
    assert.equal(auto.frame(0), false);
    assert.equal(auto.share, 1);
  });

  it('starts anew', () => {
    const auto = new AutoResolution();
    play(auto, 20, { still: 8, pixels: 60 });
    auto.reset();
    assert.deepEqual(auto, new AutoResolution());
  });
});
