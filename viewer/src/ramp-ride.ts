/** One vehicle on the ramps: boosted once per pass, and launched at the ramp's angle when it leaves the top edge. */
import { BOOST_TIME, BoostTracker, LaunchTracker, rampSurface } from './ramp.ts';
import type { RaceScene } from './race-scene.ts';
import type { DriveVehicle } from './vehicle.ts';

export class RampRide {
  private readonly boosts = new BoostTracker();
  private readonly launches = new LaunchTracker();

  /** The ramps are other ones, or the vehicle was put somewhere. */
  reset(): void {
    this.boosts.reset();
    this.launches.reset();
  }

  /** After a step of the vehicle on the shown `ramps`; `boosted`: a ramp gives it speed, up to `target` m/s. */
  step(v: DriveVehicle, ramps: RaceScene['shownRamps'], boosted: (ramp: number, target: number) => void): void {
    if (ramps.length && v.grounded) {
      const hit = this.boosts.update(
        ramps.map((r) => r.ramp),
        v.position.x,
        v.position.z,
        v.vx,
        v.vz,
        v.speed,
        (i) => {
          const r = ramps[i]!;
          const h = rampSurface(r.ramp, r.base, v.position.x, v.position.z);
          return h !== undefined && Math.abs(h - v.position.y) < 0.6;
        },
      );
      if (hit) {
        boosted(hit.ramp, hit.target);
        v.startBoost(hit.target, BOOST_TIME);
      }
    }
    // off a ramp's top edge: launched at the ramp's angle
    const p = v.position;
    const launch = this.launches.update(ramps, { x: p.x, y: p.y, z: p.z, vx: v.vx, vz: v.vz, grounded: v.grounded, ...(v.boost ? { boost: v.boost.target } : {}) });
    if (launch) {
      v.vx = launch.vx;
      v.vz = launch.vz;
      v.vy = launch.vy;
      v.boost = undefined;
    }
  }
}
