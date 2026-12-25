import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterRaces, pageOf, placedItem, racesIn, toolState, usableTool } from './race-map.ts';

const races = ['Riverside sprint', 'Night run', 'riverside hills', 'Hills of Riverside', 'Mountain pass'].map((name) => ({ name }));
const names = (q: string) => filterRaces(races, q).map((r) => r.name);

describe('the race list search', () => {
  it('an empty query lists every race', () => {
    assert.equal(names('').length, 5);
    assert.equal(names('   ').length, 5);
  });

  it('finds the name in any case', () => {
    assert.deepEqual(names('RIVERSIDE'), ['Riverside sprint', 'riverside hills', 'Hills of Riverside']);
  });

  it('every word must be in the name, in any order', () => {
    assert.deepEqual(names('hills riverside'), ['riverside hills', 'Hills of Riverside']);
    assert.deepEqual(names('riverside night'), []);
  });

  it('matches part of a word', () => {
    assert.deepEqual(names('pas'), ['Mountain pass']);
  });
});

describe('the race list by area', () => {
  const area = { minX: -100, minZ: -50, maxX: 100, maxZ: 50 };
  const at = (name: string, x: number, z: number): { name: string; start?: { x: number; z: number } } => ({ name, start: { x, z } });
  const list = [at('inside', 0, 0), at('east', 101, 0), at('corner', 100, -50), at('south', 0, 51), { name: 'no start' }, at('west', -101, 0), at('north', 0, -51)];

  it('lists the races that start in the area or on its edge, in their order, and those without a start', () => {
    assert.deepEqual(racesIn(list, area, true).map((r) => r.name), ['inside', 'corner', 'no start']);
  });

  it('leaves out those without a start where they do not count', () => {
    assert.deepEqual(racesIn(list, area, false).map((r) => r.name), ['inside', 'corner']);
  });

  it('lists every race while there is no area', () => {
    assert.deepEqual(racesIn(list, undefined, false), list);
  });
});

describe('the race list pages', () => {
  it('one page for few races, even none', () => {
    assert.deepEqual(pageOf(0, 0, 20), { page: 0, pages: 1, from: 0, to: 0 });
    assert.deepEqual(pageOf(7, 0, 20), { page: 0, pages: 1, from: 0, to: 7 });
  });

  it('the last page holds the rest', () => {
    assert.deepEqual(pageOf(45, 2, 20), { page: 2, pages: 3, from: 40, to: 45 });
  });

  it('a page out of range is kept within the pages there are', () => {
    assert.equal(pageOf(45, 9, 20).page, 2);
    assert.equal(pageOf(45, -1, 20).page, 0);
    // after a search leaves fewer races
    assert.deepEqual(pageOf(3, 2, 20), { page: 0, pages: 1, from: 0, to: 3 });
  });
});

describe('the designer tools on a race', () => {
  const none = { kind: 'sprint' as const };
  const started = { kind: 'sprint' as const, start: { x: 0, z: 0, yaw: 0 } };
  const finished = { ...started, finish: { x: 0, z: -100, yaw: 0 } };
  const circuit = { ...started, kind: 'circuit' as const };

  it('without a start: Start and Ramp work, Checkpoint and Finish wait for the start', () => {
    assert.equal(toolState(none, 'start'), 'ok');
    assert.equal(toolState(none, 'ramp'), 'ok');
    assert.equal(toolState(none, 'select'), 'ok');
    assert.equal(toolState(none, 'remove'), 'ok');
    assert.equal(toolState(none, 'checkpoint'), 'needs-start');
    assert.equal(toolState(none, 'finish'), 'needs-start');
    assert.equal(usableTool(none, 'checkpoint'), 'start');
    assert.equal(usableTool(none, 'select'), 'select');
  });

  it('the Start tool hides once the start is placed, and the tool becomes Checkpoint', () => {
    assert.equal(toolState(started, 'start'), 'hidden');
    assert.equal(toolState(started, 'checkpoint'), 'ok');
    assert.equal(toolState(started, 'finish'), 'ok');
    assert.equal(usableTool(started, 'start'), 'checkpoint');
  });

  it('the Finish tool hides once the finish is placed (the tool becomes Select), and always on a circuit', () => {
    assert.equal(toolState(finished, 'finish'), 'hidden');
    assert.equal(usableTool(finished, 'finish'), 'select');
    assert.equal(toolState(circuit, 'finish'), 'hidden');
    assert.equal(toolState({ kind: 'circuit' }, 'finish'), 'hidden');
  });

  it('a hidden tool key selects what is placed (a circuit: its start line)', () => {
    assert.deepEqual(placedItem(started, 'start'), { kind: 'start' });
    assert.deepEqual(placedItem(finished, 'finish'), { kind: 'finish' });
    assert.deepEqual(placedItem(circuit, 'finish'), { kind: 'start' });
    assert.equal(placedItem(started, 'finish'), undefined);
  });
});
