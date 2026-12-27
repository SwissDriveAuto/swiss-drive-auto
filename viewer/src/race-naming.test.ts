import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { autoRaceName, isPlaceholderName, uniqueName } from './race-naming.ts';
import { LIMITS } from './race-model.ts';

describe('race names', () => {
  it('a free name stays, trimmed', () => {
    assert.equal(uniqueName('  Testville sprint ', ['Other']), 'Testville sprint');
  });

  it('a taken name gets the next free number, compared trimmed and without case', () => {
    assert.equal(uniqueName('Testville – Sampleton', ['testville – sampleton ']), 'Testville – Sampleton 1');
    assert.equal(uniqueName('Testville – Sampleton', ['Testville – Sampleton', 'Testville – Sampleton 1']), 'Testville – Sampleton 2');
  });

  it('a numbered name that is taken counts on from its base', () => {
    assert.equal(uniqueName('Loop 1', ['Loop', 'Loop 1']), 'Loop 2');
  });

  it("a number of the name's own stays", () => {
    assert.equal(uniqueName('Route 66', ['Route 66']), 'Route 66 1');
  });

  it('the number fits within the name limit', () => {
    const long = 'x'.repeat(LIMITS.name);
    const n = uniqueName(long, [long]);
    assert.equal(n.length, LIMITS.name);
    assert.ok(n.endsWith(' 1'));
  });

  it('the automatic name: the start town, with the finish town when it differs', () => {
    assert.equal(autoRaceName('Testville'), 'Testville');
    assert.equal(autoRaceName('Testville', 'Sampleton'), 'Testville – Sampleton');
    assert.equal(autoRaceName('Testville', 'testville'), 'Testville');
    assert.equal(autoRaceName('', 'Sampleton'), '');
    assert.equal(autoRaceName('Testville | Villetest', 'Sampleton | Tonsample'), 'Testville – Sampleton', 'the first of two names');
  });

  it('the placeholder, numbered or not', () => {
    assert.ok(isPlaceholderName('New race', 'New race'));
    assert.ok(isPlaceholderName('new race 3', 'New race'));
    assert.ok(!isPlaceholderName('New race track', 'New race'));
    assert.ok(isPlaceholderName('New race 2', 'Neues Rennen', 'New race'));
  });
});
