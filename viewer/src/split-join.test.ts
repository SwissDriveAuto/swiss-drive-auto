import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PadState } from './gamepad.ts';
import type { VehicleChoice } from './split-choice.ts';
import { PLAYER_KEY, SplitJoin } from './split-join.ts';
import { SplitPeople } from './split-people.ts';

const pad = (id: string, ...down: number[]): PadState & { id: string } => ({ id, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) }) as unknown as PadState & { id: string };
const [A, B, LB, DOWN, LEFT, RIGHT] = [0, 1, 4, 13, 14, 15];
const BUTTONS = { vehicle: [LB], look: [DOWN] };
const KINDS = ['car', 'bike', 'kart'] as const;
/** Everybody has a car at first; `steps`: what was changed. */
function choices(steps: string[] = []) {
  const kinds = [0, 0];
  const people = new SplitPeople(undefined);
  return {
    get names() {
      return people.names;
    },
    who: (place: number) => people.who(place),
    choose: (place: number, id: string | undefined) => people.choose(place, id, {} as VehicleChoice),
    type: (place: number, name: string) => people.type(place, name, {} as VehicleChoice),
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

  it('takes the next name for each person with a gamepad and with a key, and no name after the last', () => {
    const c = choices();
    const j = new SplitJoin(c, [pad('one'), null], BUTTONS);
    const names = () => [0, 1].map((i) => c.who(i)?.name);
    hold(j, 0, 200, pad('one', A), null);
    j.keyDown('KeyW');
    let t = 300;
    const press = (button: number) => {
      hold(j, t, 40, pad('one'), null);
      hold(j, t + 100, 40, pad('one', button), null);
      t += 200;
    };
    press(RIGHT);
    assert.deepEqual(names(), [undefined, undefined], 'nobody has typed a name');
    for (const name of ['Ann', 'Cat']) {
      j.take(0, undefined);
      j.type(0, name);
    }
    j.type(1, 'Ben');
    assert.deepEqual(names(), ['Cat', 'Ben']);
    // Ann, Cat, Ben, none: over the name of the other one, who gets it back
    press(RIGHT);
    assert.deepEqual(names(), ['Ben', 'Cat'], 'the two change places');
    press(RIGHT);
    assert.deepEqual(names(), [undefined, 'Ben']);
    press(RIGHT);
    assert.deepEqual(names(), ['Ann', 'Ben']);
    press(LEFT);
    assert.deepEqual(names(), [undefined, 'Ben']);
    press(RIGHT);
    j.keyDown(PLAYER_KEY.left);
    assert.deepEqual(names(), ['Ann', undefined]);
    j.type(1, ' - ');
    assert.deepEqual(names(), ['Ann', undefined], 'no letter, no name');
  });

  it('the left stick takes the next name too: one for each push, and slowly on while it stays', () => {
    const c = choices();
    const j = new SplitJoin(c, [pad('one'), null], BUTTONS);
    const stick = (x: number) => ({ ...pad('one'), axes: [x, 0, 0, 0] });
    hold(j, 0, 200, pad('one', A), null);
    for (const name of ['Ann', 'Ben', 'Cat']) {
      j.take(0, undefined);
      j.type(0, name);
    }
    j.take(0, undefined);
    hold(j, 300, 40, stick(0), null);
    hold(j, 400, 200, stick(1), null);
    assert.equal(c.who(0)?.name, 'Ann');
    hold(j, 620, 300, stick(1), null);
    assert.equal(c.who(0)?.name, 'Ben');
    hold(j, 940, 40, stick(0), null);
    hold(j, 1000, 40, stick(-1), null);
    assert.equal(c.who(0)?.name, 'Ann');
    // while the vehicle is chosen the stick is for that, and it must be let go afterwards
    hold(j, 1100, 40, pad('one', DOWN), null);
    hold(j, 1200, 40, stick(1), null);
    hold(j, 1300, 40, { ...pad('one', A), axes: [1, 0, 0, 0] }, null);
    hold(j, 1400, 900, stick(1), null);
    assert.equal(c.who(0)?.name, 'Ann');
  });

  it('two with a name each change sides with one press, and back', () => {
    const c = choices();
    const j = new SplitJoin(c, [], BUTTONS);
    j.keyDown('KeyW');
    j.keyDown('ArrowUp');
    j.type(0, 'Ann');
    j.type(1, 'Ben');
    j.next(0);
    assert.deepEqual([c.who(0)?.name, c.who(1)?.name], ['Ben', 'Ann']);
    // the other one has done something meanwhile: that stays
    j.change(1, 'vehicle');
    j.next(0, -1);
    assert.deepEqual([c.who(0)?.name, c.who(1)?.name], ['Ann', 'Ben']);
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
