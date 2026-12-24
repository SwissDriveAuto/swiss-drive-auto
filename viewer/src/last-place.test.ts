import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LastPlaceSaver, readLastPlace, type LastPlace } from './last-place.ts';

const PLACE: LastPlace = { e: 2600123.45, n: 1200678.9, y: 512.34, heading: 271.5, pitch: -8.5, mode: 'bike' };

function memory() {
  const items = new Map<string, string>();
  let writes = 0;
  return { items, get writes() { return writes; }, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void (writes++, items.set(k, v)) };
}

describe('the last place', () => {
  it('is read as it was saved, to the centimetre', () => {
    const storage = memory();
    const saver = new LastPlaceSaver({ storage, key: 'k' });
    saver.save({ ...PLACE, e: 0 });
    saver.save({ ...PLACE, e: 2600123.4512 });
    assert.deepEqual(readLastPlace({ storage, key: 'k' }), PLACE);
  });

  it('is written only when it changed, and not where the visit began', () => {
    const storage = memory();
    const saver = new LastPlaceSaver({ storage, key: 'k' });
    saver.save(PLACE);
    saver.save(PLACE);
    assert.equal(storage.writes, 0);
    saver.save({ ...PLACE, n: 1200700 });
    saver.save({ ...PLACE, n: 1200700.001 });
    assert.equal(storage.writes, 1);
  });

  it('follows the key: each player has a place, and nothing is saved without one', () => {
    const storage = memory();
    let player: string | undefined = 'one';
    const store = { storage, key: () => player };
    const saver = new LastPlaceSaver(store);
    saver.save(PLACE);
    saver.save({ ...PLACE, e: 2600200 });
    player = 'two';
    assert.equal(readLastPlace(store), undefined);
    saver.save({ ...PLACE, e: 2600200 });
    assert.equal(readLastPlace(store)?.e, 2600200, 'a new name takes the place along');
    player = undefined;
    saver.save({ ...PLACE, e: 2600300 });
    assert.equal(readLastPlace(store), undefined);
    assert.deepEqual([...storage.items.keys()], ['one', 'two']);
  });

  it('is none when the text is damaged, of another version or not a place', () => {
    const good = { v: 1, ...PLACE };
    const texts = ['', '{', 'null', '7', '[]', '"x"', JSON.stringify(PLACE), ...[{ v: 2 }, { e: null }, { e: '2600000' }, { n: undefined }, { y: null }, { heading: 'x' }, { mode: 'boat' }, { mode: undefined }].map((change) => JSON.stringify({ ...good, ...change }))];
    // JSON has no Infinity, but a number too large becomes one
    texts.push(JSON.stringify(good).replace('512.34', '1e999'));
    for (const text of texts) assert.equal(readLastPlace({ storage: { getItem: () => text, setItem() {} }, key: 'k' }), undefined, text);
    assert.deepEqual(readLastPlace({ storage: { getItem: () => JSON.stringify(good), setItem() {} }, key: 'k' }), PLACE);
  });

  it('a storage that throws is no error', () => {
    const off = () => {
      throw new Error('storage is off');
    };
    const store = { storage: { getItem: off, setItem: off }, key: 'k' };
    assert.equal(readLastPlace(store), undefined);
    const saver = new LastPlaceSaver(store);
    saver.save(PLACE);
    saver.save({ ...PLACE, e: 1 });
  });
});
