import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { Plan, Room, Vec2 } from '../../tools/house/types.ts';
import { SAMPLE_DIR } from '../../tools/house/test-helpers.ts';
import { toLocal, toWorld } from './placement.ts';
import { RoomTracker } from './rooms.ts';

const sample = JSON.parse(readFileSync(new URL('plan.json', SAMPLE_DIR), 'utf8')) as Plan;

const rect = (x0: number, z0: number, x1: number, z1: number): Vec2[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const room = (id: string, outline: Vec2[], name?: string): Room => ({ id, level: 'L0', outline, ...(name === undefined ? {} : { name }) });
const oneLevel = (rooms?: Room[]): Plan => ({ ...sample, levels: [sample.levels[0]!], ...(rooms ? { rooms } : { rooms: undefined }) });

describe('room lookup', () => {
  it('names the rooms of the sample house on a walk through it', () => {
    const t = new RoomTracker(sample);
    // in at the front door, through the inner door, up the stair and into both rooms upstairs
    assert.equal(t.nameAt(5.75, 0, 5.5), 'Entrance hall');
    assert.equal(t.nameAt(2.5, 0, 4.5), 'Living room');
    assert.equal(t.nameAt(7.35, 1.4, 3.5), 'Entrance hall');
    assert.equal(t.nameAt(5.5, 2.8, 1.5), 'Landing');
    assert.equal(t.nameAt(2.5, 2.8, 1.5), 'Bedroom');
    assert.equal(t.nameAt(2.5, 2.8, 4.5), 'Study');
  });

  it('names nothing outside, under and above the house', () => {
    const t = new RoomTracker(sample);
    assert.equal(t.nameAt(12, 0, 3), '');
    assert.equal(t.nameAt(2.5, -2, 3), '');
    assert.equal(t.nameAt(2.5, 8, 3), '');
  });

  it('keeps the room in a doorway, but not on another level or farther away', () => {
    const t = new RoomTracker(sample);
    assert.equal(t.nameAt(4.5, 0, 4.5), 'Living room');
    assert.equal(t.nameAt(5, 0, 4.5), 'Living room');
    assert.equal(t.nameAt(5.3, 0, 4.5), 'Entrance hall');
    assert.equal(t.nameAt(5, 0, 4.5), 'Entrance hall');
    assert.equal(t.nameAt(5, 2.8, 4.5), '');
    assert.equal(t.nameAt(2.5, 0, 3), 'Living room');
    assert.equal(t.nameAt(2.5, 0, -1), '');
  });

  it('takes the smallest of rooms that lie in each other, and skips unnamed ones', () => {
    const t = new RoomTracker(oneLevel([room('a', rect(0, 0, 8, 6), 'Big'), room('b', rect(1, 1, 3, 3), ' <b>Nook</b> '), room('c', rect(4, 1, 6, 3))]));
    assert.equal(t.nameAt(2, 0, 2), '<b>Nook</b>');
    assert.equal(t.nameAt(5, 0, 2), 'Big');
  });

  it('names nothing in a plan without rooms', () => {
    assert.equal(new RoomTracker(oneLevel()).nameAt(2, 0, 2), '');
  });

  it('turns world positions back into house-local ones', () => {
    const p = { x: 10, y: 400, z: -20, yaw: 0.7 };
    const w = toWorld(p, 2, 1, 3);
    const l = toLocal(p, w.x, w.y, w.z);
    for (const [a, b] of [[l.x, 2], [l.y, 1], [l.z, 3]]) assert.ok(Math.abs(a! - b!) < 1e-9);
  });
});
