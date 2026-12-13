import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pointInPolygon } from '../../tools/house/geometry.ts';
import { computeSpawn, stairFootprints, stairPath, wallClearance } from './spawn.ts';
import { samplePlan } from './test-helpers.ts';

const plan = samplePlan();

describe('spawn', () => {
  it('spawns on the lowest level, inside the house and clear of walls and stairs', () => {
    const s = computeSpawn(plan);
    assert.equal(s.level, 'L0');
    assert.equal(s.y, 0);
    assert.ok(s.x > 0 && s.x < 8 && s.z > 0 && s.z < 6, `inside the outer walls: ${s.x}, ${s.z}`);
    const walls = plan.walls.filter((w) => w.level === 'L0');
    assert.ok(wallClearance([s.x, s.z], walls) > 1, 'at least 1 m from every wall');
    for (const f of stairFootprints(plan.stairs![0]!)) assert.ok(!pointInPolygon([s.x, s.z], f), 'not on the stair');
  });

  it('spawns on the upper level at its elevation, off the stair hole', () => {
    const s = computeSpawn(plan, 'L1');
    assert.equal(s.y, 2.8);
    const hole = plan.slabs.find((x) => x.level === 'L1')!.holes![0]!.outline;
    assert.ok(!pointInPolygon([s.x, s.z], hole));
  });

  it('rejects unknown levels', () => {
    assert.throws(() => computeSpawn(plan, 'nope'), /no level/);
  });

  it('routes over the stair from bottom to top', () => {
    const path = stairPath(plan.stairs![0]!);
    assert.deepEqual(path[0], [7.35, 5.6]);
    const end = path.at(-1)!;
    assert.ok(Math.abs(end[0] - 5.3) < 1e-9 && end[1] === 1.55);
    assert.equal(path.length, 7);
  });
});
