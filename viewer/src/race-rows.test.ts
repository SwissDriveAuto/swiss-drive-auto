import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addResult, RECENT_RUNS, type PackageStamp, type ResultDoc } from './race-model.ts';
import { classMarker, median, RACE_CLASSES, raceRow } from './race-rows.ts';

const race = { id: 'sample-race', name: 'Sample sprint', kind: 'sprint' as const, laps: 1, gates: 3, ramps: 1 };
const stamp = { manifest: 'sample', roads: 'sample' } as unknown as PackageStamp;
const estimate = { length: 4200, seconds: 125 };

/** Results after runs of these times in a class (newest last). */
function runs(times: number[], c = RACE_CLASSES[0]!, prev?: ResultDoc): ResultDoc {
  let doc = prev;
  for (const [i, time] of times.entries()) doc = addResult(doc, race.id, stamp, time, [], new Date(Date.UTC(2026, 0, 1, 0, i)), c).doc;
  return doc!;
}

describe('the category markers', () => {
  it('the vehicle, with a tree when the trees stand', () => {
    assert.deepEqual(RACE_CLASSES.map((c) => classMarker(c).text), ['🚗🌲', '🚗', '🏍️🌲', '🏍️']);
  });

  it('a label in words for the tooltip', () => {
    assert.equal(classMarker({ vehicle: 'car', trees: true }).label, 'Car · with trees');
    assert.equal(classMarker({ vehicle: 'bike', trees: false }).label, 'Motorbike · without trees');
  });
});

describe('the median', () => {
  it('odd, even and none', () => {
    assert.equal(median([30, 10, 20]), 20);
    assert.equal(median([40, 10, 20, 30]), 25);
    assert.equal(median([]), undefined);
  });
});

describe('a race row', () => {
  it('before the first run: the estimate, no classes', () => {
    const row = raceRow({ race, estimate });
    assert.deepEqual(row.time, { kind: 'estimate', seconds: 125, length: 4200 });
    assert.equal(row.length, 4200);
    assert.deepEqual(row.classes, []);
  });

  it('no start yet: no time at all', () => {
    const row = raceRow({ race });
    assert.equal(row.time, undefined);
    assert.equal(row.length, undefined);
  });

  it('after runs: the typical time (median) and the best, no estimate', () => {
    const row = raceRow({ race, results: runs([70, 60, 65, 90]), estimate });
    assert.equal(row.time?.kind, 'typical');
    if (row.time?.kind !== 'typical') return;
    assert.equal(row.time.seconds, 67.5);
    assert.equal(row.time.best, 60);
    assert.equal(row.time.runs, 4);
    assert.equal(row.time.class.marker.text, '🚗🌲');
  });

  it('the typical time comes from the class played most; every class with runs has its best', () => {
    const car = runs([70, 60]);
    const both = runs([50, 52, 55], { vehicle: 'bike', trees: false }, car);
    const row = raceRow({ race, results: both, estimate });
    assert.deepEqual(row.classes.map((c) => [c.marker.text, c.best, c.runs]), [['🚗🌲', 60, 2], ['🏍️', 50, 3]]);
    assert.ok(row.time?.kind === 'typical' && row.time.class.marker.text === '🏍️' && row.time.seconds === 52);
  });

  it('a tie goes to the earlier class (the car with trees first)', () => {
    const row = raceRow({ race, results: runs([40], { vehicle: 'car', trees: false }, runs([50])) });
    assert.ok(row.time?.kind === 'typical' && row.time.class.marker.text === '🚗🌲');
  });

  it('only the last runs kept count', () => {
    const many = runs(Array.from({ length: RECENT_RUNS + 5 }, (_, i) => 100 + i));
    const row = raceRow({ race, results: many });
    assert.ok(row.time?.kind === 'typical' && row.time.runs === RECENT_RUNS);
  });
});
