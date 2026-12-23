/**
 * A stand-in for the train models: boxes with the sizes of the cars, behind the interface of the models to come. A shape
 * has its origin at the middle of the car on top of the rail, x forward along the track, y up, in metres.
 */
import { BoxGeometry, BufferAttribute, Color, MeshStandardMaterial, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type TrainKind = 'regional' | 'long-distance';

export interface TrainCar {
  /** From joint to joint; for an end car from the coupler to the joint, in metres. */
  length: number;
  /** Index into `TrainModel.shapes`. */
  shape: number;
  /** The shape is turned round: its front (+x) points to the back of the train. */
  reversed: boolean;
}

export interface TrainShape {
  near: BufferGeometry;
  far: BufferGeometry;
}

export interface TrainModel {
  /** From front to back. */
  cars: TrainCar[];
  /** Shared by all trains of a kind: do not dispose. */
  shapes: readonly TrainShape[];
  /** The whole train, in metres. */
  length: number;
}

/** The one material of all trains. */
export const trainMaterial = (): MeshStandardMaterial => new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.05 });

function box(length: number, height: number, width: number, x: number, y: number, colour: string): BufferGeometry {
  const g = new BoxGeometry(length, height, width).translate(x, y, 0);
  const c = new Color(colour);
  const n = g.getAttribute('position').count;
  g.setAttribute('color', new BufferAttribute(new Float32Array(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat()), 3));
  return g;
}

function shape(length: number, end: boolean, colours: { body: string; stripe: string }): TrainShape {
  const parts = [box(length - 0.3, 2.9, 2.82, 0, 2.15, colours.body), box(length - 0.3, 0.5, 2.6, 0, 3.8, '#8b9096'), box(length - (end ? 5 : 1.6), 0.9, 2.86, end ? -1.5 : 0, 2.6, '#1d242b'), box(length - 0.3, 0.35, 2.86, 0, 1, colours.stripe), box(length - 2, 0.5, 2.4, 0, 0.45, '#2b2b2b')];
  if (end) parts.push(box(0.2, 1.3, 2.4, length / 2 - 0.12, 2.5, '#1d242b'));
  const g = mergeGeometries(parts);
  return { near: g, far: g };
}

const models = new Map<TrainKind, TrainModel>();

export function trainModel(kind: TrainKind): TrainModel {
  let m = models.get(kind);
  if (!m) {
    const [count, end, middle, colours] = kind === 'regional' ? [4, 20, 17, { body: '#e9ebec', stripe: '#c4122f' }] as const : [11, 20, 18, { body: '#f1f1ef', stripe: '#c4122f' }] as const;
    const cars = Array.from({ length: count }, (_, i): TrainCar => ({ length: i === 0 || i === count - 1 ? end : middle, shape: i === 0 || i === count - 1 ? 0 : 1, reversed: i === count - 1 }));
    models.set(kind, (m = { cars, shapes: [shape(end, true, colours), shape(middle, false, colours)], length: cars.reduce((s, c) => s + c.length, 0) }));
  }
  return m;
}
