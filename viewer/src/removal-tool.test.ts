import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { t } from './locale.ts';
import { applyRemovals, confirmsTree, markersShown } from './removal-tool.ts';
import { DEFAULT_OPTIONS } from './settings.ts';

describe('the markers of the removed objects on the map', () => {
  const always = DEFAULT_OPTIONS.showRemoved;

  it('are off unless asked for, also with the remove tool in use', () => {
    assert.equal(markersShown({ always, removeTool: false, ticked: false }), false);
    assert.equal(markersShown({ always, removeTool: true, ticked: false }), false);
  });

  it('show with the checkbox of the remove tool, only while the tool is in use', () => {
    assert.equal(markersShown({ always, removeTool: true, ticked: true }), true);
    assert.equal(markersShown({ always, removeTool: false, ticked: true }), false);
  });

  it('always show with the setting', () => {
    assert.equal(markersShown({ always: true, removeTool: false, ticked: false }), true);
  });
});

describe('a click that confirms the removal of the tree asked about', () => {
  it('may be a little beside the tree', () => {
    assert.equal(confirmsTree({ distance: 2.9, radius: 2.64, mpp: 0.35 }), true);
    assert.equal(confirmsTree({ distance: 3.1, radius: 2.64, mpp: 0.35 }), false);
  });

  it('is never one on the marker of another tree, beside the highlight', () => {
    assert.equal(confirmsTree({ distance: 2.9, radius: 2.64, mpp: 0.35, marker: 3.2 }), false);
  });

  it('where the highlight and a marker overlap, is one nearer to the tree', () => {
    assert.equal(confirmsTree({ distance: 1, radius: 2.64, mpp: 0.35, marker: 2 }), true);
    assert.equal(confirmsTree({ distance: 2, radius: 2.64, mpp: 0.35, marker: 1 }), false);
  });
});

describe('the texts about removing', () => {
  it('offer trees only: buildings cannot be removed', () => {
    const keys = { delete: '', removeMap: '', add: '', ramp: '', prev: '', next: '', nearest: '', narrower: '', wider: '', default: '', moveHere: '', forward: '', back: '', left: '', right: '', turnLeft: '', turnRight: '', save: '', test: '' };
    const texts = [t('races.tool.removeTip', { key: '5' }), t('races.map.keysToolsRemove'), t('races.design.keysObjects', keys), t('races.design.nothingThere'), t('races.design.nothingSelected'), t('game.removed.none'), t('bindings.action.designDelete.label')];
    for (const text of texts) assert.doesNotMatch(text, /building/i);
  });
});

describe('the trees and buildings taken out of the world', () => {
  it('are those of the list, and those of before come back', () => {
    const calls: [string, unknown][] = [];
    const world = { origin: { e0: 100, n0: 100 }, lowRoadside: true, setBuildingRemovals: (b: unknown) => calls.push(['buildings', b]), setTreeEdits: (t: unknown, boxes: unknown[]) => calls.push(['trees', [t, boxes.length]]) } as unknown as Parameters<typeof applyRemovals>[0];
    const tree = (id: string, e: number) => ({ id, kind: 'tree' as const, e, n: 90 });
    const own = applyRemovals(world, [tree('a', 101), tree('b', 102)], false, []);
    const picture = applyRemovals(world, [tree('x', 102), { id: 'h', kind: 'building', e: 110, n: 110, ref: 'house' }], true, own);
    assert.deepEqual(picture.map((t) => [t.x, t.z]), [[2, 10]]);
    assert.equal(world.lowRoadside, false, 'as in a race');
    assert.deepEqual(calls.at(-2), ['buildings', [{ key: 'h', ref: 'house', x: 10, z: -10, w: 10, d: 10 }]]);
    assert.deepEqual((calls.at(-1)![1] as unknown[])[1], 1, 'only the place of the tree that comes back is drawn again');
    assert.deepEqual(applyRemovals(world, [tree('a', 101), tree('b', 102)], false, picture), own);
    assert.equal(world.lowRoadside, true);
  });
});
