import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { wgs84ToLv95, type Wgs84 } from '../../tools/lib/lv95.ts';
import { BLOCK_NAMES } from './block-names-data.ts';
import { countriesAt } from './country-at.ts';
import { newRace } from './race-model.ts';
import { autoRaceName } from './race-naming.ts';
import { COUNTRY_LETTERS, nameProblem, raceCountries, raceNameProblem, tidyRaceName, type Country } from './race-name.ts';

// round latitudes and longitudes, no real place meant
const PLACES: Record<Country, Wgs84> = {
  CH: { lat: 47, lon: 8 },
  LI: { lat: 47.15, lon: 9.55 },
  IT: { lat: 45.5, lon: 9 },
  FR: { lat: 47, lon: 6 },
  DE: { lat: 48.5, lon: 9 },
  AT: { lat: 47.25, lon: 11 },
  PL: { lat: 52, lon: 20 },
  LT: { lat: 55.5, lon: 24 },
};
const swiss = (name: string) => nameProblem(tidyRaceName(name), COUNTRY_LETTERS.CH);
const code = (name: string) => swiss(name)?.code;

/** A race named `name` with its start, a checkpoint and its finish at these places. */
function race(name: string, start: Wgs84, checkpoint = start, finish = checkpoint) {
  const o = wgs84ToLv95(start);
  const at = (w: Wgs84) => {
    const { e, n } = wgs84ToLv95(w);
    return { x: e - o.e, z: o.n - n, yaw: 0 };
  };
  return { ...newRace(name, { format: 'yourmap-world', version: 2, origin: { e0: o.e, n0: o.n }, data: 'invented' }), start: at(start), checkpoints: [at(checkpoint)], finish: at(finish) };
}

test('letters, digits and the signs of the rule', () => {
  for (const name of ['Bern – Thun', 'Bern – Thun 2', "L'Étivaz (été) + 10 %", 'Zürich: Süd/Nord!', 'ÀÁÂÄÆÇÈÉÊËÌÍÎÏÒÓÔÖŒÙÚÛÜŸ', 'Straße, STRAẞE', '7', 'Kurve #3, 90° & weiter?', 'a_b-c', 'Los!!!', 'Dr. Meier', 'St.Gallen – S.Pietro']) assert.equal(swiss(name), undefined, name);
});

test('what is not allowed, with the sign', () => {
  for (const sign of [...'<>"@\\|*=;${}[]', '\n', '\t', '\u200b', '\u202e', '\u00ad', '\ufeff', '😀', '👨‍👩‍👧', '🇨🇭', 'ł', 'я', 'ñ', 'İ', '²', '１', 'q\u0303']) assert.deepEqual(swiss(`Race ${sign} one`), { code: 'sign', sign }, JSON.stringify(sign));
  assert.deepEqual([code('–'), code('(!)'), code(''), code('a!!!!'), code('a (((( b')], ['empty', 'empty', 'empty', 'signs', 'signs']);
});

test('no web address and no mail address', () => {
  for (const name of ['www.example', 'see example.com', 'EXAMPLE.CH', 'my-shop.online now', 'https://example.test', 'http: example', 'bit.ly/abc', 'a.example.org', 'ftp://x', '1a-b.de!']) assert.equal(code(name), 'address', name);
  assert.equal(code('me@example.com'), 'sign');
  for (const name of ['St. Moritz', 'Nr. 5', 'S.Antonino', '1.de Etappe', 'Etappe 2.km', 'Bern. So.', 'Pass 2.0']) assert.equal(swiss(name), undefined, name);
});

test('a short domain, one of digits, and any ending with a path are web addresses too', () => {
  for (const name of ['t.me/abc', 'see t.me', 'x.com', 'X.COM', '24.ch', '24-7.ch', '123.com', 'example.tech/abc', 'Example.Tech/abc', 'see my-page.photos/a now']) assert.equal(code(name), 'address', name);
  for (const name of ['S.Antonino', 'St.Gallen - Chur', 'St.Gallen/Chur', 'S.Pietro/S.Antonino', 'S.ta Maria', 'P.za Grande', 'Tour 2.0', 'Tour 2.0/3.0', 'Km 12.5', '2.etappe/3.etappe']) assert.equal(swiss(name), undefined, name);
});

