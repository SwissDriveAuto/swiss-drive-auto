import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { courseKey, courseLength, courseOf, drawnLength, sameLayout, timesRestart, withPresentation, LAYOUT_LENGTH_TOLERANCE, LAYOUT_MOVE_TOLERANCE, type LegLength } from './race-course.ts';
import { inFrame, newRace, type PackageStamp, type RaceDoc } from './race-model.ts';
import { DEFAULT_RAMP } from './ramp.ts';

const STAMP: PackageStamp = { format: 'yourmap-world', version: 2, origin: { e0: 100000, n0: 200000 }, data: 'invented 2026' };
const NORTH = 0; // forward is −z

/** An invented grid of roads every 100 m: a route goes along x, then along z (its length is the Manhattan distance). */
const grid: LegLength = (a, b) => Math.abs(b.x - a.x) + Math.abs(b.z - a.z);

/** A straight road north from z 0 to −400: start at 0, checkpoints every 100 m, finish at −400. */
function sprint(): RaceDoc {
  const r = newRace('Test sprint', STAMP, new Date('2026-01-01T00:00:00Z'), () => 0.5);
  r.start = { x: 0, z: 0, yaw: NORTH };
  r.checkpoints = [100, 200, 300].map((d) => ({ x: 0, z: -d, yaw: NORTH }));
  r.finish = { x: 0, z: -400, yaw: NORTH };
  r.gateWidth = 10;
  return r;
}

function changed(f: (r: RaceDoc) => void): RaceDoc {
  const r = structuredClone(sprint());
  f(r);
  r.updated = '2026-02-02T00:00:00.000Z';
  return r;
}

const verdict = (before: RaceDoc, after: RaceDoc) => sameLayout(before, after, { before: courseLength(before, grid), after: courseLength(after, grid) });

describe('courseOf', () => {
  it('keeps the course in LV95 and resolves the widths', () => {
    const c = courseOf(sprint());
    assert.deepEqual(c.start, { e: 100000, n: 200000, yaw: 0 });
    assert.deepEqual(c.checkpoints[0], { e: 100000, n: 200100, yaw: 0, width: 10 });
    assert.equal(c.laps, 1);
  });

  it('does not change with the frame, the name, the colours or the dates', () => {
    const a = sprint();
    const moved = inFrame(a, { ...STAMP, origin: { e0: 101000, n0: 199000 } });
    assert.notEqual(moved.start!.x, a.start!.x);
    assert.equal(courseKey(moved), courseKey(a));
    const b = changed((r) => {
      r.name = 'Another name';
      r.checkpoints[1]!.tone = 'danger';
      r.showRamps = !r.showRamps;
    });
    assert.equal(courseKey(b), courseKey(a));
  });

  it('changes with a gate, a width, the laps or a ramp, but not with the ramps’ order', () => {
    const a = sprint();
    assert.notEqual(courseKey(changed((r) => (r.checkpoints[0]!.x = 0.5))), courseKey(a));
    assert.notEqual(courseKey(changed((r) => (r.checkpoints[0]!.width = 12))), courseKey(a));
    assert.notEqual(courseKey(changed((r) => (r.gateWidth = 12))), courseKey(a));
    const r1 = { ...DEFAULT_RAMP, x: 0, z: -50, yaw: 0, boost: { ...DEFAULT_RAMP.boost } };
    const r2 = { ...r1, z: -150 };
    assert.equal(courseKey(changed((r) => (r.ramps = [r1, r2]))), courseKey(changed((r) => (r.ramps = [r2, r1]))));
    assert.notEqual(courseKey(changed((r) => (r.ramps = [r1]))), courseKey(changed((r) => (r.ramps = [r2]))));
  });

  it('counts a circuit’s lap line width (the race default) as course', () => {
    const loop = (w: number) =>
      changed((r) => {
        r.kind = 'circuit';
        delete r.finish;
        r.checkpoints = r.checkpoints.map((g) => ({ ...g, width: 12 }));
        r.gateWidth = w;
      });
    assert.notEqual(courseKey(loop(60)), courseKey(loop(2)));
  });

  it('treats a heading a full turn apart as the same', () => {
    assert.equal(courseKey(changed((r) => (r.start!.yaw = 2 * Math.PI))), courseKey(sprint()));
  });
});

