import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PadState } from './gamepad.ts';
import { PLAYER_KEY, SplitJoin } from './split-join.ts';

const pad = (id: string, ...down: number[]): PadState & { id: string } => ({ id, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) }) as unknown as PadState & { id: string };
const [A, B, LB, DOWN, RIGHT] = [0, 1, 4, 13, 15];
const BUTTONS = { vehicle: [LB], look: [DOWN] };
const KINDS = ['car', 'bike', 'kart'] as const;
/** Everybody has a car at first; `steps`: what was changed. */
function choices(steps: string[] = []) {
  const kinds = [0, 0];
  return {
    kind: (place: number) => KINDS[kinds[place]!]!,
    rows: () => (['vehicle', 'model', 'colour'] as const).map((id) => ({ id, label: id, value: '' })),
    step(place: number, row: string, by: 1 | -1) {
      steps.push(`${place} ${row} ${by}`);
      if (row === 'vehicle') kinds[place] = (kinds[place]! + by + 3) % 3;
    },
  };
}
/** Frames of 20 ms with the same gamepads. */
const hold = (j: SplitJoin, from: number, ms: number, ...pads: (ReturnType<typeof pad> | null)[]): boolean => {
  let start = false;
  for (let t = from; t <= from + ms; t += 20) start = j.pads(pads, t) || start;
  return start;
};
const sources = (j: SplitJoin) => j.people.map((p) => p?.source);

describe('joining the split screen', () => {
  it('takes a gamepad by a press only, not by one that is held since before or lies there', () => {
    const j = new SplitJoin(choices(), [pad('one', A), pad('two')], BUTTONS);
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
    const j = new SplitJoin(choices(), [pad('real'), pad('copy')], BUTTONS);
    for (const t of [0, 1000, 2000]) {
      hold(j, t, 200, pad('real', A), pad('copy', A));
      hold(j, t + 300, 200, pad('real'), pad('copy'));
    }
    assert.deepEqual(sources(j), [{ kind: 'pad', index: 0, id: 'real' }, undefined]);
  });

  it('starts with A once both are there, changes the vehicle, and B leaves', () => {
    const j = new SplitJoin(choices(), [pad('one'), null], BUTTONS);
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

  it('takes the next name for each person, never one that the other one has, and a guest after the last', () => {
    const players = ['Ann', 'Ben', 'Cat'].map((name) => ({ id: name.toLowerCase(), name, colour: '#3b82f6' }));
    const j = new SplitJoin(choices(), [pad('one'), null], BUTTONS, players);
    const names = () => j.people.map((p) => p && (p.player?.name ?? 'guest'));
    hold(j, 0, 200, pad('one', A), null);
    j.keyDown('KeyW');
    assert.deepEqual(names(), ['Ann', 'Ben']);
    const right = (t: number) => {
      hold(j, t, 40, pad('one'), null);
      hold(j, t + 100, 40, pad('one', RIGHT), null);
    };
    right(300);
    assert.deepEqual(names(), ['Cat', 'Ben']);
    right(600);
    assert.deepEqual(names(), ['guest', 'Ben']);
    right(900);
    assert.deepEqual(names(), ['Ann', 'Ben']);
    j.keyDown(PLAYER_KEY.left);
    assert.deepEqual(names(), ['Ann', 'Cat']);
    j.changePlayer(1, -1);
    j.changePlayer(1, -1);
    assert.deepEqual(names(), ['Ann', 'guest'], 'before the first one comes the guest');
  });

  it('two guests can drive when there is one player only', () => {
    const j = new SplitJoin(choices(), [], BUTTONS, [{ id: 'ann', name: 'Ann', colour: '#3b82f6' }]);
    j.keyDown('KeyW');
    j.keyDown('ArrowUp');
    assert.deepEqual(j.people.map((p) => p?.player?.name), ['Ann', undefined]);
    j.changePlayer(0);
    assert.deepEqual(j.people.map((p) => p?.player?.name), [undefined, undefined]);
  });

  it('lets a gamepad go that is gone, or whose slot another one has', () => {
    const j = new SplitJoin(choices(), [pad('one'), null], BUTTONS);
    hold(j, 0, 200, pad('one', A), null);
    hold(j, 300, 0, pad('other'), null);
    assert.equal(j.people[0], undefined);
  });

  it('shares the keyboard between two, and gives all of it to one', () => {
    const j = new SplitJoin(choices(), [pad('one')], BUTTONS);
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

  it('lets each one choose the model and the colour with their own keys or buttons, and only while they choose', () => {
    const steps: string[] = [];
    const j = new SplitJoin(choices(steps), [pad('one')], BUTTONS);
    hold(j, 0, 200, pad('one', A));
    j.keyDown('ArrowUp');
    j.keyUp('ArrowUp');
    for (const code of ['ArrowRight', 'ArrowDown']) (j.keyDown(code), j.keyUp(code));
    assert.deepEqual(steps, [], 'the test of the keys changes nothing');
    // the right half: U, a row down, right, and U again
    for (const code of ['KeyU', 'ArrowDown', 'ArrowRight', 'KeyU', 'ArrowRight']) (j.keyDown(code), j.keyUp(code));
    assert.deepEqual(steps, ['1 model 1']);
    assert.equal(j.choosing[1], undefined);
    // the gamepad: the button that opened it selects the next row only when it is pressed again
    hold(j, 300, 100, pad('one'));
    hold(j, 500, 100, pad('one', DOWN));
    assert.equal(j.choosing[0]?.row, 'vehicle');
    hold(j, 700, 100, pad('one'));
    hold(j, 900, 100, pad('one', RIGHT));
    assert.equal(j.people[0]!.vehicle, 'bike');
    hold(j, 1100, 100, pad('one'));
    // A is done, and does not start
    assert.equal(hold(j, 1300, 100, pad('one', A)), false);
    assert.equal(j.choosing[0], undefined);
    hold(j, 1500, 100, pad('one'));
    assert.equal(hold(j, 1700, 100, pad('one', A)), true);
  });

  it('B while choosing is done, and does not take the player out; who leaves chooses no more', () => {
    const j = new SplitJoin(choices(), [pad('one')], BUTTONS);
    hold(j, 0, 200, pad('one', A));
    hold(j, 300, 100, pad('one'));
    hold(j, 500, 100, pad('one', DOWN));
    hold(j, 700, 100, pad('one'));
    hold(j, 900, 100, pad('one', B));
    assert.ok(j.people[0] && !j.choosing[0]);
    hold(j, 1100, 100, pad('one'));
    hold(j, 1300, 100, pad('one', DOWN));
    assert.ok(j.choosing[0]);
    j.remove(0);
    assert.equal(j.choosing[0], undefined);
  });
});
