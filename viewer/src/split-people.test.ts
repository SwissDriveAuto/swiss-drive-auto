import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VehicleChoice } from './split-choice.ts';
import { SplitPeople } from './split-people.ts';
import { SPLIT_PEOPLE_KEY, SPLIT_VEHICLES_KEY } from './storage-keys.ts';

function browser(saved: Record<string, unknown> = {}) {
  const data = new Map(Object.entries(saved).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}
/** What somebody drives, with a mark to tell it from others. */
const drives = (vehicle: number) => ({ vehicle }) as VehicleChoice;
const sides = (p: SplitPeople) => [0, 1].map((i) => [p.who(i)?.name, (p.vehicles(i) as VehicleChoice | undefined)?.vehicle]);

test('two names with their vehicles are on their sides again the next time', () => {
  const storage = browser();
  const p = new SplitPeople(storage);
  assert.equal(p.type(0, '  Ann ', drives(0)), true);
  assert.equal(p.type(1, 'Ben', drives(1)), true);
  p.setVehicles(1, drives(2));
  assert.deepEqual(sides(p), [['Ann', 0], ['Ben', 2]]);
  assert.deepEqual(sides(new SplitPeople(storage)), sides(p));
});

test('who takes the name of the other side changes places with them, and that can be undone', () => {
  const p = new SplitPeople(browser());
  p.type(0, 'Ann', drives(0));
  p.type(1, 'Ben', drives(1));
  const back = p.choose(0, p.who(1)!.id, drives(0));
  assert.deepEqual(sides(p), [['Ben', 1], ['Ann', 0]]);
  back!();
  assert.deepEqual(sides(p), [['Ann', 0], ['Ben', 1]]);
  // typed, in other letters: still one person
  p.type(1, 'ANN', drives(1));
  assert.deepEqual(sides(p), [['Ben', 1], ['Ann', 0]]);
  assert.equal(p.names.length, 2);
});

test('who has no name takes their vehicle to the other side too', () => {
  const p = new SplitPeople(browser());
  p.type(1, 'Ben', drives(1));
  p.setVehicles(0, drives(2));
  p.choose(0, p.who(1)!.id, drives(2));
  assert.deepEqual(sides(p), [['Ben', 1], [undefined, 2]]);
  p.choose(0, undefined, drives(1));
  assert.deepEqual(sides(p)[0], [undefined, 2], 'without a name again: the vehicle of the side');
});

test('a name needs a letter, and who types over their name stays the same person', () => {
  const p = new SplitPeople(browser());
  for (const text of ['', '  ', '123', '?!']) assert.equal(p.type(0, text, drives(0)), false);
  assert.deepEqual([p.names, p.who(0)], [[], undefined]);
  p.type(0, 'ann', drives(0));
  const { id } = p.who(0)!;
  p.type(0, 'Ann', drives(1));
  assert.deepEqual(p.who(0), { id, name: 'Ann', vehicles: drives(0) });
  p.type(0, 'Жанна', drives(1));
  assert.deepEqual(p.names, [{ id, name: 'Жанна', vehicles: drives(0) }], 'the old name is not in the list');
  // without a name: somebody new
  p.choose(0, undefined, drives(0));
  p.type(0, 'Ben', drives(2));
  assert.notEqual(p.who(0)!.id, id);
  assert.deepEqual(p.names.map((n) => n.name), ['Жанна', 'Ben']);
  // a name that is known: that person, and Ben stays Ben
  p.type(0, 'жанна', drives(2));
  assert.deepEqual([p.who(0)!.id, p.names.map((n) => n.name)], [id, ['Жанна', 'Ben']]);
});

test('the vehicles of the second person from before there were names are taken over once', () => {
  const storage = browser({ [SPLIT_VEHICLES_KEY]: { version: 1, players: { 2: drives(2), 3: drives(1) } } });
  const p = new SplitPeople(storage);
  assert.deepEqual(sides(p), [[undefined, undefined], [undefined, 2]]);
  p.setVehicles(1, drives(1));
  assert.deepEqual(sides(new SplitPeople(storage)), sides(p), 'then the own ones count');
});

test('damaged data costs only what is damaged', () => {
  for (const text of ['', '{', '[]', '7', '{"version":9,"names":[]}']) assert.deepEqual(sides(new SplitPeople(browser({ [SPLIT_PEOPLE_KEY]: text }))), [[undefined, undefined], [undefined, undefined]], text);
  const names = [null, { id: 'n1', name: 'Ann', vehicles: drives(1) }, { id: 'n1', name: 'Twice' }, { id: 'x', name: 'Cat' }, { id: 'n4', name: '42' }, { id: 'n5', name: 'ann' }, { id: 'n7', name: 'Ben' }];
  const p = new SplitPeople(browser({ [SPLIT_PEOPLE_KEY]: { version: 1, names, sides: [{ who: 'n1' }, { who: 'n1', vehicles: drives(2) }] } }));
  assert.deepEqual(p.names.map((n) => n.name), ['Ann', 'Ben']);
  assert.deepEqual(sides(p), [['Ann', 1], [undefined, 2]], 'nobody is on both sides');
  p.type(1, 'Dan', drives(0));
  assert.equal(p.who(1)!.id, 'n8');
  for (const wrong of [{ names: 3, sides: 'x' }, { names: {}, sides: [null, 4] }]) assert.deepEqual(new SplitPeople(browser({ [SPLIT_PEOPLE_KEY]: { version: 1, ...wrong } })).names, []);
});

test('without a storage, or with a full one, it holds for the visit', () => {
  const full = { getItem: () => null, setItem: () => { throw new Error('full'); }, removeItem: () => undefined };
  const blocked = { ...full, getItem: () => { throw new Error('blocked'); } };
  for (const storage of [undefined, full, blocked]) {
    const p = new SplitPeople(storage);
    p.type(0, 'Ann', drives(1));
    assert.deepEqual(sides(p)[0], ['Ann', 1]);
  }
});
