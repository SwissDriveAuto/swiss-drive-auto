import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { asSavedGroup, asThing, checkObjects, OBJECTS_FORMAT, shownItems, type ObjectItem, type PlacedArea, type PlacedLine, type PlacedObject, type Thing } from './object-doc.ts';
import { boxOf, copiesOf, evenly, inLine, moved, placedGroup, savedGroup } from './object-group.ts';
import { ObjectLayer } from './object-layer.ts';
import { MemoryUserStore } from './user-store.ts';

// an invented park: no real place
const bench: PlacedObject = { id: 'o-1', kind: 'object', type: 'bench', at: [2_600_010, 1_200_000], heading: 350, size: [2, 1], options: { colour: 'white' }, name: 'Invented bench' };
const row: PlacedLine = { id: 'l-1', kind: 'line', type: 'bench', points: [[2_600_000, 1_200_010], [2_600_020, 1_200_010]], every: 5, heading: 90, along: true };
const area: PlacedArea = { id: 'a-1', kind: 'area', type: 'post', points: [[2_600_000, 1_200_000], [2_600_010, 1_200_000], [2_600_010, 1_200_010]], every: 2, heading: 0, seed: 3 };
const things: Thing[] = [{ ...bench, heading: 0 }, row, area];
const doc = (items: unknown[]) => ({ format: OBJECTS_FORMAT, version: 1, id: 'lv95', revision: 'r-1', items });

describe('groups of placed objects', () => {
  it('turn clockwise around their middle and move, with all that is said about them', () => {
    const turn = { about: [2_600_000, 1_200_000], turn: 90, by: [5, 0] } as const;
    assert.deepEqual(moved(bench, turn), { ...bench, at: [2_600_005, 1_199_990], heading: 80 });
    // a row that turns with its line needs no other direction
    assert.deepEqual(moved(row, turn), { ...row, points: [[2_600_015, 1_200_000], [2_600_015, 1_199_980]] });
    assert.deepEqual(moved({ ...row, along: false }, turn).heading, 180);
    assert.equal(moved(area, turn).heading, 90);
    let round: Thing = bench;
    for (let i = 0; i < 4; i++) round = moved(round, { ...turn, by: [0, 0] });
    assert.deepEqual(round, bench);
  });

  it('are put in one line and at equal distances; the ends stay, nothing turns, a group moves as one', () => {
    const at = (list: readonly Thing[]) => list.map((o) => [...(o as PlacedObject).at]).sort((a, b) => a[0]! - b[0]!);
    const put = (id: string, e: number, n: number): PlacedObject => ({ ...bench, id, at: [e, n], heading: 90 });
    const units = [[put('b', 10, 3)], [put('a', 0, 0)], [put('d', 40, 0)], [put('c', 12, -2)]];
    const line = inLine(units);
    assert.deepEqual(at(line), [[0, 0], [10, 0], [12, 0], [40, 0]]);
    assert.ok(line.every((o) => o.heading === 90));
    const even = at(evenly(units));
    assert.deepEqual(even.map(([e]) => Math.round(e! * 10) / 10), [0, 13.3, 26.7, 40]);
    assert.deepEqual(even.map(([, n]) => n), [0, 3, -2, 0]);
    // a slanting line, and a group of two whose middle counts
    const slant = inLine([[put('a', 0, 0)], [put('b', 10, 14), put('c', 12, 14)], [put('d', 30, 30)]]);
    assert.deepEqual(at(slant), [[0, 0], [11.5, 12.5], [13.5, 12.5], [30, 30]]);
    // all on one place: nothing to do, and no broken numbers
    assert.deepEqual(at(evenly([[put('a', 5, 5)], [put('b', 5, 5)], [put('c', 5, 5)]])), [[5, 5], [5, 5], [5, 5]]);
  });

  it('are kept around their middle, and placed again with ids of their own', () => {
    assert.deepEqual(boxOf(things), { min: [2_600_000, 1_199_999.5], max: [2_600_020, 1_200_010], middle: [2_600_010, 1_200_004.75] });
    const saved = savedGroup(things.map((x) => ({ ...x, group: 'g-1' })), 'Invented corner');
    assert.deepEqual(saved.of.map((x) => x.group), [undefined, undefined, undefined]);
    assert.deepEqual((saved.of[0] as PlacedObject).at, [0, -4.75]);
    const [group, ...copies] = placedGroup(saved, [2_600_110, 1_200_004.75]);
    assert.ok(copies.every((c) => c.group === group.id && asThing(c)));
    assert.equal(new Set([...copies, ...things].map((c) => c.id)).size, 6);
    assert.deepEqual(copies.map(({ id: _, group: __, ...c }) => c), copiesOf(things, { about: [0, 0], turn: 0, by: [100, 0] }).map(({ id: _, ...c }) => c));
  });

  it('are not drawn themselves, and hide what belongs to them and nothing else', () => {
    const items = [{ id: 'g-1', kind: 'group', hidden: true }, { ...bench, group: 'g-1' }, { ...row, group: 'g-2' }, { id: 'g-2', kind: 'group' }, { ...area, group: 'g-lost' }, savedGroup(things, 'x')] as ObjectItem[];
    assert.deepEqual(shownItems(items).map((i) => i.id), ['l-1', 'a-1']);
  });

  it('that make no sense are kept in the file', () => {
    const good = savedGroup(things, 'x');
    assert.equal(asSavedGroup(good), good);
    const bad = [{ of: [] }, { of: undefined }, { of: [3] }, { of: [{ ...bench, at: 'here' }] }, { of: [good] }, { name: undefined }].map((b, i) => ({ ...good, ...b, id: `s-${i}` })) as ObjectItem[];
    bad.forEach((b) => assert.equal(asSavedGroup(b), undefined));
    assert.equal(checkObjects(doc(bad)).items.length, bad.length);
  });

  it('come back from the store, also hidden; one that nothing belongs to is dropped', async () => {
    const store = new MemoryUserStore();
    const a = await ObjectLayer.open({ store });
    a.add(...things);
    a.makeGroup('g-1', ['o-1', 'l-1']);
    a.update('g-1', { hidden: true, name: 'Building site' });
    a.add(savedGroup(things, 'Corner'));
    await a.settled();
    const b = await ObjectLayer.open({ store });
    assert.deepEqual(b.groups, [{ id: 'g-1', kind: 'group', hidden: true, name: 'Building site' }]);
    assert.deepEqual([b.savedGroups.length, shownItems(b.items).map((i) => i.id)], [1, ['a-1']]);
    b.makeGroup('g-2', ['o-1', 'l-1']);
    assert.deepEqual(b.groups.map((g) => g.id), ['g-2']);
    b.ungroup('g-2');
    assert.deepEqual([b.groups.length, b.objects[0], b.objects[0]!.group], [0, things[0], undefined]);
    b.undo();
    b.undo();
    assert.deepEqual(b.groups.map((g) => g.id), ['g-1']);
    await b.settled();
  });
});
