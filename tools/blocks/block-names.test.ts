import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ABROAD_CODES, blockNamesModule, blocksToName, fame, nameBlocks, type NamedPlace } from './block-names.ts';

const A = { id: '2592-1200', cantons: { BE: 200, SO: 56 } };
const at = (name: string, weight: number, x: number, y: number, more: Partial<NamedPlace> = {}): NamedPlace => ({ name, weight, e: 2592000 + x * 1000, n: 1200000 + y * 1000, region: 'BE', ...more });
const name = (places: NamedPlace[], block: { id: string; cantons: Record<string, number> } = A) => nameBlocks([block], places, ABROAD_CODES)[block.id];

test('the largest place first, and of those about as large the ones apart', () => {
  assert.deepEqual(name([at('Beside', 9000, 2, 1), at('Large', 50000, 1, 1), at('Far', 8000, 14, 14), at('Third', 7000, 1, 14), at('Small', 200, 8, 8)])!.places, ['Large', 'Far', 'Third']);
});

test('a well-known pass is worth more than a village, and less than a town', () => {
  const pass = at('Pass', fame(50), 8, 8, { nature: true, region: 'UR' });
  assert.deepEqual(name([at('Village', 1400, 1, 1), pass]), { places: ['Pass', 'Village'], regions: ['UR', 'BE'] });
  assert.deepEqual(name([at('Town', 9000, 1, 1), pass])!.places, ['Town', 'Pass']);
});

test('at most two peaks, and nobody lives there', () => {
  assert.equal(name([1, 5, 9, 13].map((x) => at(`Peak ${x}`, fame(30), x, x, { nature: true })))!.places.length, 2);
});

test('the cantons of the places, and those with a large part of the block; countries last', () => {
  assert.deepEqual(name([at('Abroad', 9000, 1, 1, { region: 'it' }), at('Here', 3000, 14, 14)], { id: A.id, cantons: { BE: 100, SO: 90, AG: 10 } })!.regions, ['BE', 'SO', 'it']);
});

test('a corner without a place has the nearest one, but only in Switzerland', () => {
  const near = at('Near', 500, 17, 1);
  assert.deepEqual(name([near])!.places, ['Near']);
  assert.equal(name([near], { id: A.id, cantons: {} }), undefined);
});

test('two blocks never have the same name', () => {
  const far = { id: '2560-1200', cantons: { BE: 1 } };
  assert.throws(() => nameBlocks([A, far], [at('Only', 500, 17, 1)], ABROAD_CODES), /has the name of another/);
});

test('the blocks beside those with Swiss land get a name too', () => {
  assert.equal(blocksToName([A]).length, 9);
  assert.equal(blocksToName([{ id: '2464-1056', cantons: { GE: 1 } }]).length, 4, 'not outside of the grid');
});

test('the module: one row for each block', async () => {
  const source = blockNamesModule({ a: { places: ['X', 'Y "Z"'], regions: ['TI', 'it'] }, b: { places: ['W'], regions: ['ZH'] } }, 'a test');
  const { BLOCK_NAMES } = (await import(`data:text/javascript,${encodeURIComponent(source)}`)) as { BLOCK_NAMES: string };
  assert.equal(BLOCK_NAMES, 'a|TI it|X|Y "Z"\nb|ZH|W');
});
