import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextBuildingStyle, startBuildingStyle } from './scenery.ts';

describe('building looks', () => {
  it('cycles facades, coloured and plain, without facades where the package has none', () => {
    assert.equal(nextBuildingStyle('facades', true), 'coloured');
    assert.equal(nextBuildingStyle('coloured', true), 'plain');
    assert.equal(nextBuildingStyle('plain', true), 'facades');
    assert.equal(nextBuildingStyle('plain', false), 'coloured');
    assert.equal(nextBuildingStyle('coloured', false), 'plain');
    assert.equal(nextBuildingStyle('facades', false), 'coloured', 'a village shows facades as coloured');
  });

  it('starts with the URL look, else the stored one, else facades', () => {
    assert.equal(startBuildingStyle('plain', 0), 'plain');
    assert.equal(startBuildingStyle(null, 1), 'coloured');
    assert.equal(startBuildingStyle('bogus', 0), 'facades');
    assert.equal(startBuildingStyle(null, 7), 'facades');
  });
});
