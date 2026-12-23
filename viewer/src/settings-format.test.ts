import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatOption } from './settings-page.ts';

describe('the numbers on the settings page', () => {
  it('are whole where the step is, with their unit', () => {
    assert.equal(formatOption('carTopSpeed', 300), '300 km/h');
    assert.equal(formatOption('flySpeed', 2000), '2000 km/h');
    assert.equal(formatOption('raceStartsRange', 50), '50 m');
  });

  it('keep the decimals of a fine step, and percentages', () => {
    assert.equal(formatOption('moveCurve', 2), '2.0');
    assert.equal(formatOption('lookCurve', 1.5), '1.5');
    assert.equal(formatOption('soundVolume', 0.6), '60 %');
  });
});
