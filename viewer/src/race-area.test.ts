import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RaceArea, type AreaView } from './race-area.ts';

const at = (x: number, z = 0, mpp = 1, width = 200): AreaView => ({ x, z, mpp, width, height: 100 });
/** An area that has seen the map at x = 0, at time 0. */
const opened = (): RaceArea => {
  const area = new RaceArea();
  assert.equal(area.seen(at(0), 0), true);
  return area;
};

describe('the area of the race list', () => {
  it('is the whole map on screen, right at the first drawing', () => {
    assert.deepEqual(opened().box, { minX: -100, minZ: -50, maxX: 100, maxZ: 50 });
  });

  it('follows a move only once the map stands still', () => {
    const area = opened();
    assert.equal(area.seen(at(50), 1000), false);
    assert.equal(area.seen(at(100), 1150), false);
    assert.equal(area.seen(at(100), 1300), false);
    assert.equal(area.box!.minX, -100);
    assert.equal(area.seen(at(100), 1400), true);
    assert.equal(area.box!.minX, 0);
    assert.equal(area.seen(at(100), 2000), false);
  });

  it('follows a zoom and a new size of the map', () => {
    const area = opened();
    area.seen(at(0, 0, 2), 1000);
    assert.equal(area.seen(at(0, 0, 2), 1300), true);
    assert.deepEqual(area.box, { minX: -200, minZ: -100, maxX: 200, maxZ: 100 });
    area.seen(at(0, 0, 2, 400), 2000);
    assert.equal(area.seen(at(0, 0, 2, 400), 2300), true);
    assert.equal(area.box!.maxX, 400);
  });

  it('stays where it was when the game moves the map, until the player moves it', () => {
    const area = opened();
    area.keep();
    assert.equal(area.seen(at(5000), 1000), false);
    assert.equal(area.seen(at(5000), 3000), false);
    // a new size of the window is no move
    area.seen(at(5000, 0, 1, 300), 4000);
    assert.equal(area.seen(at(5000, 0, 1, 300), 5000), false);
    assert.equal(area.box!.minX, -100);
    area.seen(at(5010, 0, 1, 300), 6000);
    assert.equal(area.seen(at(5010, 0, 1, 300), 6300), true);
    assert.equal(area.box!.minX, 4860);
  });

  it('a move of the game ends a move that the area did not follow yet', () => {
    const area = opened();
    area.seen(at(50), 1000);
    area.keep();
    area.seen(at(5000), 1100);
    assert.equal(area.seen(at(5000), 2000), false);
    assert.equal(area.box!.minX, -100);
  });

  it('take: what the map shows now; reset: what the next drawing shows', () => {
    const area = opened();
    area.keep();
    area.seen(at(5000), 1000);
    area.take();
    assert.equal(area.box!.minX, 4900);
    area.keep();
    area.take();
    assert.equal(area.box, undefined, 'the move of the game is not drawn yet');
    area.seen(at(7000), 2000);
    assert.equal(area.box!.minX, 6900);
    area.keep();
    area.reset();
    assert.equal(area.seen(at(0), 9000), true, 'the map opens at a new place');
    assert.equal(area.box!.minX, -100);
  });
});
