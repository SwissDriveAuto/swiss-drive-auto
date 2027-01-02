import assert from 'node:assert/strict';
import { test } from 'node:test';
import { obstacleRules, OBSTACLES, PARKED_CARS_SHARE, type ObstacleKind } from './obstacles.ts';
import { DEFAULT_OPTIONS } from './settings.ts';

const kinds = Object.keys(OBSTACLES) as ObstacleKind[];
const stands = { share: 1, solid: true };
/** Free drive settings with nothing in the way. */
const clear = { parkedCars: 2, guardrails: false, roadHumps: false, night: false };

test('by default every kind stands in a free drive, but few of the parked cars, and the roundabouts, islands and speed tables are clear', () => {
  const r = obstacleRules('free', DEFAULT_OPTIONS);
  const special: Partial<Record<ObstacleKind, object>> = { parkedCars: { ...stands, share: PARKED_CARS_SHARE.few, offCrossings: true }, roundabouts: { share: 0, solid: false }, islandWalls: { share: 0, solid: false }, speedTables: { share: 0, solid: false } };
  for (const k of kinds) assert.deepEqual(r[k], special[k] ?? stands, k);
  assert.deepEqual(obstacleRules('free', { ...clear, roadHumps: true }).roundabouts, stands);
  assert.deepEqual(obstacleRules('free', { ...clear, roadHumps: true }).speedTables, stands);
});

test('the free drive follows its settings', () => {
  assert.equal(obstacleRules('free', { ...clear, parkedCars: 2 }).parkedCars.share, 0);
  assert.equal(obstacleRules('free', { ...clear, parkedCars: 0 }).parkedCars.share, 1);
  const few = obstacleRules('free', { ...clear, parkedCars: 1 }).parkedCars;
  assert.ok(few.share > 0 && few.share < 1 && few.solid);
  const r = obstacleRules('free', clear);
  assert.deepEqual(r.bridgeRails, { share: 1, solid: false }, 'drawn, but not solid');
  assert.deepEqual(r.walls, { share: 1, solid: false }, 'as the rails');
  assert.deepEqual(r.barriers, { share: 1, solid: false }, 'as the rails');
  assert.equal(r.islandWalls.share, 0, 'with the roundabouts');
  assert.deepEqual(obstacleRules('free', { ...clear, roadHumps: true }).islandWalls, { share: 1, solid: false });
  assert.deepEqual(r.streetLamps, stands);
});

test('races do not follow the settings of the free drive; the rails of a bridge and the walls beside the road hold in every race', () => {
  for (const mode of ['arcade', 'realistic'] as const) {
    assert.deepEqual(obstacleRules(mode, clear), obstacleRules(mode, DEFAULT_OPTIONS));
    for (const k of ['bridgeRails', 'walls', 'barriers'] as const) assert.deepEqual(obstacleRules(mode, clear)[k], stands);
  }
  for (const k of kinds) if (k !== 'lowPathRails') assert.deepEqual(obstacleRules('realistic', clear)[k], stands, k);
  // (one can leave a short and low bridge of a path at its side; in a free drive its railings are as all others)
  for (const mode of ['arcade', 'realistic'] as const) assert.deepEqual(obstacleRules(mode, clear).lowPathRails, { share: 1, solid: false });
  for (const guardrails of [false, true]) assert.equal(obstacleRules('free', { ...clear, guardrails }).lowPathRails.solid, guardrails);
  // the night changes what is drawn in an arcade race, never what is solid; elsewhere nothing
  assert.deepEqual(obstacleRules('arcade', { ...clear, night: true }).streetLamps, { share: 1, solid: false }, 'lit, and driven through');
  for (const mode of ['free', 'arcade', 'realistic'] as const)
    for (const k of kinds) {
      const [day, night] = [obstacleRules(mode, clear)[k], obstacleRules(mode, { ...clear, night: true })[k]];
      if (mode === 'arcade' && k === 'streetLamps') assert.equal(night.solid, day.solid);
      else assert.deepEqual(night, day, `${mode} ${k}`);
    }
  // (no wall on an island or in a roundabout)
  for (const k of kinds) if (!(['bridgeRails', 'lowPathRails', 'walls', 'barriers'] as string[]).includes(k)) assert.deepEqual(obstacleRules('arcade', DEFAULT_OPTIONS)[k], { share: 0, solid: false }, k);
});