test('accents of two parts, other spaces and dashes are made normal first', () => {
  assert.equal(tidyRaceName('  Zu\u0308rich\u00a0 \u2009—\u3000Sud\u2011Est ‘99 '), 'Zürich – Sud-Est ’99');
  assert.equal(code('Zu\u0308rich'), undefined);
});

test('letters of another alphabet that look like ours are refused, and never stand beside ours in one word', () => {
  assert.deepEqual(swiss('B\u0435rn'), { code: 'sign', sign: '\u0435' });
  const greek = 'αβγδεζηθικλμνξοπρστυφχψωςάέήίόύώ';
  assert.equal(nameProblem('Αγώνας 1 – Sprint', greek), undefined);
  assert.equal(nameProblem('Sprιnt', greek)?.code, 'mixed');
});

test('each country is found by the place alone', () => {
  // (Liechtenstein counts as Switzerland: the same letters and one outline)
  for (const [country, place] of Object.entries(PLACES)) assert.deepEqual(countriesAt(place), [country === 'LI' ? 'CH' : country], country);
  assert.deepEqual(countriesAt({ lat: 47.697, lon: 8.69 }), ['DE'], 'the German enclave');
  for (const [name, place] of Object.entries({ Atlantic: { lat: 45, lon: -30 }, Baltic: { lat: 58, lon: 20 }, Spain: { lat: 40, lon: -4 }, Australia: { lat: -34, lon: 151 } })) assert.deepEqual(countriesAt(place), [], name);
});

test('a race may use the letters of the countries that it touches, and only those', () => {
  const { CH, PL, LT, IT } = PLACES;
  assert.equal(raceNameProblem(race('Łódź', PL)), undefined);
  assert.deepEqual(raceNameProblem(race('Łódź', CH)), { code: 'sign', sign: 'Ł' });
  assert.deepEqual(raceNameProblem(race('Zürich', PL)), { code: 'sign', sign: 'ü' });
  assert.equal(raceNameProblem(race('Łódź – Šiauliai', PL, LT)), undefined, 'both sides of a border');
  assert.equal(raceNameProblem(race('Łódź – Zürich', PL, PL, CH)), undefined, 'the finish counts');
  assert.deepEqual([...raceCountries(race('x', CH, IT))!], ['CH', 'IT']);
  assert.equal(raceNameProblem(race('Sprint 1', { lat: 40, lon: -4 })), undefined, 'A to Z everywhere');
  assert.deepEqual(raceNameProblem(race('Año', { lat: 40, lon: -4 })), { code: 'sign', sign: 'ñ' });
});

test('a race without a place, or on a map with a frame of its own, has A to Z only', () => {
  const nowhere = { ...race('Zürich', PLACES.CH), start: undefined, checkpoints: [], finish: undefined };
  const own = { ...race('Zürich', PLACES.CH), package: { format: 'yourmap-world', version: 2, origin: { e0: 5_500_000, n0: 5_200_000 }, data: 'invented' } };
  for (const r of [nowhere, own]) {
    assert.equal(raceCountries(r as typeof own), undefined);
    assert.equal(raceNameProblem(r as typeof own)?.code, 'sign');
  }
});

test('every place of the country and of the map blocks can name a race', async () => {
  const { places } = JSON.parse(await readFile(new URL('../public/ch-places.json', import.meta.url), 'utf8')) as { places: [string, ...unknown[]][] };
  const names = [...places.map(([name]) => name), ...BLOCK_NAMES.split('\n').flatMap((line) => line.split('|').slice(2))];
  assert.ok(names.length > 4000, `${names.length} names`);
  assert.deepEqual(names.filter((name) => swiss(autoRaceName(name, 'Ziel'))), []);
});
