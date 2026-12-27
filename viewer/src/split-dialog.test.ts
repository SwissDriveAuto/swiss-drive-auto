/** The names in the dialog before the split screen, on a small page. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultBindings } from './bindings.ts';
import { DEFAULT_OPTIONS } from './settings.ts';
import { SplitChoices } from './split-choice.ts';
import { SplitDialog } from './split-dialog.ts';
import { SplitPeople } from './split-people.ts';
import { FakeEvent, fakePage, FakeNode } from './test-dom.ts';

const dom = fakePage();
// (the two calls of a table that the dialog uses)
Object.assign(FakeNode.prototype, {
  insertRow(this: FakeNode) { const row = new FakeNode('tr'); this.append(row); return row; },
  insertCell(this: FakeNode) { const cell = new FakeNode('td'); this.append(cell); return cell; },
});

function setup() {
  const started: unknown[] = [];
  const choices = new SplitChoices({ people: new SplitPeople(undefined), options: () => DEFAULT_OPTIONS, vehicles: { of: () => [], paint: () => undefined }, show: () => undefined });
  const dialog = new SplitDialog({ choices, bindings: defaultBindings, keyLayout: () => undefined, start: (people) => void started.push(people), onToggle: () => undefined });
  const root = dialog.root as unknown as FakeNode;
  dom.body.replaceChildren(root);
  dialog.open();
  const all = (name: string) => root.all().filter((n) => n.classList.contains(name));
  const key = (code: string, k = code) => {
    const e = dom.press(code, { key: k });
    dialog.update();
    return e;
  };
  key('KeyW');
  key('ArrowUp');
  const type = (side: number, text: string, end = 'Enter') => {
    const field = all('split-name-field')[side]!;
    field.focus();
    field.value = text;
    key(end);
  };
  const start = () => all('split-start')[0]!;
  return { start, dialog, choices, started, all, key, type, field: (side: number) => all('split-name-field')[side]!, names: () => [0, 1].map((i) => choices.who(i)?.name), shown: () => all('split-name-field').map((f) => f.value) };
}

test('a name is typed: no key joins, drives, changes the vehicle or starts meanwhile', () => {
  const g = setup();
  g.field(0).focus();
  // F changes the vehicle of the left half, X takes the next name
  for (const code of ['KeyF', 'KeyX', 'KeyO']) assert.equal(g.key(code).defaultPrevented, false, 'it goes into the field');
  assert.deepEqual([g.choices.kind(0), g.choices.kind(1)], ['car', 'car']);
  g.type(0, ' Ann ');
  assert.equal(g.started.length, 0, 'Enter ends the typing');
  assert.deepEqual([g.names(), g.shown()], [['Ann', undefined], ['Ann', '']]);
  g.type(0, 'Anna');
  g.type(0, 'Ann');
  assert.deepEqual(g.choices.names.map((n) => n.name), ['Ann'], 'the same person with another name');
  g.type(1, 'Ben', 'Escape');
  assert.deepEqual([g.names(), g.shown(), g.dialog.isOpen], [['Ann', undefined], ['Ann', ''], true]);
  g.type(1, '42');
  assert.deepEqual([g.names(), g.shown()], [['Ann', undefined], ['Ann', '']]);
  g.key('KeyF');
  assert.equal(g.choices.kind(0), 'bike', 'the keys are the players’ again');
  g.key('Enter');
  g.key('Enter');
  assert.equal(g.started.length, 0, 'Enter that is not on the button starts nothing');
  g.start().click();
  assert.equal(g.started.length, 1);
  g.dialog.dispose();
});

test('a name that is typed and left with a click counts too', () => {
  const g = setup();
  g.field(1).focus();
  g.field(1).value = 'Ben';
  g.field(1).dispatch(new FakeEvent('change'));
  assert.deepEqual(g.names(), [undefined, 'Ben']);
  g.dialog.dispose();
});

test('the list has the other names, and the one of the other side swaps the two with their vehicles', () => {
  const g = setup();
  assert.deepEqual(g.all('split-more').map((b) => b.hidden), [true, true], 'no names yet');
  g.type(0, 'Ann');
  g.type(1, 'Ben');
  g.key('KeyO');
  const field = g.field(0);
  g.all('split-more')[0]!.click();
  const list = () => g.all('split-names')[0]!;
  assert.equal(list().hidden, false);
  assert.deepEqual(list().children.map((b) => b.textContent), ['Ben', 'Player 1']);
  // Escape closes the list first
  g.key('Escape');
  assert.deepEqual([list().hidden, g.dialog.isOpen], [true, true]);
  g.all('split-more')[0]!.click();
  list().children[0]!.click();
  assert.deepEqual([g.names(), g.shown(), list().hidden], [['Ben', 'Ann'], ['Ben', 'Ann'], true]);
  assert.deepEqual([g.choices.kind(0), g.choices.kind(1)], ['bike', 'car']);
  assert.equal(g.field(0), field, 'the field stays the same one');
  // the key of a half takes the next name, but none that was typed here
  g.key('KeyX');
  assert.deepEqual(g.names(), ['Ben', 'Ann']);
  g.key('Escape');
  assert.equal(g.dialog.isOpen, false);
  g.dialog.dispose();
});

test('nobody starts while somebody still chooses, and the dialog says who', () => {
  const g = setup();
  const hint = () => g.all('split-start-hint')[0]!.textContent;
  g.type(0, 'UNKNOWN');
  assert.deepEqual([g.names()[0], g.start().disabled, hint()], ['UNKNOWN', false, '']);
  // V: the left half chooses its vehicle
  g.key('KeyV');
  assert.deepEqual([g.start().disabled, hint()], [true, 'UNKNOWN is still choosing.']);
  g.start().dispatch(new FakeEvent('click'));
  g.key('Enter');
  assert.equal(g.started.length, 0);
  // Space: done
  g.key('Space');
  assert.equal(g.start().disabled, false);
  // the list of names of the other one
  g.all('split-more')[1]!.click();
  assert.deepEqual([g.start().disabled, hint()], [true, 'Player 2 is still choosing.']);
  g.key('Escape');
  g.start().click();
  assert.equal(g.started.length, 1);
  g.dialog.dispose();
});

test('A that was pressed while somebody typed starts nothing', () => {
  const pads = [0, 1].map((index) => ({ id: `Pad ${index}`, index, connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }));
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => pads }, configurable: true });
  const g = setup();
  try {
    g.dialog.close();
    g.dialog.open();
    const later = performance.now.bind(performance);
    let ahead = 0;
    performance.now = () => later() + ahead;
    const press = (pad: number, button: number) => {
      for (const pressed of [true, false]) {
        pads[pad]!.buttons[button]!.pressed = pressed;
        for (let i = 0; i < 2; i++) {
          ahead += 200;
          g.dialog.update();
        }
      }
    };
    try {
      press(0, 0);
      press(1, 0);
      press(1, 12);
      assert.ok(g.start().classList.contains('chosen'));
      g.field(0).focus();
      g.dialog.update();
      g.field(0).value = 'UNKNOWN';
      pads[1]!.buttons[0]!.pressed = true;
      g.key('Enter');
      g.dialog.update();
      assert.deepEqual([g.started.length, g.names()[0]], [0, 'UNKNOWN']);
      pads[1]!.buttons[0]!.pressed = false;
      g.dialog.update();
      // the same while somebody chooses with the mouse
      g.all('split-more')[0]!.click();
      g.dialog.update();
      pads[1]!.buttons[0]!.pressed = true;
      g.all('split-more')[0]!.click();
      g.dialog.update();
      g.dialog.update();
      assert.equal(g.started.length, 0);
      pads[1]!.buttons[0]!.pressed = false;
      g.dialog.update();
      press(1, 0);
      assert.equal(g.started.length, 1);
    } finally {
      delete (performance as { now?: unknown }).now;
    }
  } finally {
    g.dialog.dispose();
    if (before) Object.defineProperty(globalThis, 'navigator', before);
  }
});
