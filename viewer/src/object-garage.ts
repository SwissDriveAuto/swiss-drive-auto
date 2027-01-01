/**
 * The garage of an object of the standard (`garage` in its object.json, tools/object/garage-format.ts) as the engine's own
 * `Garage`. The object counts z to its front, the engine y to the left of x: y is -z, and the angles stay. No three.js: the
 * check of the standard uses it too.
 */
import type { Vec2 } from '../../tools/house/types.ts';
import type { GarageCorner, ObjectGarage } from '../../tools/object/garage-format.ts';
import type { ObjectPlace } from '../../tools/object/standard.ts';
import type { Garage, OutlinePart } from './garage.ts';

type Point = readonly [x: number, z: number];
// (0 -: never -0)
const flip = ([x, z]: Point): Vec2 => [x, 0 - z];
const isPoint = (c: GarageCorner): c is Point => Array.isArray(c);

/** `place`: of the object; it has a height. */
export function garageOf(id: string, g: ObjectGarage, place: Pick<ObjectPlace, 'at' | 'heading' | 'height'>): Garage {
  const { at = [0, 0], turn = 0, ground = 0 } = g;
  // the front of an object looks to its heading, so its x axis lies a quarter turn beside it
  const axis = 180 - place.heading;
  const [c, s] = [Math.cos((axis * Math.PI) / 180), Math.sin((axis * Math.PI) / 180)];
  const [x, y] = flip(at);
  const heading = (((axis + turn) % 360) + 360) % 360;
  return {
    id,
    at: [place.at[0] + x * c - y * s, place.at[1] + x * s + y * c],
    heading: heading > 180 ? heading - 360 : heading,
    height: (place.height ?? 0) + ground,
    parapet: g.parapet,
    floors: g.floors.map((f) => ({
      depth: f.depth + ground,
      clear: f.clear,
      outline: f.outline.map((p): OutlinePart => (isPoint(p) ? flip(p) : { around: flip(p.around), radius: p.radius, from: p.from, to: p.to })),
      ...(f.lamps ? { lamps: f.lamps.map((z) => 0 - z) } : {}),
      ...(f.rows ? { rows: f.rows.map((r) => ({ from: flip(r.from), to: flip(r.to), count: r.count, depth: r.length, ...(r.pillarEvery ? { pillarEvery: r.pillarEvery } : {}) })) } : {}),
    })),
    ramps: g.ways.map((w) =>
      w.shape !== 'round'
        ? { kind: w.shape, from: flip(w.from), to: flip(w.to), width: w.width, floor: w.floor }
        : {
            kind: 'round', around: flip(w.around), core: w.core, divider: w.divider, outside: w.outside, top: [...w.top],
            ...(w.landings ? { landing: [...w.landings[0]!], landings: w.landings.map((l): Vec2 => [...l]) } : { landing: [...w.landing!] }),
            ...(w.street ? { street: { from: flip(w.street.from), to: flip(w.street.to) } } : {}),
            ...(w.rim ? { rim: w.rim } : {}),
          },
    ),
    ...(g.ramps ? { inner: g.ramps.map((r) => ({ from: flip(r.from), to: flip(r.to), width: r.width, floor: r.floor })) } : {}),
    ...(g.stairs ? { stairs: g.stairs.map((t) => ({ at: [t.at[0] - t.width / 2, 0 - t.at[1] - t.length / 2], size: [t.width, t.length], ...(t.up === '-z' ? { turned: true } : {}) })) } : {}),
    ...(g.noWalls ? { noWalls: g.noWalls.map((ring) => ring.map(flip)) } : {}),
  };
}
