import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { headingDeg, tapeMarks } from './compass.ts';

describe('compass', () => {
  it('turns a yaw into a heading clockwise from north', () => {
    assert.equal(headingDeg(0), 0);
    assert.ok(Math.abs(headingDeg(-Math.PI / 2) - 90) < 1e-9, 'turning right faces east');
    assert.ok(Math.abs(headingDeg(Math.PI / 2) - 270) < 1e-9, 'turning left faces west');
    assert.ok(Math.abs(headingDeg(-Math.PI) - 180) < 1e-9);
    assert.ok(headingDeg(4 * Math.PI + 0.001) < 360);
  });

  it('puts the directions on the tape around the heading', () => {
    const north = tapeMarks(0, 120);
    assert.deepEqual(north.filter((m) => m.label).map((m) => [m.label, m.offset]), [['NW', -45], ['N', 0], ['NE', 45]]);
    assert.ok(north.every((m) => Math.abs(m.offset) <= 60));
    const east = tapeMarks(80, 120);
    assert.deepEqual(east.filter((m) => m.label).map((m) => m.label), ['NE', 'E', 'SE']);
    assert.equal(east.find((m) => m.label === 'E')?.offset, 10, 'east is 10° to the right when heading 80°');
    const wrap = tapeMarks(350, 120);
    assert.equal(wrap.find((m) => m.label === 'N')?.offset, 10, 'north across 360°');
  });
});
