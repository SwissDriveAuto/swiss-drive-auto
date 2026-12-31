import assert from 'node:assert/strict';
import { it } from 'node:test';
import { padParts } from './pad-picture.ts';

it('finds the names of the D-pad in a text, and no other button', () => {
  assert.deepEqual(padParts('Driving: X back, D-pad → a hill, D-pad ↑'), [{ text: 'Driving: X back, ' }, { text: 'D-pad →', button: 15 }, { text: ' a hill, ' }, { text: 'D-pad ↑', button: 12 }]);
  assert.deepEqual(padParts('RB a hill'), [{ text: 'RB a hill' }]);
  assert.deepEqual(padParts(''), []);
});
