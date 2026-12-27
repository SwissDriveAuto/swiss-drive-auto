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
  it('a town with hyphens needs all of its words, and a dash between two towns is no word', () => {
    const [far, home] = [{ name: 'A', places: sprint(place('La Neuveville', 'BE'), place('Delémont', 'JU')) }, { name: 'B', places: sprint(place('La Chaux-de-Fonds', 'NE'), place('Le Locle', 'NE')) }];
    assert.deepEqual([far, home].map((r) => findsRace(r, 'La Chaux-de-Fonds')), [false, true]);
    assert.deepEqual(found('Zürich - Wil'), ['Noon', 'Morning']);
    assert.deepEqual(found('Zürich → Wil'), ['Noon', 'Morning']);
  });
  it('knows both names of a town with two', () => {
    const races = [{ name: 'A', places: sprint(place('Biel/Bienne', 'BE'), uster) }];
    for (const q of ['Biel', 'bienne', 'Biel/Bienne', 'biel bienne']) assert.deepEqual(rolesIn(races[0]!.places, townOf(races, q)!), ['start'], q);
  });
  it('letters without an accent to take away are found by their plain ones', () => {
    const races = [{ name: 'Gęś', places: sprint({ town: 'Wrocław', country: 'PL' }, uster) }, { name: 'Großer Preis' }];
    assert.ok(townOf(races, 'wroclaw'));
    assert.ok(findsRace(races[1]!, 'grosser'));
  });
  it('two towns with one name: the canton chooses when it is typed', () => {
    const [zh, ag] = [place('Buchs (ZH)', 'ZH'), place('Buchs (AG)', 'AG')];
    const races = [{ name: 'A', places: sprint(zh, uster, ag) }, { name: 'B', places: sprint(zh, uster) }];
    assert.deepEqual(rolesIn(races[0]!.places, townOf(races, 'buchs')!), ['start']);
    assert.deepEqual(rolesIn(races[0]!.places, townOf(races, 'buchs (ag)')!), ['through']);
    assert.deepEqual(races.map((r) => findsRace(r, 'Buchs (AG)')), [true, false]);
    assert.equal(townOf(races, 'Buchs (SG)'), undefined);
    assert.ok(findsRace({ name: 'Night (ag)' }, 'night (ag)'), 'a name of a race still is');
  });
  it('a town with its canton can stand beside other words', () => {
    for (const q of ['Morning Wil (SG)', 'Zürich - Wil (SG)', 'Zürich (ZH) - Wil (SG)', 'wil (sg) zürich']) assert.ok(findsRace(from, q), q);
    for (const q of ['Morning Wil (ZH)', 'Uster (ZH) - Wil (SG)', 'Evening Wil (SG)']) assert.ok(!findsRace(from, q), q);
  });
  it('two letters in brackets are a canton only when they are one, and not in the name of a race', () => {
    assert.ok(findsRace({ name: 'Rally (GP)', places: from.places }, 'Rally (GP) Wil'));
    assert.ok(findsRace({ name: 'Rally (BE)', places: from.places }, 'Rally (BE) Wil'));
  });
  it('a town with its canton is found by any word of its name, as without it', () => {
    const race = { name: 'A', places: sprint(place('Rapperswil-Jona', 'SG'), place('St. Gallen', 'SG')) };
    for (const q of ['Jona', 'Jona (SG)', 'Gallen (SG)']) assert.ok(findsRace(race, q), q);
    assert.ok(!findsRace(race, 'Jona (ZH)'));
  });
  it('a word can join the name of a race and a town', () => {
    for (const q of ['Morning-Wil', 'Morning/Wil']) assert.ok(findsRace(from, q), q);
  });
  it('signs alone are only looked for in the names', () => {
    for (const q of ['★', '!', '(', '-']) assert.deepEqual(found(q), [], q);
    assert.ok(findsRace({ name: '★ Night', places: from.places }, '★'));
    assert.deepEqual(found('! Zürich'), found('Zürich'));
  });
  it('knows when the search is a town', () => {
    for (const q of ['zurich', ' Zürich ', 'wil', 'Wil (SG)', 'wil (sg)', 'riedikon', 'como']) assert.ok(townOf(all, q), q);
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
