import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PadState } from './gamepad.ts';
import { HALF_BINDINGS } from './input-source.ts';
import type { ChoiceRowId } from './split-choice.ts';
import { chooseKeys, ChooseInput, Choosing } from './split-chooser.ts';

const pad = (down: number[], x = 0, y = 0): PadState => ({ connected: true, axes: [x, y, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: 0 })) });
const [A, DOWN, RIGHT] = [0, 13, 15];

describe('choosing a vehicle on the split screen', () => {
  it('what is down when the box opens does nothing until it is pressed again', () => {
    const input = new ChooseInput();
    assert.deepEqual(input.pad(pad([DOWN]), 0), []);
    assert.deepEqual(input.pad(pad([DOWN]), 5000), []);
    assert.deepEqual(input.pad(pad([]), 5010), []);
    assert.deepEqual(input.pad(pad([DOWN]), 5020), ['down']);
    assert.deepEqual(input.pad(pad([DOWN]), 9000), [], 'up and down do not repeat');
    input.wait();
    assert.deepEqual(input.pad(pad([A]), 9010), []);
  });

  it('left and right repeat while they are held, also with the stick', () => {
    const input = new ChooseInput();
    input.pad(pad([]), 0);
    let n = 0;
    for (let t = 20; t <= 1020; t += 20) n += input.pad(pad([], 0.9, 0.3), t).filter((p) => p === 'right').length;
    assert.ok(n >= 4 && n <= 6, String(n));
    assert.deepEqual(input.pad(pad([], 0.2), 1040), []);
    assert.deepEqual(input.pad(pad([RIGHT]), 1060), ['right']);
    assert.deepEqual(input.pad(pad([], 0, -1), 1080), ['up']);
  });

  it('one push of the stick is one step, also when it trembles at its limit or rolls to a diagonal', () => {
    const input = new ChooseInput();
    input.pad(pad([]), 0);
    const got = [[0, 0.61], [0, 0.58], [0, 0.62], [0.7, 0.6], [0.3, 0.9], [0.1, 0.3], [0.1, 0.61]].flatMap(([x, y], i) => input.pad(pad([], x, y), 20 + i * 20));
    assert.deepEqual(got, ['down', 'down'], 'the second one after it was let go');
  });

  it('the keys that drive choose, and the handbrake is done', () => {
    const input = new ChooseInput();
    const keys = (steer: number, throttle: number, handbrake = false) => ({ value: (id: string) => (id === 'steer' ? steer : id === 'throttle' ? throttle : 0), held: () => handbrake });
    input.keys(keys(0, 0), 0);
    assert.deepEqual(input.keys(keys(0, -1), 20), ['down']);
    assert.deepEqual(input.keys(keys(-1, 0), 40), ['left']);
    assert.deepEqual(input.keys(keys(0, 0, true), 60), ['close']);
  });

  it('goes round the rows, and back to the first when the new kind has fewer', () => {
    let ids: ChoiceRowId[] = ['vehicle', 'model', 'colour'];
    const steps: string[] = [];
    const c = new Choosing({ rows: () => ids.map((id) => ({ id, label: '', value: '' })), step: (place, row, by) => void steps.push(`${place} ${row} ${by}`) }, 3);
    c.press('up');
    assert.equal(c.row, 'colour');
    c.press('left');
    c.press('down');
    c.press('down');
    assert.equal(c.row, 'model');
    ids = ['vehicle', 'colour'];
    assert.equal(c.row, 'vehicle');
    assert.equal(c.press('right'), false);
    assert.deepEqual(steps, ['3 colour -1', '3 vehicle 1']);
    assert.equal(c.press('close'), true);
  });

  it('names the keys of each half and the buttons', () => {
    assert.deepEqual(chooseKeys(HALF_BINDINGS.left, undefined), { select: 'W S', change: 'A D', close: 'Space' });
    assert.deepEqual(chooseKeys(HALF_BINDINGS.right, undefined), { select: '↑ ↓', change: '← →', close: '/' });
    assert.match(chooseKeys(undefined, undefined).select, /↑.*↓/);
  });
});
