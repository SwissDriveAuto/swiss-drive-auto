import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { t } from './locale.ts';
import { confirmsTree, markersShown } from './removal-tool.ts';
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
