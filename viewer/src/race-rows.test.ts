import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addResult, FIRST_PLAYER, playerResults, RECENT_RUNS, RESULT_FORMAT, RESULT_VERSION, type PackageStamp, type PlayerResults, type ResultDoc } from './race-model.ts';
import { boardBests, boardRow, classMarker, inLapBand, inTimeBand, median, RACE_CLASSES, raceRow } from './race-rows.ts';

const race = { id: 'sample-race', name: 'Sample sprint', kind: 'sprint' as const, laps: 1, gates: 3, ramps: 1 };
const stamp = { manifest: 'sample', roads: 'sample' } as unknown as PackageStamp;
const estimate = { length: 4200, seconds: 125 };

/** Results after runs of these times in a class (newest last). */
function runs(times: number[], c = RACE_CLASSES[0]!, prev?: PlayerResults): PlayerResults {
  let doc: ResultDoc | undefined = prev && { format: RESULT_FORMAT, version: RESULT_VERSION, id: race.id, created: '2026-01-01T00:00:00Z', updated: '2026-01-01T00:00:00Z', package: stamp, players: { [FIRST_PLAYER]: structuredClone(prev) } };
  for (const [i, time] of times.entries()) doc = addResult(doc, race.id, stamp, time, [], new Date(Date.UTC(2026, 0, 1, 0, i)), c).doc;
  return playerResults(doc, FIRST_PLAYER)!;
}

describe('the category markers', () => {
  it('the vehicle, with a tree when the trees stand and a barrier in realistic races', () => {
    assert.deepEqual(RACE_CLASSES.map((c) => classMarker(c).text), ['🚗🌲', '🚗', '🏍️🌲', '🏍️', '🏎️🌲', '🏎️', '🚗🌲🚧', '🚗🚧', '🏍️🌲🚧', '🏍️🚧', '🏎️🌲🚧', '🏎️🚧']);
  });

  it('a label in words for the tooltip', () => {
    assert.equal(classMarker({ vehicle: 'car', trees: true }).label, 'Car · with trees');
    assert.equal(classMarker({ vehicle: 'bike', trees: false }).label, 'Motorbike · without trees');
    assert.equal(classMarker({ vehicle: 'kart', trees: true }).label, 'Go-kart · with trees');
    assert.equal(classMarker({ vehicle: 'car', trees: true, realistic: true }).label, 'Car · with trees · realistic');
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

describe('a row of a race everybody drives (a plugin tab)', () => {
  const car = { vehicle: 'car' as const, trees: true };
  const bike = { vehicle: 'bike' as const, trees: false };

  it('the time is the median of the class most players drove', () => {
    const row = boardRow({ race, estimate }, [
      { class: car, players: 2, best: 100, holder: 'a', median: 110 },
      { class: bike, players: 5, best: 90, holder: 'b', median: 95, mine: 99 },
    ]);
    assert.ok(row.time?.kind === 'median' && row.time.seconds === 95 && row.time.players === 5 && row.time.marker.text === '🏍️');
    assert.deepEqual(
      row.classes.map((c) => [c.marker.text, c.best]),
      [['🏍️', 99]],
    );
  });

  it('nobody drove it: the estimate, and no best', () => {
    const row = boardRow({ race, estimate }, []);
    assert.deepEqual(row.time, { kind: 'estimate', seconds: 125, length: 4200 });
    assert.deepEqual(row.classes, []);
  });

  it('without a board the player’s own results count', () => {
    const row = boardRow({ race, results: runs([60]) }, undefined);
    assert.equal(row.time?.kind, 'typical');
  });

  it('the board’s bests in the classes’ order', () => {
    const bests = boardBests([
      { class: bike, players: 1, best: 80, holder: 'b' },
      { class: car, players: 1, best: 70, holder: 'a' },
      { class: { vehicle: 'car', trees: false }, players: 0 },
    ]);
    assert.deepEqual(
      bests.map((b) => [b.marker.text, b.best, b.holder]),
      [
        ['🚗🌲', 70, 'a'],
        ['🏍️', 80, 'b'],
      ],
    );
  });
});

describe('the list filters', () => {
  it('time bands in minutes, the upper bound outside', () => {
    assert.ok(inTimeBand(undefined, ''));
    assert.ok(!inTimeBand(undefined, 'lt2'));
    assert.ok(inTimeBand(119, 'lt2') && !inTimeBand(120, 'lt2'));
    assert.ok(inTimeBand(120, '2-4') && !inTimeBand(240, '2-4'));
    assert.ok(inTimeBand(479, '6-8'));
    assert.ok(inTimeBand(599, '8-10') && !inTimeBand(600, '8-10'));
    assert.ok(inTimeBand(600, 'gt10'));
  });

  it('kind: a sprint counts as one lap', () => {
    assert.ok(inLapBand({ kind: 'sprint', laps: 3 }, 'one'));
    assert.ok(inLapBand({ kind: 'circuit', laps: 1 }, 'one'));
    assert.ok(inLapBand({ kind: 'circuit', laps: 2 }, '2') && !inLapBand({ kind: 'circuit', laps: 2 }, '3'));
    assert.ok(inLapBand({ kind: 'circuit', laps: 4 }, 'gt3') && !inLapBand({ kind: 'circuit', laps: 3 }, 'gt3'));
    assert.ok(inLapBand({ kind: 'circuit', laps: 7 }, ''));
  });
});
