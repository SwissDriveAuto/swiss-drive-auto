import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PadState } from './gamepad.ts';
import { SplitJoin } from './split-join.ts';

const pad = (id: string, ...down: number[]): PadState & { id: string } => ({ id, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) }) as unknown as PadState & { id: string };
const [A, B, LB] = [0, 1, 4];
/** Frames of 20 ms with the same gamepads. */
const hold = (j: SplitJoin, from: number, ms: number, ...pads: (ReturnType<typeof pad> | null)[]): boolean => {
  let start = false;
  for (let t = from; t <= from + ms; t += 20) start = j.pads(pads, t) || start;
  return start;
};
const sources = (j: SplitJoin) => j.people.map((p) => p?.source);

describe('joining the split screen', () => {
  it('takes a gamepad by a press only, not by one that is held since before or lies there', () => {
    const j = new SplitJoin('car', [pad('one', A), pad('two')], [LB]);
    hold(j, 0, 300, pad('one', A), pad('two'));
    assert.deepEqual(sources(j), [undefined, undefined]);
    hold(j, 400, 40, pad('one'), pad('two'));
    hold(j, 500, 200, pad('one', A), pad('two'));
    assert.deepEqual(sources(j), [{ kind: 'pad', index: 0, id: 'one' }, undefined]);
    assert.equal(j.chosen, undefined);
    hold(j, 800, 200, pad('one'), pad('two', A));
    assert.deepEqual(sources(j)[1], { kind: 'pad', index: 1, id: 'two' });
    assert.ok(j.ready);
  });

  it('takes a gamepad that shows up twice only once', () => {
    const j = new SplitJoin('car', [pad('real'), pad('copy')], [LB]);
    for (const t of [0, 1000, 2000]) {
      hold(j, t, 200, pad('real', A), pad('copy', A));
      hold(j, t + 300, 200, pad('real'), pad('copy'));
    }
    assert.deepEqual(sources(j), [{ kind: 'pad', index: 0, id: 'real' }, undefined]);
  });

  it('starts with A once both are there, changes the vehicle, and B leaves', () => {
    const j = new SplitJoin('car', [pad('one'), null], [LB]);
    assert.equal(hold(j, 0, 200, pad('one', A), null), false);
    j.keyDown('KeyW');
    hold(j, 300, 100, pad('one'), null);
    hold(j, 500, 100, pad('one', LB), null);
    assert.equal(j.people[0]!.vehicle, 'bike');
    hold(j, 700, 100, pad('one'), null);
    assert.equal(hold(j, 900, 100, pad('one', A), null), true);
    hold(j, 1100, 100, pad('one'), null);
    hold(j, 1300, 100, pad('one', B), null);
    assert.equal(j.people[0], undefined);
  });

  it('lets a gamepad go that is gone, or whose slot another one has', () => {
    const j = new SplitJoin('car', [pad('one'), null], [LB]);
    hold(j, 0, 200, pad('one', A), null);
    hold(j, 300, 0, pad('other'), null);
    assert.equal(j.people[0], undefined);
  });

  it('shares the keyboard between two, and gives all of it to one', () => {
    const j = new SplitJoin('car', [pad('one')], [LB]);
    assert.equal(j.keyDown('KeyH'), false, 'a key of no half');
    j.keyDown('KeyD');
    j.keyDown('ArrowUp');
    assert.deepEqual(j.chosen!.map((p) => p.source), [{ kind: 'keys', half: 'left' }, { kind: 'keys', half: 'right' }]);
    j.keyDown('KeyO');
    assert.deepEqual(j.people.map((p) => p!.vehicle), ['car', 'bike']);
    assert.deepEqual([...j.down], ['KeyD', 'ArrowUp', 'KeyO']);
    j.keyUp('KeyO');
    assert.ok(j.arrived.has('KeyO') && !j.down.has('KeyO'));
    j.remove(0);
    hold(j, 0, 200, pad('one', A));
    assert.deepEqual(j.chosen!.map((p) => p.source), [{ kind: 'pad', index: 0, id: 'one' }, { kind: 'keys', half: 'all' }]);
  });
});
