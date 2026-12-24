/**
 * What is drawn of the parks and playgrounds that the map has (the kinds `park-ground`, `flower-bed` and `play-item` of
 * the layer `objects`, tools/map/README.md "Parks and playgrounds"): the ground of the playgrounds and the paths, the
 * flower beds with low plants, and the equipment, which is that of the object designer (object-playground.ts). The
 * lawn is in the ground itself (ground-material.ts). There can be many small things in a town, so all are drawn only
 * near the camera, and how near follows the graphics quality.
 */
import { CylinderGeometry, IcosahedronGeometry, OctahedronGeometry, type BufferGeometry } from 'three';
import { pointInPolygon } from '../../tools/house/geometry.ts';
import { PARK_SURFACES, PLAY_ITEMS, PLAY_SIZES, type MapObject, type ParkSurface } from '../../tools/map/world/objects-format.ts';
import type { Quality } from './graphics.ts';
import type { Foot, GroundArea, Rgb } from './object-catalog.ts';
import type { Place } from './object-scene.ts';
import { playParts } from './object-playground.ts';
import { PLAY_COLOURS } from './object-playground-types.ts';
import { shape } from './object-shapes.ts';
import { hash } from './procedural.ts';
import { coloured } from './street-furniture.ts';

/** How far the things of parks are drawn, as a share of `REACH`. */
export const PARK_DETAIL: Readonly<Record<Quality, number>> = { lowest: 0.4, low: 0.6, medium: 1, high: 1.5 };
/** How far each is drawn on medium quality, m. */
const REACH = { ground: 600, items: 220, plants: 90 } as const;

const COLOURS: Readonly<Record<ParkSurface | 'bed', Rgb>> = {
  chips: [0.165, 0.105, 0.062], rubber: [0.21, 0.062, 0.045], sand: [0.45, 0.37, 0.25], gravel: [0.27, 0.245, 0.2], asphalt: [0.105, 0.105, 0.108], slabs: [0.235, 0.228, 0.215], bed: [0.062, 0.05, 0.03],
};

type Point = [x: number, z: number];
const ringOf = (p: readonly number[]): Point[] => Array.from({ length: p.length / 2 }, (_, i) => [p[2 * i]!, p[2 * i + 1]!]);
/** The size of a plot around its middle that has all these. */
const sizeOf = (rings: readonly Point[][]): [number, number] => {
  const reach = (i: 0 | 1): number => 2 * rings.reduce((most, r) => r.reduce((m, p) => Math.max(m, Math.abs(p[i])), most), 0.5);
  return [reach(0), reach(1)];
};
const areaOf = (ring: Point[], sort: ParkSurface | 'bed'): GroundArea => ({ ring, colour: COLOURS[sort], under: true });

const LEAF: Rgb = [0.035, 0.085, 0.02];
const BLOOMS: readonly Rgb[] = [[0.5, 0.03, 0.05], [0.62, 0.36, 0.02], [0.55, 0.5, 0.52], [0.2, 0.05, 0.36]];
/** A low plant with blossoms. */
const plant = (k: number): BufferGeometry =>
  shape(`flowers ${k}`, () => [
    coloured(new IcosahedronGeometry(0.27, 0).scale(1, 0.62, 1).translate(0, 0.12, 0), LEAF),
    coloured(new CylinderGeometry(0.13, 0.22, 0.2, 5, 1, true).translate(0.1, 0.14, -0.06), LEAF),
    ...Array.from({ length: 7 }, (_, i) => {
      const [a, r] = [i * 2.4, i ? 0.09 + 0.024 * i : 0];
      return coloured(new OctahedronGeometry(0.052, 0).translate(Math.cos(a) * r, 0.33 - r * 0.45, Math.sin(a) * r), BLOOMS[k]!);
    }),
  ]);
/** From one plant to the next, m, and the most in a bed: in a large one they stand wider apart. */
const PLANTS = { apart: 0.5, most: 160 } as const;

function plantsIn(rings: readonly Point[][], [w, l]: readonly [number, number], seed: number): { k: number; foot: Foot }[] {
  const step = Math.max(PLANTS.apart, Math.sqrt((w * l) / PLANTS.most));
  const out: { k: number; foot: Foot }[] = [];
  const [cols, rows] = [Math.ceil(w / step), Math.ceil(l / step)];
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const at = (salt: number): number => hash(i + (seed & 0xff), j + ((seed >> 8) & 0xff), salt);
      const p: Point = [(i + 0.25 + 0.5 * at(301)) * step - w / 2, (j + 0.25 + 0.5 * at(303)) * step - l / 2];
      // patches of one colour, as they are planted
      if (rings.some((r) => pointInPolygon(p, r))) out.push({ k: Math.floor(hash(Math.floor(i / 4) + (seed & 0xff), Math.floor(j / 4), 307) * BLOOMS.length), foot: { x: p[0], z: p[1], turn: at(305) * 360 } });
    }
  return out;
}

/** What to draw of the ground of parks, a flower bed or a piece of equipment; undefined for nothing. */
export function placeOfPark(o: MapObject): Place | undefined {
  const at = { x: o.x, z: o.z, heading: 0 };
  if (o.kind === 'play-item') {
    // (one that a later build has is one that nobody knows here)
    const item = PLAY_ITEMS.find((i) => i === o.item);
    if (!item) return undefined;
    const [w, l] = PLAY_SIZES[item];
    const size: [number, number] = [o.width ?? w, o.length ?? l];
    // one colour for all in a square of the map: that is one playground, and equal shapes are drawn as instances
    const colour = PLAY_COLOURS.colours[Math.floor(hash(Math.floor(o.x / 150) & 0xffff, Math.floor(o.z / 150) & 0xffff, 311) * 4)]!;
    return { name: 'play-item', plot: { ...at, heading: ((o.heading ?? 0) * 180) / Math.PI, size }, ...(item === 'sandpit' || item === 'trampoline' ? { bare: 0 } : {}), reach: { ground: REACH.items, standing: REACH.items }, small: true, parts: () => playParts(item, size, item === 'sandpit' ? COLOURS.sand : colour.rgb) };
  }
  if (o.kind === 'flower-bed') {
    const rings = (o.pieces ?? []).map(ringOf).filter((r) => r.length > 2);
    if (!rings.length) return undefined;
    const size = sizeOf(rings);
    return {
      name: 'flower-bed', plot: { ...at, size }, bare: 0, on: (x, z) => rings.some((r) => pointInPolygon([x, z], r)), reach: { ground: REACH.ground, standing: REACH.plants }, small: true,
      parts: () => {
        const plants = plantsIn(rings, size, Number(o.osm?.slice(1) ?? 0));
        return { ground: rings.map((r) => areaOf(r, 'bed')), standing: BLOOMS.flatMap((_, k) => {
          const feet = plants.filter((p) => p.k === k).map((p) => p.foot);
          return feet.length ? [{ geometry: plant(k), material: 'leaves' as const, feet }] : [];
        }) };
      },
    };
  }
  const areas = (o.grounds ?? []).flatMap(({ surface, pieces }) => {
    const known = PARK_SURFACES.find((s) => s === surface);
    return known ? pieces.map(ringOf).filter((r) => r.length > 2).map((r) => areaOf(r, known)) : [];
  });
  if (!areas.length) return undefined;
  const rings = areas.map((a) => a.ring as Point[]);
  return { name: 'park-ground', plot: { ...at, size: sizeOf(rings) }, bare: 0, on: (x, z) => rings.some((r) => pointInPolygon([x, z], r)), reach: { ground: REACH.ground }, small: true, parts: () => ({ ground: areas }) };
}