describe('courseLength', () => {
  it('adds the legs of every lap', () => {
    assert.equal(courseLength(sprint(), grid), 400);
    const c = newRace('Loop', STAMP);
    c.kind = 'circuit';
    c.laps = 3;
    c.start = { x: 0, z: 0, yaw: NORTH };
    c.checkpoints = [{ x: 0, z: -100, yaw: NORTH }, { x: 100, z: -100, yaw: Math.PI / 2 }];
    assert.equal(courseLength(c, grid), 3 * (100 + 100 + 200));
    // the laps repeat the legs: each is routed once
    let calls = 0;
    assert.equal(courseLength(c, (a, b) => (calls++, grid(a, b))), 1200);
    assert.equal(calls, 3);
  });

  it('draws a leg from the gate along the route to the next gate, never shorter than the straight line', () => {
    // gates 10 m beside a road whose route runs from (10, 0) to (10, −100)
    const a = { x: 0, z: 0, yaw: NORTH };
    const b = { x: 0, z: -100, yaw: NORTH };
    assert.equal(drawnLength(a, [10, 0, 0, 10, -100, 0], b), 120);
    // a route between road points that both lie near one gate
    assert.ok(drawnLength(a, [0, -50, 0, 0, -50, 0], b) >= 100);
    assert.equal(drawnLength(a, [], b), 100);
  });

  it('is unknown when a leg has no route or the race no start', () => {
    assert.equal(courseLength(sprint(), (a, b) => (b.z === -300 ? undefined : grid(a, b))), undefined);
    assert.equal(courseLength(changed((r) => delete r.start), grid), undefined);
  });
});

describe('sameLayout (decision d)', () => {
  const a = sprint();
  it('keeps the board for a rename or colours', () => {
    assert.deepEqual(sameLayout(a, changed((r) => (r.name = 'Renamed')), {}), { same: true });
    assert.deepEqual(sameLayout(a, changed((r) => (r.checkpoints[0]!.tone = 'warning')), {}), { same: true });
  });

  it('keeps it for a checkpoint moved 5 m along the road, one inserted on the route or removed from it, a width', () => {
    assert.deepEqual(verdict(a, changed((r) => (r.checkpoints[1]!.z = -205))), { same: true });
    assert.deepEqual(verdict(a, changed((r) => r.checkpoints.splice(1, 0, { x: 0, z: -150, yaw: NORTH }))), { same: true });
    assert.deepEqual(verdict(a, changed((r) => r.checkpoints.splice(1, 1))), { same: true });
    assert.deepEqual(verdict(a, changed((r) => (r.checkpoints[2]!.width = 20))), { same: true });
  });

  it('keeps it for the start moved 8 m, not 30 m, nor turned round', () => {
    assert.deepEqual(verdict(a, changed((r) => (r.start!.z = 8))), { same: true });
    assert.deepEqual(verdict(a, changed((r) => (r.start!.z = 30))), { same: false, reason: 'start' });
    assert.deepEqual(verdict(a, changed((r) => (r.start!.yaw = Math.PI))), { same: false, reason: 'start' });
  });

  it('keeps it for the finish moved a few metres, not more', () => {
    assert.deepEqual(verdict(a, changed((r) => (r.finish!.z = -400 - LAYOUT_MOVE_TOLERANCE + 1))), { same: true });
    assert.deepEqual(verdict(a, changed((r) => (r.finish!.z = -400 - LAYOUT_MOVE_TOLERANCE - 1))), { same: false, reason: 'finish' });
    // without a finish gate the last checkpoint is the finish
    assert.deepEqual(verdict(a, changed((r) => delete r.finish)), { same: false, reason: 'finish' });
  });

  it('starts a new board for a checkpoint moved onto a parallel road (+200 m), or a longer or shorter course', () => {
    assert.deepEqual(verdict(a, changed((r) => (r.checkpoints[1]!.x = 100))), { same: false, reason: 'length' });
    const detour = changed((r) => (r.checkpoints[1]!.x = 50));
    assert.deepEqual(verdict(detour, changed((r) => r.checkpoints.splice(1, 1))), { same: false, reason: 'length' });
    assert.deepEqual(sameLayout(a, changed((r) => (r.checkpoints[0]!.z = -101)), { before: 400, after: 400 + LAYOUT_LENGTH_TOLERANCE + 0.1 }), { same: false, reason: 'length' });
  });

  it('starts a new board for a lap added, a ramp changed, another kind, or an unknown length', () => {
    const loop = changed((r) => {
      r.kind = 'circuit';
      delete r.finish;
    });
    assert.deepEqual(verdict(loop, { ...loop, laps: 2 }), { same: false, reason: 'laps' });
    assert.deepEqual(verdict(a, loop), { same: false, reason: 'kind' });
    const ramp = { ...DEFAULT_RAMP, x: 0, z: -50, yaw: 0, boost: { mode: 'percent' as const, value: 50 } };
    const withRamp = changed((r) => (r.ramps = [ramp]));
    assert.deepEqual(verdict(withRamp, changed((r) => (r.ramps = [{ ...ramp, boost: { mode: 'percent', value: 80 } }]))), { same: false, reason: 'ramps' });
    assert.deepEqual(sameLayout(a, changed((r) => (r.checkpoints[0]!.z = -102)), { before: 400 }), { same: false, reason: 'no-length' });
  });
});

