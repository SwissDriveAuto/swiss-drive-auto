import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RaceEditor, faceNextGate, shortcutLetter, testFrom, testTip } from './race-editor.ts';
import { toolState } from './race-map.ts';
import { checkRace, gateWidth, newRace } from './race-model.ts';

const STAMP = { format: 'yourmap-world', version: 2, data: 'invented' };
const editor = () => new RaceEditor(newRace('Invented', STAMP, new Date('2026-01-01T00:00:00Z'), () => 0.1));
const widths = (e: RaceEditor) => e.race.checkpoints.map((g) => gateWidth(e.race, g));
const custom = (e: RaceEditor) => e.race.checkpoints.map((g) => g.width !== undefined);

describe('race editor', () => {
  it('lets new checkpoints inherit the width of the one created before, until it is set back to the default', () => {
    const e = editor();
    e.setDefaultWidth(12);
    e.addCheckpoint({ x: 0, z: -100, yaw: 0 });
    e.addCheckpoint({ x: 0, z: -200, yaw: 0 });
    assert.deepEqual(widths(e), [12, 12]);
    // a custom width on the last one: later ones keep it
    e.setWidth(20);
    e.addCheckpoint({ x: 0, z: -300, yaw: 0 });
    e.addCheckpoint({ x: 0, z: -400, yaw: 0 });
    assert.deepEqual(widths(e), [12, 20, 20, 20]);
    assert.deepEqual(custom(e), [false, true, true, true]);
    // back to the race default on the last one: the next one follows the default
    e.useDefaultWidth();
    e.addCheckpoint({ x: 0, z: -500, yaw: 0 });
    assert.deepEqual(widths(e), [12, 20, 20, 12, 12]);
    // the default changes: the ones without a custom width follow it
    e.setDefaultWidth(9);
    assert.deepEqual(widths(e), [9, 20, 20, 9, 9]);
  });

  it('inherits from the one created last even when it was inserted between two', () => {
    const e = editor();
    e.addCheckpoint({ x: 0, z: -100, yaw: 0 });
    e.addCheckpoint({ x: 0, z: -300, yaw: 0 });
    e.insertAfter(0);
    assert.deepEqual(
      e.race.checkpoints.map((g) => g.z),
      [-100, -200, -300],
    );
    e.setWidth(25);
    e.addCheckpoint({ x: 0, z: -400, yaw: 0 });
    assert.deepEqual(widths(e), [14, 25, 14, 25]);
  });

  it('adds new checkpoints after the selected one, one after the other, and says where', () => {
    const e = editor();
    for (const z of [-100, -200, -300, -400]) e.addCheckpoint({ x: 0, z, yaw: 0 });
    assert.equal(e.insertText, 'checkpoint 5, at the end (after checkpoint 4)');
    e.select({ kind: 'checkpoint', index: 1 });
    assert.equal(e.insertText, 'checkpoint 3, after checkpoint 2');
    e.addCheckpointHere({ x: 10, z: -210, yaw: 0 });
    e.addCheckpointHere({ x: 10, z: -220, yaw: 0 });
    e.addCheckpointHere({ x: 10, z: -230, yaw: 0 });
    assert.deepEqual(
      e.race.checkpoints.map((g) => g.z),
      [-100, -200, -210, -220, -230, -300, -400],
      'each new one right after the one added before it, not at the end',
    );
    assert.deepEqual(e.selection, { kind: 'checkpoint', index: 4 });
    assert.equal(e.insertAfterPose?.z, -230);
    e.setStart({ x: 0, z: 0, yaw: 0 });
    assert.equal(e.insertIndex, 0, 'the start selected: first');
    e.select(undefined);
    assert.equal(e.insertIndex, 7, 'nothing selected: at the end');
  });

  it('moves a checkpoint to another number', () => {
    const e = editor();
    for (const z of [-1, -2, -3, -4, -5]) e.addCheckpoint({ x: 0, z, yaw: 0 });
    e.reorder(4, 1);
    assert.deepEqual(e.race.checkpoints.map((g) => g.z), [-1, -5, -2, -3, -4]);
    assert.deepEqual(e.selection, { kind: 'checkpoint', index: 1 });
  });

  it('reorders, deletes, undoes and redoes', () => {
    const e = editor();
    for (const z of [-100, -200, -300]) e.addCheckpoint({ x: 0, z, yaw: 0 });
    e.reorder(2, 0);
    assert.deepEqual(
      e.race.checkpoints.map((g) => g.z),
      [-300, -100, -200],
    );
    assert.equal(e.lastCreated, 0, 'the inherit source moved with it');
    e.select({ kind: 'checkpoint', index: 1 });
    e.remove();
    assert.deepEqual(
      e.race.checkpoints.map((g) => g.z),
      [-300, -200],
    );
    e.undo();
    assert.deepEqual(
      e.race.checkpoints.map((g) => g.z),
      [-300, -100, -200],
    );
    e.undo();
    assert.deepEqual(
      e.race.checkpoints.map((g) => g.z),
      [-100, -200, -300],
    );
    e.redo();
    e.redo();
    assert.equal(e.race.checkpoints.length, 2);
    assert.ok(!e.canRedo);
    assert.ok(e.dirty);
    e.markSaved();
    assert.ok(!e.dirty);
  });

  it('corrects a place as part of the step that placed it, and nothing that is elsewhere by now', () => {
    const e = editor();
    e.setStart({ x: 0, z: 0, yaw: 0 });
    e.addCheckpoint({ x: 1.004, z: -100, yaw: 0 });
    e.addRamp({ x: 0, z: -50, yaw: 0 });
    e.markSaved();
    e.settle({ x: 1.004, z: -100 }, { x: 4.5, z: -100.001 });
    assert.deepEqual(e.race.checkpoints, [{ x: 4.5, z: -100, yaw: 0 }]);
    assert.ok(e.dirty);
    e.undo();
    assert.deepEqual([e.race.ramps.length, e.race.checkpoints[0]!.x], [0, 4.5], 'before the ramp the checkpoint is there too');
    e.undo();
    assert.equal(e.race.checkpoints.length, 0, 'no step of its own');
    e.redo();
    assert.equal(e.race.checkpoints[0]!.x, 4.5);
    e.markSaved();
    e.settle({ x: 1, z: -100 }, { x: 9, z: -100 });
    assert.equal(e.race.checkpoints[0]!.x, 4.5);
    assert.ok(!e.dirty);
  });

  it('sets the start and finish, moves, nudges and turns the selection', () => {
    const e = editor();
    e.setStart({ x: 1.234567, z: 2, yaw: 0.5 });
    assert.deepEqual(e.race.start, { x: 1.23, z: 2, yaw: 0.5 });
    e.setFinish({ x: 0, z: -500, yaw: 0 });
    e.nudge(1, -1, 0.1);
    assert.deepEqual(e.race.finish, { x: 1, z: -501, yaw: 0.1 });
    e.step(1);
    assert.deepEqual(e.selection, { kind: 'start' }, 'wraps round');
    e.setKind('circuit');
    assert.equal(e.race.laps, 2);
    e.setLaps(99);
    assert.equal(e.race.laps, 20);
    checkRace(e.race);
  });

  it('selects the first and the last item in the race order', () => {
    const e = editor();
    e.stepToEnd('first');
    assert.equal(e.selection, undefined, 'nothing to select yet');
    e.setStart({ x: 0, z: 0, yaw: 0 });
    e.addCheckpoint({ x: 0, z: -100, yaw: 0 });
    e.setFinish({ x: 0, z: -500, yaw: 0 });
    e.stepToEnd('last');
    assert.deepEqual(e.selection, { kind: 'finish' });
    e.stepToEnd('first');
    assert.deepEqual(e.selection, { kind: 'start' });
    e.addRamp({ x: 0, z: -200, yaw: 0 });
    e.stepToEnd('last');
    assert.deepEqual(e.selection, { kind: 'ramp', index: 0 }, 'ramps come after the finish');
  });

  it('adds ramps with the last ramp settings and clamps them', () => {
    const e = editor();
    e.addRamp({ x: 0, z: 0, yaw: 0 });
    e.setRamp(0, { length: 500, angle: 20, boost: { mode: 'target', value: 120 } });
    assert.equal(e.race.ramps[0]!.length, 80);
    e.addRamp({ x: 10, z: 0, yaw: 0 });
    assert.deepEqual(e.race.ramps[1]!.boost, { mode: 'target', value: 120 });
    assert.equal(e.race.ramps[1]!.angle, 20);
    e.widen(2);
    assert.equal(e.race.ramps[1]!.width, 7);
    checkRace(e.race);
  });

  it('colours a checkpoint as a warning or a danger and back, as an undo step; new ones are yellow', () => {
    const e = editor();
    e.addCheckpoint({ x: 0, z: -100, yaw: 0 });
    e.setTone(0, 'danger');
    assert.equal(e.race.checkpoints[0]!.tone, 'danger');
    e.addCheckpoint({ x: 0, z: -200, yaw: 0 });
    assert.equal(e.race.checkpoints[1]!.tone, undefined);
    e.setTone(0, undefined);
    assert.ok(!('tone' in e.race.checkpoints[0]!));
    e.undo();
    assert.equal(e.race.checkpoints[0]!.tone, 'danger');
    checkRace(e.race);
  });
});

