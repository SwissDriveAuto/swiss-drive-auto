/**
 * The light columns of race checkpoints (race-scene.ts): a translucent
 * column that fades out upwards and pulses softly. It fades when the camera
 * is close (so it never hides the road) and with distance.
 *
 * The opacity is a pure function, tested under `node:test`; the column is a
 * plain three.js geometry.
 */
import { BufferAttribute, CylinderGeometry, type BufferGeometry } from 'three';

export type BeaconRole = 'gate' | 'next' | 'after';

export const BEACON = {
  /** Column radius and height, m. */
  radius: 2.2,
  height: 36,
  /** The column starts this far below the ground, so it never shows a bottom edge on a slope. */
  sink: 1.5,
  /** Pulse period, s. */
  pulse: 1.6,
  opacity: { gate: 0.6, next: 0.6, after: 0.2 } as Record<BeaconRole, number>,
} as const;

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * Opacity of a beacon of `role` seen from `distance` m at time `now` (s):
 * the role's base value, a soft pulse (not on the faint hint), faded to a
 * quarter within 40 m of the camera and to 40 % between 400 m and 1.5 km.
 */
export function beaconOpacity(role: BeaconRole, distance: number, now: number): number {
  const pulse = role === 'after' ? 1 : 0.8 + 0.2 * Math.sin((2 * Math.PI * now) / BEACON.pulse);
  const near = 0.25 + 0.75 * smooth(8, 40, distance);
  const far = 1 - 0.6 * smooth(400, 1500, distance);
  return BEACON.opacity[role] * pulse * near * far;
}

/** An open column whose vertex alpha falls from 1 at the bottom to 0 at the top. */
export function columnGeometry(): BufferGeometry {
  const g = new CylinderGeometry(BEACON.radius, BEACON.radius, BEACON.height, 32, 6, true);
  g.translate(0, BEACON.height / 2 - BEACON.sink, 0);
  const pos = g.getAttribute('position');
  const colour = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) + BEACON.sink) / BEACON.height));
    colour.set([1, 1, 1, (1 - t) ** 1.6], i * 4);
  }
  g.setAttribute('color', new BufferAttribute(colour, 4));
  return g;
}
