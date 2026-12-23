/** The course of a race on the 2D map: what is drawn for a race that is only looked at, and the box that holds it. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { courseBox, drawCourse } from './race-course-map.ts';
import { newRace, type RaceDoc } from './race-model.ts';
import { DEFAULT_RAMP } from './ramp.ts';

const STAMP = { format: 'yourmap-world', version: 2, origin: { e0: 0, n0: 0 }, data: '' };
const at = (x: number, z: number) => ({ x, z, yaw: 0 });
const race = (r: Partial<RaceDoc>): RaceDoc => ({ ...newRace('Sample', STAMP), start: at(0, 0), checkpoints: [at(0, -100), at(50, -200)], ...r });
/** The way between two gates goes 30 m to the west. */
const route = (a: { z: number }, b: { z: number }) => ({ pts: new Float32Array([-30, (a.z + b.z) / 2, 0]) });

/** Draws the course on a canvas that only writes down its texts and the lines' first and last points. */
function drawn(r: RaceDoc, opts: Partial<Parameters<typeof drawCourse>[3]> = {}) {
  const texts: string[] = [];
  const lines: [number, number][][] = [];
  const fills: string[] = [];
  let depth = 0;
  const c = new Proxy({} as Record<string, unknown>, {
    get: (o, key) =>
      key in o
        ? o[key as string]
        : (...args: unknown[]) => {
            if (key === 'fillText') texts.push(String(args[0]));
            else if (key === 'beginPath') lines.push([]);
            else if (key === 'moveTo' || key === 'lineTo') lines.at(-1)!.push([args[0] as number, args[1] as number]);
            else if (key === 'fill') fills.push(String(o.fillStyle));
            else if (key === 'save') depth++;
            else if (key === 'restore') depth--;
          },
  }) as unknown as CanvasRenderingContext2D;
  drawCourse(c, { sx: (x) => x, sy: (z) => z, k: 1, mpp: 1 }, r, { route: () => undefined, ...opts });
  assert.equal(depth, 0, 'the canvas is left as it was');
  return { texts, lines, fills };
}

describe('the course of a race on the map', () => {
  it('draws a point-to-point race: its legs, start, numbered checkpoints and finish', () => {
    const { texts, lines } = drawn(race({ finish: at(80, -300) }));
    assert.deepEqual(texts, ['START', '1', '2', 'FINISH']);
    assert.deepEqual(lines.slice(0, 3), [[[0, 0], [0, -100]], [[0, -100], [50, -200]], [[50, -200], [80, -300]]]);
  });

  it('draws a circuit back to its start, and its ramps', () => {
    const { texts, lines } = drawn(race({ kind: 'circuit', laps: 2, ramps: [{ ...DEFAULT_RAMP, ...at(0, -50) }] }));
    assert.deepEqual(lines[2], [[50, -200], [0, 0]]);
    assert.equal(texts.length, 4);
    assert.ok(texts.includes('START') && texts.includes('2') && !texts.includes('FINISH'));
  });

  it('follows the roads where there is a way', () => {
    assert.deepEqual(drawn(race({}), { route }).lines[0], [[0, 0], [-30, -50], [0, -100]]);
  });

  it('marks only the item being edited: a race that is only looked at has none', () => {
    const r = race({});
    assert.ok(!drawn(r).texts.some((s) => s.includes('m')));
    assert.ok(drawn(r, { selection: { kind: 'checkpoint', index: 1 } }).texts.some((s) => s.startsWith('2 · ')));
  });

  it('draws an unfinished race: nothing, or only what it has', () => {
    const { start: _, ...empty } = race({ checkpoints: [] });
    assert.deepEqual(drawn(empty).texts, []);
    assert.deepEqual(drawn(race({ checkpoints: [] })).texts, ['START']);
  });
});

describe('the box of a course', () => {
  it('holds every gate and ramp and the way between them', () => {
    const r = race({ finish: at(80, -300), ramps: [{ ...DEFAULT_RAMP, ...at(0, 20) }] });
    assert.deepEqual(courseBox(r, () => undefined), { minX: 0, minZ: -300, maxX: 80, maxZ: 20 });
    assert.equal(courseBox(r, route)!.minX, -30);
  });

  it('is nothing for a race without any item', () => {
    const { start: _, ...empty } = race({ checkpoints: [] });
    assert.equal(courseBox(empty, route), undefined);
  });
});
