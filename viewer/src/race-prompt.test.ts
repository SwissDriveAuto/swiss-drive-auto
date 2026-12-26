import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startPrompt, type PromptInput } from './race-prompt.ts';

const base: PromptInput = { name: 'Lake loop', kind: 'sprint', laps: 1, problem: '', moving: 'drive', canDrive: true, vehicle: 'car' };

describe('the start prompt', () => {
  it('on a split screen everybody starts together, and nothing is said of one person: no best time, no driver', () => {
    const p = startPrompt({ ...base, split: true, best: 83.4, otherBuild: true, length: 2450, driver: { name: 'Ann', colour: '#3b82f6' } });
    assert.deepEqual(p, { title: base.name, facts: 'Sprint · 2.5 km', state: 'ready', reason: '', action: { id: 'start', label: 'Start the race together' } });
  });

  it('ready in a vehicle: start, with kind, length and best time', () => {
    const p = startPrompt({ ...base, best: 83.4, length: 2450 });
    assert.equal(p.state, 'ready');
    assert.deepEqual(p.action, { id: 'start', label: 'Start' });
    assert.equal(p.facts, 'Sprint · 2.5 km · best car 1:23.40');
    assert.equal(p.reason, '');
  });

  it('a circuit with laps, no best time on the motorbike yet', () => {
    const p = startPrompt({ ...base, kind: 'circuit', laps: 3, vehicle: 'bike' });
    assert.equal(p.facts, 'Circuit · 3 laps · no best time with the motorbike yet');
  });

  it('without trees: the best time of that class', () => {
    assert.equal(startPrompt({ ...base, trees: false, best: 70 }).facts, 'Sprint · best car without trees 1:10.00');
    assert.equal(startPrompt({ ...base, vehicle: 'bike', trees: false }).facts, 'Sprint · no best time with the motorbike without trees yet');
  });

  it('names a realistic race', () => {
    assert.equal(startPrompt({ ...base, realistic: true, best: 70 }).facts, 'Sprint · realistic · best car 1:10.00');
  });

  it('on foot or flying: get in and start', () => {
    for (const moving of ['walk', 'fly'] as const) {
      const p = startPrompt({ ...base, moving });
      assert.equal(p.state, 'get-in');
      assert.equal(p.action?.id, 'get-in-start');
      assert.match(p.action!.label, /Get in and start \(car\)/);
    }
  });

  it('open in the editor: says so, the remedy closes it (saving when there are changes)', () => {
    const clean = startPrompt({ ...base, editing: { dirty: false, problem: '' } });
    assert.equal(clean.state, 'editor');
    assert.match(clean.reason, /open in the editor: close the editor or use Test here/);
    assert.deepEqual(clean.action, { id: 'close-editor-start', label: 'Close editor and start' });
    const dirty = startPrompt({ ...base, editing: { dirty: true, problem: '' } });
    assert.equal(dirty.action?.id, 'save-start');
    const unfinished = startPrompt({ ...base, editing: { dirty: true, problem: 'it has no checkpoints and no finish' } });
    assert.match(unfinished.reason, /not drivable yet: it has no checkpoints and no finish/);
    assert.equal(unfinished.action, undefined);
  });

  it('not drivable: the reason and an edit button', () => {
    const p = startPrompt({ ...base, problem: 'a circuit needs at least one checkpoint' });
    assert.equal(p.state, 'not-drivable');
    assert.equal(p.reason, 'Not drivable: a circuit needs at least one checkpoint');
    assert.equal(p.action?.id, 'edit');
  });

  it('unsaved: the start and gates only in a draft, saved on start', () => {
    const p = startPrompt({ ...base, problem: 'it has no start', draft: { problem: '' } });
    assert.equal(p.state, 'unsaved');
    assert.match(p.reason, /Unsaved/);
    assert.deepEqual(p.action, { id: 'save-start', label: 'Save and start' });
    // a draft that is not drivable either
    assert.equal(startPrompt({ ...base, problem: 'it has no start', draft: { problem: 'it has no checkpoints and no finish' } }).state, 'not-drivable');
    // a saved race that drives, with a newer draft: the saved one is driven, and it says so
    const saved = startPrompt({ ...base, draft: { problem: '' } });
    assert.equal(saved.state, 'ready');
    assert.match(saved.reason, /saved race is/);
  });

  it('no roads in the package: says why', () => {
    const p = startPrompt({ ...base, canDrive: false });
    assert.equal(p.state, 'no-roads');
    assert.equal(p.action, undefined);
  });
});
