import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Vector3 } from 'three';
import { cornerOf, feetOf, FOOT_REACH, FootShade, type FootSource, spansOf, type Strips, TileFeet, type WallTriangles } from './foot-shade.ts';

/** The walls of blocks from `low` to `top` on these outlines, which run so that the outside is on their right (seen from above, x east, z south); and each block's triangles and box. */
function blocks(...list: { outline: [number, number][]; low: number; top: number }[]): { walls: WallTriangles; ranges: [number, number][]; boxes: number[] } {
  const position: number[] = [];
  const index: number[] = [];
  const ranges: [number, number][] = [];
  for (const { outline, low, top } of list) {
    ranges.push([index.length / 3, outline.length * 2]);
    outline.forEach(([ax, az], i) => {
      const [bx, bz] = outline[(i + 1) % outline.length]!;
      const o = position.length / 3;
      position.push(ax, low, az, bx, low, bz, bx, top, bz, ax, top, az);
      index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    });
  }
  const boxes = list.flatMap(({ outline, low, top }) => [Math.min(...outline.map(([x]) => x)), low, Math.min(...outline.map(([, z]) => z)), Math.max(...outline.map(([x]) => x)), top, Math.max(...outline.map(([, z]) => z))]);
  return { walls: { position, index }, ranges, boxes };
}
/** A rectangle, its outside on the right of the way round. */
const rect = (x0: number, z0: number, x1: number, z1: number): [number, number][] => [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];
const flat = (): number => 100;
const near = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < 0.01, `${a} is not ${b}`));

describe('the feet of walls', () => {
  it('are the lower edges, with the outside of the house', () => {
    const { walls, ranges } = blocks({ outline: rect(0, 0, 10, 8), low: 98, top: 107 });
    const feet = feetOf(walls, ranges[0]!);
    assert.equal(feet.length, 4);
    for (const f of feet) {
      assert.deepEqual([f.low, f.top], [98, 107]);
      // a step outwards leaves the rectangle
      const [x, z] = [(f.ax + f.bx) / 2 + f.nx, (f.az + f.bz) / 2 + f.nz];
      assert.ok(x < 0 || x > 10 || z < 0 || z > 8, `${x}, ${z}`);
    }
  });

  it('are none for a hidden building', () => {
    const { walls, ranges } = blocks({ outline: rect(0, 0, 10, 8), low: 98, top: 107 });
    assert.equal(feetOf({ position: walls.position, index: Array.from(walls.index, () => 0) }, ranges[0]!).length, 0);
  });
});

describe('the first wall on a way', () => {
  // an L around a yard on its south-east side, and a house beyond it
  const { walls, ranges, boxes } = blocks({ outline: [[0, 20], [6, 20], [6, 6], [20, 6], [20, 0], [0, 0]], low: 98, top: 107 }, { outline: rect(30, 0, 40, 20), low: 98, top: 107 });
  const feet = (): TileFeet => new TileFeet(walls, ranges, boxes);

  it('is the wall itself, not the box of the building', () => {
    near([feet().wallFrom(12, 100, 12, -1, 0, 50)], [6]);
    near([feet().wallFrom(12, 100, 12, 0, -1, 50)], [6]);
    near([feet().wallFrom(12, 100, 12, 1, 0, 50)], [18]);
    // counted in steps of the direction
    near([feet().wallFrom(12, 100, 12, -2, 0, 50)], [3]);
  });

  it('is as far as one asked where there is none, or one that is not in the way', () => {
    assert.equal(feet().wallFrom(12, 100, 12, 0, 1, 50), 50);
    assert.equal(feet().wallFrom(12, 100, 12, -1, 0, 5), 5);
    // a passage under the house, and a wall under the feet
    assert.equal(feet().wallFrom(12, 95, 12, -1, 0, 50), 50);
    assert.equal(feet().wallFrom(12, 107, 12, -1, 0, 50), 50);
  });
});