describe('test from here', () => {
  const course = () => {
    const e = editor();
    e.setStart({ x: 0, z: 0, yaw: 0 });
    e.addCheckpoint({ x: 0, z: -100, yaw: 0 });
    e.addCheckpoint({ x: 0, z: -200, yaw: 0 });
    e.setFinish({ x: 0, z: -300, yaw: 0 });
    e.addRamp({ x: 0, z: -150, yaw: 0 });
    return e;
  };

  it('drives from the selected point: start, checkpoint, finish, ramp', () => {
    const r = course().race;
    assert.deepEqual(testFrom(r, undefined), {});
    assert.deepEqual(testFrom(r, { kind: 'start' }), {});
    assert.deepEqual(testFrom(r, { kind: 'checkpoint', index: 1 }), { from: 1 });
    assert.deepEqual(testFrom(r, { kind: 'finish' }), { from: 2 });
    assert.deepEqual(testFrom(r, { kind: 'ramp', index: 0 }), { ramp: 0 });
  });

  it('a ramp after the finish can be tested: no checkpoint follows it', () => {
    const e = course();
    e.addRamp({ x: 0, z: -350, yaw: 0 });
    const after = testTip(e.race, { kind: 'ramp', index: 1 });
    assert.equal(after.disabled, false);
    assert.match(after.tip, /ramp 2.*after the finish/);
    assert.doesNotMatch(testTip(e.race, { kind: 'ramp', index: 0 }).tip, /after the finish/);
  });

  it("a circuit's finish is its line, after the last checkpoint", () => {
    const e = course();
    e.setKind('circuit');
    assert.deepEqual(testFrom(e.race, { kind: 'finish' }), { from: 2 });
  });

  it('the tooltip names the point, and says why while the race cannot be driven', () => {
    const e = course();
    assert.match(testTip(e.race, { kind: 'checkpoint', index: 1 }).tip, /checkpoint 2/);
    assert.match(testTip(e.race, { kind: 'ramp', index: 0 }).tip, /ramp 1/);
    assert.match(testTip(e.race, { kind: 'finish' }).tip, /finish/);
    assert.match(testTip(e.race, undefined).tip, /start/);
    assert.equal(testTip(e.race, undefined).disabled, false);
    const blank = editor();
    assert.equal(testTip(blank.race, undefined).disabled, true);
  });

  it('undoing the start brings the Start tool back and makes Checkpoint wait', () => {
    const e = editor();
    e.setStart({ x: 0, z: 0, yaw: 0 });
    assert.equal(toolState(e.race, 'start'), 'hidden');
    e.undo();
    assert.equal(toolState(e.race, 'start'), 'ok');
    assert.equal(toolState(e.race, 'checkpoint'), 'needs-start');
  });
});

