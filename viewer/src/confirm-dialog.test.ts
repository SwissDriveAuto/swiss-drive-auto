import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { ConfirmDialog, type ConfirmOptions } from './confirm-dialog.ts';
import { BUTTON } from './gamepad.ts';
import { fakePage, FakeNode } from './test-dom.ts';

const dom = fakePage();
let now = 10_000;
Object.defineProperty(performance, 'now', { value: () => now, configurable: true });
const makePad = () => ({ connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) });
let pads = [makePad(), makePad()];
beforeEach(() => {
  pads = [makePad(), makePad()];
});

function ask(opts: ConfirmOptions = {}) {
  dom.body.replaceChildren();
  const said: string[] = [];
  const dialog = new ConfirmDialog(() => pads);
  const root = dialog.root as unknown as FakeNode;
  dom.body.append(root);
  dialog.ask('Sure?', () => said.push('yes'), { onNo: () => said.push('no'), ...opts });
  const buttons = root.all().filter((n) => n.tag === 'button');
  const frame = (ms = 16) => {
    now += ms;
    dialog.update();
  };
  return { dialog, said, frame, mark: () => buttons.findIndex((b) => b.classList.contains('chosen')), tap(pad: number, button: number) {
    pads[pad]!.buttons[button]!.pressed = true;
    frame();
    pads[pad]!.buttons[button]!.pressed = false;
    frame();
  } };
}
const [YES, NO] = [0, 1];

test('Yes has the mark at first, and Enter takes it; the arrows stop at the ends, Tab goes round', () => {
  const g = ask();
  assert.equal(g.mark(), YES);
  for (const [key, at] of [['ArrowLeft', YES], ['ArrowRight', NO], ['ArrowDown', NO], ['ArrowUp', YES], ['Tab', NO], ['Tab', YES], ['KeyD', NO], ['KeyA', YES]] as const) {
    assert.equal(dom.press(key, { key }).stopped, true, 'the game does not get the key');
    assert.equal(g.mark(), at, key);
  }
  dom.press('Enter', { key: 'Enter' });
  assert.deepEqual([g.said, g.dialog.isOpen], [['yes'], false]);
  g.dialog.dispose();
});

test('when a Yes loses something No has the mark at first; Escape and B are No as always', () => {
  for (const answer of [(g: ReturnType<typeof ask>) => void g, () => dom.press('Enter', { key: 'Enter' }), () => dom.press('Escape', { key: 'Escape' }), (g: ReturnType<typeof ask>) => g.tap(1, BUTTON.east)]) {
    const g = ask({ loses: true });
    assert.equal(g.mark(), NO);
    g.frame(400);
    answer(g);
    assert.deepEqual(g.said, g.dialog.isOpen ? [] : ['no']);
    g.dialog.dispose();
  }
  const g = ask({ loses: true });
  dom.press('ArrowLeft', { key: 'ArrowLeft' });
  dom.press('Enter', { key: 'Enter' });
  assert.deepEqual(g.said, ['yes']);
  g.dialog.dispose();
});

test('every gamepad moves the mark with the stick and the D-pad, and presses with A', () => {
  const g = ask({ loses: true });
  g.frame(400);
  pads[1]!.axes[0] = -1;
  g.frame();
  assert.equal(g.mark(), YES);
  pads[1]!.axes[0] = 0;
  g.frame(200);
  g.tap(0, BUTTON.right);
  assert.equal(g.mark(), NO);
  g.tap(1, BUTTON.left);
  g.tap(0, BUTTON.south);
  assert.deepEqual(g.said, ['yes']);
  g.dialog.dispose();
});

test('the mark stays after a click beside the buttons', () => {
  const g = ask({ loses: true });
  (document.activeElement as HTMLElement).blur();
  assert.equal(g.mark(), NO);
  dom.press('Enter', { key: 'Enter' });
  assert.deepEqual(g.said, ['no']);
  g.dialog.dispose();
});

test('a button that was pressed for driving answers nothing', () => {
  pads[0]!.buttons[BUTTON.south]!.pressed = true;
  const g = ask();
  // held from before, and one just after the question came
  g.frame(100);
  g.tap(1, BUTTON.south);
  g.frame(500);
  assert.deepEqual([g.said, g.dialog.isOpen], [[], true]);
  pads[0]!.buttons[BUTTON.south]!.pressed = false;
  g.frame();
  g.tap(0, BUTTON.south);
  assert.deepEqual(g.said, ['yes']);
  g.dialog.dispose();
});