describe('withPresentation', () => {
  it('takes the name, the tones and showRamps of a race with the same course', () => {
    const published = changed((r) => (r.checkpoints[0]!.tone = 'warning'));
    const saved = changed((r) => {
      r.name = 'New name';
      r.checkpoints[1]!.tone = 'danger';
      r.finish!.tone = 'warning';
      r.showRamps = true;
      r.updated = '2026-03-03T00:00:00.000Z';
    });
    const out = withPresentation(published, saved)!;
    assert.equal(out.name, 'New name');
    assert.equal(out.showRamps, true);
    assert.deepEqual(out.checkpoints.map((g) => g.tone), [undefined, 'danger', undefined]);
    assert.equal(out.finish!.tone, 'warning');
    assert.equal(out.updated, published.updated);
    assert.equal(courseKey(out), courseKey(published));
  });

  it('refuses another course', () => {
    assert.equal(withPresentation(sprint(), changed((r) => (r.start!.x = 1))), undefined);
  });
});

describe('timesRestart (own best times after an edit)', () => {
  const measure = (r: RaceDoc) => courseLength(r, grid);
  /** A circuit: start at 0, one checkpoint 200 m north, back to the start line. */
  const circuit = (laps: number): RaceDoc => changed((r) => {
    r.kind = 'circuit';
    r.laps = laps;
    r.checkpoints = [{ x: 0, z: -200, yaw: NORTH }];
    delete r.finish;
  });

  it('restarts them when a circuit gets one more lap', () => {
    assert.equal(timesRestart(circuit(1), circuit(2), measure), true);
  });

  it('keeps them for a rename, new colours or a checkpoint moved a few metres', () => {
    assert.equal(timesRestart(sprint(), changed((r) => { r.name = 'Renamed'; r.checkpoints[0]!.tone = 'danger'; }), measure), false);
    assert.equal(timesRestart(sprint(), changed((r) => { r.checkpoints[1]!.x = 3; }), measure), false);
  });

  it('restarts them when the road length changes beyond the tolerance', () => {
    assert.equal(timesRestart(sprint(), changed((r) => { r.checkpoints[1]!.x = 60; }), measure), true);
  });

  it('keeps them when the length cannot be measured now', () => {
    assert.equal(timesRestart(sprint(), changed((r) => { r.checkpoints[1]!.x = 60; }), () => undefined), false);
  });
});
