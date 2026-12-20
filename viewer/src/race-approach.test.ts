import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { APPROACH_BACK, approachPose, facesGate, rampApproach, rampLeg, type ApproachDeps } from './race-approach.ts';
import { DEFAULT_RAMP, type Ramp } from './ramp.ts';
import { newRace, type PackageStamp, type RaceDoc } from './race-model.ts';

const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, data: 'invented 2026' };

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

/** Every approach faces the way the race goes at its gate. */
const facing = (r: RaceDoc, from: number, deps: ApproachDeps = {}) => {
  const a = approachPose(r, from, deps)!;
  const gate = from < r.checkpoints.length ? r.checkpoints[from]! : r.kind === 'sprint' ? r.finish! : r.start!;
  assert.ok(facesGate(a.pose, gate), `pose ${JSON.stringify(a.pose)} faces gate ${JSON.stringify(gate)}`);
  return a;
};

describe('test drive faces the way the race goes (the wrong-direction bug)', () => {
  it('the gate before lies beyond the gate: the car comes from behind, not from the gate before', () => {
    // checkpoint 2 is north of checkpoint 3, which still points north: the line from 2 runs south, against it
    const r = sprint();
    r.checkpoints[1] = { x: 0, z: -400, yaw: 0 };
    r.checkpoints[2] = { x: 0, z: -300, yaw: 0 };
    const a = facing(r, 2, { snap: roadX0 });
    near(a.pose.z, -300 + APPROACH_BACK);
    near(a.pose.yaw, 0);
  });

  it('a gate turned against the road it stands on', () => {
    // the road and the gates before run north, the gate points south
    const r = sprint();
    r.checkpoints[1] = { x: 0, z: -200, yaw: Math.PI };
    const a = facing(r, 1, { snap: roadX0 });
    near(a.pose.z, -200 - APPROACH_BACK);
    near(Math.abs(a.pose.yaw), Math.PI);
  });

  it('a road route that arrives from beyond the gate (a loop round it)', () => {
    // the route passes the gate, turns and comes back south to it
    const r = sprint();
    const at = (s: number): [number, number] => (s <= 150 ? [0, -100 - s] : [0, -250 + (s - 150)]);
    const a = facing(r, 1, { route: () => ({ length: 200, at }), snap: roadX0 });
    near(a.pose.yaw, 0);
    assert.ok(a.pose.z > -200);
  });

  it('a two-way road whose snap answers the other carriageway', () => {
    // the snap always returns the southbound heading
    const south: ApproachDeps['snap'] = (x, z) => ({ x: 0, z, yaw: Math.PI });
    const r = sprint();
    r.checkpoints[0] = { x: -60, z: -130, yaw: 0 };
    const a = facing(r, 1, { snap: south });
    near(a.pose.yaw, 0);
  });

  it('little room after the gate before, which lies beside the gate', () => {
    const r = sprint();
    r.checkpoints[0] = { x: 30, z: -200, yaw: 0 };
    facing(r, 1, { snap: roadX0 });
  });

  it('the first checkpoint behind the start line', () => {
    const r = sprint();
    r.checkpoints[0] = { x: 0, z: 100, yaw: 0 };
    facing(r, 0, { snap: roadX0 });
  });

  it("a circuit's last gate is the start line", () => {
    const r = sprint();
    r.kind = 'circuit';
    r.laps = 2;
    delete r.finish;
    // the last checkpoint lies south of the start, the start points north
    r.checkpoints = [{ x: 0, z: -100, yaw: 0 }, { x: 50, z: -50, yaw: Math.PI }, { x: 0, z: 60, yaw: Math.PI }];
    const a = facing(r, 3, { snap: roadX0 });
    near(a.pose.yaw, 0);
  });
});

