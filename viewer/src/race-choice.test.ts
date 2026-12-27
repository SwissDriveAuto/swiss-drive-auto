import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHOICE_LEFT, RaceChoice } from './race-choice.ts';

const START = { x: 1000, z: 0 };

describe('RaceChoice', () => {
  it('stays on the way to the start and at it, and ends when the player goes away', () => {
    const c = new RaceChoice();
    c.choose('a');
    for (const x of [0, 400, 990, 1000, 1000 + CHOICE_LEFT - 10]) {
      c.follow({ x, z: 0 }, START);
      assert.equal(c.id, 'a', `at ${x} m`);
    }
    c.follow({ x: 1000 + CHOICE_LEFT + 10, z: 0 }, START);
    assert.equal(c.id, undefined);
    c.follow(START, START);
    assert.equal(c.id, undefined, 'back at the start: it is not chosen again');
  });

  it('a jump to the start keeps it, a jump to another place ends it', () => {
    const c = new RaceChoice();
    c.choose('a');
    c.follow({ x: -5000, z: 0 }, START);
    c.follow({ x: 1010, z: 0 }, START);
    assert.equal(c.id, 'a');
    c.follow({ x: -5000, z: 0 }, START);
    assert.equal(c.id, undefined);
  });

  it('going away without ever getting there (a refused jump) ends it too', () => {
    const c = new RaceChoice();
    c.choose('a');
    c.follow({ x: 0, z: 0 }, START);
    c.follow({ x: -CHOICE_LEFT - 1, z: 0 }, START);
    assert.equal(c.id, undefined);
  });

  it('another race takes its place, measured anew; none ends it; an unknown start changes nothing', () => {
    const c = new RaceChoice();
    c.choose('a');
    c.follow(START, START);
    c.choose('b');
    c.follow(START, undefined);
    c.follow(START, { x: 9000, z: 0 });
    assert.equal(c.id, 'b');
    c.choose(undefined);
    assert.equal(c.id, undefined);
  });
});
