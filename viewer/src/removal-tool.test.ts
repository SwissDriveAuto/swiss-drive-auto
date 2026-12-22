import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { markersShown } from './removal-tool.ts';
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