describe('test drive from a ramp', () => {
  const ramp = (x: number, z: number, yaw = 0): Ramp => ({ x, z, yaw, ...structuredClone(DEFAULT_RAMP) }) as Ramp;

  it('stands behind the foot on its axis, facing up it', () => {
    const r = sprint();
    r.ramps = [ramp(0, -150)];
    const a = rampApproach(r, 0)!;
    near(a.pose.x, 0);
    near(a.pose.z, -150 + APPROACH_BACK);
    near(a.pose.yaw, 0);
  });

  it('a ramp on the first leg continues with checkpoint 1', () => {
    const r = sprint();
    r.ramps = [ramp(0, -50)];
    assert.equal(rampApproach(r, 0)!.next, 0);
  });

  it('a ramp between two checkpoints continues with the later one', () => {
    const r = sprint();
    r.ramps = [ramp(0, -250)];
    assert.equal(rampLeg(r, 0), 2);
  });

  it('a ramp on the last leg continues with the finish', () => {
    const r = sprint();
    r.ramps = [ramp(0, -350)];
    assert.equal(rampLeg(r, 0), 3);
  });

  it("a ramp on a circuit's closing leg continues with the line (lap end), not a later lap", () => {
    const r = sprint();
    r.kind = 'circuit';
    r.laps = 3;
    delete r.finish;
    // a loop: north, east, then south back to the start
    r.checkpoints = [{ x: 0, z: -200, yaw: 0 }, { x: 200, z: -200, yaw: -Math.PI / 2 }];
    r.ramps = [ramp(100, -100, (3 * Math.PI) / 4)];
    assert.equal(rampLeg(r, 0), 2);
  });

  it('follows the road route of a leg when there is one', () => {
    const r = sprint();
    // the leg to checkpoint 2 bends far east; the ramp stands on that bend
    r.ramps = [ramp(150, -150)];
    const route = (a: { z: number }, b: { z: number }) => (a.z === -100 && b.z === -200 ? { length: 400, at: (): [number, number] => [0, 0], pts: [0, -100, 0, 150, -150, 0, 0, -200, 0] } : undefined);
    assert.equal(rampLeg(r, 0, { route }), 1);
  });

  it('snaps to the road only when it runs the same way', () => {
    const r = sprint();
    r.ramps = [ramp(1, -150)];
    near(rampApproach(r, 0, { snap: roadX0 })!.pose.x, 0);
    const east: ApproachDeps['snap'] = (x, z) => ({ x: 0, z, yaw: -Math.PI / 2 });
    const a = rampApproach(r, 0, { snap: east })!;
    near(a.pose.x, 1);
    near(a.pose.yaw, 0);
  });

  it('none for a missing ramp or a race without a start', () => {
    const r = sprint();
    assert.equal(rampApproach(r, 0), undefined);
    r.ramps = [ramp(0, -50)];
    delete r.start;
    assert.equal(rampApproach(r, 0), undefined);
  });
});

describe('test drive approach: review cases', () => {
  it('a checkpoint just after a sharp corner: a nearer point on the route, after the bend', () => {
    // the route runs east along z = −100, turns north at x = 0 and reaches the gate 20 m later
    const r = sprint();
    r.checkpoints[0] = { x: -200, z: -100, yaw: -Math.PI / 2 };
    r.checkpoints[1] = { x: 0, z: -120, yaw: 0 };
    const at = (s: number): [number, number] => (s <= 200 ? [-200 + s, -100] : [0, -100 - (s - 200)]);
    const a = facing(r, 1, { route: () => ({ length: 220, at }), snap: roadX0 });
    // on the route at or after the corner, not 32 m straight back through the block (x 0, z −88)
    assert.ok(Math.abs(a.pose.x) <= 5 && a.pose.z <= -100 && a.pose.z > -120, `on the road at the bend: ${JSON.stringify(a.pose)}`);
  });

  it('checkpoint 1 close to the start round a bend starts on the start line', () => {
    const r = sprint();
    r.checkpoints[0] = { x: 10, z: -20, yaw: -Math.PI / 3 };
    assert.deepEqual(approachPose(r, 0)!.pose, r.start);
  });

  it('the start line facing away from checkpoint 1 is not used', () => {
    const r = sprint();
    r.start = { x: 0, z: 0, yaw: Math.PI };
    r.checkpoints[0] = { x: 0, z: -20, yaw: 0 };
    facing(r, 0);
  });

  it('a ramp past the last checkpoint of a sprint without a finish: behind it, with no gate left', () => {
    const r = sprint();
    delete r.finish;
    r.ramps = [{ x: 0, z: -350, yaw: 0, ...structuredClone(DEFAULT_RAMP) } as Ramp];
    assert.equal(rampLeg(r, 0), 3);
    const a = rampApproach(r, 0)!;
    assert.equal(a.next, 3);
    assert.deepEqual(a.pose, { x: 0, z: -350 + APPROACH_BACK, yaw: 0 });
    r.ramps[0]!.z = -250;
    assert.equal(rampLeg(r, 0), 2);
  });

  it('a ramp after the finish of a sprint: behind it, with no gate left', () => {
    const r = sprint();
    r.ramps = [{ x: 0, z: -450, yaw: 0, ...structuredClone(DEFAULT_RAMP) } as Ramp];
    assert.equal(rampLeg(r, 0), 4);
    assert.deepEqual(rampApproach(r, 0), { pose: { x: 0, z: -450 + APPROACH_BACK, yaw: 0 }, next: 4 });
  });
});
