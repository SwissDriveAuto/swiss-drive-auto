import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';
import { OwnRacePlaces } from './own-race-places.ts';
import { filterRaces } from './race-map.ts';
import { inFrame, newRace, type RaceDoc } from './race-model.ts';
import * as computing from './race-places-at.ts';
import type { PlacedCourse } from './race-places-at.ts';
import { countRegions } from './race-places.ts';
import { digestCourse, raceDigest } from './race-summary.ts';

/** Public places, LV95. */
const AT = { bern: [2_600_000, 1_199_800], thun: [2_614_600, 1_178_500], zurich: [2_683_000, 1_248_000] } as const;
const STAMP = { format: 'yourmap-world', version: 2, origin: { e0: 2_600_000, n0: 1_200_000 }, data: 'invented 2026' };
const OTHER = { ...STAMP, origin: { e0: 2_610_000, n0: 1_190_000 } };
const pose = (at: keyof typeof AT) => ({ x: AT[at][0] - STAMP.origin.e0, z: STAMP.origin.n0 - AT[at][1], yaw: 0 });
const race = (id: string, from: keyof typeof AT, to: keyof typeof AT): RaceDoc => ({ ...newRace(id, STAMP, new Date('2026-01-01T00:00:00Z')), id, start: pose(from), finish: pose(to) });

/** The list of a player: `races` can be changed; `computed` counts the races that were computed. */
function setUp(...list: RaceDoc[]) {
  const races = new Map<string, PlacedCourse | undefined>(list.map((r) => [r.id, r]));
  const state = { races, computed: 0, gates: 0, shown: true, gate: undefined as (() => Promise<void>) | undefined, loads: 0, changes: 0, fail: false, settlements: undefined as ReturnType<NonNullable<ConstructorParameters<typeof OwnRacePlaces>[0]['settlements']>> };
  let wake = (): void => undefined;
  const places = new OwnRacePlaces({
    course: (id) => races.get(id),
    settlements: () => state.settlements,
    shown: () => state.shown,
    changed: () => (state.changes++, wake()),
    load: async () => {
      state.loads++;
      if (state.fail) throw new Error('offline');
      return { ...computing, racePlacesInSteps: (course, settlements, rest) => (state.computed++, computing.racePlacesInSteps(course, settlements, async () => (state.gates++, await state.gate?.(), rest()))) };
    },
  });
  const want = (): void => places.want([...races.keys()]);
  /** Asks and waits until the list is told. */
  const update = () => new Promise<void>((done) => ((wake = done), want()));
  const quiet = () => new Promise((done) => setTimeout(done, 30));
  const entries = () => [...races.keys()].map((id) => ({ id, name: `Race ${id}`, ...(places.of(id) ? { places: places.of(id)! } : {}) }));
  return { state, places, want, update, quiet, entries, found: (query: string) => filterRaces(entries(), query).map((r) => r.id), regions: () => Object.fromEntries(countRegions(entries())) };
}

