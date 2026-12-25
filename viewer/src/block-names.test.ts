import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gridBlocks } from '../../tools/blocks/grid-blocks.ts';
import type { Overview } from '../../tools/blocks/overview-format.ts';
import { BLOCK_NAMES } from './block-names-data.ts';
import { blockName, blockPlaces } from './block-names.ts';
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
  assert.deepEqual(names.filter((name) => /(· |, )([A-Z]{2}|[a-z]{2})(,|$)/.test(name)), []);
});

test('the places, then the cantons and the countries; Fribourg is not France', () => {
  assert.equal(blockName('2720-1088'), 'Lugano, Porlezza, Centro Valle Intelvi · Ticino, Italy');
  assert.match(blockName('2672-1152'), /^Passo del San Gottardo, .* · .*Uri/);
  assert.match(blockName('2576-1168'), / · Fribourg$/);
  assert.match(blockName('2512-1120'), / · France$/);
  assert.equal(blockPlaces('2720-1088'), 'Lugano, Porlezza, Centro Valle Intelvi');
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

test('the search finds a place, a canton and the number, also without accents', () => {
  assert.ok(matchesBlock('2720-1088', 'lug tic'));
  assert.ok(matchesBlock('2720-1088', '2720'));
  assert.ok(matchesBlock('2672-1248', 'zurich'));
  assert.ok(matchesBlock('2720-1088', ''));
  assert.ok(!matchesBlock('2720-1088', 'geneva'));
});
