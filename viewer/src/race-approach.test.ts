import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { APPROACH_BACK, approachPose, type ApproachDeps } from './race-approach.ts';
import { newRace, type PackageStamp, type RaceDoc } from './race-model.ts';

const STAMP: PackageStamp = { format: 'village-twin-world', version: 2, data: 'invented 2026' };

/** An invented straight road going north (−z) along x = 0: start at z 0, checkpoints every 100 m, finish at −400. */
function sprint(): RaceDoc {
  const r = newRace('Approach test', STAMP, new Date('2026-01-01T00:00:00Z'), () => 0.5);
  r.start = { x: 0, z: 0, yaw: 0 };
  r.checkpoints = [100, 200, 300].map((d) => ({ x: 0, z: -d, yaw: 0 }));
  r.finish = { x: 0, z: -400, yaw: 0 };
  return r;
}

/** The invented road x = 0 as a snap: points within the reach land on it, facing north or south. */
const roadX0: ApproachDeps['snap'] = (x, z, yaw, reach) => (Math.abs(x) <= reach ? { x: 0, z, yaw: Math.cos(yaw) >= 0 ? 0 : Math.PI } : undefined);

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

describe('test drive from a checkpoint', () => {
  it('starts a little before the gate on the line from the one before, facing it, with that gate next', () => {
    const a = approachPose(sprint(), 1)!;
    assert.equal(a.next, 1);
    near(a.pose.x, 0);
    near(a.pose.z, -200 + APPROACH_BACK);
    near(a.pose.yaw, 0);
  });

  it('checkpoint 1 is approached from the start', () => {
    const a = approachPose(sprint(), 0)!;
    assert.equal(a.next, 0);
    near(a.pose.z, -100 + APPROACH_BACK);
  });

  it('the finish is the gate after the last checkpoint', () => {
    const a = approachPose(sprint(), 3)!;
    assert.equal(a.next, 3);
    near(a.pose.z, -400 + APPROACH_BACK);
  });

  it('starts just after the gate before when it is near', () => {
    const r = sprint();
    r.checkpoints[1] = { x: 0, z: -120, yaw: 0 };
    const a = approachPose(r, 1)!;
    near(a.pose.z, -106);
    near(a.pose.yaw, 0);
  });

  it('uses the start line itself when checkpoint 1 is close to it', () => {
    const r = sprint();
    r.checkpoints[0] = { x: 0, z: -20, yaw: 0 };
    assert.deepEqual(approachPose(r, 0)!.pose, r.start);
  });

  it('follows the road route when there is one', () => {
    // an L: east 100 m from the gate before, then north 100 m to the gate
    const r = sprint();
    r.checkpoints[0] = { x: -100, z: -100, yaw: -Math.PI / 2 };
    r.checkpoints[1] = { x: 0, z: -200, yaw: 0 };
    const at = (s: number): [number, number] => (s <= 100 ? [-100 + s, -100] : [0, -100 - (s - 100)]);
    const a = approachPose(r, 1, { route: () => ({ length: 200, at }) })!;
    near(a.pose.x, 0);
    near(a.pose.z, -200 + APPROACH_BACK);
    near(a.pose.yaw, 0, 1e-3);
  });

  it('snaps to the road, and falls back to the gate heading when the line is off the roads', () => {
    const r = sprint();
    r.checkpoints[0] = { x: -60, z: -130, yaw: 0 };
    const a = approachPose(r, 1, { snap: roadX0 })!;
    near(a.pose.x, 0);
    near(a.pose.z, -200 + APPROACH_BACK);
    near(a.pose.yaw, 0);
  });

  it('faces the gate where the road turns away from it', () => {
    const r = sprint();
    // a road heading east at the snapped point: more than 60° off the way to the gate
    const east: ApproachDeps['snap'] = (x, z) => ({ x, z, yaw: -Math.PI / 2 });
    const a = approachPose(r, 1, { snap: east })!;
    near(a.pose.yaw, 0);
  });

  it('has no pose for a gate that does not exist or a race without a start', () => {
    assert.equal(approachPose(sprint(), 7), undefined);
    assert.equal(approachPose(sprint(), -1), undefined);
    const r = sprint();
    delete r.start;
    assert.equal(approachPose(r, 1), undefined);
  });
});
