/** The box after a race for two: every gamepad and the keyboard choose a button and press it. */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { BUTTON } from './gamepad.ts';
import { SplitResult } from './split-result.ts';
import { fakePage, FakeNode } from './test-dom.ts';

const dom = fakePage();
Object.assign(FakeNode.prototype, {
  insertRow(this: FakeNode) { const row = new FakeNode('tr'); this.append(row); return row; },
  insertCell(this: FakeNode) { const cell = new FakeNode('td'); this.append(cell); return cell; },
});
let now = 10_000;
Object.defineProperty(performance, 'now', { value: () => now, configurable: true });

interface Pad { id: string; mapping: string; connected: boolean; axes: number[]; buttons: { pressed: boolean; value: number }[] }
/** A PlayStation 3 gamepad as a browser shows it: with the standard layout, or with the numbers of the system. */
const ps3 = (mapping = 'standard'): Pad => ({ id: 'Sony PLAYSTATION(R)3 Controller (Vendor: 054c Product: 0268)', mapping, connected: true, axes: [0, 0, 0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) });
const xbox = (): Pad => ({ ...ps3(), id: 'Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)' });
let pads: Pad[] = [];
Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });

function setup(races = 0) {
  dom.body.replaceChildren();
  const did: string[] = [];
  const box = new SplitResult({ again: () => did.push('again'), another: () => did.push('another'), choose: (id) => did.push(id), closed: () => did.push('closed'), onToggle: () => undefined, keyLayout: () => undefined });
  const root = box.root as unknown as FakeNode;
  dom.body.append(root);
  if (races) box.showRaces(Array.from({ length: races }, (_, i) => ({ id: `race-${i}`, name: `Race ${i}`, length: 1000, away: i })));
  else box.showResult('Street race', [{ racer: 0, place: 1, time: 50, gates: [0] }, { racer: 1, place: 2, time: 51, gap: 1, gates: [1] }] as never, [{ name: 'Ann', colour: 'red' }, { name: 'Ben', colour: 'blue' }]);
  const frame = (ms = 16) => {
    now += ms;
    box.update();
  };
  const press = (pad: Pad, button: number) => {
    pad.buttons[button]!.pressed = true;
    frame();
    pad.buttons[button]!.pressed = false;
    frame(200);
  };
  const buttons = () => root.all().filter((n) => n.tag === 'button' && !n.classList.contains('icon-button') && !n.classList.contains('panel-close'));
  frame(1000);
  return { box, did, frame, press, root, marks: () => buttons().flatMap((b, i) => (b.classList.contains('chosen') ? [i] : [])), hint: () => root.all().find((n) => n.classList.contains('split-result-hint'))!.textContent };
}

beforeEach(() => {
  pads = [xbox(), xbox()];
});

test('one push of the left stick is one step, for every player and also when it trembles at the limit', () => {
  const g = setup();
  assert.deepEqual(g.marks(), [0]);
  const { axes } = pads[1]!;
  for (const x of [0.3, 0.61, 0.58, 0.62, 1, 0.5, 1]) {
    axes[0] = x;
    g.frame();
  }
  // from the right to the lower right: still the same push
  [axes[0], axes[1]] = [0.6, 0.9];
  g.frame(300);
  assert.deepEqual(g.marks(), [1]);
  axes[0] = axes[1] = 0;
  g.frame();
  pads[0]!.axes[1] = -1;
  g.frame(200);
  assert.deepEqual(g.marks(), [0]);
  g.box.dispose();
});

test('a stick or a button that is down when the box opens does nothing until it is let go', () => {
  pads[0]!.axes[0] = 1;
  pads[1]!.buttons[BUTTON.south]!.pressed = true;
  const g = setup();
  g.frame(1000);
  assert.deepEqual([g.marks(), g.did], [[0], []]);
  pads[0]!.axes[0] = 0;
  g.frame();
  pads[0]!.axes[0] = 1;
  g.frame();
  assert.deepEqual(g.marks(), [1]);
  g.box.dispose();
});

test('in the list of the races a stick that stays pushed goes on slowly', () => {
  const g = setup(9);
  pads[0]!.axes[1] = 1;
  g.frame();
  assert.deepEqual(g.marks(), [1]);
  g.frame(400);
  assert.deepEqual(g.marks(), [1]);
  for (let i = 0; i < 60; i++) g.frame();
  const [at] = g.marks();
  assert.ok(at! >= 4 && at! <= 5, `${at} after 1.4 s`);
  pads[0]!.axes[1] = 0;
  g.frame();
  g.press(pads[1]!, BUTTON.start);
  assert.deepEqual(g.did, [`race-${at}`]);
  g.box.dispose();
});

