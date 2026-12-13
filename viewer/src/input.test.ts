import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SnapTurn } from './input.ts';

describe('snap turn', () => {
  it('turns once per flick, right is clockwise', () => {
    const s = new SnapTurn(30);
    const a = (30 * Math.PI) / 180;
    assert.equal(s.update(0.9), -a);
    assert.equal(s.update(1), 0); // held: no repeat
    assert.equal(s.update(0.5), 0); // not yet released
    assert.equal(s.update(0.1), 0); // released, re-armed
    assert.equal(s.update(-0.8), a);
  });
});
