import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { appliesTo, checkRemovals, emptyDoc, findSame, matchObjects, newRemoval, redoRemoval, RemovalBook, restoreRemoval, type RemovalInput, type RemovalsDoc } from './removals.ts';
import { MemoryUserStore } from './user-store.ts';

// invented positions (not a real place)
const BUILDING: RemovalInput = { kind: 'building', scope: 'map', e: 2_100_050, n: 1_100_020, ref: 'invented-building-1', building: { w: 12, d: 9, ring: [[2_100_044, 1_100_015.5], [2_100_056, 1_100_015.5], [2_100_056, 1_100_024.5], [2_100_044, 1_100_024.5]] }, label: 'Invented Street 1' };
const TREE: RemovalInput = { kind: 'tree', scope: 'race', race: 'invented-race-aaaaa', e: 2_100_200.5, n: 1_100_300.25, tree: { species: 'conifer', scale: 0.9, rank: 0.012, grid: [123, -45] }, label: 'Conifer' };

/** A clock that moves on a minute per call. */
function clock(start = Date.parse('2026-03-01T10:00:00Z')) {
  let t = start;
  return () => new Date((t += 60_000));
}

describe('removal records', () => {
  it('validate', () => {
    const doc: RemovalsDoc = { ...emptyDoc('building'), records: [newRemoval(BUILDING, new Date('2026-03-01T10:00:00Z'), () => 0.5)] };
    assert.deepEqual(checkRemovals(doc), doc);
    assert.equal(checkRemovals({ ...emptyDoc('tree'), records: [newRemoval(TREE, new Date(), () => 0.5)] }).kind, 'tree');
    const r = doc.records[0]!;
    for (const [bad, what] of [
      [{ ...doc, id: 'trees' }, /id/],
      [{ ...doc, format: 'other' }, /format/],
      [{ ...doc, records: [{ ...r, e: 'x' }] }, /records\[0\]\.e/],
      [{ ...doc, records: [{ ...r, scope: 'race' }] }, /race/],
      [{ ...doc, records: [{ ...r, deletedAt: 'yesterday' }] }, /deletedAt/],
      [{ ...doc, records: [{ ...r, history: [] }] }, /history/],
      [{ ...doc, records: [{ ...r, history: [{ action: 'burn', at: r.deletedAt }] }] }, /history\[0\]/],
      [{ ...doc, records: [{ ...r, kind: 'tree' }] }, /kind/],
      [{ ...doc, records: [r, r] }, /twice/],
      [{ ...doc, records: [{ ...r, building: { w: 1, d: 1, ring: [[1, 2, 3]] } }] }, /ring/],
    ] as const)
      assert.throws(() => checkRemovals(bad), what);
  });

  it('keep the first deletion date through restore and redo, and grow the history', () => {
    const t0 = new Date('2026-03-01T10:00:00Z');
    const r0 = newRemoval(BUILDING, t0);
    assert.equal(r0.deletedAt, t0.toISOString());
    assert.deepEqual(r0.history, [{ action: 'delete', at: t0.toISOString() }]);
    const r1 = restoreRemoval(r0, new Date('2026-03-02T10:00:00Z'));
    assert.equal(r1.restoredAt, '2026-03-02T10:00:00.000Z');
    assert.equal(restoreRemoval(r1, new Date()), r1, 'restoring twice changes nothing');
    const r2 = redoRemoval(r1, new Date('2026-03-03T10:00:00Z'));
    assert.equal(r2.restoredAt, undefined);
    assert.equal(r2.deletedAt, t0.toISOString(), 'redo does not overwrite the first deletion');
    assert.deepEqual(
      r2.history.map((h) => h.action),
      ['delete', 'restore', 'redo'],
    );
    assert.equal(redoRemoval(r2, new Date()), r2, 'removed already');
    assert.doesNotThrow(() => checkRemovals({ ...emptyDoc('building'), records: [r2] }));
  });

  it('apply to the map always and in the races to every race in play', () => {
    const tree = newRemoval(TREE, new Date());
    assert.ok(appliesTo(tree, true), 'in any race, not only the one it was removed in');
    assert.ok(!appliesTo(tree, false), 'not on walks');
    const b = newRemoval(BUILDING, new Date());
    assert.ok(appliesTo(b, false));
    assert.ok(!appliesTo(restoreRemoval(b, new Date()), false), 'restored: no effect');
  });

  it('find the same object by id, then by position within the tolerance', () => {
    const records = [newRemoval(BUILDING, new Date()), newRemoval({ ...BUILDING, ref: undefined, e: 2_100_100, n: 1_100_100 }, new Date())];
    assert.equal(findSame(records, { kind: 'building', scope: 'map', e: 0, n: 0, ref: 'invented-building-1' }), records[0], 'by id, wherever');
    assert.equal(findSame(records, { kind: 'building', scope: 'map', e: 2_100_101.5, n: 1_100_101 }), records[1], 'by position');
    assert.equal(findSame(records, { kind: 'building', scope: 'map', e: 2_100_105, n: 1_100_100 }), undefined, 'too far');
    assert.equal(findSame(records, { kind: 'building', scope: 'map', e: 2_100_050.5, n: 1_100_020, ref: 'invented-building-2' }), undefined, 'another id at the same spot is another building');
    assert.equal(findSame(records, { kind: 'tree', scope: 'map', e: 2_100_050, n: 1_100_020 }), undefined, 'another kind');
    const tree = newRemoval(TREE, new Date());
    assert.equal(findSame([tree], { kind: 'tree', scope: 'race', e: TREE.e, n: TREE.n }), tree, 'the races share one scope');
    assert.equal(findSame([tree], { kind: 'tree', scope: 'map', e: TREE.e, n: TREE.n }), undefined, 'another scope');
  });
});

