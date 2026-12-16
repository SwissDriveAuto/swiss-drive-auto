import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nextBuildingStyle, nextGroundLook, startBuildingStyle, startGroundLook } from './scenery.ts';

describe('building looks', () => {
  it('cycles facades, coloured and plain, without facades where the package has none', () => {
    assert.equal(nextBuildingStyle('facades', true), 'coloured');
    assert.equal(nextBuildingStyle('coloured', true), 'plain');
    assert.equal(nextBuildingStyle('plain', true), 'facades');
    assert.equal(nextBuildingStyle('plain', false), 'coloured');
    assert.equal(nextBuildingStyle('coloured', false), 'plain');
    assert.equal(nextBuildingStyle('facades', false), 'coloured', 'a package without facades shows them as coloured');
  });

  it('starts with the URL look, else the stored one, else facades', () => {
    assert.equal(startBuildingStyle('plain', 0), 'plain');
    assert.equal(startBuildingStyle(null, 1), 'coloured');
    assert.equal(startBuildingStyle('bogus', 0), 'facades');
    assert.equal(startBuildingStyle(null, 7), 'facades');
  });
});

describe('ground looks', () => {
  it('cycles game, low and high, skipping what the package does not have', () => {
    assert.equal(nextGroundLook('game', ['game', 'low', 'high']), 'low');
    assert.equal(nextGroundLook('low', ['game', 'low', 'high']), 'high');
    assert.equal(nextGroundLook('high', ['game', 'low', 'high']), 'game');
    assert.equal(nextGroundLook('game', ['game', 'high']), 'high', 'a version 1 package has one imagery set');
    assert.equal(nextGroundLook('high', ['high']), 'high', 'and maybe no land cover');
  });

  it('starts with the URL look (imagery meaning high), else the stored one, else the game look', () => {
    assert.equal(startGroundLook('low', 0), 'low');
    assert.equal(startGroundLook('imagery', 0), 'high');
    assert.equal(startGroundLook(null, 2), 'high');
    assert.equal(startGroundLook(null, 0), 'game');
    assert.equal(startGroundLook('bogus', 9), 'game');
  });
});