describe('the corners of the shade', () => {
  const front = (feet: readonly { nz: number }[]) => feet.findIndex((f) => f.nz > 0.9);

  it('lie on the line between two walls of a house', () => {
    const { walls, ranges } = blocks({ outline: rect(0, 0, 10, 8), low: 98, top: 107 });
    const feet = feetOf(walls, ranges[0]!);
    const f = feet[front(feet)]!;
    const { x, z, next } = cornerOf(f, 10, 8, feet.filter((o) => (o.ax === 10 && o.az === 8) || (o.bx === 10 && o.bz === 8)));
    near([x, z], [1, 1]);
    assert.ok(next && next.nx > 0.9);
  });

  it('go straight out where the next house of a row begins', () => {
    const { walls, ranges } = blocks({ outline: rect(0, 0, 10, 8), low: 98, top: 107 }, { outline: rect(10, 0, 18, 8), low: 98, top: 110 });
    const all = ranges.flatMap((r) => feetOf(walls, r));
    const here = all.filter((o) => (o.ax === 10 && o.az === 8) || (o.bx === 10 && o.bz === 8));
    assert.equal(here.length, 4);
    const f = here.find((o) => o.nz > 0.9 && o.ax === 0)!;
    const { x, z, next } = cornerOf(f, 10, 8, here);
    near([x, z], [0, 1]);
    assert.equal(next?.bx, 18);
    // the wall between the two houses does not reach out into the street
    const between = here.find((o) => Math.abs(o.nx) > 0.9)!;
    assert.deepEqual([cornerOf(between, 10, 8, here).z, cornerOf(between, 10, 8, here).next], [between.nz, undefined]);
  });
});

describe('the strips', () => {
  it('lie beside the house, over the ground, and meet without a step', () => {
    const { walls, ranges, boxes } = blocks({ outline: rect(0, 0, 10, 8), low: 98, top: 104 }, { outline: rect(10, 0, 18, 8), low: 98, top: 110 });
    const feet = new TileFeet(walls, ranges, boxes);
    const strips = [feet.make(0, flat)!, feet.make(1, flat)!];
    assert.equal(feet.make(0, () => undefined), strips[0], 'kept');
    // corners at x = 10 in front of both houses: the same places
    const joint = strips.map((s) => {
      const out: string[] = [];
      for (let i = 0; i < s.position.length / 3; i++) if (Math.abs(s.position[i * 3]! - 10) < 0.01 && s.foot[i * 4 + 3]! > 0.9) out.push([s.position[i * 3 + 2]!, s.foot[i * 4]!, s.foot[i * 4 + 1]!].map((v) => v.toFixed(3)).join(' '));
      return out.sort();
    });
    assert.equal(joint[0]!.length, 3);
    assert.deepEqual(joint[0], joint[1]);
    for (const s of strips)
      for (let i = 0; i < s.position.length / 3; i++) assert.ok(s.position[i * 3 + 1]! > 100 && s.position[i * 3 + 1]! < 100.2);
    for (const s of strips) assert.ok(s.index.every((k) => k < s.position.length / 3));
  });

  it('count a wall once that the data has twice, and the rest of a longer one', () => {
    const one = { outline: rect(0, 0, 10, 8), low: 98, top: 107 };
    const { walls, ranges, boxes } = blocks(one, { ...one, top: 105 }, { outline: rect(4, 0, 16, 8), low: 98, top: 104 });
    const feet = new TileFeet(walls, ranges, boxes);
    const fronts = ranges.map((_, i) => {
      const s = feet.make(i, flat)!;
      return [...new Set(Array.from(s.position).filter((_v, k) => k % 3 === 0 && s.foot[(k / 3) * 4 + 3]! > 0.9 && s.foot[(k / 3) * 4]! === 0).map((v) => Math.round(v * 10) / 10))];
    });
    assert.deepEqual([fronts[0]![0], fronts[0]!.at(-1), fronts[1], fronts[2]![0], fronts[2]!.at(-1)], [0, 10, [], 10, 16]);
    // (a wall that begins over the ground, as on a roof, takes nothing away)
    const f = feetOf(walls, ranges[0]!)[0]!;
    assert.deepEqual(spansOf(f, [{ ...f, low: 103, top: 120 }, f], 100), [{ from: 0, to: 10 }]);
  });

  it('are none for a wall over the ground or under it, and wait for the terrain', () => {
    const { walls, ranges, boxes } = blocks({ outline: rect(0, 0, 10, 8), low: 103, top: 107 }, { outline: rect(20, 0, 30, 8), low: 95, top: 100.2 });
    const feet = new TileFeet(walls, ranges, boxes);
    assert.equal(feet.make(0, () => undefined), undefined);
    assert.equal(feet.make(0, flat)!.position.length, 0);
    assert.equal(feet.make(1, flat)!.position.length, 0);
  });

  it('are taken for the buildings near a camera; nobody waits for ground that does not come, only for time', () => {
    const { walls, ranges, boxes } = blocks({ outline: rect(0, 0, 10, 8), low: 98, top: 107 }, { outline: rect(20, 0, 30, 8), low: 98, top: 107 }, { outline: rect(300, 0, 310, 8), low: 98, top: 107 });
    const feet = new TileFeet(walls, ranges, boxes);
    const ask = (end: number, heightAt: (x: number) => number | undefined): [boolean, number] => {
      const out: Strips[] = [];
      return [feet.near([{ x: 15, z: 4 }], 120, end, heightAt, out), out.length];
    };
    // (the second one stands on a tile that is lost)
    const half = (x: number): number | undefined => (x < 15 ? 100 : undefined);
    assert.deepEqual(ask(-Infinity, half), [false, 0]);
    assert.deepEqual(ask(Infinity, half), [true, 1]);
    assert.deepEqual(ask(-Infinity, half), [false, 1], 'what is made stays');
    assert.deepEqual(ask(Infinity, flat), [true, 2]);
    assert.deepEqual(ask(-Infinity, flat), [true, 2]);
  });
});

