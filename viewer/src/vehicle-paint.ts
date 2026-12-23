/**
 * The paint of the player's vehicles: every model names the material of its
 * painted parts `PAINT`, so one call gives a vehicle another colour. Tyres,
 * glass, lamps, metal and the rider have materials of their own and stay.
 */
import type { Material, Mesh, Object3D } from 'three';
import { BIKE_LOOKS, type Options } from './settings.ts';

/** The name of the paint material in every vehicle model. */
export const PAINT = 'paint';

/** The colours the models are made in. */
export const MODEL_PAINT = { car: 0xc4161c, motocross: 0x1f5fd8, naked: 0xc4141a } as const;

/** The options that are a vehicle's paint. */
export type PaintOption = 'carPaint' | 'bikePaint';

/** The model's own colour for a paint option: the motorbike's goes with its look. */
export const modelPaint = (key: PaintOption, o: Pick<Options, 'bikeLook'>): number => MODEL_PAINT[key === 'carPaint' ? 'car' : (BIKE_LOOKS[o.bikeLook] ?? BIKE_LOOKS[0])];

/** The colour a vehicle is painted in: the player's choice, else the model's own. */
export const paintOf = (key: PaintOption, o: Pick<Options, 'bikeLook' | PaintOption>): number => (o[key] < 0 ? modelPaint(key, o) : o[key]);

/** Paints a vehicle: only the materials named `PAINT` change, at once. */
export function paintVehicle(root: Object3D, colour: number): void {
  root.traverse((c) => {
    const m = (c as Mesh).material as (Material & { color?: { setHex(hex: number): unknown } }) | undefined;
    if (m?.name === PAINT) m.color?.setHex(colour);
  });
}
