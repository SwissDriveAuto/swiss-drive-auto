/**
 * Where a vehicle starts on a roof (no rendering): for who stands up there, and for who flies low over a roof or looks at the
 * roof below. It stands with its whole length and width on the roof, on one slope of it, with nothing solid in the way.
 */
import { Vector3 } from 'three';
import type { CollisionWorld } from './collider.ts';
import { alongRoof, ROOF } from './roofs.ts';

/** From the air: a roof this far below counts in any case, one further down only for who looks at it, m. */
const LOW = 30;
/** On foot: a roof this far under the feet still counts (in a jump), m; and how far beside the edge somebody can stand, m. */
const FEET = 3;
const BESIDE = 0.4;
/** The eyes over the feet, m. */
const EYES = 1.6;
/** The nearest place is looked for this far away, every so many metres. */
const REACH = 20;
const TRY = 0.75;
/** The steepest roof to start on, rise over run (45 degrees). */
const STEEPEST = 1;
/** The roof under the vehicle is even to so many metres, and goes on so far around it. */
const EVEN = 0.25;
const ROOM = 0.2;
/** The way of a look over the roof, in steps of so many metres; it goes on over a gap between two houses, less wide than this, m. */
const LOOK = { step: 0.2, gap: 1.5 } as const;
/** Two vehicles are at least this far apart, m. */
const APART = 5;
/** Nothing solid may be over the place up to here, m: else it is a floor in a building. */
const SKY = 60;

export interface RoofWorld {
  roofs: Pick<CollisionWorld, 'groundAt'>;
  obstacles: Pick<CollisionWorld, 'pushOut' | 'blocks'>;
  /** The ground below the roof at (x, z). */
  groundAt(x: number, z: number, nearY: number): number | undefined;
  /** A road (a bridge) is at (x, z) between the heights `low` and `high`. */
  roadBetween(x: number, z: number, low: number, high: number): boolean;
}

/** Who wants to get in: the feet, whether they fly, and which way they look, rad (up is positive). */
export interface Starter {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fly: boolean;
}

export interface RoofSpot {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** (Two wheels in a line have no `track`.) */
export interface VehicleSize {
  length: number;
  width: number;
  wheelbase: number;
  track?: number;
}

const low = new Vector3();
const high = new Vector3();
const normal = new Vector3();

/** The roof that `who` stands on, or that counts for them below in the air; undefined: they start in the street. */
export function roofBelow(w: RoofWorld, who: Starter): { x: number; y: number; z: number } | undefined {
  const at = (x: number, z: number) => {
    const y = who.fly ? w.roofs.groundAt(x, z, who.y + ROOF.up, 1000) : w.roofs.groundAt(x, z, who.y + ROOF.up, ROOF.up + FEET);
    return y === undefined ? undefined : { x, y, z };
  };
  let roof = at(who.x, who.z);
  // (who stands at the very edge has their middle beside it)
  for (let k = 0; k < 8 && !roof && !who.fly; k++) roof = at(who.x + BESIDE * Math.cos((k * Math.PI) / 4), who.z + BESIDE * Math.sin((k * Math.PI) / 4));
  if (!roof || roof.y < (w.groundAt(roof.x, roof.z, roof.y) ?? -Infinity) + ROOF.over || !openSky(w, roof) || w.roadBetween(roof.x, roof.z, roof.y, who.y + ROOF.up)) return undefined;
  return !who.fly || who.y - roof.y < LOW || looksAt(w, who, roof) ? roof : undefined;
}

const openSky = (w: RoofWorld, { x, y, z }: { x: number; y: number; z: number }): boolean => !w.obstacles.blocks?.(low.set(x, y + 0.3, z), high.set(x, y + SKY, z));

/** The look of `who` meets the roof below them before that ends. */
function looksAt(w: RoofWorld, who: Starter, roof: { x: number; y: number; z: number }): boolean {
  const down = Math.tan(who.pitch);
  if (down >= 0) return false;
  let on = roof;
  let last = 0;
  for (let d = LOOK.step; d - last < LOOK.gap; d += LOOK.step) {
    const to = { x: who.x - Math.sin(who.yaw) * d, z: who.z - Math.cos(who.yaw) * d };
    const y = alongRoof(w.roofs, on, to);
    if (y === undefined) continue;
    if (who.y + EYES + down * d <= y) return true;
    on = { ...to, y };
    last = d;
  }
  return false;
}

/** The place nearest to `roof` where a vehicle of this size stands well on the same roof, looking along `yaw`, or across it when it fits nowhere so. `taken`: other vehicles. */
export function spotOnRoof(w: RoofWorld, roof: { x: number; y: number; z: number }, yaw: number, size: VehicleSize, taken: readonly { x: number; y: number; z: number }[] = []): RoofSpot | undefined {
  for (const turned of [yaw, yaw + Math.PI / 2])
    for (let r = 0; r <= REACH; r += TRY) {
      const n = r ? Math.ceil((2 * Math.PI * r) / Math.max(TRY, r / 4)) : 1;
      for (let i = 0; i < n; i++) {
        // (straight ahead first)
        const a = turned + (2 * Math.PI * i) / n;
        const [x, z] = [roof.x - Math.sin(a) * r, roof.z - Math.cos(a) * r];
        const y = r ? w.roofs.groundAt(x, z, roof.y + r + ROOF.up, 2 * (r + ROOF.up)) : roof.y;
        if (y === undefined || taken.some((t) => Math.hypot(t.x - x, t.z - z) < APART && Math.abs(t.y - y) < APART)) continue;
        const spot = { x, y, z, yaw: turned };
        if (!stands(w, spot, size)) continue;
        const same = r ? alongRoof(w.roofs, roof, spot) : y;
        if (same !== undefined && Math.abs(same - y) < EVEN) return spot;
      }
    }
  return undefined;
}

function stands(w: RoofWorld, { x, y, z, yaw }: RoofSpot, { length, width, wheelbase, track = 0 }: VehicleSize): boolean {
  if (w.roofs.groundAt(x, z, y + 0.1, 0.2, normal) === undefined) return false;
  const [sx, sz] = [-normal.x / normal.y, -normal.z / normal.y];
  const steep = Math.hypot(sx, sz);
  if (steep > STEEPEST) return false;
  const [fx, fz] = [-Math.sin(yaw), -Math.cos(yaw)];
  const [far, wide] = [length / 2 + ROOM, width / 2 + ROOM];
  const axle = wheelbase / 2;
  // (at the axles also under the wheels themselves)
  for (const along of [-far, -axle, 0, axle, far])
    for (const beside of Math.abs(along) === axle ? [-wide, -track / 2, 0, track / 2, wide] : [-wide, 0, wide]) {
      const [dx, dz] = [fx * along - fz * beside, fz * along + fx * beside];
      if (w.roofs.groundAt(x + dx, z + dz, y + sx * dx + sz * dz + EVEN, 2 * EVEN) === undefined) return false;
    }
  const r = width / 2;
  // (so high that the slope itself does not touch it)
  const lift = r * Math.hypot(1, steep) + 0.15;
  const end = Math.max(0, length / 2 - r);
  for (const f of [0, -end, end, -end / 2, end / 2]) {
    const [px, pz] = [x + fx * f, z + fz * f];
    const g = y + sx * fx * f + sz * fz * f;
    if (w.obstacles.pushOut(low.set(px, g + lift, pz), high.set(px, g + Math.max(lift, 1.4), pz), r)) return false;
  }
  return openSky(w, { x, y, z });
}