describe("the places of the player's own races", () => {
  beforeEach(() => void mock.method(console, 'warn', () => undefined));

  it('count in the canton filter and are found by town, from the race or its digest', async () => {
    const t = setUp(race('a', 'bern', 'thun'), race('b', 'zurich', 'bern'));
    t.state.races.set('c', digestCourse(raceDigest(race('c', 'zurich', 'zurich'))));
    t.want();
    assert.deepEqual([t.regions(), t.found('zurich')], [{}, []], 'the list does not wait');
    await t.update();
    assert.deepEqual(t.regions(), { BE: 2, ZH: 2 });
    assert.deepEqual([t.found('zurich'), t.found('thun')], [['b', 'c'], ['a']]);
    assert.equal(t.state.changes, 1, 'told once for all races');
  });

  it('are computed again only for a course that changed', async () => {
    const t = setUp(race('a', 'bern', 'bern'), race('b', 'bern', 'thun'));
    await t.update();
    t.want();
    // the document after its digest, a new name, another block of the map: the same places
    t.state.races.set('a', digestCourse(raceDigest(race('a', 'bern', 'bern'))));
    t.state.races.set('b', { ...inFrame(race('b', 'bern', 'thun'), OTHER) });
    t.want();
    await t.quiet();
    assert.deepEqual([t.state.computed, t.state.changes], [2, 1]);
    // a gate moved
    t.state.races.set('a', race('a', 'bern', 'zurich'));
    const update = t.update();
    assert.deepEqual(t.regions(), { BE: 2 }, 'the ones before, until the new ones are here');
    await update;
    assert.deepEqual([t.regions(), t.state.computed], [{ BE: 2, ZH: 1 }, 3]);
    // undone, copied, deleted
    t.state.races.set('a', race('a', 'bern', 'bern'));
    t.state.races.set('copy', race('copy', 'bern', 'thun'));
    t.state.races.delete('b');
    await t.update();
    assert.deepEqual([t.regions(), t.places.of('b')], [{ BE: 2 }, undefined]);
  });

  it('a gate that moves by less than a metre is looked up again', async () => {
    const a = race('a', 'bern', 'thun');
    const t = setUp(a);
    await t.update();
    t.state.races.set('a', { ...a, start: { ...a.start!, x: a.start!.x + 0.4 } });
    t.want();
    await t.quiet();
    assert.equal(t.state.computed, 2);
  });

  it('a race without its start has no places at once', async () => {
    const t = setUp(race('a', 'bern', 'thun'), race('b', 'zurich', 'zurich'));
    await t.update();
    const { start: _start, ...noStart } = race('a', 'bern', 'thun');
    t.state.races.set('a', noStart);
    t.want();
    assert.deepEqual(t.regions(), { ZH: 1 });
  });

  it('a race that changes or goes while it is computed does not get the old places; one that stays is computed once', async () => {
    for (const [change, computed, regions] of [['none', 1, { BE: 1 }], ['moved', 2, { ZH: 1 }], ['no start', 1, {}], ['deleted', 1, {}]] as const) {
      const t = setUp(race('a', 'bern', 'thun'));
      const { start: _start, ...noStart } = race('a', 'bern', 'thun');
      let first = true;
      t.state.gate = async () => {
        if (!first) return;
        first = false;
        if (change === 'moved') t.state.races.set('a', race('a', 'zurich', 'zurich'));
        if (change === 'no start') t.state.races.set('a', noStart);
        if (change === 'deleted') t.state.races.delete('a');
        t.want();
      };
      t.want();
      await t.quiet();
      assert.deepEqual([t.state.computed, t.places.of('a') && t.regions()], [computed, change === 'none' || change === 'moved' ? regions : undefined], change);
    }
  });

  it('a lookup that is not valid any more stops at the next gate', async () => {
    const long = (id: string, at: keyof typeof AT) => ({ ...race(id, at, at), checkpoints: Array.from({ length: 50 }, () => pose(at)) });
    const t = setUp(long('a', 'bern'));
    t.state.gate = async () => {
      if (t.state.gates !== 1) return;
      t.state.races.delete('a');
      t.want();
    };
    t.want();
    await t.quiet();
    assert.equal(t.state.gates, 1);
  });

  it('nothing is computed while the list is not shown; shown again, it goes on', async () => {
    const t = setUp(race('a', 'bern', 'thun'), race('b', 'zurich', 'zurich'));
    t.want();
    t.state.shown = false;
    await t.quiet();
    assert.deepEqual([t.state.computed, t.places.outdated], [0, true]);
    t.state.shown = true;
    await t.update();
    assert.deepEqual([t.regions(), t.places.outdated], [{ BE: 1, ZH: 1 }, false]);
    t.state.settlements = { origin: STAMP.origin, places: [] };
    assert.equal(t.places.outdated, true, 'other settlements');
  });

  it('have the villages once the settlements are here', async () => {
    const t = setUp(race('a', 'bern', 'thun'));
    await t.update();
    t.state.settlements = { origin: STAMP.origin, places: [['Made-up village', 1, 100, 200, 0]] };
    await t.update();
    assert.deepEqual(t.found('made-up'), ['a']);
  });

  it('nothing is loaded without a race that has a start; a race whose gates are not known has no places', async () => {
    const { start: _start, ...noStart } = race('a', 'bern', 'thun');
    const { origin: _origin, ...noOrigin } = STAMP;
    const t = setUp(noStart, { ...race('b', 'bern', 'thun'), package: noOrigin });
    t.state.races.set('c', undefined);
    t.want();
    await t.quiet();
    assert.deepEqual([t.state.loads, t.regions()], [0, {}]);
  });

  it('a failed load leaves the list without places, and is not tried again at once', async () => {
    const t = setUp(race('a', 'bern', 'thun'));
    t.state.fail = true;
    t.want();
    await t.quiet();
    t.want();
    await t.quiet();
    assert.deepEqual([t.state.loads, t.state.changes, t.regions()], [1, 0, {}]);
  });
});
