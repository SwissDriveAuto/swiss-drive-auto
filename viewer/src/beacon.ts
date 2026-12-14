/**
 * Checkpoint beacons of the driving mode: a translucent light column that
 * fades out upwards and pulses softly, and a ring draped on the ground that
 * shows the checkpoint's catch radius. Only the next checkpoint is shown
 * (green for the start gate, yellow after it), with a faint blue hint of the
 * one after; the beacons exist only while driving. They fade when the
 * camera is close (so they never hide the road) and with distance.
 *
 * The choice of what to show and how opaque it is are pure functions, tested
 * under `node:test`; the meshes are plain three.js objects.
 */
import { BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial } from 'three';
import type { Checkpoint } from './race.ts';

export type BeaconRole = 'gate' | 'next' | 'after';

export const BEACON = {
  /** Column radius and height, m. */
  radius: 2.2,
  height: 36,
  /** The column starts this far below the ground, so it never shows a bottom edge on a slope. */
  sink: 1.5,
  /** Ring width, m (inside the catch radius). */
  ringWidth: 0.7,
  /** The ring floats this high above the ground or road, m (roads lie 0.10–0.16 m above the terrain). */
  ringLift: 0.3,
  ringSegments: 56,
  /** Pulse period, s. */
  pulse: 1.6,
  colours: { gate: 0x7cff9a, next: 0xffd23f, after: 0x9fd8ff } as Record<BeaconRole, number>,
  opacity: { gate: 0.6, next: 0.6, after: 0.2 } as Record<BeaconRole, number>,
} as const;

/** Which checkpoints to show for a run whose next checkpoint is `next` (of `count`): the next one and a hint of the one after. */
export function shownBeacons(next: number, count: number): { index: number; role: BeaconRole }[] {
  const out: { index: number; role: BeaconRole }[] = [];
  if (next < count) out.push({ index: next, role: next === 0 ? 'gate' : 'next' });
  if (next + 1 < count) out.push({ index: next + 1, role: 'after' });
  return out;
}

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

/**
 * A flat ring of outer radius `radius` around (x, z), each vertex at
 * `groundAt` plus the lift, in world coordinates; alpha 1 on the outer edge, 0.35 inside.
 */
export function ringGeometry(x: number, z: number, radius: number, groundAt: (x: number, z: number) => number): BufferGeometry {
  const n = BEACON.ringSegments;
  const inner = radius - BEACON.ringWidth;
  const pos = new Float32Array((n + 1) * 2 * 3);
  const colour = new Float32Array((n + 1) * 2 * 4);
  const index: number[] = [];
  for (let s = 0; s <= n; s++) {
    const a = (2 * Math.PI * s) / n;
    for (const [k, r, alpha] of [
      [0, inner, 0.35],
      [1, radius, 1],
    ] as const) {
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      const v = s * 2 + k;
      pos.set([px, groundAt(px, pz) + BEACON.ringLift, pz], v * 3);
      colour.set([1, 1, 1, alpha], v * 4);
    }
    if (s < n) {
      const v = s * 2;
      // counter-clockwise seen from above (+y): inner, next inner, outer
      index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('color', new BufferAttribute(colour, 4));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

interface Beacon {
  root: Group;
  column: MeshBasicMaterial;
  ring: MeshBasicMaterial;
  ringGeo: BufferGeometry;
  x: number;
  z: number;
  role: BeaconRole;
}

/** The beacons of one run, in `group` (add it to the scene once). */
export class Beacons {
  readonly group = new Group();
  private readonly columnGeo = columnGeometry();
  private beacons: Beacon[] = [];
  private shown: { index: number; role: BeaconRole }[] = [];

  constructor() {
    this.group.name = 'checkpoints';
  }

  /** Builds a beacon per checkpoint; `groundAt` gives the ground (or road deck) height. */
  setRun(points: readonly Checkpoint[], radius: number, groundAt: (x: number, z: number) => number): void {
    this.clear();
    for (const p of points) {
      const root = new Group();
      const column = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide });
      // pulled towards the camera in depth, so the ring never flickers against the road or the terrain
      const ring = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
      const columnMesh = new Mesh(this.columnGeo, column);
      columnMesh.position.set(p.x, groundAt(p.x, p.z), p.z);
      // after the roads and the car's shadow, so the ring always lies on top of them
      columnMesh.renderOrder = 3;
      const ringGeo = ringGeometry(p.x, p.z, radius, groundAt);
      const ringMesh = new Mesh(ringGeo, ring);
      ringMesh.renderOrder = 2;
      root.add(columnMesh, ringMesh);
      root.visible = false;
      this.group.add(root);
      this.beacons.push({ root, column, ring, ringGeo, x: p.x, z: p.z, role: 'after' });
    }
  }

  /** Shows the beacons for the next checkpoint `next`. */
  show(next: number): void {
    this.shown = shownBeacons(next, this.beacons.length);
    this.beacons.forEach((b) => (b.root.visible = false));
    for (const { index, role } of this.shown) {
      const b = this.beacons[index]!;
      b.root.visible = true;
      b.role = role;
      b.column.color.setHex(BEACON.colours[role]);
      b.ring.color.setHex(BEACON.colours[role]);
    }
  }

  /** Pulse and distance fade for this frame, seen from the camera at (x, z). */
  animate(now: number, x: number, z: number): void {
    for (const { index } of this.shown) {
      const b = this.beacons[index]!;
      const o = beaconOpacity(b.role, Math.hypot(b.x - x, b.z - z), now);
      b.column.opacity = o;
      // the ring stays readable when one is right at it
      b.ring.opacity = Math.min(1, beaconOpacity(b.role, Math.max(40, Math.hypot(b.x - x, b.z - z)), now) * 1.3);
    }
  }

  private clear(): void {
    for (const b of this.beacons) {
      b.column.dispose();
      b.ring.dispose();
      b.ringGeo.dispose();
    }
    this.beacons = [];
    this.shown = [];
    this.group.clear();
  }
}
