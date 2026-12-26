import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { countRegions, findsRace, regionsOf, rolesIn, sortByRole, townOf, type RacePlaces } from './race-places.ts';

const place = (town: string, canton: string, village?: string) => ({ town, canton, country: 'CH', ...(village ? { village } : {}) });
const [zurich, wil, uster] = [place('Zürich', 'ZH'), place('Wil (SG)', 'SG'), place('Uster', 'ZH')];
const sprint = (start: RacePlaces['start'], finish: RacePlaces['start'], ...between: RacePlaces['gates']): RacePlaces => ({ start, finish, gates: [start, ...between, finish].map(({ town, canton, country }) => ({ town, canton, country }) as RacePlaces['gates'][number]) });
const from = { name: 'Morning', places: sprint(zurich, wil) };
const to = { name: 'Evening', places: sprint(uster, zurich) };
const past = { name: 'Noon', places: sprint(uster, wil, zurich) };
const round = { name: 'Round', places: { start: place('Uster', 'ZH', 'Riedikon'), farthest: zurich, gates: [uster, zurich] } as RacePlaces };
const named = { name: 'Zürich in a dream' };
const none = { name: 'Nowhere' };
const abroad = { name: 'Border', places: sprint(place('Chiasso', 'TI'), { town: 'Como', country: 'IT' } as RacePlaces['start']) };
const all: { name: string; places?: RacePlaces }[] = [named, past, to, none, from, round, abroad];
const found = (query: string) => all.filter((r) => findsRace(r, query)).map((r) => r.name);

describe('races by place', () => {
  it('finds a race by its name and by every town, without accents', () => {
    assert.deepEqual(found('zurich'), ['Zürich in a dream', 'Noon', 'Evening', 'Morning', 'Round']);
    assert.deepEqual(found('ZÜRICH'), found('zurich'));
    assert.deepEqual(found('riedikon'), ['Round']);
    assert.deepEqual(found('Wil (SG)'), ['Noon', 'Morning']);
    assert.deepEqual(found('como'), ['Border']);
    assert.equal(found('').length, all.length);
  });
  it('finds only the races that touch every town of the search', () => {
    assert.deepEqual(found('wil zurich'), ['Noon', 'Morning']);
    assert.deepEqual(found('morning zurich'), ['Morning']);
  });
  it('a town is found from its first letters, not from the middle', () => {
    assert.deepEqual(found('ust'), ['Noon', 'Evening', 'Round']);
    assert.deepEqual(found('ster'), []);
    assert.deepEqual(found('orn'), ['Morning'], 'a name of a race still is');
  });
  it('knows when the search is a town', () => {
    for (const q of ['zurich', ' Zürich ', 'wil', 'Wil (SG)', 'riedikon', 'como']) assert.ok(townOf(all, q), q);
    for (const q of ['', 'zuric', 'morning', 'zurich wil', '(']) assert.equal(townOf(all, q), undefined, q);
  });
  it('says what a race does there, and brings the starts first', () => {
    const key = townOf(all, 'zurich')!;
    assert.deepEqual(all.map((r) => rolesIn(r.places, key)), [[], ['through'], ['finish'], [], ['start'], ['through'], []]);
    assert.deepEqual(rolesIn(sprint(zurich, zurich, uster), key), ['start', 'finish'], 'not through as well');
    assert.deepEqual(sortByRole(all, key).map((r) => r.name), ['Morning', 'Evening', 'Noon', 'Round', 'Zürich in a dream', 'Nowhere', 'Border']);
  });
  it('counts a race once in each canton, and in the country abroad', () => {
    assert.deepEqual(regionsOf(from.places), ['ZH', 'SG']);
    assert.deepEqual(regionsOf(abroad.places), ['TI', 'it']);
    assert.deepEqual(Object.fromEntries(countRegions(all)), { SG: 2, ZH: 4, TI: 1, it: 1 });
  });
});
