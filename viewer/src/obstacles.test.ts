import assert from 'node:assert/strict';
import { test } from 'node:test';
import { obstacleRules, OBSTACLES, type ObstacleKind } from './obstacles.ts';
import { DEFAULT_OPTIONS } from './settings.ts';

const kinds = Object.keys(OBSTACLES) as ObstacleKind[];
const stands = { share: 1, solid: true };
/** Free drive settings with nothing in the way. */
const clear = { parkedCars: 2, guardrails: false, night: false };

test('by default every kind stands in a free drive', () => {
  const r = obstacleRules('free', DEFAULT_OPTIONS);
  for (const k of kinds) assert.deepEqual(r[k], k === 'parkedCars' ? { ...stands, offCrossings: true } : stands, k);
});

test('the free drive follows its settings', () => {
  assert.equal(obstacleRules('free', { ...clear, parkedCars: 2 }).parkedCars.share, 0);
  const few = obstacleRules('free', { ...clear, parkedCars: 1 }).parkedCars;
  assert.ok(few.share > 0 && few.share < 1 && few.solid);
  const r = obstacleRules('free', clear);
  assert.deepEqual(r.bridgeRails, { share: 1, solid: false }, 'drawn, but not solid');
  for (const k of ['walls', 'islandWalls'] as const) assert.deepEqual(r[k], { share: 1, solid: false }, 'as the rails');
  assert.deepEqual(r.streetLamps, stands);
});

test('races do not follow the settings of the free drive; the rails of a bridge and the walls beside the road hold in every race', () => {
  for (const mode of ['arcade', 'realistic'] as const) {
    assert.deepEqual(obstacleRules(mode, clear), obstacleRules(mode, DEFAULT_OPTIONS));
    for (const k of ['bridgeRails', 'walls'] as const) assert.deepEqual(obstacleRules(mode, clear)[k], stands);
  }
  for (const k of kinds) assert.deepEqual(obstacleRules('realistic', clear)[k], stands, k);
  // the night changes what is drawn in an arcade race, never what is solid; elsewhere nothing
  assert.deepEqual(obstacleRules('arcade', { ...clear, night: true }).streetLamps, { share: 1, solid: false }, 'lit, and driven through');
  for (const mode of ['free', 'arcade', 'realistic'] as const)
    for (const k of kinds) {
      const [day, night] = [obstacleRules(mode, clear)[k], obstacleRules(mode, { ...clear, night: true })[k]];
      if (mode === 'arcade' && k === 'streetLamps') assert.equal(night.solid, day.solid);
      else assert.deepEqual(night, day, `${mode} ${k}`);
    }
  // (no wall on an island or in a roundabout)
  for (const k of kinds) if (k !== 'bridgeRails' && k !== 'walls') assert.deepEqual(obstacleRules('arcade', DEFAULT_OPTIONS)[k], { share: 0, solid: false }, k);
});