describe('the mesh of the shade', () => {
  const { walls, ranges, boxes } = blocks({ outline: rect(0, 0, 10, 8), low: 98, top: 107 });
  const strips = new TileFeet(walls, ranges, boxes).make(0, flat)!;
  const make = (): { shade: FootShade; asked: number[]; source: FootSource; state: { version: number; list: Strips[]; whole: boolean } } => {
    const asked: number[] = [];
    const state = { version: 0, list: [strips], whole: true };
    const source: FootSource = { version: () => state.version, strips: (_eyes, reach, _end, out) => (asked.push(reach), out.push(...state.list), state.whole) };
    return { shade: new FootShade({ vtSunDir: { value: new Vector3(0, 1, 0) }, vtDirectSun: { value: 1 } }), asked, source, state };
  };
  const eye = [{ x: 0, z: 0 }];

  it('is put together once, and again when the camera has moved on or a building is new', () => {
    const { shade, asked, source, state } = make();
    shade.update(eye, 'high', source, 1, true);
    assert.ok(shade.mesh.visible && !shade.waiting);
    assert.equal(shade.mesh.geometry.drawRange.count, strips.index.length);
    shade.update(eye, 'high', source, 1, true);
    shade.update([{ x: 5, z: 0 }], 'high', source, 1, true);
    assert.equal(asked.length, 1);
    shade.update([{ x: 40, z: 0 }], 'high', source, 1, true);
    state.version++;
    state.list = [strips, strips, strips];
    shade.update([{ x: 40, z: 0 }], 'high', source, 1, true);
    assert.equal(asked.length, 3);
    assert.equal(shade.mesh.geometry.drawRange.count, 3 * strips.index.length);
    shade.dispose();
  });

  it('is a choice, and only at medium and high', () => {
    const { shade, asked, source } = make();
    assert.deepEqual([FOOT_REACH.lowest, FOOT_REACH.low], [0, 0]);
    shade.update(eye, 'low', source, 1, true);
    assert.deepEqual([asked.length, shade.mesh.visible, shade.waiting], [0, false, false]);
    shade.update(eye, 'medium', source, 1, true);
    assert.ok(shade.mesh.visible);
    shade.on = false;
    shade.update(eye, 'medium', source, 1, true);
    assert.equal(shade.mesh.visible, false);
    shade.on = true;
    shade.update(eye, 'medium', source, 1, true);
    assert.ok(shade.mesh.visible);
    shade.dispose();
  });

  it('asks again while there was no time for all', () => {
    const { shade, asked, source, state } = make();
    state.whole = false;
    shade.update(eye, 'high', source, 1, true);
    assert.ok(shade.waiting);
    shade.update(eye, 'high', source, 1, true);
    assert.equal(asked.length, 2);
    // (without hurry it makes a pause)
    shade.update(eye, 'high', source, 1);
    assert.equal(asked.length, 2);
    shade.dispose();
  });
});
