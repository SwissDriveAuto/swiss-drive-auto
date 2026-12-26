import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gridBlocks } from '../../tools/blocks/grid-blocks.ts';
import type { Overview } from '../../tools/blocks/overview-format.ts';
import { BLOCK_NAMES } from './block-names-data.ts';
import { blockCantons, blockFullName, blockName, blockPlaces, regionName } from './block-names.ts';
import { LOCALES } from './i18n.ts';
import { useLocale } from './locale.ts';
import { COUNTRY_LETTERS } from './race-name.ts';
import { byDistance, matchesBlock } from './saved-maps-page.ts';

const ids = BLOCK_NAMES.split('\n').map((row) => row.split('|')[0]!);

test('every block of Switzerland has a name, and no two are the same', () => {
  const overview = JSON.parse(readFileSync(new URL('../public/ch-overview.json', import.meta.url), 'utf8')) as Overview;
  const blocks = gridBlocks(overview).map((b) => b.id);
  assert.ok(blocks.length > 200);
  assert.deepEqual(blocks.filter((id) => !ids.includes(id)), []);
  const names = ids.map(blockName);
  assert.equal(new Set(names).size, names.length);
  // every canton and country has its word, and nothing is empty
  for (const name of names) assert.match(name, /^[^·|]+ · [^·|]*[^·|\s]$/);
  assert.deepEqual(ids.map(blockFullName).filter((name) => /(· |, )([A-Z]{2}|[a-z]{2})(,|$)/.test(name)), []);
  assert.deepEqual(names.filter((name) => /(· |, )[a-z]{2}(,|$)/.test(name)), [], 'a country is a word');
});

test('the places, then the cantons and the countries; Fribourg is not France', () => {
  assert.equal(blockName('2720-1088'), 'Lugano, Porlezza, Centro Valle Intelvi · TI, Italy');
  assert.equal(blockFullName('2720-1088'), 'Lugano, Porlezza, Centro Valle Intelvi · Ticino, Italy');
  assert.match(blockName('2672-1152'), /^Passo del San Gottardo, .* · (.*, )?UR(,|$)/);
  assert.match(blockName('2576-1168'), / · FR$/);
  assert.match(blockName('2512-1120'), / · France$/);
  assert.equal(blockPlaces('2720-1088'), 'Lugano, Porlezza, Centro Valle Intelvi');
});

test('every name has the letters of its cantons, the same in every language', async () => {
  const cantons = (name: string) => name.split(' · ')[1]!.split(', ').filter((r) => /^[A-Z]{2}$/.test(r));
  try {
    for (const locale of LOCALES) {
      await useLocale(locale);
      for (const id of ids) assert.deepEqual(cantons(blockName(id)), blockCantons(id), `${locale} ${id}`);
      assert.equal(matchesBlock('2720-1088', 'TI'), true, locale);
    }
    await useLocale('it');
    assert.equal(blockName('2720-1072'), 'Como, Mendrisio, Chiasso · TI, Italia');
  } finally {
    await useLocale('en');
  }
});

test('a block without a name keeps its number', () => {
  assert.equal(blockName('1000-2000'), '1000-2000');
  assert.equal(blockPlaces('1000-2000'), '1000-2000');
});

test('the page: the block with the player first, then the nearest', () => {
  const blocks = ['2592-1184', '2704-1088', '2720-1088', '2720-1104', 'other'].map((block) => ({ block }));
  const order = (at?: { e: number; n: number }) => byDistance(blocks, at).map((b) => (b.here ? `${b.block} here` : b.block));
  assert.deepEqual(order({ e: 2724000, n: 1103000 }), ['2720-1088 here', '2720-1104', '2704-1088', '2592-1184', 'other']);
  assert.deepEqual(order({ e: 2600000, n: 1210000 }), ['2592-1184', '2704-1088', '2720-1104', '2720-1088', 'other']);
  assert.deepEqual(order(), blocks.map((b) => b.block));
});

test('the search finds the same blocks by the letters of a canton and by its name', () => {
  const found = (query: string) => ids.filter((id) => matchesBlock(id, query));
  assert.ok(found('TI').length > 10);
  assert.deepEqual(found('ti'), found('TI'));
  // (a town in Italy has the word in its own name)
  assert.deepEqual(found('Ticino').filter((id) => !blockPlaces(id).includes('Ticino')), found('TI'));
  assert.deepEqual(found('ZH'), found('zurich'));
  assert.deepEqual(found('lugano TI'), found('lugano'));
});

test('the search finds a place, a canton and the number, also without accents', () => {
  assert.ok(matchesBlock('2720-1088', 'lug tic'));
  assert.ok(matchesBlock('2720-1088', '2720'));
  assert.ok(matchesBlock('2672-1248', 'zurich'));
  assert.ok(matchesBlock('2720-1088', ''));
  assert.ok(!matchesBlock('2720-1088', 'geneva'));
});

test('every country that a race can be in has a name', () => {
  for (const code of Object.keys(COUNTRY_LETTERS)) if (code !== 'CH') assert.notEqual(regionName(code.toLowerCase()), code.toLowerCase(), code);
});
