/**
 * The paint of the player's vehicles: every model names the material of its
 * painted parts `PAINT`, so one call gives a vehicle another colour. Tyres,
 * glass, lamps, metal and the rider have materials of their own and stay.
 */
import type { Color, Material, Mesh, Object3D } from 'three';
import { builtInBike, type Options } from './settings.ts';
import { colourOf } from './web-colours.ts';

/** The name of the paint material in every vehicle model. */
export const PAINT = 'paint';

/** The colours the models are made in. */
export const MODEL_PAINT = { car: 0xc4161c, motocross: 0x1f5fd8, naked: 0xc4141a, kart: 0xf08a00 } as const;

/** The options that are a vehicle's paint. */
export type PaintOption = 'carPaint' | 'bikePaint' | 'kartPaint';

/** The built-in model's own colour for a paint option: the motorbike's goes with its look. */
export const modelPaint = (key: PaintOption, o: Pick<Options, 'bikeModel'>): number => MODEL_PAINT[key === 'carPaint' ? 'car' : key === 'kartPaint' ? 'kart' : builtInBike(o.bikeModel)];

/** The colour a vehicle is painted in: the player's choice, else the model's own (`own`: that of a model from a file). */
export const paintOf = (key: PaintOption, o: Pick<Options, 'bikeModel' | PaintOption>, own?: number): number => (o[key] < 0 ? (own ?? modelPaint(key, o)) : o[key]);

/** Two colours for a second vehicle: blue, or yellow beside a blue one. */
const SECOND_PAINT = [colourOf('royalblue'), colourOf('gold')] as const;

/** A paint for a second vehicle that nobody takes for `first`. */
export function otherPaint(first: number): number {
  const [r, g, b] = [(first >> 16) & 255, (first >> 8) & 255, first & 255] as const;
  // (blue, and what is more blue than anything else: also a light or a dark one)
  return b > r + 24 && b > g + 24 ? SECOND_PAINT[1] : SECOND_PAINT[0];
}

/**
 * The range of real car paint, as linear light: pure white would shine as a flat patch in the sun, pure black would hide
 * the shape of the body. The colours of the models lie inside it.
 */
const LIGHTEST = 0.62;
const DARKEST = 0.012;

/** The colour as paint: as chosen, but not lighter or darker than paint can be. */
function setPaint(c: Color, hex: number): void {
  c.setHex(hex);
  const light = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  if (light > LIGHTEST) c.multiplyScalar(LIGHTEST / light);
  else if (Math.max(c.r, c.g, c.b) < DARKEST) c.addScalar(DARKEST);
}

/** Paints a vehicle: only the materials named `PAINT` change, at once. */
export function paintVehicle(root: Object3D, colour: number): void {
  root.traverse((c) => {
    const m = (c as Mesh).material as (Material & { color?: Color }) | undefined;
    if (m?.name === PAINT && m.color) setPaint(m.color, colour);
  });
}
