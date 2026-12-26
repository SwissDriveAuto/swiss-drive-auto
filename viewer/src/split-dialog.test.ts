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
  return { dialog, choices, started, all, key, type, field: (side: number) => all('split-name-field')[side]!, names: () => [0, 1].map((i) => choices.who(i)?.name), shown: () => all('split-name-field').map((f) => f.value) };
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
  // the key of a half takes the next name: here back again
  g.key('KeyX');
  g.key('Escape');
  assert.equal(g.dialog.isOpen, false);
  g.dialog.dispose();
});
