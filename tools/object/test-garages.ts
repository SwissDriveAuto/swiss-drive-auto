/** Garages of objects for the tests: a real one that the engine has as a file, a real one that is to come, and the example of the guide. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ObjectGarage, ObjectGarageFloor } from './garage-format.ts';
import type { ObjectPlace } from './standard.ts';

/** The first JSON block after this heading of the guide. */
const guide = readFileSync(path.resolve(import.meta.dirname, '../../docs/make-an-object.md'), 'utf8');
const [example, levels] = [...guide.slice(guide.indexOf('\n## An underground garage\n')).matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]!);
export const EXAMPLE = JSON.parse(`{${example}}`) as { kind: 'landmark'; real: true; place: ObjectPlace; collision: 'none'; garage: ObjectGarage };

const CASTELLO_HALL: Omit<ObjectGarageFloor, 'depth'> = {
  clear: 2.5,
  outline: [[-109, 11], [-104, 16], [0, 16], { around: [0, 0], radius: 13.6, from: 270, to: 90 }, [0, -16], [-104, -16], [-109, -11]],
  lamps: [8.2, -8.2],
  rows: [
    { from: [-103, -11], to: [-19, -11], count: 30, length: 5, pillarEvery: 3 },
    { from: [-19, 11], to: [-103, 11], count: 30, length: 5, pillarEvery: 3 },
    { from: [-31, -5], to: [-84, -5], count: 19, length: 5, pillarEvery: 3 },
    { from: [-84, 5], to: [-31, 5], count: 19, length: 5, pillarEvery: 3 },
    { from: [-104, 9.8], to: [-104, -9.8], count: 7, length: 5 },
  ],
};
/** The garage under Piazza Castello in Lugano (viewer/public/models/garages/lugano-piazza-castello.json), as the building
 * beside it would have it: that one is turned, and its height 0 lies lower than the square. */
export const CASTELLO: { place: ObjectPlace & { height: number }; garage: ObjectGarage } = {
  place: { map: 'lv95', at: [2717569.65, 1095982.6], heading: 352.31, height: 272.4 },
  garage: {
    at: [-48.46, 33.42],
    turn: 177.21,
    ground: 2.1,
    parapet: 1.15,
    floors: [{ depth: 1.4, ...CASTELLO_HALL }, { depth: 4.4, ...CASTELLO_HALL }],
    ways: [{ shape: 'round', around: [0, 0], core: 4.2, divider: 9.2, outside: 13.6, top: [100, 185], landing: [80, 158], street: { from: [-13.2, -7.2], to: [10.97, -7.39] }, rim: 2.5 }],
    stairs: [
      { at: [-90.8, 1.35], width: 5.2, length: 8.5, up: '-z' },
      { at: [-25.7, -0.85], width: 6.4, length: 8.3, up: '+z' },
    ],
    noWalls: [[[-112, 12], [16.5, 12], [16.5, -15], [-112, -15]]],
  },
};

/** The second one: a level way in, and a ramp between two halls. */
export const LEVELS = { ...EXAMPLE, ...(JSON.parse(`{${levels}}`) as { garage: ObjectGarage }) };

/** A made-up garage with two halls, a ramp from the ground to the first one, and a ramp from there to the second one. */
export const TWO_HALLS: { place: ObjectPlace & { height: number }; garage: ObjectGarage } = {
  place: { map: 'lv95', at: [2600000, 1200000], heading: 180, height: 500 },
  garage: {
    parapet: 1,
    floors: [3, 6].map((depth) => ({
      depth,
      clear: 2.4,
      outline: [[-30, -12], [30, -12], [30, 12], [-30, 12]],
      lamps: [-4.6, 4.6],
      rows: [
        { from: [-28, -7], to: [22, -7], count: 20, length: 5, pillarEvery: 4 },
        { from: [22, 7], to: [-20, 7], count: 17, length: 5, pillarEvery: 4 },
      ],
    })),
    ways: [{ shape: 'straight', from: [54, 0], to: [30, 0], width: 6, floor: 0 }],
    ramps: [{ from: [12, 0], to: [-11, 0], width: 3.6, floor: 1 }],
    stairs: [{ at: [-26, 5.5], width: 2.6, length: 7.4, up: '+z' }],
  },
};

/** A made-up garage with a round ramp between two halls: the first lies on its left, the second, deeper one on its right. */
export const TWO_SIDES: { place: ObjectPlace & { height: number }; garage: ObjectGarage } = {
  place: { map: 'lv95', at: [2600000, 1200000], heading: 180, height: 500 },
  garage: {
    parapet: 1,
    floors: [
      { depth: 3.2, clear: 2.5, outline: [[-60, -13], [-8, -13], { around: [0, 0], radius: 13.6, from: 130, to: 230 }, [-8, 24], [-60, 24]], lamps: [-5, 8], rows: [{ from: [-20, 19], to: [-55, 19], count: 14, length: 5, pillarEvery: 3 }] },
      { depth: 6.2, clear: 2.5, outline: [[60, -24], [3, -24], { around: [0, 0], radius: 13.6, from: 80, to: -70 }, [5, 15], [60, 15]], lamps: [-8, 8] },
    ],
    ways: [{ shape: 'round', around: [0, 0], core: 4.2, divider: 9.2, outside: 13.6, top: [100, 170], landings: [[140, 215], [-10, 60]] }],
  },
};

/**
 * A supermarket with its car park below it, after a real one, at an invented place: one drives in level from the open car
 * park at its side, at 290.5 m, and nothing goes down. The way in, this height and the free height are real, the outline and
 * the rows are invented. The ground of the map over it is 10 m higher.
 */
export const LEVEL_WAY = { shape: 'level', from: [38, -12], to: [30, -12], width: 6, floor: 0 } as const;
export const MARKET: { place: ObjectPlace & { height: number }; garage: ObjectGarage } = {
  place: { map: 'lv95', at: [2600000, 1200000], heading: 40, height: 290.5 },
  garage: {
    ground: 10,
    parapet: 0,
    floors: [
      {
        depth: 0,
        clear: 2.15,
        outline: [[-30, -20], [30, -20], [30, 20], [-30, 20]],
        lamps: [-12, 12],
        rows: [
          { from: [25, 15], to: [-25, 15], count: 20, length: 5, pillarEvery: 4 },
          { from: [-20, 0], to: [20, 0], count: 16, length: 5, pillarEvery: 4 },
        ],
      },
    ],
    ways: [LEVEL_WAY],
  },
};

/** The car park of the market behind the wall of a hill, with a second hall below it: x goes out to the open ground at 30, and the floor of the first hall is 10 m deep. */
export const HILL_HALLS = {
  ...MARKET,
  garage: {
    ...MARKET.garage,
    floors: [MARKET.garage.floors[0]!, { ...MARKET.garage.floors[0]!, depth: 3, clear: 2.4, rows: [] }],
    ramps: [{ from: [16, -8], to: [-8, -8], width: 4, floor: 1 }],
  },
} as const;