describe('shortcut letters follow the keyboard layout', () => {
  it('QWERTZ: the key printed Z (code KeyY) is z', () => {
    assert.equal(shortcutLetter({ key: 'z', code: 'KeyY' }), 'z');
    assert.equal(shortcutLetter({ key: 'Z', code: 'KeyY' }), 'z');
  });
  it('a layout without Latin letters uses the key position', () => {
    assert.equal(shortcutLetter({ key: 'я', code: 'KeyZ' }), 'z');
  });
  it('no letter for other keys', () => {
    assert.equal(shortcutLetter({ key: 'Enter', code: 'Enter' }), '');
  });
});

describe('the start faces the gate after it', () => {
  // yaw 0 faces −z ("north" in the game's frame); a gate at +z lies behind it
  const yawOf = (e: RaceEditor) => e.race.start!.yaw;
  it('a start facing away turns round when the first checkpoint is placed, along the same line', () => {
    const e = editor();
    e.setStart({ x: 0, z: 0, yaw: 0 });
    e.addCheckpoint({ x: 0, z: 50, yaw: Math.PI });
    assert.ok(Math.abs(Math.abs(yawOf(e)) - Math.PI) < 0.01);
    assert.deepEqual([e.race.start!.x, e.race.start!.z], [0, 0]);
  });
  it('a start already facing the course stays as it is', () => {
    const e = editor();
    e.setStart({ x: 0, z: 0, yaw: 0.3 });
    e.addCheckpoint({ x: 0, z: -50, yaw: 0 });
    assert.equal(yawOf(e), 0.3);
  });
  it('moving the start or the first checkpoint checks again; turning the start by hand does not', () => {
    const e = editor();
    e.setStart({ x: 0, z: 0, yaw: 0 });
    e.addCheckpoint({ x: 0, z: -50, yaw: 0 });
    e.move(0, 60, undefined, { kind: 'checkpoint', index: 0 });
    assert.ok(Math.abs(Math.abs(yawOf(e)) - Math.PI) < 0.01);
    e.rotate(0, { kind: 'start' });
    assert.equal(yawOf(e), 0);
    // a rename keeps the heading set by hand (a road may leave northwards and bend round to the gate)
    e.rename('Renamed');
    assert.equal(yawOf(e), 0);
  });
  it('a sprint without checkpoints looks at its finish; a gate on the start says nothing', () => {
    const r = editor().race;
    r.kind = 'sprint';
    r.start = { x: 0, z: 0, yaw: 0 };
    r.finish = { x: 0, z: 0.5, yaw: 0 };
    faceNextGate(r);
    assert.equal(r.start.yaw, 0);
    r.finish = { x: 0, z: 80, yaw: 0 };
    faceNextGate(r);
    assert.ok(Math.abs(Math.abs(r.start.yaw) - Math.PI) < 0.01);
  });
});
