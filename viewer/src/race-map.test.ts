import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterRaces, pageOf } from './race-map.ts';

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