test('a direction that stays down goes on in the result too, with a gamepad and with a key', () => {
  const g = setup();
  pads[1]!.buttons[BUTTON.right]!.pressed = true;
  g.frame();
  assert.deepEqual(g.marks(), [1]);
  g.frame(510);
  assert.deepEqual(g.marks(), [0]);
  g.frame(100);
  assert.deepEqual(g.marks(), [0]);
  g.frame(160);
  assert.deepEqual(g.marks(), [1]);
  pads[1]!.buttons[BUTTON.right]!.pressed = false;
  g.frame(300);
  dom.press('KeyD', { key: 'd' });
  const again = () => dom.press('KeyD', { key: 'd', repeat: true } as object);
  again();
  assert.deepEqual(g.marks(), [0], 'not as fast as the keyboard repeats');
  now += 260;
  again();
  assert.deepEqual(g.marks(), [1]);
  g.box.dispose();
});

test('W A S D and the arrows choose, Enter and Space press', () => {
  const g = setup();
  for (const [code, at] of [['KeyD', 1], ['KeyA', 0], ['KeyS', 1], ['KeyW', 0], ['ArrowRight', 1], ['ArrowLeft', 0], ['ArrowDown', 1], ['ArrowUp', 0], ['KeyS', 1]] as const) {
    dom.press(code, { key: code });
    assert.deepEqual(g.marks(), [at], code);
  }
  dom.press('Space', { key: ' ' });
  assert.deepEqual(g.did, ['another']);
  g.box.dispose();
});

test('the mark stays after a click beside the buttons, and a press takes the marked one', () => {
  const g = setup();
  g.press(pads[0]!, BUTTON.right);
  (document.activeElement as HTMLElement).blur();
  g.frame();
  assert.deepEqual(g.marks(), [1]);
  dom.press('Enter', { key: 'Enter' });
  assert.deepEqual(g.did, ['another']);
  const again = setup();
  again.press(pads[0]!, BUTTON.right);
  (document.activeElement as HTMLElement).blur();
  again.press(pads[1]!, BUTTON.right);
  assert.deepEqual(again.marks(), [0], 'one step on from the marked one');
  g.box.dispose();
  again.box.dispose();
});

test('one gamepad that the browser shows twice makes one step', () => {
  const g = setup();
  for (const p of pads) p.buttons[BUTTON.right]!.pressed = true;
  g.frame();
  assert.deepEqual(g.marks(), [1]);
  for (const p of pads) p.buttons[BUTTON.right]!.pressed = false;
  g.frame(500);
  // the second one a frame later
  pads[0]!.axes[0] = -1;
  g.frame();
  pads[1]!.axes[0] = -1;
  g.frame();
  assert.deepEqual(g.marks(), [0]);
  g.box.dispose();
});

test('a PlayStation 3 gamepad with the standard layout: D-pad, stick, Cross, and its names in the line', () => {
  pads = [ps3()];
  const g = setup();
  assert.match(g.hint(), /Cross/);
  assert.match(g.hint(), /W A S D/);
  g.press(pads[0]!, BUTTON.right);
  assert.deepEqual(g.marks(), [1]);
  g.press(pads[0]!, BUTTON.south);
  assert.deepEqual(g.did, ['another']);
  g.box.dispose();
});

test('without the standard layout the stick and Cross work; the D-pad has other numbers', () => {
  pads = [ps3('')];
  const g = setup();
  pads[0]!.axes[0] = 1;
  g.frame();
  assert.deepEqual(g.marks(), [1]);
  pads[0]!.axes[0] = 0;
  g.frame(200);
  // up, down, left, right are 13 to 16 on it (the driver of Linux)
  g.press(pads[0]!, 16);
  assert.deepEqual(g.marks(), [1], 'D-pad right does nothing');
  g.press(pads[0]!, 0);
  assert.deepEqual(g.did, ['another']);
  g.box.dispose();
});

test('the line names the buttons of the gamepads that are connected', () => {
  pads = [xbox(), ps3()];
  const g = setup();
  assert.match(g.hint(), /A \/ Cross/);
  pads = [];
  g.frame();
  assert.doesNotMatch(g.hint(), /Gamepad/);
  g.box.dispose();
});