describe('matching records to the objects of a tile', () => {
  it('pairs by id first, then the nearest free candidate within the tolerance', () => {
    const candidates = [
      { ref: 'a', x: 0, z: 0 },
      { ref: 'b', x: 10, z: 0 },
      { ref: 'c', x: 10.5, z: 0 },
      { x: 50, z: 50 },
    ];
    const wanted = [
      { ref: 'b', x: 999, z: 999 }, // moved in the data: still b
      { x: 10.2, z: 0 }, // nearest is c, since b is taken by id
      { ref: 'gone', x: 0.5, z: 0 }, // its id is no longer in the data: by position, a
      { x: 49, z: 50 },
      { x: 200, z: 200 },
    ];
    assert.deepEqual(matchObjects(wanted, candidates, 3), [1, 2, 0, 3, -1]);
  });

  it('does not give a candidate named by another record to a record by position', () => {
    assert.deepEqual(matchObjects([{ x: 0.1, z: 0 }, { ref: 'a', x: 5, z: 5 }], [{ ref: 'a', x: 0, z: 0 }], 3), [-1, 0]);
  });
});

describe('the removal book', () => {
  it('removes, restores and removes again, saving each kind in its own document', async () => {
    const store = new MemoryUserStore();
    const book = new RemovalBook(store, clock());
    let heard = 0;
    book.subscribe(() => heard++);
    const first = await book.remove(BUILDING);
    assert.ok(first);
    assert.equal(await book.remove({ ...BUILDING, e: BUILDING.e + 1 }), undefined, 'removed already (same id)');
    await book.remove(TREE);
    assert.deepEqual(
      (await store.list('removals')).map((e) => e.id),
      ['buildings', 'trees'],
    );
    const id = first.record.id;
    await book.restore(id);
    assert.ok(book.get(id)!.restoredAt);
    // removing the same building again takes up the restored record
    const again = await book.remove({ ...BUILDING, ref: undefined, e: BUILDING.e + 1 });
    assert.equal(again!.record.id, id);
    const saved = (await store.get<RemovalsDoc>('removals', 'buildings'))!;
    assert.equal(saved.records.length, 1);
    assert.equal(saved.records[0]!.deletedAt, first.record.deletedAt, 'the first deletion date is kept on disk');
    assert.equal(saved.records[0]!.restoredAt, undefined);
    assert.deepEqual(
      saved.records[0]!.history.map((h) => h.action),
      ['delete', 'restore', 'redo'],
    );
    assert.ok(heard >= 4);
    // a fresh book reads the same
    const other = new RemovalBook(store);
    await other.load();
    assert.equal(other.records().length, 2);
  });

  it('undoes a change exactly', async () => {
    const book = new RemovalBook(new MemoryUserStore(), clock());
    const r = (await book.remove(BUILDING))!;
    await book.undo(r.undo);
    assert.equal(book.records().length, 0, 'a new record is dropped');
    const r2 = (await book.remove(BUILDING))!;
    const u = (await book.restore(r2.record.id))!;
    await book.undo(u);
    assert.equal(book.get(r2.record.id)!.restoredAt, undefined);
    assert.equal(book.get(r2.record.id)!.history.length, 1);
  });

  it('removes a tree in the races once, whichever race it is removed in, and fills in ids found by position', async () => {
    const book = new RemovalBook(new MemoryUserStore(), clock());
    await book.remove(TREE);
    assert.equal(await book.remove({ ...TREE, race: 'another-race-bbbbb' }), undefined, 'removed already');
    const b = (await book.remove({ ...BUILDING, ref: undefined }))!;
    await book.resolve(b.record.id, 'found-by-position');
    assert.equal(book.get(b.record.id)!.ref, 'found-by-position');
  });
});
