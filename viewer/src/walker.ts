/**
 * First-person body: a vertical capsule that collides with walls, stands on
 * the highest floor under it, steps up stairs (step-up) and down them (snap
 * down), and falls with gravity otherwise. Positions are the feet.
 *
 * The capsule starts `maxStep` above the feet, so steps lower than that never
 * block it; the ground query then lifts the feet onto them.
 */
import { Vector3 } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';
import type { CollisionWorld } from './collider.ts';

export interface WalkerOptions {
  /** Capsule radius, m. */
  radius: number;
  /** Body height (feet to top of head), m. */
  height: number;
  /** Highest step that is climbed without jumping, m. */
  maxStep: number;
  /** How far below the feet the ground is followed while walking down, m. */
  snapDown: number;
  /** m/s². */
  gravity: number;
  /** Below this height the walker is put back to `respawnTo`. */
  killY: number;
}

export const DEFAULT_WALKER: WalkerOptions = { radius: 0.25, height: 1.6, maxStep: 0.35, snapDown: 0.4, gravity: 9.81, killY: -50 };

export class Walker {
  readonly position = new Vector3();
  readonly options: WalkerOptions;
  velocityY = 0;
  onGround = false;
  /** No collision and no gravity (debugging a draft house). */
  fly = false;
  /** While flying, the lowest height allowed at (x, z) for someone at height y, if any: keeps the flight above the terrain (or a tunnel's deck). */
  flyFloor?: (x: number, z: number, y?: number) => number | undefined;
  /** While flying, walls that stop it all the same (those of a garage under the ground): moves `to`, where this step would end, back from them. `from`: where it begins. */
  flyWalls?: (from: Readonly<Vector3>, to: Vector3) => void;
  respawnTo = new Vector3();
  private readonly bottom = new Vector3();
  private readonly top = new Vector3();

  readonly world: CollisionWorld;

  constructor(world: CollisionWorld, options: Partial<WalkerOptions> = {}) {
    this.world = world;
    this.options = { ...DEFAULT_WALKER, ...options };
  }

  teleport(x: number, y: number, z: number): void {
    this.position.set(x, y, z);
    this.velocityY = 0;
    // Settle onto the floor at (or just below) the target.
    const g = this.world.groundAt(x, z, y + this.options.maxStep, this.options.maxStep + 1);
    if (g !== undefined) this.position.y = g;
    this.onGround = g !== undefined;
  }

  crouched = false;

  get height(): number {
    return this.crouched ? Math.min(0.9, this.options.height) : this.options.height;
  }

  get eyeHeight(): number {
    return this.height - 0.12;
  }

  /** Sweep the head up to the new height, including horizontal lintels. */
  private headBlocked(height: number): boolean {
    const { x, y, z } = this.position;
    const r = this.options.radius;
    this.bottom.set(x, y + this.height - r, z);
    this.top.set(x, y + height - r, z);
    return !!this.world.pushOut(this.bottom, this.top, r - 1e-4, true);
  }

  /** Returns false when there is too little room to stand. */
  toggleCrouch(): boolean {
    if (this.crouched && this.headBlocked(this.options.height)) return false;
    this.crouched = !this.crouched;
    return true;
  }

  jump(speed = this.crouched ? 4.35 : 3.5): void {
    if (this.onGround && !this.fly) {
      this.velocityY = speed;
      this.onGround = false;
    }
  }

  /**
   * Advances by `dt` seconds with the wanted horizontal displacement
   * (`dx`, `dz`) for this step; `dy` is used only when flying.
   */
  step(dt: number, dx: number, dz: number, dy = 0): void {
    if (this.fly) {
      const from = this.bottom.copy(this.position);
      this.position.x += dx;
      this.position.y += dy;
      this.position.z += dz;
      this.flyWalls?.(from, this.position);
      const floor = this.flyFloor?.(this.position.x, this.position.z, this.position.y);
      if (floor !== undefined && this.position.y < floor) this.position.y = floor;
      this.velocityY = 0;
      this.onGround = false;
      return;
    }
    const o = this.options;
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (o.radius * 0.5)), Math.ceil(dt / (1 / 60)));
    for (let i = 0; i < n; i++) {
      this.position.x += dx / n;
      this.position.z += dz / n;
      this.resolveWalls();
      this.resolveVertical(dt / n);
    }
    if (this.position.y < o.killY) this.teleport(this.respawnTo.x, this.respawnTo.y, this.respawnTo.z);
  }

  private resolveWalls(): void {
    const o = this.options;
    const p = this.position;
    const lo = Math.min(p.y + o.maxStep + o.radius, p.y + this.height - o.radius);
    for (let iter = 0; iter < 4; iter++) {
      this.bottom.set(p.x, lo, p.z);
      this.top.set(p.x, p.y + this.height - o.radius, p.z);
      const push = this.world.pushOut(this.bottom, this.top, o.radius);
      if (!push) return;
      p.x += push.x;
      p.z += push.z;
    }
  }

  private resolveVertical(dt: number): void {
    const o = this.options;
    const p = this.position;
    const ground = this.world.groundAt(p.x, p.z, p.y + o.maxStep, o.maxStep + Math.max(o.snapDown, -this.velocityY * dt) + 0.01);
    if (this.onGround && this.velocityY <= 0 && ground !== undefined && ground >= p.y - o.snapDown) {
      p.y = ground;
      this.velocityY = 0;
      return;
    }
    this.velocityY -= o.gravity * dt;
    if (this.velocityY > 0 && this.headBlocked(this.height + this.velocityY * dt)) this.velocityY = 0;
    p.y += this.velocityY * dt;
    if (ground !== undefined && p.y <= ground && this.velocityY <= 0) {
      p.y = ground;
      this.velocityY = 0;
      this.onGround = true;
    } else {
      this.onGround = false;
    }
  }
}

/** Steers toward a list of waypoints `[x, z]`, one wanted displacement per frame. */
export class PathFollower {
  readonly waypoints: readonly Vec2[];
  readonly speed: number;
  readonly tolerance: number;
  index = 0;

  constructor(waypoints: readonly Vec2[], speed = 1.2, tolerance = 0.15) {
    this.waypoints = waypoints;
    this.speed = speed;
    this.tolerance = tolerance;
  }

  get done(): boolean {
    return this.index >= this.waypoints.length;
  }

  /** Wanted displacement `[dx, dz]` from `position` for a step of `dt` seconds. */
  wish(position: { x: number; z: number }, dt: number): Vec2 {
    while (!this.done) {
      const target = this.waypoints[this.index]!;
      const dx = target[0] - position.x;
      const dz = target[1] - position.z;
      const d = Math.hypot(dx, dz);
      if (d < this.tolerance) {
        this.index++;
        continue;
      }
      const s = Math.min(this.speed * dt, d);
      return [(dx / d) * s, (dz / d) * s];
    }
    return [0, 0];
  }
}

/**
 * Walks `walker` along `waypoints` with fixed steps of `dt` until the last one
 * is reached or `maxTime` runs out. Returns whether it arrived.
 */
export function followPath(walker: Walker, waypoints: readonly Vec2[], { speed = 1.2, dt = 1 / 60, maxTime = 60, tolerance = 0.15 } = {}): boolean {
  const path = new PathFollower(waypoints, speed, tolerance);
  for (let t = 0; t < maxTime && !path.done; t += dt) {
    const [dx, dz] = path.wish(walker.position, dt);
    if (!path.done) walker.step(dt, dx, dz);
  }
  return path.done;
}
