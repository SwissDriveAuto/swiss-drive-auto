import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { besideObject, viewDistance, type BesideQueries, type SeenObject } from './arrive-beside.ts';

const bench: SeenObject = { width: 1.8, length: 0.6, height: 0.9, heading: 0 };
const tower: SeenObject = { width: 8, length: 8, height: 60, heading: 90 };

/** Flat ground at 400 m with solid boxes on it. */
type Block = { x: [number, number]; z: [number, number]; top: number };
function town(blocks: Block[] = [], over: Partial<BesideQueries> = {}): BesideQueries {
  const at = (x: number, z: number, b: Block, edge = 0) => x > b.x[0] - edge && x < b.x[1] + edge && z > b.z[0] - edge && z < b.z[1] + edge;
  return {
    ground: () => 400,
    known: () => true,
    stand: (x, z) => !blocks.some((b) => at(x, z, b, 0.6)),
    top: (x, z) => Math.max(400, ...blocks.filter((b) => at(x, z, b)).map((b) => b.top)),
    sees: (from, to) =>
      !Array.from({ length: 400 }, (_, i) => from.map((v, k) => v + ((to[k]! - v) * i) / 399)).some(([x, y, z]) => blocks.some((b) => at(x!, z!, b) && y! < b.top)),
    ...over,
  };
}
/** How far the view goes past the middle of the object, m. */
function misses(p: { x: number; z: number; yaw: number }): number {
  const d = Math.hypot(p.x, p.z);
  return Math.hypot(p.x - Math.sin(p.yaw) * d, p.z - Math.cos(p.yaw) * d);
}

describe('arriving beside one object', () => {
  it('a bench on free ground: near its front, looking at it', () => {
    const p = besideObject(0, 0, bench, town())!;
    assert.equal(p.mode, 'walk');
    assert.ok(Math.abs(p.x) < 1e-9 && p.z < 0, 'to the north, where its front looks');
    assert.ok(-p.z < 5);
    assert.ok(misses(p) < 1e-6);
    assert.ok(p.pitch! < 0);
  });

  it('a tall one: so far away that its foot and its top are in the picture', () => {
    const p = besideObject(0, 0, tower, town())!;
    assert.equal(p.mode, 'walk');
    assert.ok(p.x > 60 && Math.abs(p.z) < 1e-6 && misses(p) < 1e-6);
    for (const y of [-1.6, 58.4]) assert.ok(Math.abs(Math.atan2(y, p.x) - p.pitch!) < (35 * Math.PI) / 180);
  });

  it('a house at its front, or right behind it: a side that is free and sees it', () => {
    const front = { x: [-20, 20], z: [-30, -2], top: 420 } as Block;
    const back = { x: [-20, 20], z: [0.4, 30], top: 420 } as Block;
    const p = besideObject(0, 0, bench, town([front]))!;
    assert.ok(p.mode === 'walk' && p.z > -1.4 && misses(p) < 1e-6);
    const q = besideObject(0, 0, bench, town([back]))!;
    assert.ok(q.mode === 'walk' && q.z < -3, 'the wall behind it hides nothing');
  });

  it('a wall between: not behind it', () => {
    const p = besideObject(0, 0, bench, town([{ x: [-3, 3], z: [-2, -1.8], top: 403 }]))!;
    assert.ok(p.mode === 'walk' && !(p.z < -2 && Math.abs(p.x) < 2), `${p.x}, ${p.z}`);
  });

  it('water all around but on one side: there', () => {
    const p = besideObject(0, 0, bench, town([], { stand: (x, z) => x > 2 && Math.abs(z) < 2 }))!;
    assert.ok(p.mode === 'walk' && p.x > 2);
  });

  it('on a roof, and where nothing is free: from the air, over everything, looking down at it', () => {
    const roof = besideObject(0, 0, { ...bench, foot: 420 }, town([{ x: [-15, 15], z: [-15, 15], top: 420 }]))!;
    const yard = besideObject(0, 0, bench, town([], { stand: () => false }))!;
    for (const [p, foot] of [[roof, 420], [yard, 400]] as const) {
      assert.deepEqual([p.mode, p.how], ['fly', 'over']);
      assert.ok(p.y! >= foot + 2 && p.pitch! < 0 && misses(p) < 1e-6);
      assert.ok(Math.abs(Math.atan2(foot + 0.45 - p.y! - 1.6, Math.hypot(p.x, p.z)) - p.pitch!) < 1e-6, 'its middle is in the middle');
      assert.ok(Math.hypot(p.x, p.z) < 2 * viewDistance(bench));
    }
  });

  it('in a narrow yard: steeper, over the roofs', () => {
    const walls: Block[] = [{ x: [-40, -2], z: [-40, 40], top: 402 }, { x: [2, 40], z: [-40, 40], top: 402 }, { x: [-2, 2], z: [-40, -2], top: 402 }, { x: [-2, 2], z: [2, 40], top: 402 }];
    const p = besideObject(0, 0, bench, town(walls))!;
    assert.equal(p.mode, 'fly');
    assert.ok(p.y! >= 402);
  });

  it('inside a building: from the air outside of it, looking to where it is', () => {
    const p = besideObject(0, 0, bench, town([{ x: [-20, 20], z: [-20, 20], top: 415 }]))!;
    assert.ok(p.mode === 'fly' && (p.y! >= 417 || Math.hypot(p.x, p.z) > 20) && p.y! < 440 && misses(p) < 1e-6 && p.pitch! < 0);
  });

  it('knows no place where the ground is not loaded', () => {
    assert.equal(besideObject(0, 0, bench, town([], { ground: () => undefined })), undefined);
  });
});
