import assert from 'node:assert/strict';
import { test } from 'node:test';
import { obstacleRules, OBSTACLES, type ObstacleKind } from './obstacles.ts';
import { DEFAULT_OPTIONS } from './settings.ts';

const kinds = Object.keys(OBSTACLES) as ObstacleKind[];
const stands = { share: 1, solid: true };
/** Free drive settings with nothing in the way. */
const clear = { parkedCars: 2, guardrails: false };

test('by default every kind stands in a free drive', () => {
  const r = obstacleRules('free', DEFAULT_OPTIONS);
  for (const k of kinds) assert.deepEqual(r[k], stands, k);
});

test('the free drive follows its settings', () => {
  assert.equal(obstacleRules('free', { ...clear, parkedCars: 2 }).parkedCars.share, 0);
  const few = obstacleRules('free', { ...clear, parkedCars: 1 }).parkedCars;
  assert.ok(few.share > 0 && few.share < 1 && few.solid);
  const r = obstacleRules('free', clear);
  assert.deepEqual(r.bridgeRails, { share: 1, solid: false }, 'drawn, but not solid');
  assert.deepEqual(r.streetLamps, stands);
});

test('races do not follow the settings of the free drive; the rails of a bridge hold in every race', () => {
  for (const mode of ['arcade', 'realistic'] as const) {
    assert.deepEqual(obstacleRules(mode, clear), obstacleRules(mode, DEFAULT_OPTIONS));
    assert.deepEqual(obstacleRules(mode, clear).bridgeRails, stands);
  }
  for (const k of kinds) assert.deepEqual(obstacleRules('realistic', clear)[k], stands, k);
  for (const k of kinds) if (k !== 'bridgeRails') assert.deepEqual(obstacleRules('arcade', DEFAULT_OPTIONS)[k], { share: 0, solid: false }, k);
});
